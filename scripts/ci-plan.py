#!/usr/bin/env python3
"""Plan CI checks for monoid-link-client from the workspace dependency graph.

Outputs GitHub Actions step variables (and optional JSON) controlling:
  - need_web: whether web build/tests/Chrome must run
  - need_pion_test: whether pionc check/test must run
  - allow_reach: whether pull-request --affected-from may be used
  - reach_ready: whether a verified base reach snapshot was downloaded

Fails open (need_web=true, need_pion_test=true, allow_reach=false) on any
error, shallow/fork diff failure, retry attempt, or unrecognized path.
"""

from __future__ import annotations

import argparse
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import deque
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

WEB_ENTRY_PACKAGES = ("link_web_app", "link_web_qr")
ZERO_SHA = "0" * 40
DOC_ROOT_FILES = frozenset(
    {
        "README.md",
        "AGENTS.md",
        "LICENSE",
        ".gitignore",
        ".gitleaks.toml",
    }
)
GLOBAL_TRIGGER_FILES = frozenset(
    {
        "pion.toml",
        "pion.lock",
        ".github/workflows/ci.yml",
        "scripts/ci-plan.py",
        "scripts/ci-main-reuse.py",
    }
)
WEB_ONLY_SCRIPTS = frozenset({"scripts/ci-cjk-fonts.sh"})
INSTALLERS_ONLY_FILES = frozenset({".github/workflows/installers.yml"})
REACH_MAX_AGE_S = 24 * 3600
MAX_ARTIFACT_ZIP_BYTES = 50 * 1024 * 1024
MAX_ARTIFACT_ENTRY_BYTES = 100 * 1024 * 1024
HTTP_TIMEOUT_S = 10


def _strip_toml_comment(line: str) -> str:
    in_single = False
    in_double = False
    escaped = False
    for idx, ch in enumerate(line):
        if escaped:
            escaped = False
            continue
        if ch == "\\" and in_double:
            escaped = True
            continue
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            return line[:idx]
    return line


def parse_pion_manifest(text: str, fallback_name: str) -> Tuple[str, Set[str]]:
    """Return (package_name, dependency_names) from a package pion.toml."""
    pkg_name = fallback_name
    deps: Set[str] = set()
    section = ""
    brace_depth = 0
    bracket_depth = 0
    for raw in text.splitlines():
        line = _strip_toml_comment(raw).strip()
        if not line:
            continue
        if brace_depth == 0 and bracket_depth == 0 and line.startswith("[") and line.endswith("]"):
            section = line[1:-1].strip()
            continue
        if section == "package" and brace_depth == 0 and bracket_depth == 0:
            m = re.match(r'^name\s*=\s*"([^"]+)"\s*$', line)
            if m:
                pkg_name = m.group(1)
        elif section in ("dependencies", "dev-dependencies", "build-dependencies"):
            if brace_depth == 0 and bracket_depth == 0:
                m = re.match(r'^([A-Za-z0-9_-]+)\s*=', line)
                if m:
                    deps.add(m.group(1))
        brace_depth += line.count("{") - line.count("}")
        bracket_depth += line.count("[") - line.count("]")
        if brace_depth < 0:
            brace_depth = 0
        if bracket_depth < 0:
            bracket_depth = 0
    return pkg_name, deps


def load_workspace_graph(repo_root: Path) -> Tuple[Dict[str, Set[str]], Set[str]]:
    """Load packages/*/pion.toml and compute the web package forward closure."""
    packages_dir = repo_root / "packages"
    if not packages_dir.is_dir():
        raise ValueError("packages directory missing")
    raw_deps: Dict[str, Set[str]] = {}
    for manifest in sorted(packages_dir.glob("*/pion.toml")):
        fallback = manifest.parent.name
        name, deps = parse_pion_manifest(manifest.read_text(encoding="utf-8"), fallback)
        raw_deps[name] = deps
    if not raw_deps:
        raise ValueError("no packages/*/pion.toml found")
    pkg_names = set(raw_deps.keys())
    graph: Dict[str, Set[str]] = {
        name: {dep for dep in deps if dep in pkg_names and dep != name}
        for name, deps in raw_deps.items()
    }
    missing = [entry for entry in WEB_ENTRY_PACKAGES if entry not in graph]
    if missing:
        raise ValueError(f"missing web entry package(s): {', '.join(missing)}")
    web_closure: Set[str] = set()
    queue: deque[str] = deque(WEB_ENTRY_PACKAGES)
    while queue:
        cur = queue.popleft()
        if cur in web_closure:
            continue
        web_closure.add(cur)
        for dep in graph.get(cur, ()):
            if dep not in web_closure:
                queue.append(dep)
    return graph, web_closure


def normalize_rel_path(path: str) -> str:
    norm = path.strip().replace("\\", "/")
    while norm.startswith("./"):
        norm = norm[2:]
    return norm


def file_invalidates_reach(path: str, pkg_names: Set[str]) -> bool:
    """Return True if a changed file cannot be trusted by pionc --affected-from.

    Runtime fs::read_file inputs (vectors/), native C/ObjC sources, manifests,
    CI scripts, workflows, and unknown paths all invalidate reach snapshots.
    """
    p = normalize_rel_path(path)
    if not p:
        return True
    if p in DOC_ROOT_FILES or p.startswith("docs/"):
        return False
    if p in INSTALLERS_ONLY_FILES or p in WEB_ONLY_SCRIPTS:
        return False
    if p in GLOBAL_TRIGGER_FILES:
        return True
    if p.startswith(".github/") or p.startswith("scripts/") or p.startswith("vectors/"):
        return True
    parts = p.split("/")
    if len(parts) >= 3 and parts[0] == "packages":
        pkg = parts[1]
        rest = "/".join(parts[2:])
        if pkg not in pkg_names:
            return True
        if rest.endswith(".md") and "/" not in rest:
            return False
        if pkg == "link_web_app":
            if rest == "pion.toml":
                return True
            if rest.startswith("src/") or rest.endswith(".pion"):
                return not rest.endswith(".pion")
            return False
        if rest == "pion.toml":
            return True
        return not rest.endswith(".pion")
    return True


def _fail_open(reason: str) -> Dict[str, object]:
    return {
        "need_web": True,
        "need_pion_test": True,
        "allow_reach": False,
        "reason": reason,
    }


def plan_changes(
    changed_files: Optional[Sequence[str]],
    pkg_names: Set[str],
    web_closure: Set[str],
    event: str,
    run_attempt: int,
    force_full: bool = False,
) -> Dict[str, object]:
    """Classify changed files into CI execution flags."""
    if force_full:
        return _fail_open("force_full")
    if run_attempt > 1:
        return _fail_open(f"run_attempt={run_attempt}")
    if changed_files is None:
        return _fail_open("diff_unavailable")
    cleaned = [normalize_rel_path(f) for f in changed_files if normalize_rel_path(f)]
    if not cleaned:
        return _fail_open("empty_diff")

    need_web = False
    need_pion_test = False
    reach_invalidated = False
    reasons: List[str] = []

    for p in cleaned:
        if p in DOC_ROOT_FILES or p.startswith("docs/"):
            continue
        if p in INSTALLERS_ONLY_FILES:
            continue
        if p in WEB_ONLY_SCRIPTS:
            need_web = True
            reasons.append("web_script")
            continue
        if p.startswith("vectors/"):
            # Read by vectors/*.test.mjs, entry.mjs, and link_runtime fs::read_file tests.
            need_web = True
            need_pion_test = True
            reach_invalidated = True
            reasons.append("vectors")
            continue
        if p in GLOBAL_TRIGGER_FILES or p.startswith(".github/") or p.startswith("scripts/"):
            need_web = True
            need_pion_test = True
            reach_invalidated = True
            reasons.append(f"global:{p}")
            continue
        parts = p.split("/")
        if len(parts) >= 3 and parts[0] == "packages":
            pkg = parts[1]
            rest = "/".join(parts[2:])
            if pkg not in pkg_names:
                return _fail_open(f"unknown_package:{pkg}")
            if rest.endswith(".md") and "/" not in rest:
                continue
            if pkg == "link_web_app":
                need_web = True
                if rest == "pion.toml":
                    need_pion_test = True
                    reach_invalidated = True
                    reasons.append("link_web_app:manifest")
                elif rest.startswith("src/") or rest.endswith(".pion"):
                    need_pion_test = True
                    if not rest.endswith(".pion"):
                        reach_invalidated = True
                    reasons.append("link_web_app:src")
                else:
                    reasons.append("link_web_app:web")
                continue
            need_pion_test = True
            if pkg in web_closure:
                need_web = True
                reasons.append(f"web_dep:{pkg}")
            else:
                reasons.append(f"pkg:{pkg}")
            if rest == "pion.toml" or not rest.endswith(".pion"):
                reach_invalidated = True
            continue
        return _fail_open(f"unknown_path:{p}")

    # push events (including main) write full working-set caches and reach snapshots.
    allow_reach = (
        event == "pull_request"
        and need_pion_test
        and not reach_invalidated
        and run_attempt == 1
    )
    if not reasons:
        summary = "docs_or_non_ci_only"
    else:
        summary = ",".join(sorted(set(reasons)))[:200]
    return {
        "need_web": need_web,
        "need_pion_test": need_pion_test,
        "allow_reach": allow_reach,
        "reason": summary,
    }


def _git(repo_root: Path, *args: str, check: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", "-C", str(repo_root), *args],
        capture_output=True,
        check=check,
    )


def _git_has_commit(repo_root: Path, sha: str) -> bool:
    if not re.fullmatch(r"[0-9a-f]{40}", sha or ""):
        return False
    res = _git(repo_root, "cat-file", "-e", f"{sha}^{{commit}}")
    return res.returncode == 0


def _git_fetch_commit(repo_root: Path, sha: str) -> bool:
    if not re.fullmatch(r"[0-9a-f]{40}", sha or ""):
        return False
    if _git_has_commit(repo_root, sha):
        return True
    res = _git(repo_root, "fetch", "--no-tags", "--depth=1", "origin", sha)
    return res.returncode == 0 and _git_has_commit(repo_root, sha)


def _git_diff_names(repo_root: Path, base_sha: str, head_sha: str = "HEAD") -> Optional[List[str]]:
    res = _git(repo_root, "diff", "--name-only", "-z", base_sha, head_sha)
    if res.returncode != 0:
        return None
    raw = res.stdout.decode("utf-8", errors="replace")
    return [entry for entry in raw.split("\0") if entry]


def _git_head_parents(repo_root: Path) -> Optional[List[str]]:
    """Read raw parent commit SHAs from HEAD, bypassing .git/shallow grafts."""
    res = _git(repo_root, "cat-file", "-p", "HEAD")
    if res.returncode != 0:
        return None
    parents: List[str] = []
    for line in res.stdout.decode("utf-8", errors="replace").splitlines():
        if not line:
            break
        m = re.fullmatch(r"parent ([0-9a-f]{40})", line)
        if m:
            parents.append(m.group(1))
    return parents


def collect_changed_files(repo_root: Path, event: str, before_sha: str) -> Tuple[Optional[List[str]], str]:
    """Obtain changed file paths via base tree diff; return (None, reason) on error."""
    if event == "pull_request":
        parents = _git_head_parents(repo_root)
        if parents is None:
            return None, "cat_file_head_failed"
        if len(parents) != 2:
            return None, f"not_two_parent_merge({len(parents)})"
        base_sha = parents[0]
        if not _git_fetch_commit(repo_root, base_sha):
            return None, "fetch_pr_base_failed"
        files = _git_diff_names(repo_root, base_sha, "HEAD")
        if files is None:
            return None, "diff_pr_base_failed"
        return files, f"pr_base:{base_sha[:12]}"
    if event == "push":
        if not before_sha or before_sha == ZERO_SHA or not re.fullmatch(r"[0-9a-f]{40}", before_sha):
            return None, "invalid_before_sha"
        if not _git_fetch_commit(repo_root, before_sha):
            return None, "fetch_before_failed"
        files = _git_diff_names(repo_root, before_sha, "HEAD")
        if files is None:
            return None, "diff_before_failed"
        return files, f"push_before:{before_sha[:12]}"
    return None, f"unsupported_event:{event}"


def _head_sha(repo_root: Path) -> str:
    res = _git(repo_root, "rev-parse", "HEAD")
    if res.returncode != 0:
        return ""
    return res.stdout.decode("utf-8", errors="replace").strip()


class _NoCrossHostAuthRedirect(urllib.request.HTTPRedirectHandler):
    """Strip Authorization header when redirected to a different host (e.g. artifact storage)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_req is None:
            return None
        old_host = urllib.parse.urlparse(req.full_url).netloc.lower()
        new_host = urllib.parse.urlparse(newurl).netloc.lower()
        if old_host != new_host:
            new_req.remove_header("Authorization")
            new_req.remove_header("authorization")
        return new_req


def _build_opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(_NoCrossHostAuthRedirect())


def _gh_get_json(api_base: str, path: str, token: str) -> object:
    url = f"{api_base.rstrip('/')}/{path.lstrip('/')}"
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "monoid-link-client-ci-plan",
        },
    )
    with _build_opener().open(req, timeout=HTTP_TIMEOUT_S) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _gh_download_bytes(url: str, token: str, max_bytes: int) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "monoid-link-client-ci-plan",
        },
    )
    with _build_opener().open(req, timeout=HTTP_TIMEOUT_S) as resp:
        data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError("artifact zip exceeds max allowed size")
        return data


def _extract_reach_from_zip(zip_bytes: bytes, dest: Path) -> None:
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        files = [info for info in zf.infolist() if not info.is_dir()]
        if len(files) != 1:
            raise ValueError(f"expected 1 file in reach artifact zip, got {len(files)}")
        info = files[0]
        if info.filename.startswith("/") or ".." in info.filename.split("/"):
            raise ValueError("unsafe path in reach artifact zip")
        if info.file_size <= 0 or info.file_size > MAX_ARTIFACT_ENTRY_BYTES:
            raise ValueError(f"invalid reach snapshot size: {info.file_size}")
        payload = zf.read(info)
        if not payload:
            raise ValueError("empty reach snapshot")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(payload)


def _parse_iso_utc(value: str) -> dt.datetime:
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def validate_snapshot_diff(
    changed_from_snapshot: Optional[Sequence[str]],
    pkg_names: Set[str],
) -> Tuple[bool, str]:
    """Return (valid, reason) checking snapshot_sha..HEAD has no reach-invalidating files."""
    if changed_from_snapshot is None:
        return False, "snapshot_diff_unavailable"
    for path in changed_from_snapshot:
        if file_invalidates_reach(path, pkg_names):
            return False, f"snapshot_invalidated:{normalize_rel_path(path)}"
    return True, "ok"


def filter_reach_artifacts(
    artifacts: Sequence[Dict[str, object]],
    prefix: str,
    max_age_s: int,
    now: dt.datetime,
) -> List[Dict[str, object]]:
    """Filter repo-level artifacts to fresh, non-expired main-branch same-repo candidates."""
    matched: List[Dict[str, object]] = []
    for art in artifacts:
        if not isinstance(art, dict) or art.get("expired", True):
            continue
        if not str(art.get("name") or "").startswith(prefix):
            continue
        created = str(art.get("created_at") or "")
        if not created:
            continue
        age_s = (now - _parse_iso_utc(created)).total_seconds()
        if age_s > max_age_s:
            continue
        wr = art.get("workflow_run")
        if not isinstance(wr, dict):
            continue
        if wr.get("head_branch") != "main":
            continue
        repo_id = wr.get("repository_id")
        if not repo_id or wr.get("head_repository_id") != repo_id:
            continue
        wr_id = wr.get("id")
        snap_sha = str(wr.get("head_sha") or "")
        if not wr_id or not re.fullmatch(r"[0-9a-f]{40}", snap_sha):
            continue
        matched.append(art)
    matched.sort(key=lambda a: str(a.get("created_at") or ""), reverse=True)
    return matched


def fetch_pr_reach_snapshot(
    repo_root: Path,
    pkg_names: Set[str],
    pion_id: str,
    reach_out: Path,
    repo: str,
    token: str,
    api_base: str = "https://api.github.com",
    now: Optional[dt.datetime] = None,
) -> Dict[str, object]:
    """Find, validate, and download the newest main reach snapshot within 24h."""
    if not repo or not token or not pion_id:
        return {"reach_ready": False, "reach_path": "", "reach_sha": "", "reach_reason": "missing_env"}
    cur_now = now or dt.datetime.now(dt.timezone.utc)
    prefix = f"pion-reach-linux-x64-{pion_id[:8]}-"
    try:
        candidates: List[Dict[str, object]] = []
        for page in (1, 2):
            art_doc = _gh_get_json(
                api_base,
                f"/repos/{repo}/actions/artifacts?per_page=50&page={page}",
                token,
            )
            artifacts = art_doc.get("artifacts", []) if isinstance(art_doc, dict) else []
            if not artifacts:
                break
            candidates.extend(filter_reach_artifacts(artifacts, prefix, REACH_MAX_AGE_S, cur_now))
            if candidates or len(artifacts) < 50:
                break
            oldest_ts = str(artifacts[-1].get("created_at") or "") if isinstance(artifacts[-1], dict) else ""
            if oldest_ts and (cur_now - _parse_iso_utc(oldest_ts)).total_seconds() > REACH_MAX_AGE_S:
                break
        for match in candidates:
            wr = match["workflow_run"]
            wr_id = wr["id"]
            snap_sha = str(wr["head_sha"])
            if not match.get("archive_download_url"):
                continue
            run_doc = _gh_get_json(api_base, f"/repos/{repo}/actions/runs/{wr_id}", token)
            if (
                not isinstance(run_doc, dict)
                or run_doc.get("event") != "push"
                or run_doc.get("head_branch") != "main"
                or run_doc.get("conclusion") != "success"
            ):
                continue
            if not _git_fetch_commit(repo_root, snap_sha):
                return {
                    "reach_ready": False,
                    "reach_path": "",
                    "reach_sha": "",
                    "reach_reason": "snapshot_fetch_failed",
                }
            diff_files = _git_diff_names(repo_root, snap_sha, "HEAD")
            valid, vreason = validate_snapshot_diff(diff_files, pkg_names)
            if not valid:
                return {
                    "reach_ready": False,
                    "reach_path": "",
                    "reach_sha": "",
                    "reach_reason": vreason,
                }
            zip_bytes = _gh_download_bytes(str(match["archive_download_url"]), token, MAX_ARTIFACT_ZIP_BYTES)
            _extract_reach_from_zip(zip_bytes, reach_out)
            return {
                "reach_ready": True,
                "reach_path": str(reach_out),
                "reach_sha": snap_sha,
                "reach_reason": f"artifact:{match['name']}",
            }
        return {"reach_ready": False, "reach_path": "", "reach_sha": "", "reach_reason": "no_fresh_artifact"}
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, zipfile.BadZipFile, json.JSONDecodeError) as exc:
        return {
            "reach_ready": False,
            "reach_path": "",
            "reach_sha": "",
            "reach_reason": f"api_or_download_error:{type(exc).__name__}",
        }


def write_github_outputs(path: Optional[str], values: Dict[str, object]) -> None:
    if not path:
        return
    with open(path, "a", encoding="utf-8") as fh:
        for key, val in values.items():
            if isinstance(val, bool):
                out = "true" if val else "false"
            else:
                out = str(val).replace("\n", " ").replace("\r", " ")
            fh.write(f"{key}={out}\n")


def _run_self_test() -> int:
    def assert_eq(actual, expected, msg: str) -> None:
        if actual != expected:
            raise AssertionError(f"{msg}: expected {expected!r}, got {actual!r}")

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        pkgs = {
            "link_core": "[package]\nname = \"link_core\"\n[dependencies]\ncrypto = { workspace = true }\n",
            "link_model": "[package]\nname = \"link_model\"\n[dependencies]\nlink_core = { workspace = true }\n",
            "link_keystore": "[package]\nname = \"link_keystore\"\n[dependencies]\n",
            "link_transport": "[package]\nname = \"link_transport\"\n[dependencies]\n",
            "link_agent": "[package]\nname = \"link_agent\"\n[dependencies]\nlink_core = { workspace = true }\n",
            "link_ui": "[package]\nname = \"link_ui\"\n[dependencies]\nlink_core = { workspace = true }\nlink_model = { workspace = true }\nlink_keystore = { workspace = true }\n",
            "link_runtime": "[package]\nname = \"link_runtime\"\n[dependencies]\nlink_core = { workspace = true }\nlink_ui = { workspace = true }\n",
            "link_app": "[package]\nname = \"link_app\"\n[dependencies]\nlink_core = { workspace = true }\nlink_web_runtime = { workspace = true }\n",
            "link_web_runtime": "[package]\nname = \"link_web_runtime\"\n[dependencies]\nlink_core = { workspace = true }\nlink_model = { workspace = true }\n",
            "link_web_qr": "[package]\nname = \"link_web_qr\"\n[dependencies]\nqrcode = { workspace = true }\n",
            "link_web_app": "[package]\nname = \"link_web_app\"\n[dependencies]\nlink_core = { workspace = true }\nlink_model = { workspace = true }\nlink_web_runtime = { workspace = true }\n",
        }
        for name, content in pkgs.items():
            d = root / "packages" / name
            d.mkdir(parents=True)
            (d / "pion.toml").write_text(content, encoding="utf-8")

        graph, web_closure = load_workspace_graph(root)
        assert_eq(
            web_closure,
            {"link_web_app", "link_web_qr", "link_web_runtime", "link_model", "link_core"},
            "default web closure",
        )
        assert_eq("link_ui" in graph["link_web_app"], False, "link_web_app must not depend on link_ui")
        pkg_names = set(graph.keys())

        # Dynamic dependency update expands closure automatically.
        (root / "packages" / "link_web_app" / "pion.toml").write_text(
            pkgs["link_web_app"] + "link_ui = { workspace = true }\n", encoding="utf-8"
        )
        _, expanded_closure = load_workspace_graph(root)
        assert_eq("link_ui" in expanded_closure and "link_keystore" in expanded_closure, True, "dynamic closure expansion")

        # Pure web JS/CSS/HTML/worker/cli.json/tests skip pionc test.
        for f in (
            "packages/link_web_app/site/chat.mjs",
            "packages/link_web_app/site/chat.css",
            "packages/link_web_app/site/index.html",
            "packages/link_web_app/worker/src/index.ts",
            "packages/link_web_app/tests/entry.mjs",
            "packages/link_web_app/cli.json",
            "packages/link_web_app/web/install.sh",
            "packages/link_web_app/site/screens/en-chat-dark.webp",
            "scripts/ci-cjk-fonts.sh",
        ):
            r = plan_changes([f], pkg_names, web_closure, "pull_request", 1)
            assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (True, False, False), f)

        # link_web_app/src/*.pion and root-level *.pion need both web and pion_test, allow reach on PR only.
        for wf in ("packages/link_web_app/src/events.pion", "packages/link_web_app/foo_test.pion"):
            r = plan_changes([wf], pkg_names, web_closure, "pull_request", 1)
            assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (True, True, True), f"link_web_app PR {wf}")
            r = plan_changes([wf], pkg_names, web_closure, "push", 1)
            assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (True, True, False), f"link_web_app push {wf}")
            assert_eq(file_invalidates_reach(wf, pkg_names), False, f"reach valid {wf}")

        # Non-web packages skip web and allow reach on PR.
        for pkg in ("link_ui", "link_runtime", "link_app", "link_keystore", "link_transport", "link_agent"):
            r = plan_changes([f"packages/{pkg}/src/foo.pion"], pkg_names, web_closure, "pull_request", 1)
            assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (False, True, True), f"pure {pkg}")
            rp = plan_changes([f"packages/{pkg}/src/foo.pion"], pkg_names, web_closure, "push", 1)
            assert_eq((rp["need_web"], rp["need_pion_test"], rp["allow_reach"]), (False, True, False), f"push {pkg}")

        # Shared core / web runtime packages need both and allow reach on PR.
        for pkg in ("link_core", "link_model", "link_web_runtime", "link_web_qr"):
            r = plan_changes([f"packages/{pkg}/src/foo.pion"], pkg_names, web_closure, "pull_request", 1)
            assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (True, True, True), f"shared {pkg}")

        # Mixed link_ui + web JS needs both and allows reach on PR (web JS doesn't affect pion reach).
        r = plan_changes(
            ["packages/link_ui/src/view.pion", "packages/link_web_app/site/chat.mjs"],
            pkg_names,
            web_closure,
            "pull_request",
            1,
        )
        assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (True, True, True), "mixed ui+web")

        # External native C source invalidates reach while preserving web skip for link_keystore.
        r = plan_changes(["packages/link_keystore/native/secret_linux.c"], pkg_names, web_closure, "pull_request", 1)
        assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (False, True, False), "native c source")

        # vectors/** read by 6 link_runtime .pion tests and entry.mjs -> full + no reach.
        r = plan_changes(["vectors/protocol_vectors.json"], pkg_names, web_closure, "pull_request", 1)
        assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (True, True, False), "vectors json")

        # Global config and unknown paths fail open.
        for f in (
            "pion.toml",
            "pion.lock",
            ".github/workflows/ci.yml",
            "scripts/ci-plan.py",
            "scripts/ci-main-reuse.py",
            "unexpected/file.txt",
            "packages/link_unknown/src/a.pion",
        ):
            r = plan_changes([f], pkg_names, web_closure, "pull_request", 1)
            assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (True, True, False), f"fail-open {f}")

        # Docs-only and installers.yml skip both web and pion tests.
        r = plan_changes(["README.md", "docs/note.md", ".github/workflows/installers.yml"], pkg_names, web_closure, "pull_request", 1)
        assert_eq((r["need_web"], r["need_pion_test"], r["allow_reach"]), (False, False, False), "docs+installers")

        # Empty diff, None diff, retry attempt > 1, force_full all fail open.
        assert_eq(plan_changes([], pkg_names, web_closure, "pull_request", 1)["need_web"], True, "empty diff")
        assert_eq(plan_changes(None, pkg_names, web_closure, "pull_request", 1)["need_pion_test"], True, "none diff")
        assert_eq(plan_changes(["packages/link_ui/src/a.pion"], pkg_names, web_closure, "pull_request", 2)["allow_reach"], False, "retry")
        assert_eq(plan_changes(["packages/link_ui/src/a.pion"], pkg_names, web_closure, "push", 1, force_full=True)["need_web"], True, "force_full")

        # Snapshot diff validation.
        assert_eq(validate_snapshot_diff(["packages/link_ui/src/a.pion", "packages/link_web_app/site/x.mjs"], pkg_names)[0], True, "valid snap diff")
        assert_eq(validate_snapshot_diff(["vectors/device_pair_vectors.json"], pkg_names)[0], False, "vectors invalidates snap")
        assert_eq(validate_snapshot_diff(["pion.lock"], pkg_names)[0], False, "lock invalidates snap")
        assert_eq(validate_snapshot_diff(None, pkg_names)[0], False, "none snap diff")

        # Zip extraction sanity + path traversal rejection.
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("pion-reach-out.bin", b"reach-v1-test")
        dest = root / "out" / "reach.bin"
        _extract_reach_from_zip(buf.getvalue(), dest)
        assert_eq(dest.read_bytes(), b"reach-v1-test", "zip extract")

        bad_buf = io.BytesIO()
        with zipfile.ZipFile(bad_buf, "w") as zf:
            zf.writestr("../escape.bin", b"nope")
        try:
            _extract_reach_from_zip(bad_buf.getvalue(), dest)
            raise AssertionError("expected ValueError on path traversal")
        except ValueError:
            pass

        # Repo-level artifact filtering ignores non-main, fork, expired, and stale entries,
        # and finds an older valid main artifact even after many skipped runs.
        now = dt.datetime(2026, 12, 30, 12, 0, 0, tzinfo=dt.timezone.utc)
        sha_ok = "a" * 40
        sha_bad = "b" * 40
        sample_arts = [
            {
                "name": "pion-reach-linux-x64-b50e8585-fork",
                "expired": False,
                "created_at": "2026-12-30T11:50:00Z",
                "workflow_run": {"id": 10, "head_branch": "main", "head_sha": sha_bad, "repository_id": 1, "head_repository_id": 2},
            },
            {
                "name": "pion-reach-linux-x64-b50e8585-pr",
                "expired": False,
                "created_at": "2026-12-30T11:40:00Z",
                "workflow_run": {"id": 11, "head_branch": "feat/x", "head_sha": sha_bad, "repository_id": 1, "head_repository_id": 1},
            },
            {
                "name": "pion-reach-linux-x64-b50e8585-expired",
                "expired": True,
                "created_at": "2026-12-30T11:30:00Z",
                "workflow_run": {"id": 12, "head_branch": "main", "head_sha": sha_bad, "repository_id": 1, "head_repository_id": 1},
            },
            {
                "name": "pion-reach-linux-x64-b50e8585-old",
                "expired": False,
                "created_at": "2026-12-29T10:00:00Z",
                "workflow_run": {"id": 13, "head_branch": "main", "head_sha": sha_bad, "repository_id": 1, "head_repository_id": 1},
            },
            {
                "name": "pion-reach-linux-x64-b50e8585-good",
                "expired": False,
                "created_at": "2026-12-30T02:00:00Z",
                "workflow_run": {"id": 14, "head_branch": "main", "head_sha": sha_ok, "repository_id": 1, "head_repository_id": 1},
            },
        ]
        # Add 8 unrelated newer artifacts to mimic consecutive skipped runs with other uploads.
        sample_arts = [
            {
                "name": "other-artifact",
                "expired": False,
                "created_at": f"2026-12-30T11:{i:02d}:00Z",
                "workflow_run": {"id": 20 + i, "head_branch": "main", "head_sha": sha_bad, "repository_id": 1, "head_repository_id": 1},
            }
            for i in range(8)
        ] + sample_arts
        filtered = filter_reach_artifacts(sample_arts, "pion-reach-linux-x64-b50e8585-", REACH_MAX_AGE_S, now)
        assert_eq([a["name"] for a in filtered], ["pion-reach-linux-x64-b50e8585-good"], "filter_reach_artifacts")

        # Fork/shallow failure in collect_changed_files fails open (returns None).
        subprocess.run(["git", "init", "-q", str(root / "empty_repo")], check=True)
        files, _ = collect_changed_files(root / "empty_repo", "pull_request", "")
        assert_eq(files, None, "non-merge repo fails open")

        # Real --depth=1 shallow clone of a 2-parent merge commit:
        # git rev-list --parents hides parents due to .git/shallow, while
        # collect_changed_files reads raw commit headers via git cat-file -p HEAD
        # and fetches only the base commit to compute the exact changed file list.
        origin_repo = root / "origin_repo"
        origin_repo.mkdir()
        git_env = {
            **os.environ,
            "GIT_AUTHOR_NAME": "Test",
            "GIT_AUTHOR_EMAIL": "test@example.com",
            "GIT_COMMITTER_NAME": "Test",
            "GIT_COMMITTER_EMAIL": "test@example.com",
        }

        def run_git(cwd: Path, *args: str) -> subprocess.CompletedProcess:
            return subprocess.run(["git", "-C", str(cwd), *args], check=True, capture_output=True, text=True, env=git_env)

        run_git(origin_repo, "init", "-q", "-b", "main")
        run_git(origin_repo, "config", "uploadpack.allowReachableSHA1InWant", "true")
        (origin_repo / "base.txt").write_text("base\n", encoding="utf-8")
        run_git(origin_repo, "add", "base.txt")
        run_git(origin_repo, "commit", "-q", "-m", "base")
        base_sha = run_git(origin_repo, "rev-parse", "HEAD").stdout.strip()

        run_git(origin_repo, "checkout", "-q", "-b", "feat")
        changed_rel = "packages/link_ui/src/changed.pion"
        changed_path = origin_repo / changed_rel
        changed_path.parent.mkdir(parents=True, exist_ok=True)
        changed_path.write_text("fn ok() -> Bool { true }\n", encoding="utf-8")
        run_git(origin_repo, "add", changed_rel)
        run_git(origin_repo, "commit", "-q", "-m", "feat change")

        run_git(origin_repo, "checkout", "-q", "main")
        # Include a decoy "parent ..." line in the commit body to verify header-only parsing.
        decoy_body = f"merge feat\n\nparent {'c' * 40}\n"
        run_git(origin_repo, "merge", "-q", "--no-ff", "feat", "-m", decoy_body)

        shallow_clone = root / "shallow_merge"
        subprocess.run(
            ["git", "clone", "-q", "--no-local", "--depth=1", origin_repo.as_uri(), str(shallow_clone)],
            check=True,
            capture_output=True,
            text=True,
            env=git_env,
        )
        # Confirm shallow graft really hides parents from git rev-list --parents.
        rev_list_fields = run_git(shallow_clone, "rev-list", "--parents", "-n", "1", "HEAD").stdout.strip().split()
        assert_eq(len(rev_list_fields), 1, "shallow clone hides parents from rev-list")

        files, source = collect_changed_files(shallow_clone, "pull_request", "")
        assert_eq(files, [changed_rel], "shallow 2-parent merge diff files")
        assert_eq(source, f"pr_base:{base_sha[:12]}", "shallow 2-parent merge diff source")

    print("ci-plan.py --self-test: OK")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Plan CI steps for monoid-link-client.")
    parser.add_argument("--self-test", action="store_true", help="Run built-in unit tests.")
    parser.add_argument("--repo-root", default=".", help="Repository root path.")
    parser.add_argument("--event", default="", help="GitHub event name (pull_request or push).")
    parser.add_argument("--ref", default="", help="GitHub ref.")
    parser.add_argument("--run-attempt", type=int, default=1, help="GitHub run attempt number.")
    parser.add_argument("--before", default="", help="Previous commit SHA for push events.")
    parser.add_argument("--pion-id", default="", help="Pinned pionc commit SHA.")
    parser.add_argument("--reach-out", default="", help="Destination path for downloaded reach snapshot.")
    parser.add_argument("--force-full", action="store_true", help="Force full web and pion tests.")
    parser.add_argument("--github-output", default="", help="Append key=value outputs to this file.")
    parser.add_argument("--json", action="store_true", help="Print plan as JSON.")
    args = parser.parse_args(argv)

    if args.self_test:
        return _run_self_test()

    repo_root = Path(args.repo_root).resolve()
    pion_id_short = args.pion_id[:8] if args.pion_id else ""
    head_sha = _head_sha(repo_root)
    artifact_name = (
        f"pion-reach-linux-x64-{pion_id_short}-{head_sha[:12]}"
        if pion_id_short and head_sha
        else ""
    )

    try:
        graph, web_closure = load_workspace_graph(repo_root)
        pkg_names = set(graph.keys())
        if args.force_full:
            result = _fail_open("force_full")
            diff_source = "force_full"
        elif args.run_attempt > 1:
            result = _fail_open(f"run_attempt={args.run_attempt}")
            diff_source = "retry"
        else:
            changed, diff_source = collect_changed_files(repo_root, args.event, args.before)
            result = plan_changes(changed, pkg_names, web_closure, args.event, args.run_attempt)
    except Exception as exc:
        pkg_names = set()
        result = _fail_open(f"plan_error:{type(exc).__name__}")
        diff_source = "error"

    reach_info: Dict[str, object] = {
        "reach_ready": False,
        "reach_path": "",
        "reach_sha": "",
        "reach_reason": "not_requested",
    }
    if result["allow_reach"] and args.reach_out and args.pion_id and pkg_names:
        token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
        repo = os.environ.get("GITHUB_REPOSITORY") or ""
        reach_info = fetch_pr_reach_snapshot(
            repo_root=repo_root,
            pkg_names=pkg_names,
            pion_id=args.pion_id,
            reach_out=Path(args.reach_out),
            repo=repo,
            token=token,
        )

    out: Dict[str, object] = {
        "need_web": result["need_web"],
        "need_pion_test": result["need_pion_test"],
        "allow_reach": result["allow_reach"],
        "reach_ready": reach_info["reach_ready"],
        "reach_path": reach_info["reach_path"],
        "reach_sha": reach_info["reach_sha"],
        "reach_reason": reach_info["reach_reason"],
        "diff_source": diff_source,
        "reason": result["reason"],
        "artifact_name": artifact_name,
    }
    write_github_outputs(args.github_output, out)
    if args.json:
        print(json.dumps(out, sort_keys=True))
    else:
        print(
            "ci-plan: "
            f"need_web={out['need_web']} need_pion_test={out['need_pion_test']} "
            f"allow_reach={out['allow_reach']} reach_ready={out['reach_ready']} "
            f"diff={out['diff_source']} reason={out['reason']} reach={out['reach_reason']}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())

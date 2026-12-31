#!/usr/bin/env python3
"""Check whether a push to main can reuse an exact matching pull-request run.

Subcommands:
  ci          Outputs mode=skip|cache_warm_only|full for ci.yml.
  installers  Outputs skip=true|false for installers.yml.

Safety guarantees:
  - Only runs on push to refs/heads/main with run_attempt == 1.
  - Matches only completed event=pull_request runs with conclusion=success
    (never matches another push run, preventing transitive reuse).
  - For ci.yml: requires exact HEAD^{tree} match, verify job success, fresh
    6h CAS bucket (exact pion-id + locks_hash), exact cjk-fonts hashFiles key,
    and a fresh <=18h reach snapshot artifact for mode=skip.
  - If PR tree matches and reach is fresh but the 6h CAS bucket is missing,
    returns mode=cache_warm_only ONLY when a recent (<24h, <150 MiB) working-set
    CAS cache for the same pion-id and locks_hash exists.
  - For installers.yml: requires exact HEAD^{tree} OR exact installer input
    blob SHAs (.github/workflows/installers.yml, cli.json, install.test.mjs,
    web/install.*), plus all three matrix OS jobs completed with success.
  - Fails open (mode=full / skip=false) on any API, git, or parsing error.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

HTTP_TIMEOUT_S = 10
PR_CI_MAX_AGE_S = 24 * 3600
PR_INSTALLERS_MAX_AGE_S = 6 * 3600
REACH_FRESH_MAX_AGE_S = 18 * 3600
CAS_WORKING_SET_MAX_AGE_S = 24 * 3600
CAS_WORKING_SET_MAX_BYTES = 150 * 1024 * 1024
DEFAULT_REFRESH_HOURS = 6
DEFAULT_CACHE_PREFIX = "monoid-link-client"
INSTALLER_REQUIRED_OS = ("ubuntu-latest", "macos-latest", "windows-latest")
INSTALLER_FIXED_PATHS = (
    ".github/workflows/installers.yml",
    "packages/link_web_app/cli.json",
    "packages/link_web_app/install.test.mjs",
)


def _parse_iso_utc(value: str) -> dt.datetime:
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def compute_locks_hash(repo_root: Path) -> str:
    """Match setup-pion's locks_hash over sorted **/pion.lock files."""
    locks: List[Tuple[str, Path]] = []
    for p in repo_root.rglob("pion.lock"):
        if ".git" in p.parts or not p.is_file():
            continue
        rel = p.relative_to(repo_root).as_posix()
        locks.append((rel, p))
    if not locks:
        return "none"
    locks.sort(key=lambda item: item[0])
    h = hashlib.sha256()
    for rel, path in locks:
        h.update(rel.encode("utf-8") + b"\0")
        h.update(path.read_bytes())
        h.update(b"\0")
    return h.hexdigest()[:16]


def compute_cjk_fonts_key(repo_root: Path) -> str:
    """Match GitHub Actions hashFiles('scripts/ci-cjk-fonts.sh')."""
    script = repo_root / "scripts" / "ci-cjk-fonts.sh"
    digest = hashlib.sha256(script.read_bytes()).digest()
    return f"cjk-fonts-{hashlib.sha256(digest).hexdigest()}"


def current_utc_bucket(now: dt.datetime, refresh_hours: int = DEFAULT_REFRESH_HOURS) -> str:
    utc = now.astimezone(dt.timezone.utc)
    day = utc.strftime("%Y-%m-%d")
    bucket_h = (utc.hour // refresh_hours) * refresh_hours
    return f"{day}-h{bucket_h:02d}"


def check_cache_freshness(
    caches: Sequence[Dict[str, object]],
    prefix: str,
    pion_id: str,
    locks_hash: str,
    cjk_key: str,
    now: dt.datetime,
    refresh_hours: int = DEFAULT_REFRESH_HOURS,
) -> Dict[str, bool]:
    """Evaluate 6h CAS freshness, recent working-set availability, and cjk-fonts hit."""
    cas_prefix = f"{prefix}-cas-verify-linux-x64-{pion_id}-"
    bucket = current_utc_bucket(now, refresh_hours)
    exact_suffix = f"-{locks_hash}-{bucket}"
    lock_token = f"-{locks_hash}-"
    cas_bucket_fresh = False
    cas_working_set_recent = False
    cjk_fresh = False

    for entry in caches:
        if not isinstance(entry, dict):
            continue
        key = str(entry.get("key") or "")
        if key == cjk_key:
            cjk_fresh = True
            continue
        if not key.startswith(cas_prefix):
            continue
        if key.endswith(exact_suffix):
            cas_bucket_fresh = True
        if lock_token in key:
            created = str(entry.get("created_at") or "")
            size_b = int(entry.get("size_in_bytes") or 0)
            if created and 0 < size_b < CAS_WORKING_SET_MAX_BYTES:
                age_s = (now - _parse_iso_utc(created)).total_seconds()
                if age_s <= CAS_WORKING_SET_MAX_AGE_S:
                    cas_working_set_recent = True

    return {
        "cas_bucket_fresh": cas_bucket_fresh,
        "cas_working_set_recent": cas_working_set_recent,
        "cjk_fresh": cjk_fresh,
    }


def _git(repo_root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", "-C", str(repo_root), *args],
        capture_output=True,
        text=True,
    )


def local_head_tree(repo_root: Path) -> str:
    res = _git(repo_root, "rev-parse", "HEAD^{tree}")
    if res.returncode != 0:
        raise ValueError("cannot resolve HEAD^{tree}")
    return res.stdout.strip()


def local_installer_blobs(repo_root: Path) -> Dict[str, str]:
    """Return {repo_rel_path: blob_sha} for all installer test inputs at HEAD."""
    blobs: Dict[str, str] = {}
    res = _git(
        repo_root,
        "ls-tree",
        "-r",
        "HEAD",
        "--",
        *INSTALLER_FIXED_PATHS,
        "packages/link_web_app/web/",
    )
    if res.returncode != 0:
        raise ValueError("git ls-tree failed for installer inputs")
    for line in res.stdout.splitlines():
        if not line.strip():
            continue
        meta, path = line.split("\t", 1)
        parts = meta.split()
        if len(parts) != 3 or parts[1] != "blob":
            continue
        if path in INSTALLER_FIXED_PATHS or re.fullmatch(r"packages/link_web_app/web/install\.[^/]+", path):
            blobs[path] = parts[2]
    for required in INSTALLER_FIXED_PATHS:
        if required not in blobs:
            raise ValueError(f"missing installer input at HEAD: {required}")
    if not any(p.startswith("packages/link_web_app/web/install.") for p in blobs):
        raise ValueError("no packages/link_web_app/web/install.* found at HEAD")
    return blobs


def decide_ci_mode(
    has_matching_pr: bool,
    cas_bucket_fresh: bool,
    cas_working_set_recent: bool,
    cjk_fresh: bool,
    reach_fresh: bool,
) -> Tuple[str, str]:
    """Return (mode, reason) for ci.yml push:main."""
    if not has_matching_pr:
        return "full", "no_same_tree_pr"
    if not reach_fresh:
        return "full", "reach_stale"
    if cas_bucket_fresh and cjk_fresh:
        return "skip", "exact_pr_cache_reach_fresh"
    if (not cas_bucket_fresh) and cas_working_set_recent and cjk_fresh:
        return "cache_warm_only", "exact_pr_cas_bucket_stale"
    if not cjk_fresh:
        return "full", "cjk_cache_missing"
    return "full", "cas_working_set_missing"


def verify_job_succeeded(jobs: Sequence[Dict[str, object]], job_name: str = "verify") -> bool:
    found = False
    for job in jobs:
        if not isinstance(job, dict):
            continue
        if job.get("name") == job_name:
            if job.get("status") != "completed" or job.get("conclusion") != "success":
                return False
            found = True
    return found


def installer_matrix_succeeded(
    jobs: Sequence[Dict[str, object]],
    required_os: Sequence[str] = INSTALLER_REQUIRED_OS,
) -> bool:
    seen: Dict[str, bool] = {os_name: False for os_name in required_os}
    for job in jobs:
        if not isinstance(job, dict):
            continue
        name = str(job.get("name") or "")
        if name == "check-reuse":
            continue
        matched_os = None
        for os_name in required_os:
            if name == os_name or f"({os_name})" in name:
                matched_os = os_name
                break
        if matched_os is None:
            continue
        if job.get("status") != "completed" or job.get("conclusion") != "success":
            return False
        seen[matched_os] = True
    return all(seen.values())


def installer_blobs_match(head_blobs: Dict[str, str], pr_blobs: Optional[Dict[str, str]]) -> bool:
    if not pr_blobs or not head_blobs:
        return False
    return head_blobs == pr_blobs


def _strip_yaml_scalar(raw: str) -> str:
    s = raw.lstrip()
    if not s:
        return ""
    if s[0] in ("'", '"'):
        quote = s[0]
        chars: List[str] = []
        i = 1
        while i < len(s):
            ch = s[i]
            if quote == "'" and ch == "'" and i + 1 < len(s) and s[i + 1] == "'":
                chars.append("'")
                i += 2
                continue
            if quote == '"' and ch == "\\" and i + 1 < len(s):
                chars.append(s[i + 1])
                i += 2
                continue
            if ch == quote:
                rest = s[i + 1 :].lstrip()
                if rest and not rest.startswith("#"):
                    raise AssertionError(f"unexpected trailing content in YAML scalar: {raw!r}")
                return "".join(chars)
            chars.append(ch)
            i += 1
        raise AssertionError(f"unterminated YAML quoted scalar: {raw!r}")
    # Unquoted scalar: strip inline comment preceded by whitespace (or leading '#').
    if s.startswith("#"):
        return ""
    return re.split(r"\s+#", s, maxsplit=1)[0].rstrip()


def _parse_step_block(item_lines: Sequence[Tuple[int, str]]) -> Dict[str, object]:
    normalized: List[Tuple[int, str]] = []
    for idx, (indent, text) in enumerate(item_lines):
        if idx == 0:
            m = re.match(r"^(-\s+)(.*)$", text)
            if not m:
                continue
            rest = m.group(2)
            if rest.strip():
                normalized.append((indent + len(m.group(1)), rest))
        else:
            normalized.append((indent, text))

    step: Dict[str, object] = {"name": "", "uses": "", "run": "", "with": {}}
    key_indent: Optional[int] = None
    i = 0
    n = len(normalized)
    while i < n:
        indent, text = normalized[i]
        if not text or text.startswith("#"):
            i += 1
            continue
        if key_indent is None:
            key_indent = indent
        if indent != key_indent:
            i += 1
            continue
        m = re.match(r"^([A-Za-z0-9_-]+):(?:\s*(.*))?$", text)
        if not m:
            i += 1
            continue
        key, raw_val = m.group(1), m.group(2) or ""
        i += 1
        if key == "with":
            with_map: Dict[str, str] = {}
            with_indent: Optional[int] = None
            while i < n:
                sub_indent, sub_text = normalized[i]
                if not sub_text or sub_text.startswith("#"):
                    i += 1
                    continue
                if sub_indent <= key_indent:
                    break
                if with_indent is None:
                    with_indent = sub_indent
                if sub_indent == with_indent:
                    sm = re.match(r"^([A-Za-z0-9_-]+):(?:\s*(.*))?$", sub_text)
                    if sm:
                        with_map[sm.group(1)] = _strip_yaml_scalar(sm.group(2) or "")
                i += 1
            step["with"] = with_map
        elif key == "run":
            raw_stripped = raw_val.strip()
            block_header = re.match(r"^[|>][-+]?[0-9]*(?:\s+#.*)?$", raw_stripped)
            if block_header:
                buf: List[str] = []
                while i < n:
                    sub_indent, sub_text = normalized[i]
                    if not sub_text:
                        buf.append("")
                        i += 1
                        continue
                    if sub_indent <= key_indent:
                        break
                    buf.append(sub_text)
                    i += 1
                step["run"] = "\n".join(buf)
            else:
                step["run"] = _strip_yaml_scalar(raw_val)
        elif key in ("name", "uses"):
            step[key] = _strip_yaml_scalar(raw_val)
        else:
            # Skip nested lines belonging to other step keys (e.g., env:).
            while i < n:
                sub_indent, sub_text = normalized[i]
                if not sub_text or sub_text.startswith("#"):
                    i += 1
                    continue
                if sub_indent <= key_indent:
                    break
                i += 1
    return step


def _parse_workflow_steps(ci_yml_text: str) -> List[Dict[str, object]]:
    lines = ci_yml_text.splitlines()
    steps: List[Dict[str, object]] = []
    i = 0
    n = len(lines)
    while i < n:
        m_steps = re.match(r"^(\s*)steps:\s*(?:#.*)?$", lines[i])
        if not m_steps:
            i += 1
            continue
        steps_indent = len(m_steps.group(1))
        i += 1
        item_indent: Optional[int] = None
        raw_items: List[List[Tuple[int, str]]] = []
        cur_item: Optional[List[Tuple[int, str]]] = None
        while i < n:
            line = lines[i]
            stripped = line.lstrip(" ")
            if not stripped or stripped.startswith("#"):
                if cur_item is not None:
                    cur_item.append((len(line) - len(stripped), stripped))
                i += 1
                continue
            indent = len(line) - len(stripped)
            if indent <= steps_indent:
                break
            if item_indent is None and re.match(r"^-\s+", stripped):
                item_indent = indent
            if item_indent is not None and indent == item_indent and re.match(r"^-\s+", stripped):
                if cur_item is not None:
                    raw_items.append(cur_item)
                cur_item = [(indent, stripped)]
            elif cur_item is not None:
                cur_item.append((indent, stripped))
            i += 1
        if cur_item is not None:
            raw_items.append(cur_item)
        for item_lines in raw_items:
            steps.append(_parse_step_block(item_lines))
    return steps


def _parse_cli_cache_flags(run_text: str, step_name: str) -> Dict[str, str]:
    joined = re.sub(r"\\\r?\n", " ", run_text)
    tokens = shlex.split(joined, comments=True)
    values: Dict[str, str] = {}
    keys = ("pion-id", "prefix", "refresh-hours")
    idx = 0
    while idx < len(tokens):
        tok = tokens[idx]
        matched = False
        for key in keys:
            flag = f"--{key}"
            if tok == flag:
                if idx + 1 >= len(tokens) or tokens[idx + 1].startswith("--"):
                    raise AssertionError(f"step {step_name!r} is missing value for {flag}")
                values[key] = tokens[idx + 1]
                idx += 2
                matched = True
                break
            if tok.startswith(flag + "="):
                values[key] = tok.split("=", 1)[1]
                idx += 1
                matched = True
                break
        if not matched:
            idx += 1
    for key in keys:
        if not values.get(key):
            raise AssertionError(f"step {step_name!r} is missing --{key}")
    return values


def validate_ci_workflow_cache_alignment(ci_yml_text: str) -> None:
    """Assert Check main reuse and all setup-pion cache steps share identical cache keys."""
    steps = _parse_workflow_steps(ci_yml_text)
    targets = (
        ("Check main reuse", "cli"),
        ("Restore Pion cache", "action"),
        ("Save Pion cache", "action"),
        ("Save warmed Pion cache", "action"),
    )
    resolved: List[Tuple[str, Dict[str, str]]] = []
    for label, kind in targets:
        matches = [
            s for s in steps
            if str(s.get("name") or "") == label
            or str(s.get("name") or "").startswith(f"{label} (")
        ]
        if len(matches) != 1:
            raise AssertionError(f"expected exactly 1 step matching {label!r}, found {len(matches)}")
        step = matches[0]
        step_name = str(step.get("name") or label)
        if kind == "cli":
            run_text = str(step.get("run") or "")
            if not run_text:
                raise AssertionError(f"step {step_name!r} is missing run command")
            vals = _parse_cli_cache_flags(run_text, step_name)
        else:
            uses = str(step.get("uses") or "")
            if "/setup-pion@" not in uses:
                raise AssertionError(f"step {step_name!r} must use setup-pion action, got {uses!r}")
            with_map = step.get("with")
            if not isinstance(with_map, dict):
                raise AssertionError(f"step {step_name!r} is missing with block")
            vals = {}
            for key in ("pion-id", "prefix", "refresh-hours"):
                raw = str(with_map.get(key) or "").strip()
                if not raw:
                    raise AssertionError(f"step {step_name!r} is missing {key}")
                vals[key] = raw

        rh = vals["refresh-hours"]
        if not re.fullmatch(r"[0-9]+", rh):
            raise AssertionError(f"step {step_name!r} has invalid refresh-hours {rh!r} (must be an integer divisor of 24)")
        hours = int(rh)
        if hours < 1 or hours > 24 or 24 % hours != 0:
            raise AssertionError(f"step {step_name!r} has invalid refresh-hours {rh!r} (must divide 24)")
        resolved.append((step_name, vals))

    base_name, base_vals = resolved[0]
    for step_name, vals in resolved[1:]:
        for key in ("pion-id", "prefix", "refresh-hours"):
            if vals[key] != base_vals[key]:
                raise AssertionError(
                    f"step {step_name!r} {key} mismatch: expected {base_vals[key]!r} "
                    f"(from {base_name!r}), got {vals[key]!r}"
                )


def _gh_request(api_base: str, path: str, token: str, payload: Optional[Dict[str, object]] = None) -> Dict[str, object]:
    url = f"{api_base.rstrip('/')}/{path.lstrip('/')}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method="POST" if data is not None else "GET",
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "monoid-link-client-ci-main-reuse",
        },
    )
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_S) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _fetch_commit_trees_graphql(
    api_base: str,
    repo: str,
    token: str,
    shas: Sequence[str],
    include_installer_blobs: bool = False,
) -> Dict[str, Tuple[str, Dict[str, str]]]:
    """Batch-fetch commit tree SHA (and optional installer blob SHAs) via GraphQL."""
    owner, name = repo.split("/", 1)
    out: Dict[str, Tuple[str, Dict[str, str]]] = {}
    unique = [s for s in dict.fromkeys(shas) if re.fullmatch(r"[0-9a-f]{40}", s)]
    for i in range(0, len(unique), 40):
        chunk = unique[i : i + 40]
        parts = []
        for idx, sha in enumerate(chunk):
            extra = ""
            if include_installer_blobs:
                extra = (
                    ' f0: file(path: ".github/workflows/installers.yml") { oid }'
                    ' f1: file(path: "packages/link_web_app/cli.json") { oid }'
                    ' f2: file(path: "packages/link_web_app/install.test.mjs") { oid }'
                    ' web: file(path: "packages/link_web_app/web") { object { ... on Tree { entries { name oid } } } }'
                )
            parts.append(f'c{idx}: object(oid: "{sha}") {{ ... on Commit {{ tree {{ oid }}{extra} }} }}')
        query = f'query {{ repository(owner: "{owner}", name: "{name}") {{ {" ".join(parts)} }} }}'
        resp = _gh_request(api_base, "/graphql", token, {"query": query})
        repo_node = resp.get("data", {}).get("repository", {}) if isinstance(resp, dict) else {}
        for idx, sha in enumerate(chunk):
            node = repo_node.get(f"c{idx}") if isinstance(repo_node, dict) else None
            if not isinstance(node, dict) or not isinstance(node.get("tree"), dict):
                continue
            tree_oid = str(node["tree"].get("oid") or "")
            blobs: Dict[str, str] = {}
            if include_installer_blobs:
                for alias, fpath in zip(("f0", "f1", "f2"), INSTALLER_FIXED_PATHS):
                    fobj = node.get(alias)
                    if isinstance(fobj, dict) and fobj.get("oid"):
                        blobs[fpath] = str(fobj["oid"])
                web_node = node.get("web")
                entries = (
                    web_node.get("object", {}).get("entries", [])
                    if isinstance(web_node, dict) and isinstance(web_node.get("object"), dict)
                    else []
                )
                for ent in entries:
                    if isinstance(ent, dict):
                        ename = str(ent.get("name") or "")
                        eoid = str(ent.get("oid") or "")
                        if ename.startswith("install.") and eoid:
                            blobs[f"packages/link_web_app/web/{ename}"] = eoid
            if tree_oid:
                out[sha] = (tree_oid, blobs)
    return out


def is_same_repo_pr_run(run: Dict[str, object], repo: str) -> bool:
    """Return True iff run is a successful same-repository pull_request run."""
    if not isinstance(run, dict):
        return False
    if run.get("event") != "pull_request" or run.get("conclusion") != "success":
        return False
    head_repo = run.get("head_repository")
    if not isinstance(head_repo, dict):
        return False
    return str(head_repo.get("full_name") or "").lower() == repo.lower()


def _list_recent_pr_runs(
    api_base: str,
    repo: str,
    token: str,
    workflow: str,
    max_age_s: int,
    now: dt.datetime,
    max_pages: int = 3,
) -> List[Dict[str, object]]:
    out: List[Dict[str, object]] = []
    for page in range(1, max_pages + 1):
        doc = _gh_request(
            api_base,
            f"/repos/{repo}/actions/workflows/{workflow}/runs?event=pull_request&status=completed&per_page=50&page={page}",
            token,
        )
        runs = doc.get("workflow_runs", []) if isinstance(doc, dict) else []
        if not runs:
            break
        oldest_too_old = False
        for run in runs:
            if not isinstance(run, dict):
                continue
            created = str(run.get("created_at") or "")
            if not created:
                continue
            age_s = (now - _parse_iso_utc(created)).total_seconds()
            if age_s > max_age_s:
                oldest_too_old = True
                continue
            if is_same_repo_pr_run(run, repo):
                out.append(run)
        if oldest_too_old or len(runs) < 50:
            break
    return out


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
        if not wr.get("id"):
            continue
        matched.append(art)
    matched.sort(key=lambda a: str(a.get("created_at") or ""), reverse=True)
    return matched


def _check_reach_fresh_18h(
    api_base: str,
    repo: str,
    token: str,
    pion_id: str,
    now: dt.datetime,
) -> bool:
    prefix = f"pion-reach-linux-x64-{pion_id[:8]}-"
    candidates: List[Dict[str, object]] = []
    for page in (1, 2):
        art_doc = _gh_request(
            api_base,
            f"/repos/{repo}/actions/artifacts?per_page=50&page={page}",
            token,
        )
        artifacts = art_doc.get("artifacts", []) if isinstance(art_doc, dict) else []
        if not artifacts:
            break
        candidates.extend(filter_reach_artifacts(artifacts, prefix, REACH_FRESH_MAX_AGE_S, now))
        if candidates or len(artifacts) < 50:
            break
        oldest_ts = str(artifacts[-1].get("created_at") or "") if isinstance(artifacts[-1], dict) else ""
        if oldest_ts and (now - _parse_iso_utc(oldest_ts)).total_seconds() > REACH_FRESH_MAX_AGE_S:
            break
    for art in candidates:
        wr_id = art["workflow_run"]["id"]
        run_doc = _gh_request(api_base, f"/repos/{repo}/actions/runs/{wr_id}", token)
        if (
            isinstance(run_doc, dict)
            and run_doc.get("event") == "push"
            and run_doc.get("head_branch") == "main"
            and run_doc.get("conclusion") == "success"
        ):
            return True
    return False


def _run_ci_check(args: argparse.Namespace) -> Dict[str, object]:
    if args.event != "push" or args.ref != "refs/heads/main" or args.run_attempt != 1:
        return {
            "mode": "full",
            "cas_bucket_fresh": False,
            "cas_working_set_recent": False,
            "cjk_fresh": False,
            "reach_fresh": False,
            "matched_run_id": "",
            "reason": "not_main_push_attempt_1",
        }
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    repo = os.environ.get("GITHUB_REPOSITORY") or ""
    if not token or not repo or not args.pion_id:
        return {
            "mode": "full",
            "cas_bucket_fresh": False,
            "cas_working_set_recent": False,
            "cjk_fresh": False,
            "reach_fresh": False,
            "matched_run_id": "",
            "reason": "missing_env",
        }
    repo_root = Path(args.repo_root).resolve()
    now = dt.datetime.now(dt.timezone.utc)
    head_tree = local_head_tree(repo_root)
    locks_h = compute_locks_hash(repo_root)
    cjk_key = compute_cjk_fonts_key(repo_root)

    cas_prefix = f"{args.prefix}-cas-verify-linux-x64-{args.pion_id}-"
    cas_doc = _gh_request(
        args.api_base,
        f"/repos/{repo}/actions/caches?per_page=30&key={urllib.parse.quote(cas_prefix, safe='')}",
        token,
    )
    cjk_doc = _gh_request(
        args.api_base,
        f"/repos/{repo}/actions/caches?per_page=5&key={urllib.parse.quote(cjk_key, safe='')}",
        token,
    )
    caches = list(cas_doc.get("actions_caches", [])) + list(cjk_doc.get("actions_caches", []))
    cache_state = check_cache_freshness(
        caches=caches,
        prefix=args.prefix,
        pion_id=args.pion_id,
        locks_hash=locks_h,
        cjk_key=cjk_key,
        now=now,
        refresh_hours=args.refresh_hours,
    )

    pr_runs = _list_recent_pr_runs(args.api_base, repo, token, "ci.yml", PR_CI_MAX_AGE_S, now)
    matched_run_id = ""
    if pr_runs:
        shas = [str(r.get("head_sha") or "") for r in pr_runs]
        trees = _fetch_commit_trees_graphql(args.api_base, repo, token, shas, include_installer_blobs=False)
        for run in pr_runs:
            sha = str(run.get("head_sha") or "")
            entry = trees.get(sha)
            if not entry or entry[0] != head_tree:
                continue
            run_id = run.get("id")
            if not run_id:
                continue
            jobs_doc = _gh_request(args.api_base, f"/repos/{repo}/actions/runs/{run_id}/jobs?per_page=20", token)
            jobs = jobs_doc.get("jobs", []) if isinstance(jobs_doc, dict) else []
            if verify_job_succeeded(jobs, "verify"):
                matched_run_id = str(run_id)
                break

    reach_fresh = _check_reach_fresh_18h(args.api_base, repo, token, args.pion_id, now)

    mode, reason = decide_ci_mode(
        has_matching_pr=bool(matched_run_id),
        cas_bucket_fresh=cache_state["cas_bucket_fresh"],
        cas_working_set_recent=cache_state["cas_working_set_recent"],
        cjk_fresh=cache_state["cjk_fresh"],
        reach_fresh=reach_fresh,
    )
    return {
        "mode": mode,
        "cas_bucket_fresh": cache_state["cas_bucket_fresh"],
        "cas_working_set_recent": cache_state["cas_working_set_recent"],
        "cjk_fresh": cache_state["cjk_fresh"],
        "reach_fresh": reach_fresh,
        "matched_run_id": matched_run_id,
        "reason": reason,
    }


def _run_installers_check(args: argparse.Namespace) -> Dict[str, object]:
    if args.run_attempt != 1:
        return {"skip": False, "matched_run_id": "", "reason": f"run_attempt={args.run_attempt}"}
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    repo = os.environ.get("GITHUB_REPOSITORY") or ""
    if not token or not repo:
        return {"skip": False, "matched_run_id": "", "reason": "missing_env"}
    repo_root = Path(args.repo_root).resolve()
    now = dt.datetime.now(dt.timezone.utc)
    head_tree = local_head_tree(repo_root)
    head_blobs = local_installer_blobs(repo_root)

    pr_runs = _list_recent_pr_runs(args.api_base, repo, token, "installers.yml", PR_INSTALLERS_MAX_AGE_S, now, max_pages=2)
    if not pr_runs:
        return {"skip": False, "matched_run_id": "", "reason": "no_recent_pr_runs"}
    shas = [str(r.get("head_sha") or "") for r in pr_runs]
    meta = _fetch_commit_trees_graphql(args.api_base, repo, token, shas, include_installer_blobs=True)
    for run in pr_runs:
        sha = str(run.get("head_sha") or "")
        entry = meta.get(sha)
        if not entry:
            continue
        pr_tree, pr_blobs = entry
        if pr_tree != head_tree and not installer_blobs_match(head_blobs, pr_blobs):
            continue
        run_id = run.get("id")
        if not run_id:
            continue
        jobs_doc = _gh_request(args.api_base, f"/repos/{repo}/actions/runs/{run_id}/jobs?per_page=20", token)
        jobs = jobs_doc.get("jobs", []) if isinstance(jobs_doc, dict) else []
        if installer_matrix_succeeded(jobs):
            match_kind = "same_tree" if pr_tree == head_tree else "same_blobs"
            return {"skip": True, "matched_run_id": str(run_id), "reason": match_kind}
    return {"skip": False, "matched_run_id": "", "reason": "no_matching_3os_pr"}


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

    now = dt.datetime(2026, 12, 30, 8, 15, 0, tzinfo=dt.timezone.utc)
    pion_id = "b50e85852ecb57100de0e6ab2409bd8c8ebbb797"
    locks_h = "f33eda1f245c8c90"
    cjk_key = "cjk-fonts-805c610b9f3e8612f167cb93e51c76345fa9884de9497e8e656c19dba03e59f0"
    assert_eq(current_utc_bucket(now, 6), "2026-12-30-h06", "6h bucket")

    # Fresh 6h bucket + cjk-fonts -> skip when PR and reach match.
    fresh_caches = [
        {
            "key": f"monoid-link-client-cas-verify-linux-x64-{pion_id}-31cb46fd7f8add38-{locks_h}-2026-12-30-h06",
            "created_at": "2026-12-30T06:20:00Z",
            "size_in_bytes": 55 * 1024 * 1024,
        },
        {"key": cjk_key, "created_at": "2026-12-28T16:27:17Z", "size_in_bytes": 58 * 1024 * 1024},
    ]
    st = check_cache_freshness(fresh_caches, DEFAULT_CACHE_PREFIX, pion_id, locks_h, cjk_key, now)
    assert_eq((st["cas_bucket_fresh"], st["cas_working_set_recent"], st["cjk_fresh"]), (True, True, True), "fresh caches")
    assert_eq(decide_ci_mode(True, True, True, True, True)[0], "skip", "exact match + fresh -> skip")

    # Stale 6h bucket with recent 55MB working-set -> cache_warm_only.
    stale_ws_caches = [
        {
            "key": f"monoid-link-client-cas-verify-linux-x64-{pion_id}-31cb46fd7f8add38-{locks_h}-2026-12-30-h00",
            "created_at": "2026-12-30T00:36:08Z",
            "size_in_bytes": 55 * 1024 * 1024,
        },
        {"key": cjk_key, "created_at": "2026-12-28T16:27:17Z", "size_in_bytes": 58 * 1024 * 1024},
    ]
    st = check_cache_freshness(stale_ws_caches, DEFAULT_CACHE_PREFIX, pion_id, locks_h, cjk_key, now)
    assert_eq((st["cas_bucket_fresh"], st["cas_working_set_recent"], st["cjk_fresh"]), (False, True, True), "stale bucket ws")
    assert_eq(decide_ci_mode(True, False, True, True, True)[0], "cache_warm_only", "stale bucket -> cache_warm_only")

    # Oversized 477MB legacy cache must NOT trigger cache_warm_only -> full.
    oversized_caches = [
        {
            "key": f"monoid-link-client-cas-verify-linux-x64-{pion_id}-31cb46fd7f8add38-{locks_h}-2026-12-30-h00",
            "created_at": "2026-12-30T00:36:08Z",
            "size_in_bytes": 477 * 1024 * 1024,
        },
        {"key": cjk_key, "created_at": "2026-12-28T16:27:17Z", "size_in_bytes": 58 * 1024 * 1024},
    ]
    st = check_cache_freshness(oversized_caches, DEFAULT_CACHE_PREFIX, pion_id, locks_h, cjk_key, now)
    assert_eq(st["cas_working_set_recent"], False, "oversized cache excluded")
    assert_eq(decide_ci_mode(True, False, False, True, True)[0], "full", "no working set -> full")

    # Wrong locks_hash must NOT match.
    st = check_cache_freshness(fresh_caches, DEFAULT_CACHE_PREFIX, pion_id, "0000000000000000", cjk_key, now)
    assert_eq((st["cas_bucket_fresh"], st["cas_working_set_recent"]), (False, False), "wrong locks_hash")

    # Stale reach (>18h) -> full; missing cjk cache -> full; no matching PR -> full.
    assert_eq(decide_ci_mode(True, True, True, True, False)[0], "full", "stale reach -> full")
    assert_eq(decide_ci_mode(True, True, True, False, True)[0], "full", "missing cjk -> full")
    assert_eq(decide_ci_mode(False, True, True, True, True)[0], "full", "no PR match -> full")

    # verify job check.
    assert_eq(verify_job_succeeded([{"name": "verify", "status": "completed", "conclusion": "success"}]), True, "verify ok")
    assert_eq(verify_job_succeeded([{"name": "verify", "status": "completed", "conclusion": "skipped"}]), False, "verify skipped")
    assert_eq(verify_job_succeeded([]), False, "verify missing")

    # installers 3-OS matrix check.
    ok_jobs = [
        {"name": "install (ubuntu-latest)", "status": "completed", "conclusion": "success"},
        {"name": "install (macos-latest)", "status": "completed", "conclusion": "success"},
        {"name": "install (windows-latest)", "status": "completed", "conclusion": "success"},
    ]
    assert_eq(installer_matrix_succeeded(ok_jobs), True, "3-OS ok")
    assert_eq(installer_matrix_succeeded(ok_jobs[:2]), False, "missing windows rejected")
    bad_jobs = ok_jobs[:2] + [{"name": "install (windows-latest)", "status": "completed", "conclusion": "failure"}]
    assert_eq(installer_matrix_succeeded(bad_jobs), False, "failed windows rejected")

    # installers exact blob matching.
    head_blobs = {
        ".github/workflows/installers.yml": "aaa",
        "packages/link_web_app/cli.json": "bbb",
        "packages/link_web_app/install.test.mjs": "ccc",
        "packages/link_web_app/web/install.sh": "ddd",
        "packages/link_web_app/web/install.ps1": "eee",
    }
    assert_eq(installer_blobs_match(head_blobs, dict(head_blobs)), True, "same blobs")
    changed = dict(head_blobs)
    changed["packages/link_web_app/web/install.ps1"] = "fff"
    assert_eq(installer_blobs_match(head_blobs, changed), False, "changed blob rejected")
    extra = dict(head_blobs)
    extra["packages/link_web_app/web/install.cmd"] = "ggg"
    assert_eq(installer_blobs_match(head_blobs, extra), False, "extra install file rejected")

    # Hash helpers on synthetic files.
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "scripts").mkdir()
        (root / "scripts" / "ci-cjk-fonts.sh").write_bytes(b"echo hi\n")
        (root / "pion.lock").write_bytes(b"lock\n")
        lh = compute_locks_hash(root)
        assert_eq(lh, hashlib.sha256(b"pion.lock\0lock\n\0").hexdigest()[:16], "locks_hash formula")
        expected_cjk = "cjk-fonts-" + hashlib.sha256(hashlib.sha256(b"echo hi\n").digest()).hexdigest()
        assert_eq(compute_cjk_fonts_key(root), expected_cjk, "cjk hashFiles formula")

    # Same-repo PR run filter rejects external fork PRs and missing head_repository.
    repo_name = "AFK-surf/monoid-link-client"
    assert_eq(
        is_same_repo_pr_run(
            {"event": "pull_request", "conclusion": "success", "head_repository": {"full_name": repo_name}},
            repo_name,
        ),
        True,
        "same-repo PR accepted",
    )
    assert_eq(
        is_same_repo_pr_run(
            {"event": "pull_request", "conclusion": "success", "head_repository": {"full_name": "afk-surf/monoid-link-client"}},
            repo_name,
        ),
        True,
        "case-insensitive same-repo PR accepted",
    )
    assert_eq(
        is_same_repo_pr_run(
            {"event": "pull_request", "conclusion": "success", "head_repository": {"full_name": "someone/monoid-link-client"}},
            repo_name,
        ),
        False,
        "fork PR rejected",
    )
    assert_eq(
        is_same_repo_pr_run({"event": "pull_request", "conclusion": "success"}, repo_name),
        False,
        "missing head_repository rejected",
    )

    # Repo-level artifact lookup finds older main reach artifact after consecutive skipped runs
    # and ignores non-main, fork, expired, and >18h artifacts.
    arts_now = dt.datetime(2026, 12, 30, 18, 0, 0, tzinfo=dt.timezone.utc)
    arts = [
        {
            "name": "other-artifact",
            "expired": False,
            "created_at": f"2026-12-30T17:{i:02d}:00Z",
            "workflow_run": {"id": 100 + i, "head_branch": "main", "repository_id": 1, "head_repository_id": 1},
        }
        for i in range(8)
    ] + [
        {
            "name": "pion-reach-linux-x64-b50e8585-fork",
            "expired": False,
            "created_at": "2026-12-30T16:00:00Z",
            "workflow_run": {"id": 200, "head_branch": "main", "repository_id": 1, "head_repository_id": 9},
        },
        {
            "name": "pion-reach-linux-x64-b50e8585-branch",
            "expired": False,
            "created_at": "2026-12-30T15:00:00Z",
            "workflow_run": {"id": 201, "head_branch": "feat/y", "repository_id": 1, "head_repository_id": 1},
        },
        {
            "name": "pion-reach-linux-x64-b50e8585-stale19h",
            "expired": False,
            "created_at": "2026-12-29T23:00:00Z",
            "workflow_run": {"id": 202, "head_branch": "main", "repository_id": 1, "head_repository_id": 1},
        },
        {
            "name": "pion-reach-linux-x64-b50e8585-ok",
            "expired": False,
            "created_at": "2026-12-30T04:00:00Z",
            "workflow_run": {"id": 203, "head_branch": "main", "repository_id": 1, "head_repository_id": 1},
        },
    ]
    assert_eq(
        [a["name"] for a in filter_reach_artifacts(arts, "pion-reach-linux-x64-b50e8585-", REACH_FRESH_MAX_AGE_S, arts_now)],
        ["pion-reach-linux-x64-b50e8585-ok"],
        "18h repo-level reach artifact filter",
    )

    # run_attempt > 1 and non-main push fail open.
    ns = argparse.Namespace(
        repo_root=".", event="push", ref="refs/heads/main", run_attempt=2,
        pion_id=pion_id, prefix=DEFAULT_CACHE_PREFIX, refresh_hours=6, api_base="https://api.github.com",
    )
    assert_eq(_run_ci_check(ns)["mode"], "full", "ci retry fails open")
    assert_eq(_run_installers_check(ns)["skip"], False, "installers retry fails open")
    ns.run_attempt = 1
    ns.ref = "refs/heads/feature"
    assert_eq(_run_ci_check(ns)["mode"], "full", "non-main push fails open")

    # Without a matching PR run, push:main attempt=1 must still check reach freshness.
    import http.server
    import threading

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "scripts").mkdir()
        (root / "scripts" / "ci-cjk-fonts.sh").write_bytes(b"echo hi\n")
        (root / "pion.lock").write_bytes(b"lock\n")
        subprocess.run(["git", "init", "-q", str(root)], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.name", "Test"], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.email", "test@example.com"], check=True)
        subprocess.run(["git", "-C", str(root), "add", "."], check=True)
        subprocess.run(["git", "-C", str(root), "commit", "-q", "-m", "init"], check=True)
        lh = compute_locks_hash(root)
        ck = compute_cjk_fonts_key(root)
        real_now = dt.datetime.now(dt.timezone.utc)
        bucket = current_utc_bucket(real_now, 6)
        fresh_ts = (real_now - dt.timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
        stale_ts = (real_now - dt.timedelta(hours=20)).strftime("%Y-%m-%dT%H:%M:%SZ")
        reach_state = {"fresh": True}

        class _Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, fmt, *a):
                pass

            def do_GET(self):
                if "/actions/caches" in self.path:
                    if "cjk-fonts-" in self.path:
                        body = {"actions_caches": [{"key": ck, "created_at": fresh_ts, "size_in_bytes": 1024}]}
                    else:
                        body = {
                            "actions_caches": [
                                {
                                    "key": f"{DEFAULT_CACHE_PREFIX}-cas-verify-linux-x64-{pion_id}-abc-{lh}-{bucket}",
                                    "created_at": fresh_ts,
                                    "size_in_bytes": 1024,
                                }
                            ]
                        }
                elif "/actions/workflows/ci.yml/runs" in self.path:
                    body = {"workflow_runs": []}
                elif "/actions/artifacts" in self.path:
                    ts = fresh_ts if reach_state["fresh"] else stale_ts
                    body = {
                        "artifacts": [
                            {
                                "name": f"pion-reach-linux-x64-{pion_id[:8]}-run777",
                                "expired": False,
                                "created_at": ts,
                                "workflow_run": {"id": 777, "head_branch": "main", "repository_id": 1, "head_repository_id": 1},
                            }
                        ]
                    }
                elif self.path.endswith("/actions/runs/777"):
                    body = {"event": "push", "head_branch": "main", "conclusion": "success"}
                else:
                    body = {}
                raw = json.dumps(body).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        old_token = os.environ.get("GH_TOKEN")
        old_repo = os.environ.get("GITHUB_REPOSITORY")
        try:
            os.environ["GH_TOKEN"] = "stub"
            os.environ["GITHUB_REPOSITORY"] = repo_name
            api_base = f"http://127.0.0.1:{server.server_port}"
            ns_main = argparse.Namespace(
                repo_root=str(root), event="push", ref="refs/heads/main", run_attempt=1,
                pion_id=pion_id, prefix=DEFAULT_CACHE_PREFIX, refresh_hours=6, api_base=api_base,
            )
            res_fresh = _run_ci_check(ns_main)
            assert_eq(res_fresh["mode"], "full", "no matching PR -> mode full")
            assert_eq(res_fresh["matched_run_id"], "", "no matching PR id")
            assert_eq(res_fresh["reach_fresh"], True, "no matching PR still detects fresh reach")
            assert_eq(res_fresh["cas_bucket_fresh"], True, "cas bucket fresh")
            assert_eq(res_fresh["cjk_fresh"], True, "cjk fresh")

            reach_state["fresh"] = False
            res_stale = _run_ci_check(ns_main)
            assert_eq(res_stale["reach_fresh"], False, "no matching PR still detects stale reach")
        finally:
            if old_token is None:
                os.environ.pop("GH_TOKEN", None)
            else:
                os.environ["GH_TOKEN"] = old_token
            if old_repo is None:
                os.environ.pop("GITHUB_REPOSITORY", None)
            else:
                os.environ["GITHUB_REPOSITORY"] = old_repo
            server.shutdown()
            server.server_close()

    # Validate real .github/workflows/ci.yml cache key alignment and negative mutations.
    ci_yml_path = Path(__file__).resolve().parent.parent / ".github" / "workflows" / "ci.yml"
    ci_yml_text = ci_yml_path.read_text(encoding="utf-8")
    validate_ci_workflow_cache_alignment(ci_yml_text)

    def assert_alignment_fails(mutated: str, needles: Sequence[str], label: str) -> None:
        try:
            validate_ci_workflow_cache_alignment(mutated)
        except AssertionError as exc:
            msg = str(exc)
            for needle in needles:
                if needle not in msg:
                    raise AssertionError(f"{label}: expected error mentioning {needle!r}, got {msg!r}")
            return
        raise AssertionError(f"{label}: expected AssertionError mentioning {needles!r}")

    def sub_in_step(text: str, header: str, pattern: str, repl, flags: int = 0) -> str:
        pos = text.index(header)
        end = text.find("\n      - ", pos + len(header))
        if end == -1:
            end = len(text)
        section = text[pos:end]
        updated, count = re.subn(pattern, repl, section, count=1, flags=flags)
        if count != 1:
            raise AssertionError(f"pattern {pattern!r} not found in step {header!r}")
        return text[:pos] + updated + text[end:]

    assert_alignment_fails(
        sub_in_step(
            ci_yml_text,
            "      - name: Save warmed Pion cache (main only)",
            r"^[ \t]*refresh-hours:[^\n]*\n",
            "",
            flags=re.MULTILINE,
        ),
        ("Save warmed Pion cache", "refresh-hours"),
        "missing refresh-hours in Save warmed Pion cache",
    )
    assert_alignment_fails(
        sub_in_step(
            ci_yml_text,
            "      - name: Save Pion cache (main only)",
            r"(refresh-hours:\s*)([^\n]+)",
            lambda m: f'{m.group(1)}"{"12" if _strip_yaml_scalar(m.group(2)) == "24" else "24"}"',
        ),
        ("Save Pion cache", "refresh-hours"),
        "mismatched refresh-hours in Save Pion cache",
    )
    assert_alignment_fails(
        sub_in_step(
            ci_yml_text,
            "      - name: Restore Pion cache (read-only on PRs)",
            r"(pion-id:\s*)(\S+)",
            lambda m: f'{m.group(1)}{"2" * 40 if m.group(2) == "1" * 40 else "1" * 40}',
        ),
        ("Restore Pion cache", "pion-id"),
        "mismatched pion-id in Restore Pion cache",
    )
    invalid_rh_yml = re.sub(r"(--refresh-hours\s+)\S+", r"\g<1>5", ci_yml_text, count=1)
    invalid_rh_yml = re.sub(r"(refresh-hours:\s*)[^\n]+", r'\g<1>"5"', invalid_rh_yml)
    assert_alignment_fails(
        invalid_rh_yml,
        ("Check main reuse", "must divide 24"),
        "invalid refresh-hours not dividing 24",
    )
    # Simulated future Pion bump: updating pion-id uniformly keeps validation passing.
    bumped_sha = "a" * 40
    bumped_yml = re.sub(r"(--pion-id\s+)\S+", rf"\g<1>{bumped_sha}", ci_yml_text)
    bumped_yml = re.sub(r"(pion-id:\s*)\S+", rf"\g<1>{bumped_sha}", bumped_yml)
    validate_ci_workflow_cache_alignment(bumped_yml)

    print("ci-main-reuse.py --self-test: OK")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Main-branch PR reuse check for monoid-link-client CI.")
    parser.add_argument("--self-test", action="store_true", help="Run built-in unit tests.")
    sub = parser.add_subparsers(dest="command")

    p_ci = sub.add_parser("ci", help="Evaluate ci.yml push:main reuse mode.")
    p_ci.add_argument("--repo-root", default=".")
    p_ci.add_argument("--event", default="")
    p_ci.add_argument("--ref", default="")
    p_ci.add_argument("--run-attempt", type=int, default=1)
    p_ci.add_argument("--pion-id", default="")
    p_ci.add_argument("--prefix", default=DEFAULT_CACHE_PREFIX)
    p_ci.add_argument("--refresh-hours", type=int, default=DEFAULT_REFRESH_HOURS)
    p_ci.add_argument("--api-base", default="https://api.github.com")
    p_ci.add_argument("--github-output", default="")
    p_ci.add_argument("--json", action="store_true")

    p_inst = sub.add_parser("installers", help="Evaluate installers.yml push:main skip.")
    p_inst.add_argument("--repo-root", default=".")
    p_inst.add_argument("--run-attempt", type=int, default=1)
    p_inst.add_argument("--api-base", default="https://api.github.com")
    p_inst.add_argument("--github-output", default="")
    p_inst.add_argument("--json", action="store_true")

    args = parser.parse_args(argv)
    if args.self_test:
        return _run_self_test()
    if args.command == "ci":
        try:
            out = _run_ci_check(args)
        except Exception as exc:
            out = {
                "mode": "full",
                "cas_bucket_fresh": False,
                "cas_working_set_recent": False,
                "cjk_fresh": False,
                "reach_fresh": False,
                "matched_run_id": "",
                "reason": f"error:{type(exc).__name__}",
            }
        write_github_outputs(args.github_output, out)
        if args.json:
            print(json.dumps(out, sort_keys=True))
        else:
            print(
                f"ci-main-reuse(ci): mode={out['mode']} cas_fresh={out['cas_bucket_fresh']} "
                f"ws_recent={out['cas_working_set_recent']} cjk_fresh={out['cjk_fresh']} "
                f"reach_fresh={out['reach_fresh']} pr_run={out['matched_run_id']} reason={out['reason']}"
            )
        return 0
    if args.command == "installers":
        try:
            out = _run_installers_check(args)
        except Exception as exc:
            out = {"skip": False, "matched_run_id": "", "reason": f"error:{type(exc).__name__}"}
        write_github_outputs(args.github_output, out)
        if args.json:
            print(json.dumps(out, sort_keys=True))
        else:
            print(
                f"ci-main-reuse(installers): skip={out['skip']} "
                f"pr_run={out['matched_run_id']} reason={out['reason']}"
            )
        return 0
    parser.error("specify --self-test, ci, or installers")
    return 2


if __name__ == "__main__":
    sys.exit(main())

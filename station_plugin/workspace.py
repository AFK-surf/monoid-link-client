"""Makes the workspace `build.sh` builds in: `pion.toml` and `pion.lock` of this one, with the packages to patch and those
that take them by path fetched at the commits `pion.lock` names, and put beside the rest."""

import re
import subprocess
import sys
from pathlib import Path

here, ws = Path(sys.argv[1]), Path(sys.argv[2])
VENDORED = ["crypto", "json", "hpke", "mlkem768", "mlkem_core", "sha3"]
# (not in the lock: another takes them by path, from its own commit)
BESIDE = {"mlkem_core": "mlkem768", "sha3": "mlkem768"}

head, *entries = (here / "pion.lock").read_text(encoding="utf-8").split("[[package]]\n")
locked = {}
for entry in entries:
    field = dict(re.findall(r'^(\w+) = "(.*)"$', entry, re.M))
    locked[field["name"]] = (field, entry)

repos = {}
for name in VENDORED:
    field, _ = locked[BESIDE.get(name, name)]
    repos.setdefault((field["git"], field["rev"]), []).append((name, f"packages/{name}"))
for i, ((git, rev), packages) in enumerate(sorted(repos.items())):
    clone = ws / "fetched" / str(i)
    clone.mkdir(parents=True)

    def run(*args):
        subprocess.run(["git", "-C", str(clone), *args], check=True)

    run("init", "-q")
    run("fetch", "-q", "--depth", "1", "--filter=blob:none", git, rev)
    run("config", "remote.origin.url", git)
    run("config", "remote.origin.promisor", "true")
    run("config", "remote.origin.partialclonefilter", "blob:none")
    wanted = [f"{subdir}/{part}" for _, subdir in packages for part in ("src/", "pion.toml")]
    run("sparse-checkout", "set", "--no-cone", *wanted)
    run("checkout", "-q", rev)
    for name, subdir in packages:
        (ws / "vendor").mkdir(exist_ok=True)
        (clone / subdir).rename(ws / "vendor" / name)

manifest = (here / "pion.toml").read_text(encoding="utf-8").replace('"../packages/', '"packages/')
members = [f'"vendor/{name}"' for name in VENDORED] + ['"packages/link_core"', '"packages/link_agent"', '"link_plugin"', '"link_plugin_module"']
manifest = re.sub(r"^members = .*$", f"members = [{', '.join(members)}]", manifest, count=1, flags=re.M)
for name in VENDORED:
    manifest = re.sub(rf"^{name} = .*$", f'{name} = {{ path = "vendor/{name}" }}', manifest, flags=re.M)
(ws / "pion.toml").write_text(manifest, encoding="utf-8")
kept = [entry for name, (_, entry) in locked.items() if name not in VENDORED]
(ws / "pion.lock").write_text("[[package]]\n".join([head, *kept]), encoding="utf-8")

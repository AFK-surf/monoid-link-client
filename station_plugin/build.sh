#!/usr/bin/env bash
# Builds the plugin as a station takes it: its module, and the manifest with the module's hash in it. The same sources and
# tools give the same bytes wherever they are built. The compiler is `$PIONC` (or `pionc` on PATH), and has to be the one
# of `TOOLCHAIN`.
#
# A module has no SIMD, and the station does signature checks and long hashes for it. So `crypto` and `json` are built
# with `patches/` applied, in a workspace made anew in <out-dir>; the packages that take `crypto` by path go with it.
# Everything else, and the tests, use them as they were released.
#
# usage: build.sh <out-dir>      writes <out-dir>/plugin.wasm and <out-dir>/manifest.json
set -euo pipefail

out="${1:?usage: build.sh <out-dir>}"
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
pionc="${PIONC:-pionc}"
# (assigned before it is exported: a failure inside `export` would pass, and the module go unoptimised)
PION_WASM_OPT="${PION_WASM_OPT:-$(bash "$here/wasm-opt.sh")}"
export PION_WASM_OPT

ws="$out/workspace"
rm -rf "$ws"
mkdir -p "$ws/packages"
cp -R "$here/link_plugin" "$here/link_plugin_module" "$ws/"
cp -R "$here/../packages/link_core" "$here/../packages/link_agent" "$ws/packages/"
python3 -I "$here/workspace.py" "$here" "$ws"
for p in crypto json; do
  (cd "$ws/vendor/$p" && patch -p1 --fuzz=0 -s < "$here/patches/$p.patch")
done

(cd "$ws" && "$pionc" build --release --locked --no-provenance --target wasm32 --wasm-plugin link_plugin_module -o "$out/plugin.wasm")
python3 -I "$here/stamp.py" "$here/link_plugin_module/manifest.json" "$out"

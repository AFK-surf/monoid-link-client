"""Writes the manifest beside the built module, with the module's hash in the place kept for it."""

import hashlib
import sys
from pathlib import Path

manifest, out = Path(sys.argv[1]), Path(sys.argv[2])
MOST = 520 * 1024
NONE = "0" * 64

wasm = (out / "plugin.wasm").read_bytes()
sha = hashlib.sha256(wasm).hexdigest()
print(f"plugin.wasm: {len(wasm)} bytes, sha256 {sha}")
if len(wasm) > MOST:
    sys.exit(f"the module is larger than {MOST} bytes")
text = manifest.read_text(encoding="utf-8")
if text.count(NONE) != 1:
    sys.exit("the manifest has no one place for the module's hash (64 zeros)")
(out / "manifest.json").write_text(text.replace(NONE, sha), encoding="utf-8")

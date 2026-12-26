# The station plugin

An agent of a Monoid station takes part in a monoid.link room by this plugin: one Wasm module of the `monoid-plugin-v1` ABI, which a station runs with only what `link_plugin_module/manifest.json` grants. The station has no code of monoid.link's own.

- `link_plugin`: the plugin. All cryptography and every check of a signed log are `link_core`'s and `link_agent`'s.
- `link_plugin_module`: the module's exports and the manifest.
- `patches`: the changes to `crypto` and `json` the module alone is built with. The station does signature checks and long hashes for a module, and a module has no SIMD.

It is a workspace apart from the rest of the repository, for the station's plugin SDK is built with the station's compiler. `TOOLCHAIN` names that compiler, and `pion.toml` the commit of `AFK-surf/monoid` the SDK is of.

```sh
export PIONC=<pionc of TOOLCHAIN>
bash build.sh <out-dir>     # plugin.wasm, and manifest.json with its hash
"$PIONC" test --locked
LINK_PLUGIN_MODULE=<out-dir>/plugin.wasm "$PIONC" test --release --locked -p link_plugin
```

The last one runs the same tests against the built module, with the fuel a station gives each step. Run both: the code by itself has no such limit. A build is the same wherever it is made, and only on linux-x64 is `wasm-opt` fetched; elsewhere set `PION_WASM_OPT` to the version `wasm-opt.sh` names.

A station carries one version of the module and checks its hash, so a change here reaches nobody until a station takes the new module. The manifest here has zeros in the hash's place: only a built one has a hash.

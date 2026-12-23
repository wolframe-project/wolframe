#!/usr/bin/env bash
# core/ → core/pkg (WASM + its JavaScript). Run inside `nix develop`.
set -euo pipefail
cd "$(dirname "$0")/../core"
cargo build --release --lib --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir pkg target/wasm32-unknown-unknown/release/wolframe_core.wasm
wasm-opt -O2 --all-features pkg/wolframe_core_bg.wasm -o pkg/opt.wasm
mv pkg/opt.wasm pkg/wolframe_core_bg.wasm
ls -l pkg/wolframe_core_bg.wasm

#!/usr/bin/env bash
# core/ → core/pkg (WASM + its JavaScript). Run inside `nix develop`.
set -euo pipefail
cd "$(dirname "$0")/../core"
cargo build --release --lib --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir pkg target/wasm32-unknown-unknown/release/wolframe_core.wasm
# (only what Rust uses: --all-features writes encodings that browsers don't read yet)
wasm-opt -O2 --enable-bulk-memory --enable-sign-ext --enable-nontrapping-float-to-int \
  --enable-mutable-globals --enable-reference-types --enable-multivalue pkg/wolframe_core_bg.wasm -o pkg/opt.wasm
mv pkg/opt.wasm pkg/wolframe_core_bg.wasm
ls -l pkg/wolframe_core_bg.wasm

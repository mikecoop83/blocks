#!/bin/bash

set -eu

if [ -n "${VERBOSE:-}" ]; then
  set -x
fi

cd "$(dirname "$0")"
mkdir -p out

# Clear the generated output so a local rebuild cannot serve stale WASM assets.
find out -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
cp resources/index.html resources/manifest.json resources/sw.js resources/logo.png out/
cp -R resources/web out/web
cp resources/icons/*.png out/

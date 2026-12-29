#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm --prefix runners run check
npm --prefix runners test
python3 -m unittest discover -s adapters/tests -v
npm --prefix apps/web run lint
npm --prefix apps/web test
ctest --test-dir build --output-on-failure --no-tests=error
node runners/ui-smoke.mjs --live
node runners/import-smoke.mjs disabled
npm --prefix apps/web run pages
node runners/ui-smoke.mjs

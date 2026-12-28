#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22||major===22&&minor<12) throw Error("Install Node 22.12 or later")'
npm ci --prefix runners --no-fund --no-audit
npm ci --prefix apps/web --no-fund --no-audit
if [[ ! -x /usr/bin/chromium ]] || grep -qs "/snap/" /usr/bin/chromium; then
  runners/node_modules/.bin/playwright install chromium
fi
cmake -S . -B build
cmake --build build --parallel "${BUILD_JOBS:-2}"
npm --prefix apps/web run build

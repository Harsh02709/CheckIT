#!/usr/bin/env bash
# Resolve the application root even when launched through a symlink.
set -euo pipefail
cd "$(dirname "$(readlink -f -- "$0")")"
node -e 'const [major,minor] = process.versions.node.split(".").map(Number)
if (major < 22 || (major === 22 && minor < 12)) {
  console.error("CheckIT requires Node.js 22.12 or later")
  process.exit(2)
}'
if [[ $# == 0 ]]; then set -- serve; fi
exec ./build/checkit "$@"

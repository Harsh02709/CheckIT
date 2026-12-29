#!/usr/bin/env bash
# Run after scripts/build.sh in a reviewed checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
export LC_ALL=C
umask 022

[[ $(uname -sm) == "Linux x86_64" ]] || { echo 'Requires Linux x86-64' >&2; exit 1; }
git diff --quiet HEAD -- CMakeLists.txt adapters apps/web backend examples runners schemas || {
  echo "Runtime sources differ from HEAD. Use a clean checkout to package this revision." >&2
  exit 1
}
cmake --build build --target checkit --parallel "${BUILD_JOBS:-2}"
npm --prefix apps/web run build

name=CheckIT-linux-x86_64.tar.gz
stage=$(mktemp -d build/package.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
app="$stage/CheckIT"
install -Dm755 -s build/checkit "$app/build/checkit"
install -m755 scripts/launch.sh "$app/checkit"
install -m644 docs/DOWNLOAD.md "$app/README.md"
git rev-parse HEAD > "$app/REVISION"

# Only tracked runtime files, the fresh dashboard and a clean production install.
# Never copy the checkout's state, downloads, node_modules or browser cache.
git ls-files -z -- ':(glob)adapters/*.py' ':(glob)adapters/*.mjs' \
  ':(glob)runners/*.mjs' ':(exclude,glob)runners/*smoke.mjs' ':(exclude,glob)runners/*.test.mjs' \
  runners/package{,-lock}.json ':(glob)schemas/*.json' \
  ':(glob)examples/*/checkit.json' ':(glob)examples/*/server.mjs' ':(glob)examples/*/index.html' examples/typed-site/app.ts |
  tar --create --null --files-from=- | tar --extract --directory="$app"
install -d "$app/apps/web"
cp -R apps/web/dist "$app/apps/web/"
npm ci --prefix "$app/runners" --omit=dev --ignore-scripts --no-bin-links --no-audit --no-fund
if [[ -n $(find "$app" -type l -print -quit) ]]; then
  echo "Unexpected symbolic link in package" >&2
  exit 1
fi

# Runtime packages carry their licenses. Preserve notices for bundled code too.
install -d "$app/licenses"
for package in react react-dom scheduler three lucide-react @fontsource-variable/{inter,jetbrains-mono}; do
  install -m644 "apps/web/node_modules/$package/LICENSE" "$app/licenses/${package##*/}.txt"
done
{
  echo 'cpp-httplib'
  grep -m1 'Copyright' build/deps/httplib.h
  echo 'nlohmann/json'
  grep '^// SPDX-FileCopyrightText:' build/deps/json.hpp | sort -u
  echo
  echo 'MIT License'
  sed -n '/^Permission is hereby granted/,$p' apps/web/node_modules/react/LICENSE
} > "$app/licenses/native.txt"

# Exclude user identities and local timestamps from the distribution.
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u+rwX,go+rX,go-w' \
    --directory="$stage" --create CheckIT | gzip -n > "$stage/$name"
(cd "$stage" && sha256sum "$name" > "$name.sha256")
mv "$stage/$name" "$stage/$name.sha256" build/
echo "Created build/$name and build/$name.sha256"

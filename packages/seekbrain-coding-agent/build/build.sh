#!/usr/bin/env bash
# Rebuild dist/ from src/ the way upstream Pi builds packages/coding-agent.
#
# The upstream bundle script expects the monorepo layout (packages/{ai,agent,tui}
# next to packages/coding-agent). This script recreates that layout in a scratch
# directory from the pi-ai / pi-agent-core / pi-tui builds installed in the host
# project's node_modules, builds there, and copies dist/ back.
#
#   packages/seekbrain-coding-agent/build/build.sh [host-project-root]
#
# Compile-time tools live in build/tools (npm ci --prefix build/tools); override with TOOLS_DIR.
set -euo pipefail

PKG="$(cd "$(dirname "$0")/.." && pwd)"
HOST="${1:-$(cd "$PKG/../.." && pwd)}"
NM="$HOST/node_modules"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
TOOLS_DIR="${TOOLS_DIR:-$PKG/build/tools}"
[ -d "$TOOLS_DIR/node_modules" ] && export PATH="$TOOLS_DIR/node_modules/.bin:$PATH"
for tool in tsc shx; do command -v "$tool" >/dev/null || { echo "missing $tool" >&2; exit 1; }; done

mkdir -p "$WORK/packages/coding-agent" "$WORK/scripts" "$WORK/node_modules/@earendil-works" "$WORK/packages/ai/src/auth"
cp "$PKG/build/tsconfig.base.json" "$WORK/"
cp "$PKG/build/build-coding-agent-bundle.mjs" "$WORK/scripts/"
cp -a "$PKG/src" "$PKG/package.json" "$PKG/tsconfig.build.json" "$WORK/packages/coding-agent/"
for pair in ai:pi-ai agent:pi-agent-core tui:pi-tui; do
	dir="${pair%%:*}" name="${pair#*:}"
	mkdir -p "$WORK/packages/$dir"
	cp -a "$NM/@earendil-works/$name/dist" "$NM/@earendil-works/$name/package.json" "$WORK/packages/$dir/"
	ln -s "$WORK/packages/$dir" "$WORK/node_modules/@earendil-works/$name"
done
cp -a "$PKG/build/ai-oauth-src" "$WORK/packages/ai/src/auth/oauth"
ln -s "$WORK/packages/coding-agent" "$WORK/node_modules/@earendil-works/pi-coding-agent"
# Type declarations used only at compile time (tsc), pinned as in upstream's lockfile.
[ -n "${TOOLS_DIR:-}" ] && [ -d "$TOOLS_DIR/node_modules/@types" ] && ln -s "$TOOLS_DIR/node_modules/@types" "$WORK/node_modules/@types"
for entry in "$NM"/* "$NM"/.bin; do
	name="$(basename "$entry")"
	[ -e "$WORK/node_modules/$name" ] || ln -s "$entry" "$WORK/node_modules/$name"
done
for entry in "$NM"/@earendil-works/*; do
	name="$(basename "$entry")"
	[ -e "$WORK/node_modules/@earendil-works/$name" ] || ln -s "$entry" "$WORK/node_modules/@earendil-works/$name"
done
if ! node -e "require.resolve('esbuild',{paths:['$WORK/scripts']})" 2>/dev/null; then
	[ -n "${TOOLS_DIR:-}" ] && ln -sfn "$TOOLS_DIR/node_modules/esbuild" "$WORK/node_modules/esbuild"
fi

cd "$WORK/packages/coding-agent"
tsc -p tsconfig.build.json
chmod +x dist/cli.js dist/rpc-entry.js
npm run copy-assets --silent
node ../../scripts/build-coding-agent-bundle.mjs

rm -rf "$PKG/dist"
cp -a dist "$PKG/dist"
echo "dist rebuilt in $PKG/dist"

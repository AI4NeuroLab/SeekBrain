# Source provenance

This package is SeekBrain's own coding agent, built from source. It starts from `packages/coding-agent` in [Pi](https://github.com/earendil-works/pi) at tag `v1.2.0` (commit `06a466935536f8c9bcacb2d5efc0fc021be1bdff`). The upstream MIT notice is in [LICENSE](LICENSE).

## Changes from upstream

- `src/core/system-prompt.ts`: the default preamble identifies the assistant as SeekBrain Coding Agent.

Everything else in `src/` is upstream v1.2.0 unchanged. Record any later change here.

## Layout

- `src/` — TypeScript source.
- `dist/` — build output. Same public exports and runtime paths as the published `@earendil-works/pi-coding-agent` 1.2.0, so SeekBrain CLI and Web keep importing it under that name as an alias for this package.
- `build/build.sh` — rebuilds `dist/` from `src/`. It recreates the monorepo layout that upstream's bundle step expects, using the `pi-ai`, `pi-agent-core` and `pi-tui` builds in the host project's `node_modules`.
- `build/build-coding-agent-bundle.mjs`, `build/tsconfig.base.json`, `build/ai-oauth-src/` — copied from the same upstream commit (`scripts/`, the repo root, and `packages/ai/src/auth/oauth/`).
- `build/tools/` — compile-time tools (TypeScript, esbuild, shx, `@types/*`), pinned to upstream's versions.

## Rebuilding

```bash
npm run build:tools   # once: installs build/tools/node_modules
npm run build         # rebuilds dist/
```

Then refresh the installed copies in the host project (`node_modules/@earendil-works/pi-coding-agent` and `web/node_modules/@earendil-works/pi-coding-agent`), or reinstall, and rebuild the Web.

## Verification of the first source build

The first build from source was compared with the distribution it replaced. Apart from the preamble, the non-bundled output (`dist/**/*.js`) was identical. `core/model-config.d.ts` differs only in type declarations. Six of the 80 files in `dist/bundle` differ, because they bundle third-party packages at the versions installed here instead of the versions in upstream's lockfile: for example `https-proxy-agent` 9.1.0 (upstream 7.0.6), `@smithy/core` 3.35.2 (3.33.3), `gaxios` 7.3.1 (7.1.4), and a different `typebox` build.

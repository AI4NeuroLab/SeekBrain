# Source provenance

- Upstream: https://github.com/earendil-works/pi
- Tag: `v1.2.0`
- Commit: `06a466935536f8c9bcacb2d5efc0fc021be1bdff`
- Fork base: the complete `packages/coding-agent/` directory, with the upstream root MIT `LICENSE`.
- This checkout is an independent package rather than the entire Pi monorepo. Its dependencies use the published, pinned 1.2.0 core packages; its runtime imports its own coding-agent source.

The native `src/core/agent-session.ts`, `sdk.ts`, `session-manager.ts`, `resource-loader.ts`, `compaction/`, `tools/` (except the added `finish-plan.ts`), skills, provider/model/auth logic, and mode implementations are retained. `src/core/system-prompt.ts` changes the default role and planning guidance; `src/cli.ts` selects the new planning entry. `src/index.ts` adds the Plan API exports.

New planning files live alongside the native structure: `src/plan-main.ts`, `src/cli/plan-args.ts`, `src/core/plan-agent.ts`, `plan-runtime.ts`, `plan-prompt.ts`, `tools/finish-plan.ts`, and `src/core/literature/`. No `harness/` directory or RSI-editable boundary is introduced.

The literature client, paper metadata, and cache semantics are adapted from local SeekBrain-014's `src/formulation-literature/{full-text-client.ts,types.ts,literature-store.ts,formulation-literature-tools.ts}`. The adapter is retained but is not registered by the current Plan agent; the CLI and Plan prompt do not offer literature retrieval. Changes remove external adapter/core imports, use erasable TypeScript, make the cache namespace independent, support cancellation and retrieval-call metrics, and preserve the distinction between abstract-only and full-text evidence. No files outside this package are imported at runtime.

The Plan entry has no total time budget, deadline reminder, or custom shell time cap. It uses the native Bash tool and retry settings. Timing is recorded only as a metric; explicit interruption still uses native Pi cancellation.

The package manifest, standalone TypeScript/Vitest configuration, tests, and README are adapted for the independent source package. The inherited experimental monorepo tooling and upstream tests remain source evidence; `test:plan` selects only the new offline tests. MIT attribution remains in `LICENSE`.

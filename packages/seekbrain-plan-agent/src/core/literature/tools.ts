import { Type } from "typebox";
import type { ToolDefinition } from "../extensions/types.ts";
import type { PlanRuntime } from "../plan-runtime.ts";
import { FormulationFullTextClient } from "./full-text-client.ts";
import { FormulationLiteratureStore } from "./literature-store.ts";

export interface PlanLiteratureOptions {
	baseUrl?: string;
	cacheDir?: string;
	topK?: number;
	timeoutMs?: number;
	readOutputCharLimit?: number;
	client?: FormulationFullTextClient;
}

export interface LiteratureCall {
	tool: string;
	durationMs: number;
	ok: boolean;
	error?: string;
}

function result(value: Record<string, unknown>, isError = false) {
	return { content: [{ type: "text" as const, text: JSON.stringify(value) }], details: value, isError };
}

/** Retained literature adapter; not registered by the current Plan agent. */
export function createPlanLiteratureTools(runtime: PlanRuntime, options: PlanLiteratureOptions = {}) {
	const client = options.client ?? new FormulationFullTextClient();
	const store = new FormulationLiteratureStore(options.cacheDir);
	const calls: LiteratureCall[] = [];
	const searchParameters = Type.Object({ query: Type.String({ minLength: 1 }) }, { additionalProperties: false });
	const readParameters = Type.Object({ paper_id: Type.String({ minLength: 1 }) }, { additionalProperties: false });
	const record = async (tool: string, run: () => Promise<Record<string, unknown>>) => {
		const started = performance.now();
		try {
			const value = await run();
			calls.push({ tool, durationMs: performance.now() - started, ok: true });
			return result({ ok: true, ...value });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			calls.push({ tool, durationMs: performance.now() - started, ok: false, error: message });
			return result({ ok: false, error: message }, true);
		}
	};
	const search: ToolDefinition<typeof searchParameters> = {
		name: "seekbrain_literature_search",
		label: "Search scientific literature",
		description: "Search scientific papers for methods and expert knowledge. Returns metadata and cached paper IDs.",
		promptSnippet: "Search scientific papers and obtain paper IDs.",
		parameters: searchParameters,
		async execute(_id, { query }, signal) {
			return record("seekbrain_literature_search", async () => {
				if (!options.baseUrl)
					throw new Error(
						"Literature retrieval is not configured. State this gap and continue planning from available evidence.",
					);
				const papers = await client.query({
					baseUrl: options.baseUrl,
					query,
					topK: options.topK ?? 3,
					timeoutMs: options.timeoutMs ?? 25_000,
					signal: signal ? AbortSignal.any([signal, runtime.controller.signal]) : runtime.controller.signal,
				});
				const stored = await store.persistSearch(query, papers);
				return {
					query,
					papers: stored.map(({ full_text_path: _path, full_text_chars: _chars, ...metadata }) => metadata),
				};
			});
		},
	};
	const read: ToolDefinition<typeof readParameters> = {
		name: "seekbrain_paper_read",
		label: "Read scientific paper",
		description: "Read the available full text cached by seekbrain_literature_search using its returned paper_id.",
		promptSnippet: "Read a retrieved paper's available full text by paper_id.",
		parameters: readParameters,
		async execute(_id, { paper_id }) {
			return record("seekbrain_paper_read", async () => {
				runtime.controller.signal.throwIfAborted();
				const restored = await store.readPaper(paper_id);
				if (!restored) throw new Error(`Unknown paper_id '${paper_id}'. Search first.`);
				if (!restored.paper.full_text_available)
					throw new Error("This paper has no available full text; only metadata/abstract were retrieved.");
				const limit = options.readOutputCharLimit ?? 24_000;
				return {
					...restored.paper,
					full_text: restored.full_text.slice(0, limit),
					truncated: restored.full_text.length > limit,
				};
			});
		},
	};
	return { tools: [search, read], calls };
}

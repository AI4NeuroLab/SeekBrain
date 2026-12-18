import { join, resolve } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { getAgentDir } from "../config.ts";
import type { AgentSession, AgentSessionEvent, SessionStats } from "./agent-session.ts";
import { emitSessionShutdownEvent } from "./extensions/runner.ts";
import type { ToolDefinition } from "./extensions/types.ts";
import { resolveCliModel } from "./model-resolver.ts";
import { ModelRuntime } from "./model-runtime.ts";
import { PlanRuntime, type PlanStatus } from "./plan-runtime.ts";
import { DefaultResourceLoader } from "./resource-loader.ts";
import { type CreateAgentSessionOptions, createAgentSession } from "./sdk.ts";
import { SettingsManager } from "./settings-manager.ts";
import { createFinishPlanTool } from "./tools/finish-plan.ts";

export interface SeekbrainPlanAgentOptions {
	cwd?: string;
	agentDir?: string;
	outputPath?: string;
	model?: CreateAgentSessionOptions["model"];
	provider?: string;
	modelId?: string;
	thinkingLevel?: ThinkingLevel;
	modelRuntime?: ModelRuntime;
	settingsManager?: SettingsManager;
	sessionManager?: CreateAgentSessionOptions["sessionManager"];
	skillPaths?: string[];
	extensionPaths?: string[];
	customTools?: ToolDefinition[];
}

export interface PlanResult {
	status: PlanStatus;
	outputPath?: string;
	sessionFile?: string;
	startedAt: string;
	durationMs: number;
	setupMs: number;
	model?: string;
	tokens: SessionStats["tokens"];
	cost: number;
	toolCalls: number;
	error?: string;
}

/** Owns one planning task over the fork's native Pi session. There is no orchestrating LLM. */
export class SeekbrainPlanAgent {
	readonly session: AgentSession;
	readonly runtime: PlanRuntime;
	readonly setupMs: number;
	private used = false;
	private disposed = false;

	constructor(session: AgentSession, runtime: PlanRuntime) {
		this.session = session;
		this.runtime = runtime;
		this.setupMs = performance.now() - runtime.started;
	}

	async run(
		task: string,
		options: { signal?: AbortSignal; onEvent?: (event: AgentSessionEvent) => void } = {},
	): Promise<PlanResult> {
		if (this.used) throw new Error("Create a new Plan agent for each task, or reopen its saved native session.");
		if (!task.trim()) throw new Error("A non-empty scientific task is required.");
		this.used = true;
		const { session, runtime } = this;
		runtime.task = task;
		const before = session.getSessionStats();
		const unsubscribe = options.onEvent ? session.subscribe(options.onEvent) : undefined;
		let error: string | undefined;
		let abortPromise: Promise<void> | undefined;
		const onAbort = () => {
			runtime.stop("aborted");
			if (!runtime.markdown) {
				abortPromise ??= session.abort().catch((cause: unknown) => {
					error ??= cause instanceof Error ? cause.message : String(cause);
				});
			}
		};
		options.signal?.addEventListener("abort", onAbort, { once: true });
		try {
			if (options.signal?.aborted) onAbort();
			if (!runtime.stopReason) {
				await session.prompt(`Scientific task:\n\n${task}\n\nUse finish_plan to submit the complete Markdown plan.`, {
					expandPromptTemplates: false,
				});
			}
			const last = session.messages.findLast((message) => message.role === "assistant");
			if (last?.role === "assistant" && (last.stopReason === "error" || last.stopReason === "aborted")) {
				error = last.errorMessage ?? `Model response ended with ${last.stopReason}.`;
			}
			// One bounded reminder for a naturally stopped but unsubmitted plan, using the SAME context.
			if (!runtime.markdown && !runtime.stopReason && !error) {
				await session.prompt(
					"The plan has not been submitted. Call finish_plan now with the complete Markdown plan. Use the evidence already gathered and state unresolved gaps; do not restart the analysis.",
					{ expandPromptTemplates: false },
				);
			}
		} catch (cause) {
			error = cause instanceof Error ? cause.message : String(cause);
		} finally {
			options.signal?.removeEventListener("abort", onAbort);
			await abortPromise;
			unsubscribe?.();
		}
		const last = session.messages.findLast((message) => message.role === "assistant");
		if (!error && last?.role === "assistant" && (last.stopReason === "error" || last.stopReason === "aborted")) {
			error = last.errorMessage ?? `Model response ended with ${last.stopReason}.`;
		}
		const after = session.getSessionStats();
		const status: PlanStatus = runtime.markdown
			? "complete"
			: (runtime.stopReason ?? (error ? "failed" : "incomplete"));
		return {
			status,
			...(runtime.markdown ? { outputPath: runtime.outputPath } : {}),
			sessionFile: session.sessionFile,
			startedAt: runtime.startedAt,
			durationMs: performance.now() - runtime.started,
			setupMs: this.setupMs,
			model: session.model ? `${session.model.provider}/${session.model.id}` : undefined,
			tokens: {
				input: after.tokens.input - before.tokens.input,
				output: after.tokens.output - before.tokens.output,
				cacheRead: after.tokens.cacheRead - before.tokens.cacheRead,
				cacheWrite: after.tokens.cacheWrite - before.tokens.cacheWrite,
				total: after.tokens.total - before.tokens.total,
			},
			cost: after.cost - before.cost,
			toolCalls: after.toolCalls - before.toolCalls,
			...(error ? { error } : status !== "complete" ? { error: "No plan was submitted with finish_plan." } : {}),
		};
	}

	async dispose(): Promise<void> {
		if (this.disposed) return;
		this.disposed = true;
		try {
			await this.session.abort();
			await emitSessionShutdownEvent(this.session.extensionRunner, { type: "session_shutdown", reason: "quit" });
		} finally {
			this.session.dispose();
		}
	}
}

export async function createSeekbrainPlanAgent(options: SeekbrainPlanAgentOptions = {}): Promise<SeekbrainPlanAgent> {
	if (options.provider && !options.modelId) throw new Error("A provider selection requires a modelId.");
	const cwd = resolve(options.cwd ?? process.cwd());
	const agentDir = resolve(options.agentDir ?? getAgentDir());
	const runtime = new PlanRuntime(resolve(cwd, options.outputPath ?? "plan.md"));
	const settings = options.settingsManager ?? SettingsManager.create(cwd, agentDir);
	// Don't warm extra model calls or change the user's saved Pi settings.
	settings.applyOverrides({
		cacheWarming: "off",
	});
	const modelRuntime =
		options.modelRuntime ??
		(await ModelRuntime.create({
			authPath: join(agentDir, "auth.json"),
			modelsPath: join(agentDir, "models.json"),
			allowModelNetwork: false,
		}));
	const selected = resolveCliModel({
		cliProvider: options.provider,
		cliModel: options.modelId,
		cliThinking: options.thinkingLevel,
		modelRuntime,
	});
	if (selected.error) throw new Error(selected.error);
	const loader = new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager: settings,
		noExtensions: true,
		additionalExtensionPaths: options.extensionPaths,
		additionalSkillPaths: options.skillPaths,
		noPromptTemplates: true,
		noThemes: true,
		// Use this fork's default Plan role, with native project context and skill discovery.
		systemPromptOverride: () => undefined,
	});
	await loader.reload();
	const { session } = await createAgentSession({
		cwd,
		agentDir,
		modelRuntime,
		resourceLoader: loader,
		settingsManager: settings,
		model: options.model ?? selected.model,
		thinkingLevel: options.thinkingLevel ?? selected.thinkingLevel,
		sessionManager: options.sessionManager,
		// Native modifiers add the core tools without excluding explicitly loaded extension tools.
		tools: ["read", "bash", "edit", "write", "grep", "find", "ls", "finish_plan"].map((name) => `+${name}`),
		// The native registry erases the tool schema type at this boundary.
		customTools: [createFinishPlanTool(runtime) as ToolDefinition, ...(options.customTools ?? [])],
	});
	try {
		await session.bindExtensions({});
		const previousFinishTurn = session.agent.finishTurn;
		session.agent.finishTurn = async (turn, signal) => {
			const decision = await previousFinishTurn?.(turn, signal);
			if (runtime.markdown) {
				session.clearQueue();
				return { action: "end" };
			}
			return decision ?? undefined;
		};
		return new SeekbrainPlanAgent(session, runtime);
	} catch (error) {
		session.dispose();
		throw error;
	}
}

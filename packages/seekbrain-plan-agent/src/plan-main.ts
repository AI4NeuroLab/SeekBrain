import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { PLAN_HELP, parsePlanArgs } from "./cli/plan-args.ts";
import { VERSION } from "./config.ts";
import { createSeekbrainPlanAgent } from "./core/plan-agent.ts";
import { SessionManager } from "./core/session-manager.ts";

export async function planMain(args: string[]): Promise<number> {
	const options = parsePlanArgs(args);
	if (options.help) {
		console.log(PLAN_HELP);
		return 0;
	}
	if (options.version) {
		console.log(`seekbrain-plan-agent ${VERSION} (Pi v1.2.0 fork)`);
		return 0;
	}
	const cwd = resolve(options.cwd ?? process.cwd());
	if (!(await stat(cwd)).isDirectory()) throw new Error(`Task cwd is not a directory: ${cwd}`);
	const outputPath = resolve(cwd, options.output ?? "plan.md");
	const reportPath = options.report ? resolve(cwd, options.report) : undefined;
	const sessionPath = options.session ? resolve(options.session) : undefined;
	const taskPath = options["task-file"] ? resolve(options["task-file"]) : undefined;
	if (outputPath === sessionPath || outputPath === taskPath)
		throw new Error("--output must differ from the task and session paths.");
	if (reportPath && [outputPath, sessionPath, taskPath].includes(reportPath))
		throw new Error("--report must differ from the plan, task and session paths.");
	// CLI input paths resolve from the invoking shell; artifact paths resolve from the task cwd.
	const task = taskPath ? await readFile(taskPath, "utf8") : options.task;
	if (!task.trim()) throw new Error("The task file is empty.");
	const controller = new AbortController();
	const interrupt = () => controller.abort();
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", interrupt);
	let agent: Awaited<ReturnType<typeof createSeekbrainPlanAgent>> | undefined;
	try {
		agent = await createSeekbrainPlanAgent({
			cwd,
			agentDir: options["agent-dir"],
			outputPath,
			provider: options.provider,
			modelId: options.model,
			thinkingLevel: options.thinkingLevel,
			sessionManager: sessionPath ? SessionManager.open(sessionPath, undefined, cwd) : undefined,
			skillPaths: options.skill?.map((path) => resolve(path)),
			extensionPaths: options.extension?.map((path) => resolve(path)),
		});
		const report = await agent.run(task, {
			signal: controller.signal,
			onEvent: options.verbose
				? (event) => {
						if (event.type === "tool_execution_start") console.error(`[plan] ${event.toolName}`);
					}
				: undefined,
		});
		if (reportPath) {
			await mkdir(dirname(reportPath), { recursive: true });
			await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
		}
		if (options.json) console.log(JSON.stringify(report));
		else if (agent.runtime.markdown) process.stdout.write(agent.runtime.markdown);
		console.error(
			`[plan] ${report.status}; ${(report.durationMs / 1000).toFixed(1)}s; ${report.tokens.total} session tokens${report.outputPath ? `; ${report.outputPath}` : ""}`,
		);
		if (report.error && report.status !== "complete") console.error(report.error);
		return { complete: 0, failed: 1, incomplete: 2, aborted: 130 }[report.status];
	} finally {
		await agent?.dispose();
		process.removeListener("SIGINT", interrupt);
		process.removeListener("SIGTERM", interrupt);
	}
}

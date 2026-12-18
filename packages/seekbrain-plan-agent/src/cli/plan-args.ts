import { parseArgs } from "node:util";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";

export const PLAN_HELP = `seekbrain-plan-agent [options] "scientific task"

  --task-file PATH       Read the complete query/data context from a UTF-8 file
  --cwd PATH             Task working directory (default: current directory)
  --output PATH          Markdown output, relative to cwd (default: plan.md)
  --agent-dir PATH       Native Pi auth/models/settings directory (default: ~/.pi/agent)
  --provider NAME        Model provider; requires --model
  --model NAME           Native Pi model name or provider/model
  --thinking LEVEL       off, minimal, low, medium, high, xhigh
  --session PATH         Open/create a native Pi JSONL session
  --skill PATH           Additional Pi skill path (repeatable)
  --extension PATH       Explicit Pi extension (repeatable; auto-loading is off)
  --report PATH         Optional JSON run metrics (relative to cwd)
  --json                Print run metadata instead of the plan to stdout
  --verbose             Print tool progress to stderr
  --help                Show this help
  --version             Show fork version

Exit codes: 0 submitted; 1 failed; 2 not submitted; 130 interrupted.
Planning has no fixed time budget. Interrupt with Ctrl+C.
Requires Node >=22.19. No coding agent or benchmark is launched automatically.`;

export function parsePlanArgs(args: string[]) {
	const parsed = parseArgs({
		args,
		allowPositionals: true,
		strict: true,
		options: {
			"task-file": { type: "string" },
			cwd: { type: "string" },
			output: { type: "string" },
			"agent-dir": { type: "string" },
			provider: { type: "string" },
			model: { type: "string" },
			thinking: { type: "string" },
			session: { type: "string" },
			skill: { type: "string", multiple: true },
			extension: { type: "string", multiple: true },
			report: { type: "string" },
			json: { type: "boolean" },
			verbose: { type: "boolean" },
			help: { type: "boolean", short: "h" },
			version: { type: "boolean" },
		},
	});
	const { values, positionals } = parsed;
	if (values.help || values.version) return { ...values, task: "", thinkingLevel: undefined };
	const levels: readonly string[] = ["off", "minimal", "low", "medium", "high", "xhigh"];
	if (values.thinking && !levels.includes(values.thinking))
		throw new Error(`Unknown thinking level: ${values.thinking}`);
	if (values.provider && !values.model) throw new Error("--provider requires --model.");
	if (values["task-file"] && positionals.length) throw new Error("Supply either --task-file or a positional task.");
	if (!values["task-file"] && !positionals.join(" ").trim())
		throw new Error("Supply a scientific task or --task-file.");
	return {
		...values,
		task: positionals.join(" "),
		thinkingLevel: values.thinking as ThinkingLevel | undefined,
	};
}

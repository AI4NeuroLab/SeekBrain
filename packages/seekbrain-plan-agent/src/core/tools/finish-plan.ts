import { Type } from "typebox";
import type { ToolDefinition } from "../extensions/types.ts";
import type { PlanRuntime } from "../plan-runtime.ts";

const parameters = Type.Object(
	{
		markdown: Type.String({
			minLength: 1,
			description: "Complete Markdown analysis plan, including evidence and limits",
		}),
	},
	{ additionalProperties: false },
);

export function createFinishPlanTool(runtime: PlanRuntime): ToolDefinition<typeof parameters, { path: string }> {
	return {
		name: "finish_plan",
		label: "Submit analysis plan",
		description: "Save the complete Markdown plan and finish this planning task. Call this tool alone in its turn.",
		promptSnippet: "Submit the complete Markdown plan and end planning.",
		parameters,
		executionMode: "sequential",
		async execute(_id, { markdown }, signal) {
			await runtime.submit(markdown, signal);
			return {
				content: [{ type: "text", text: `Plan submitted: ${runtime.outputPath}` }],
				details: { path: runtime.outputPath },
				terminate: true,
			};
		},
	};
}

import { fileURLToPath } from "node:url";
import type { InteractionMode } from "../mode-controller.ts";

const documentation = `SeekBrain documentation (read only when the user asks about SeekBrain itself, its research workflow, or the example):

- Main documentation: ${fileURLToPath(new URL("../../../../docs/seekbrain.md", import.meta.url))}
- Examples: ${fileURLToPath(new URL("../../../../examples/03_Structural_Connectivity_Analysis/", import.meta.url))}
  SeekBrain calls seekbrain_study_run to analyze the data in source_data/ according to query.md and generate a report.
- When asked about SeekBrain's capabilities (Overview), modes (Interaction Modes), agent roles and study stages (Research Workflow), or analysis recipes (Recipes), read the corresponding section of the main documentation.
- When asked about the example, read query.md and source_data/dataset_meta.json in the example directory.`;

interface PromptOptions {
  customPrompt?: string;
  sections: Record<string, string>;
}
/** Update only SeekBrain's own sections; preserve Pi's tools, project context and skills. */
export function applyAssistantPrompt(options: PromptOptions, input: {
  common: string; research: string; mode: InteractionMode; context: string; nonInteractive?: boolean;
}): void {
  if (!options.customPrompt) options.sections.docs = documentation;
  options.sections.seekbrain_context = [input.context,
    input.nonInteractive ? "This is a non-interactive request. Complete its requested scope without routine approval. If essential information is missing, report the specific limitation; do not invent inputs or outputs." : "",
  ].filter(Boolean).join("\n\n");
  options.sections.research_request = input.common.trim();
  const research = input.research.trim();
  const workflow: Record<InteractionMode, string> = {
    ask: "Answer questions and discuss research through conversation, reading and retrieval. Keep user files and environments unchanged. Provide drafts in chat.",
    plan: "Discuss and refine plans with the user. For plan files, use seekbrain_plan_generate. Respect the requested formats and stop after planning.",
    research,
    "deep-research": [
      research,
      "After each study round, read the report and relevant validation evidence. Use seekbrain_research_decide to continue or finish with a brief reason. Continue only for a concrete unresolved question within the user's scope and resources. Reuse completed work and follow the saved next_tool after an interruption.",
    ].join("\n\n"),
  };
  options.sections.seekbrain_workflow = workflow[input.mode];
}

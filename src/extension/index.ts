/** SeekBrain terminal entry: modes, activity and actual outputs. */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import registerSeekBrain from "./seekbrain-extension.ts";
import { applySeekBrainDefaults } from "./tui/extension-defaults.ts";
import { activateSetupPrimaryModel, runPiSetupWizard } from "./tui/setup-wizard.ts";
import { registerModeCommands } from "./runtime/mode-controller.ts";
import { applyAssistantPrompt } from "./runtime/shared/assistant-prompt.ts";
import type { SeekBrainRuntimeOptions } from "./runtime/runtime-options.ts";
export * from "./existing-pi-agent-adapter.ts";
export * from "./public-web-search.ts";
export * from "./scientific-inspiration-tool.ts";
export * from "./scientific-inspiration-search.ts";
export * from "./tool-adapter.ts";
export * from "./runtime-hooks.ts";
export * from "./commands/system-commands.ts";
export * from "./commands/show-command.ts";
export * from "./commands/save-skill-command.ts";
export * from "./commands/report-command.ts";
export * from "./tui/code-review-tui.ts";
export * from "./tui/review-selectors.ts";
export * from "./tui/transparency-card.ts";
export { default as registerSeekBrainTools } from "./seekbrain-extension.ts";


const PROMPT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "prompts");
const ASSISTANT_PROMPT = readFileSync(join(PROMPT_DIR, "assistant.md"), "utf8");
const RESEARCH_PROMPT = readFileSync(join(PROMPT_DIR, "research.md"), "utf8");
export default function registerSeekBrainEntry(pi: ExtensionAPI, options: SeekBrainRuntimeOptions = {}) {
  const env = { ...(options.env ?? process.env) };
  const mode = registerModeCommands(pi, env);
  registerSeekBrain(pi, { ...options, env });
  let setupRunning = false;
  async function openSetup(context: any) {
    if (setupRunning) return; setupRunning = true;
    try { const result = await runPiSetupWizard(context, { onPrimaryChanged: reference => activateSetupPrimaryModel(pi, context, reference) }); context.ui.notify(result.ready ? "Setup saved" : "Setup closed", result.ready ? "info" : "warning"); }
    catch (error) { context.ui.notify(String(error), "error"); }
    finally { setupRunning = false; if (env.SEEKBRAIN_SETUP === "1") context.shutdown(); }
  }
  pi.registerCommand("seekbrain", { description: "Switch to Research", handler: async (args, context) => {
    await mode.switchTo("research", context); pi.appendEntry("seekbrain-mode", { mode: mode.mode, project: mode.project });
    context.ui.setStatus("seekbrain-mode", "Research"); if (args.trim()) pi.sendUserMessage(args.trim());
  } });
  for (const name of ["setup", "seekbrain-setup"]) pi.registerCommand(name, { description: "Configure API, models, and research source", handler: async (_args, context) => openSetup(context) });
  pi.on("before_agent_start", async (event, context) => {
    pi.setActiveTools(pi.getAllTools().map(tool => tool.name).filter(name => mode.allows(name)));
    applyAssistantPrompt(event.systemPromptOptions, { common: ASSISTANT_PROMPT, research: RESEARCH_PROMPT,
      mode: mode.mode, context: mode.prompt(), nonInteractive: env.SEEKBRAIN_NON_INTERACTIVE === "1" });
  });
  // Pi reserves the preamble in before_agent_start. Change only its default introduction for research requests.
  pi.on("context_with_system", ({ messages }) => {
    if (mode.mode !== "research" && mode.mode !== "deep-research") return;
    const first = messages[0];
    if (first?.role !== "system" || !first.sections?.preamble?.startsWith("You are SeekBrain Coding Agent,")) return;
    first.sections.preamble = "SeekBrain typically discusses the research question with the user to understand their goals, then uses seekbrain_study_run to explore the data, plan and execute the analysis, and generate a research report.";
    return { messages };
  });
  pi.on("session_start", async (_event, context) => {
    applySeekBrainDefaults(context);
    pi.setActiveTools(pi.getAllTools().map(tool => tool.name).filter(name => mode.allows(name)));
    if (env.SEEKBRAIN_SETUP === "1") await openSetup(context);
  });
}

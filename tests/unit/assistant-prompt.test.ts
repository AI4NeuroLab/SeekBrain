import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { applyAssistantPrompt } from "../../src/extension/runtime/shared/assistant-prompt.ts";
import { ModeController, MODE_LABELS, type InteractionMode } from "../../src/extension/runtime/mode-controller.ts";
import { buildPiLaunchSpec, buildTaskPrompt, parseArgs } from "../../src/cli/cli.mjs";

const common = readFileSync(new URL("../../prompts/assistant.md", import.meta.url), "utf8");
const research = readFileSync(new URL("../../prompts/research.md", import.meta.url), "utf8");
const native = await import(new URL("../../node_modules/@earendil-works/pi-coding-agent/dist/core/system-prompt.js", import.meta.url).href);
const modes = Object.keys(MODE_LABELS) as InteractionMode[];
function fixture() {
  return { cwd: "/tmp/user-workspace", selectedTools: ["read"],
    contextFiles: [{ path: "/tmp/user-workspace/AGENTS.md", content: "Use the user's biological replicate convention." }],
    skills: [{ name: "neuroscience-background", description: "Inspect background knowledge", filePath: "/tmp/skills/background/SKILL.md", baseDir: "/tmp/skills/background", disableModelInvocation: false, sourceInfo: {} }],
    sections: { unrelated_extension: "Existing extension context" },
  };
}
describe("SeekBrain main prompt integration", () => {
  it.each(modes)("preserves Pi context and skills and only describes the current workflow in %s", mode => {
    const controller = new ModeController(); controller.mode = mode; controller.project = "/tmp/current-study";
    const options = fixture();
    applyAssistantPrompt(options, { common, research, mode, context: controller.prompt() });
    const text = native.buildSystemPrompt(options);
    expect(text).toContain("Use the user's biological replicate convention."); expect(text).toContain("/tmp/user-workspace");
    expect(text).toContain("Existing extension context"); expect(text).toContain("/tmp/skills/background/SKILL.md");
    expect(text).toContain("<docs>\nSeekBrain documentation");
    expect(text).not.toContain("Pi documentation");
    expect(text).toContain("03_Structural_Connectivity_Analysis");
    expect(text).toContain("SeekBrain calls seekbrain_study_run");
    expect(text.match(/<docs>/g)).toHaveLength(1);
    const context = text.indexOf("<seekbrain_context>");
    const request = text.indexOf("<research_request>");
    const workflow = text.indexOf("<seekbrain_workflow>");
    expect(context).toBeGreaterThan(text.indexOf("</cwd>"));
    expect(request).toBeGreaterThan(context);
    expect(workflow).toBeGreaterThan(request);
    expect(text).toContain(`<seekbrain_context>\nCurrent mode: ${MODE_LABELS[mode]}.\nCurrent project: /tmp/current-study.\n</seekbrain_context>`);
    expect(text).toContain(common.trim());
    expect(text).not.toMatch(/<seekbrain>|<seekbrain_research>|The four user modes|seekbrain_research_start/);
    const rules = text.slice(workflow);
    const fullStudy = mode === "research" || mode === "deep-research";
    expect(rules.includes("seekbrain_study_run")).toBe(fullStudy);
    expect(rules.includes("seekbrain_report_generate")).toBe(fullStudy);
    expect(rules.includes("seekbrain_plan_generate")).toBe(mode !== "ask");
    expect(rules.includes("seekbrain_research_decide")).toBe(mode === "deep-research");
    if (mode === "research") {
      expect(rules).toBe(`<seekbrain_workflow>\n${research.trim()}\n</seekbrain_workflow>`);
      expect(rules).toContain("Prioritize using the SeekBrain workflow to address the user's research needs.\n\nUsage guidelines:");
      expect(rules).toContain("- Use Bash, Python");
    }
  });
  it("replaces only owned sections when switching modes, without accumulating old workflow or project instructions", () => {
    const options = fixture(); const controller = new ModeController();
    applyAssistantPrompt(options, { common, research, mode: "research", context: controller.prompt() });
    controller.mode = "ask"; controller.project = "/tmp/second-study";
    applyAssistantPrompt(options, { common, research, mode: "ask", context: controller.prompt() });
    const text = native.buildSystemPrompt(options);
    expect(text).toContain("Current mode: Ask"); expect(text).not.toContain("Current mode: Research");
    expect(text.slice(text.indexOf("<seekbrain_workflow>"))).not.toContain("seekbrain_study_run");
    expect(text).toContain("Existing extension context");
    expect(text.match(/<research_request>/g)).toHaveLength(1);
    expect(text.match(/<seekbrain_workflow>/g)).toHaveLength(1);
    controller.mode = "deep-research";
    applyAssistantPrompt(options, { common, research, mode: controller.mode, context: controller.prompt() });
    expect(native.buildSystemPrompt(options)).toContain("seekbrain_research_decide");
    controller.mode = "research";
    applyAssistantPrompt(options, { common, research, mode: controller.mode, context: controller.prompt() });
    expect(native.buildSystemPrompt(options)).not.toContain("seekbrain_research_decide");
  });
  it("keeps automation instructions in runtime context rather than wrapping the user's request in a workflow", () => {
    for (const mode of ["ask", "plan", "research"] as InteractionMode[]) {
      const options = fixture(); const controller = new ModeController(); controller.mode = mode;
      applyAssistantPrompt(options, { common, research, mode, context: controller.prompt(), nonInteractive: true });
      expect(native.buildSystemPrompt(options)).toContain("Complete its requested scope without routine approval");
      expect(buildTaskPrompt({ query: "Explain these observations", interactionMode: mode }, "/tmp")).toBe("Explain these observations");
    }
  });
  it("keeps leading option-like text and @ references as literal user messages", async () => {
    const { parseArgs: parsePiArgs } = await import(new URL("../../node_modules/@earendil-works/pi-coding-agent/dist/cli/args.js", import.meta.url).href);
    for (const query of ["--sample-option", "@References explain this material"]) {
      const spec = buildPiLaunchSpec(parseArgs(["run", "--mode", "ask", "--query", query]), { cwd: process.cwd(), homeDir: "/tmp/no-seekbrain-user-config", env: {} });
      const parsed = parsePiArgs(spec.args.slice(1));
      expect(parsed.messages).toHaveLength(1); expect(parsed.messages[0].trim()).toBe(query);
      expect(parsed.fileArgs).toEqual([]); expect(parsed.unknownFlags.has("sample-option")).toBe(false);
    }
  });
  it("launches a plain user message without an entry asset or template", () => {
    const spec = buildPiLaunchSpec(parseArgs(["run", "--mode", "ask", "--query", "Explain this result"]), { cwd: process.cwd(), homeDir: "/tmp/no-seekbrain-user-config", env: {} });
    expect(spec.args.at(-1)).toBe("Explain this result"); expect(spec.args).not.toContain("--prompt-template");
    expect(spec.paths).not.toHaveProperty("entryPrompt"); expect(spec.args.some((arg: string) => arg.includes("/entry"))).toBe(false);
    expect(spec.env.SEEKBRAIN_INTERACTION_MODE).toBe("ask");
  });
});

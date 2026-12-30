import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createJiti } from "jiti";
import { visibleWidth } from "@earendil-works/pi-tui";

const jiti = createJiti(import.meta.url);
const { default: registerSeekBrain } = await jiti.import("../src/extension/index.ts");
const entrySource = await readFile(new URL("../src/extension/index.ts", import.meta.url), "utf8");
const shutdownLines = entrySource.split("\n").filter((line) => line.includes("context.shutdown()"));
assert.ok(shutdownLines.length > 0, "standalone seekbrain setup must still close its owned Pi session");
assert.ok(shutdownLines.every((line) => line.includes("SEEKBRAIN_SETUP")), "/seekbrain-setup must never unconditionally shut down the current session");

const handlers = new Map();
const commands = new Map();
const tools = new Map();
const pi = {
  on(event, handler) {
    const list = handlers.get(event) || [];
    list.push(handler);
    handlers.set(event, list);
  },
  registerCommand(name, command) { commands.set(name, command); },
  registerTool(tool) { tools.set(tool.name, tool); },
  getAllTools() { return ["read", "write", "bash", "seekbrain_plan_generate", "seekbrain_execution_run"].map(name => ({name})); },
  setActiveTools() {},
  sendUserMessage() {},
  async appendEntry() {},
  sendMessage() {},
};
registerSeekBrain(pi);

const statuses = [];
const notifications = [];
const widgets = [];
let headerFactory;
const testTheme = {
  fg(_style, value) { return value; },
  bold(value) { return value; },
};
const ctx = {
  cwd: process.cwd(),
  hasUI: true,
  isIdle() { return true; },
  async waitForIdle() {},
  ui: {
    setTheme() { return { success: true }; },
    setHeader(factory) { headerFactory = factory; },
    setTitle() {},
    setWidget(name) { widgets.push(name); },
    setStatus(name, value) { statuses.push([name, value]); },
    notify(message) { notifications.push(message); },
  },
};

const sessionStart = handlers.get("session_start").at(-1);
const beforeAgentStart = handlers.get("before_agent_start").at(-1);
assert.equal(typeof sessionStart, "function");
assert.equal(typeof beforeAgentStart, "function");

await sessionStart({}, ctx);
assert.equal(typeof headerFactory, "function");
const header = headerFactory({}, testTheme);
const compactHeader = header.render(160).join("\n");
const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
assert.ok(compactHeader.startsWith(`╭─ SeekBrain v${version} `));
assert.match(compactHeader, /█▀▀ █▀▀ █▀▀ █▄▀/);
assert.match(compactHeader, /READY/);
assert.match(compactHeader, /SCIENTIFIC RESEARCH AGENT/);
assert.match(compactHeader, /Ask.*Plan.*Research.*Deep Research/);
assert.match(compactHeader, /Type below to begin.*ctrl\+o guide.*\/setup models/);
assert.doesNotMatch(compactHeader, /\/entry/);
assert.doesNotMatch(compactHeader, /LOADED/);
for (const width of [1, 8, 48, 80, 160]) {
  assert.ok(header.render(width).every((line) => visibleWidth(line) <= width), `header must fit ${width} columns`);
}
header.setExpanded(true);
const expandedHeader = header.render(160).join("\n");
assert.match(expandedHeader, /START.*Type a question, discuss a plan, or request an analysis/s);
assert.match(expandedHeader, /MODES.*\/ask.*\/plan.*\/research/s);
assert.match(expandedHeader, /MODELS.*\/setup/s);
assert.match(expandedHeader, /LOADED.*mode controls.*task activity.*usage footer/s);
assert.doesNotMatch(expandedHeader, /\/entry/);

for (const handler of handlers.get("session_start").slice(0, -1)) await handler({}, ctx);
const { buildSystemPrompt, buildSystemPromptSections } = await import(new URL("../node_modules/@earendil-works/pi-coding-agent/dist/core/system-prompt.js", import.meta.url));
async function mainPrompt() {
  const systemPromptOptions = { cwd: ctx.cwd, sections: { project_test: "Existing project instructions" }, selectedTools: ["read"], contextFiles: [{ path: "/tmp/AGENTS.md", content: "Keep donor identity intact" }] };
  assert.equal(await beforeAgentStart({ systemPromptOptions }, ctx), undefined);
  const text = buildSystemPrompt(systemPromptOptions);
  assert.match(text, /Existing project instructions/);
  assert.match(text, /Keep donor identity intact/);
  return { systemPrompt: text };
}
const requestContext = handlers.get("context_with_system").at(-1);
async function requestPreamble(customPrompt) {
  const sections = buildSystemPromptSections({ cwd: ctx.cwd, selectedTools: ["read"], customPrompt });
  const original = { ...sections };
  const messages = [{ role: "system", content: "", sections }];
  const result = await requestContext({ messages }, ctx);
  const sent = (result?.messages ?? messages)[0].sections;
  assert.deepEqual({ ...sent, preamble: original.preamble }, original);
  return sent.preamble;
}
assert.match(await requestPreamble(), /^SeekBrain typically discusses .*seekbrain_study_run/);
assert.equal(await requestPreamble("Custom introduction"), "Custom introduction");
let prompt = await mainPrompt();
assert.match(prompt.systemPrompt, /Current mode: Research/);
assert.match(prompt.systemPrompt, /<seekbrain_context>[\s\S]*<research_request>[\s\S]*<seekbrain_workflow>/);
assert.match(prompt.systemPrompt, /seekbrain_study_run/);
assert.doesNotMatch(prompt.systemPrompt, /seekbrain_research_decide/);
assert.equal(widgets.length, 0);
for (const name of ["ask", "plan", "research", "deep-research", "setup", "seekbrain-setup"]) assert.ok(commands.has(name));
assert.equal(commands.has("neuro"), false);
await commands.get("plan").handler("", ctx);
assert.doesNotMatch(await requestPreamble(), /seekbrain_study_run/);
prompt = await mainPrompt();
assert.match(prompt.systemPrompt, /Current mode: Plan/);
assert.deepEqual(statuses.at(-1), ["seekbrain-mode", "Plan"]);
assert.equal(tools.has("seekbrain_research_start"), false);
assert.doesNotMatch(prompt.systemPrompt, /seekbrain_research_start/);
for (const name of ["seekbrain_study_run", "seekbrain_plan_generate", "seekbrain_execution_run", "seekbrain_report_generate"]) {
  assert.equal(typeof tools.get(name).renderResult, "function");
  assert.equal(tools.get(name).renderShell, "self");
}
await commands.get("ask").handler("", ctx);
prompt = await mainPrompt(); assert.match(prompt.systemPrompt, /Current mode: Ask/);
assert.match(prompt.systemPrompt, /Keep user files and environments unchanged/);
assert.match(prompt.systemPrompt, /<docs>[\s\S]*SeekBrain calls seekbrain_study_run[\s\S]*<\/docs>/);
const askInstructions = prompt.systemPrompt.replace(/<docs>[\s\S]*?<\/docs>/, "");
assert.doesNotMatch(askInstructions, /seekbrain_study_run|seekbrain_plan_generate|seekbrain_report_generate|seekbrain_research_decide/);
await commands.get("deep-research").handler("", ctx);
assert.equal(notifications.at(-1), "Deep Research");
prompt = await mainPrompt();
assert.match(prompt.systemPrompt, /Current mode: Deep Research/);
assert.match(prompt.systemPrompt, /seekbrain_research_decide/);
await commands.get("research").handler("", ctx);
assert.deepEqual(statuses.at(-1), ["seekbrain-mode", "Research"]);
assert.equal(widgets.length, 0, "mode changes must not add a duplicate activity widget");
console.log("SeekBrain mode commands, native context and inline study tools verified");

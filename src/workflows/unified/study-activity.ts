import { basename, relative, resolve, isAbsolute } from "node:path";
import type { Action, Phase, Stage, Status, StudyView } from "./activity-view.ts";

type Json = Record<string, any>;
const clean = (s: string, limit = 90) => s.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, limit);
const leaf = (path: unknown, limit?: number) => typeof path === "string" ? clean(basename(path.replaceAll("\\", "/")), limit) : "";

// Only extract safe labels. Never forward script bodies, query strings, tool output or credentials.
function commandLabel(command: unknown) {
  const line = typeof command === "string" ? command.split("\n", 1)[0].trim().replace(/^pwd\s*;\s*/, "") : "";
  if (!line.includes("&&")) return simpleCommandLabel(line);

  // Only split simple AND lists. Never treat quoted text or nested shell syntax as commands.
  const labels: string[] = [];
  let quote = "", start = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && quote !== "'") { i++; continue; }
    if (quote) {
      if (c === quote) quote = "";
      else if (quote === '"' && (c === "`" || c === "$" && "({".includes(line[i + 1]))) return simpleCommandLabel(line);
      continue;
    }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === "#" && (i === start || /[\s&<>]/.test(line[i - 1]))) break;
    if ("`(){};|".includes(c) || line.startsWith("[[", i) || line.startsWith("$'", i)) return simpleCommandLabel(line);
    if (!line.startsWith("&&", i)) continue;
    const part = line.slice(start, i).trim();
    if (!part || line[i + 2] === "&") return simpleCommandLabel(line);
    labels.push(simpleCommandLabel(part));
    start = i + 2;
    i++;
  }
  const last = line.slice(start).trim();
  if (quote || !last || last.startsWith("#")) return simpleCommandLabel(line);
  return [...labels, simpleCommandLabel(last)].join(" && ");
}

function simpleCommandLabel(line: string) {
  const python = /^(?:"?\$SEEKBRAIN_PYTHON"?|(?:[\w./-]+\/)?python(?:3(?:\.\d+)?)?)(?:\s+|$)(.*)$/.exec(line);
  if (python) {
    const script = /^["']?([\w./-]+\.py)(?:["']?\s|["']?$)/.exec(python[1]);
    return script ? "python " + leaf(script[1]) : "Python";
  }
  const executable = /^[\w./-]+(?=\s|$)/.exec(line)?.[0];
  return executable ? leaf(executable) + (line.length > executable.length ? " …" : "") : "shell command";
}

function label(tool: string, args: Json, phase: Phase, planFile?: string): Pick<Action, "kind" | "target"> {
  const path = leaf(args?.path);
  switch (tool) {
    case "read":
      if (path === "SKILL.md") return { kind: "recipe", target: leaf(args.path.replace(/[\\/]SKILL\.md$/, ""), 255) };
      return { kind: /\.(png|jpe?g|webp|gif|svg)$/i.test(path) ? "image" : "read", target: path };
    case "write": case "edit": case "grep": return { kind: tool, target: path || undefined };
    case "ls": case "find": return { kind: "ls", target: (path || ".") + "/" };
    case "bash": return { kind: "run", target: commandLabel(args?.command) };
    case "seekbrain_literature_search": return { kind: "literature" };
    case "web_search": return { kind: "web" };
    case "fetch_content": return { kind: "fetch" };
    case "get_search_content": return { kind: "search" };
    case "finish_plan": return { kind: "plan", target: leaf(planFile) || "plan.md" };
    default: return tool.startsWith("finalize_") ? { kind: "finalize", target: phase } : { kind: "tool" };
  }
}

export class StudyActivity {
  private view: StudyView;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private active = new Map<string, Stage>();
  private publish: (view: StudyView) => void;
  constructor(root: string, round: number | undefined, publish: (view: StudyView) => void) {
    this.publish = publish;
    this.view = { root, round, stages: [] };
  }

  private send(immediate = false) {
    if (this.closed || (this.timer && !immediate)) return;
    if (this.timer) clearTimeout(this.timer);
    const flush = () => {
      this.timer = undefined;
      try { this.publish(structuredClone(this.view)); } catch { /* UI must not interrupt an analysis. */ }
    };
    if (immediate) flush();
    else this.timer = setTimeout(flush, 100);
  }

  private begin(phase: Phase) {
    let stage = this.view.stages.find(s => s.phase === phase);
    if (!stage) {
      stage = { phase, start: Date.now(), status: "running", count: 0, actions: [], files: [] };
      this.view.stages.push(stage);
    } else if (stage.end !== undefined) {
      stage.start += Date.now() - stage.end;
      delete stage.end;
      stage.status = "running";
    }
    return stage;
  }

  start(phase: Phase) {
    this.begin(phase);
    this.send(true);
  }

  files(phase: Phase, paths: unknown[]) {
    const stage = this.view.stages.find(s => s.phase === phase);
    if (!stage) return;
    for (const path of paths) {
      if (typeof path !== "string" || !path || stage.files.length >= 32) continue;
      const rel = relative(this.view.root, resolve(this.view.root, path));
      if (!rel || isAbsolute(rel) || /^\.\.(?:[\\/]|$)/.test(rel) || rel.startsWith(".seekbrain")) continue;
      if (!stage.files.includes(rel)) stage.files.push(rel);
    }
    this.send();
  }

  private end(stage: Stage, status: Status) {
    stage.status = status;
    stage.end = Date.now();
    for (const action of stage.actions) if (action.status === "running") action.status = "interrupted";
  }

  reuseAnalysis() {
    const stage = this.view.stages.find(s => s.phase === "Analysis");
    if (stage && !stage.count) this.end(stage, "reused");
  }

  complete(phase: Phase, result: Json, reused = false) {
    const stage = this.view.stages.find(s => s.phase === phase);
    if (!stage) return;
    if (phase === "Plan") this.files(phase, result.plan_paths || [result.plan_path]);
    if (phase === "Report" || phase === "Decision") {
      this.files(phase, [result.report_path || result.report?.path, result.pdf_path || result.report?.pdf_path]);
      stage.exporting = false;
    }
    const tasks = result.graph?.tasks || [];
    const failed = result.ok === false || (tasks.length > 0 && tasks.every((t: Json) => t.status === "failed"));
    const partial = result.partial || result.report_status === "draft" || result.graph?.status === "complete_with_failures"
      || result.pdf_export?.ok === false || result.needs_formulation || result.needs_plan_selection;
    const status = failed ? "failed" : partial ? "partial" : result.reused || reused ? "reused" : "complete";
    if (phase === "Analysis") {
      const validation = this.view.stages.find(s => s.phase === "Validation");
      if (validation && !validation.end) this.end(validation, status);
      if (validation && partial) validation.status = status;
    }
    if (!stage.end) this.end(stage, status);
    if (failed || partial) stage.status = status;
    this.send(true);
  }

  exporting(phase: "Report" | "Decision") {
    this.begin(phase).exporting = true;
    this.send(true);
  }

  // Each subagent (including parallel tasks and retries) has its own stream indices and call IDs.
  observe(phase: Phase, task?: string, planFile?: string) {
    const key = task || "";
    const previous = this.active.get(key);
    const stage = this.begin(phase);
    this.active.set(key, stage);
    if (previous && previous !== stage && ![...this.active.values()].includes(previous)) this.end(previous, "complete");
    this.send(true);
    const calls = new Map<string, Action>();
    const drafts = new Map<number, Action>();
    const add = (name: string, args: Json) => {
      const action: Action = { ...label(name, args, phase, planFile), status: "running", task: task === "analysis" ? undefined : task };
      stage.actions.push(action);
      stage.count++;
      if (stage.actions.length > 300) {
        const i = stage.actions.findIndex(a => a.status !== "running");
        if (i >= 0) stage.actions.splice(i, 1);
      }
      return action;
    };
    return (event: Json) => {
      if (this.closed) return;
      if (event.type === "message_update") {
        const delta = event.assistantMessageEvent;
        if (!delta?.type?.startsWith("toolcall_")) return;
        const index = delta.contentIndex;
        const call = delta.toolCall || delta.partial?.content?.[index];
        if (!call || !["write", "edit", "finish_plan"].includes(call.name)) return;
        let action = drafts.get(index);
        if (!action) {
          action = add(call.name, call.arguments);
          drafts.set(index, action);
          this.send();
        } else if (!action.target && call.arguments?.path) {
          Object.assign(action, label(call.name, call.arguments, phase, planFile));
          this.send();
        }
        if (call.id && action.status === "running") calls.set(call.id, action);
        return;
      }
      if (event.type === "message_start" && event.message?.role === "assistant") {
        for (const action of drafts.values()) if (action.status === "running") action.status = "interrupted";
        drafts.clear();
      }
      if (event.type === "tool_execution_start") {
        const action = calls.get(event.toolCallId) || add(event.toolName, event.args);
        Object.assign(action, label(event.toolName, event.args, phase, planFile));
        calls.set(event.toolCallId, action);
        this.send();
      }
      if (event.type === "tool_execution_end") {
        const action = calls.get(event.toolCallId);
        if (!action) return;
        action.status = event.isError || event.result?.isError ? "failed" : "complete";
        calls.delete(event.toolCallId);
        this.send();
      }
    };
  }

  finish(status: Status) {
    this.closed = true;
    clearTimeout(this.timer);
    for (const stage of this.view.stages) if (!stage.end) this.end(stage, status);
    return this.view;
  }
}

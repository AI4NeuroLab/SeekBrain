import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { StudyActivity } from "../src/workflows/unified/study-activity.ts";
import { actionRows, describe } from "../src/workflows/unified/activity-view.ts";
import { studyRenderers } from "../src/extension/tui/study-renderers.ts";

const project = resolve("test-study");
function call(emit, toolName, args, id = "id", isError = false) {
  emit({ type: "tool_execution_start", toolCallId: id, toolName, args });
  emit({ type: "tool_execution_end", toolCallId: id, toolName, isError });
}

test("streamed file arguments, execution and final result count as one action", async () => {
  const snapshots = [];
  const activity = new StudyActivity(project, undefined, view => snapshots.push(view));
  const emit = activity.observe("Analysis", "analysis");
  const args = { path: "analysis.py", content: "PRIVATE BODY" };
  const delta = { type: "toolcall_delta", contentIndex: 0, partial: { content: [{ name: "write", id: "w", arguments: args }] } };
  for (let i = 0; i < 1000; i++) emit({ type: "message_update", assistantMessageEvent: delta });
  await delay(130);
  assert.equal(snapshots.length, 2);
  const live = snapshots.at(-1).stages[0].actions[0];
  assert.equal(describe(live), "Writing analysis.py…");
  call(emit, "write", args, "w");
  activity.files("Analysis", ["figure.png", "../outside", ".seekbrain/private", "figure.png"]);
  activity.complete("Analysis", {});
  const final = activity.finish("complete");
  assert.equal(final.stages[0].count, 1);
  assert.deepEqual(final.stages[0].files, ["figure.png"]);
  assert.equal(describe(final.stages[0].actions[0]), "Wrote analysis.py");
  assert.equal(live.status, "running");
  assert.doesNotMatch(JSON.stringify(snapshots), /PRIVATE BODY/);
});

test("safe labels, grouping, failed attempts and Ctrl+O", () => {
  const activity = new StudyActivity(project, 2, () => {});
  const emit = activity.observe("Plan");
  call(emit, "read", { path: "/input/a" });
  call(emit, "read", { path: "/input/b" });
  call(emit, "bash", { command: 'pwd; "$SEEKBRAIN_PYTHON" - <<\'PY\'\nPRIVATE\nPY' });
  call(emit, "bash", { command: '"$SEEKBRAIN_PYTHON" plot_pmd.py --token PRIVATE' });
  call(emit, "seekbrain_literature_search", { query: "PRIVATE" }, "lookup", true);
  call(emit, "read", { path: "raster_psth.png" });
  call(emit, "finish_plan", { markdown: "PRIVATE" });
  activity.complete("Plan", { plan_paths: ["plan.md"] });
  const study = activity.finish("complete");
  assert.equal(study.stages[0].count, 7);
  assert.equal(actionRows(study.stages[0], false).visible.length, 5);
  assert.equal(actionRows(study.stages[0], false).omitted, 2);
  const grouped = actionRows({ ...study.stages[0], actions: study.stages[0].actions.slice(0, 2), count: 2 }, false);
  assert.equal(describe(grouped.visible[0].action, grouped.visible[0].count), "Read 2 files");
  const theme = { fg: (_, text) => text, bold: text => text };
  const render = expanded => studyRenderers("seekbrain_study_run").renderResult(
    { details: { study }, content: [] }, { expanded, isPartial: false }, theme, { state: {}, outputPad: 1 },
  ).render(44).join("\n");
  assert.doesNotMatch(render(false), /PRIVATE|Ran Python|seekbrain_study/);
  const full = render(true);
  assert.match(full, /Round 2/);
  assert.match(full, /Ran Python/);
  assert.match(full, /Ran python plot_pmd.py/);
  assert.match(full, /Viewed raster_psth.png/);
  assert.match(full, /literature · failed/);
  assert.doesNotMatch(full, /PRIVATE/);
});

test("Bash AND lists keep one action and summarize each command without exposing arguments", () => {
  const cases = [
    ["cd /PRIVATE && python scripts/analysis.py --token PRIVATE", "cd … && python analysis.py"],
    ["cd /PRIVATE&&python3 analysis.py", "cd … && python analysis.py"],
    ['pwd; cd "a && PRIVATE" && "$SEEKBRAIN_PYTHON" "src/fit.py" --key PRIVATE', "cd … && python fit.py"],
    ["cd 'a && PRIVATE' && ls -a && python3.12 /PRIVATE/plot.py", "cd … && ls … && python plot.py"],
    ['echo "a && PRIVATE"', "echo …"],
    ["echo 'a && PRIVATE'", "echo …"],
    ['echo "a \\" && PRIVATE" && pwd', "echo … && pwd"],
    ["echo a\\&\\&PRIVATE && pwd", "echo … && pwd"],
    ["echo ok # && PRIVATE", "echo …"],
    ["echo ok &&# comment && PRIVATE", "echo …"],
    ['echo "$(pwd && PRIVATE)"', "echo …"],
    ["echo $(pwd && PRIVATE)", "echo …"],
    ["echo `pwd && PRIVATE`", "echo …"],
    ["echo 'unclosed && PRIVATE", "echo …"],
    ["cd /PRIVATE &&", "cd …"],
    ["cd /PRIVATE && python - <<'PY'\nPRIVATE && PRIVATE\nPY", "cd … && Python"],
    ['python -c "a && PRIVATE" && pwd', "Python && pwd"],
    ["python /PRIVATE/analysis.py --token PRIVATE", "python analysis.py"],
    ["cd /PRIVATE", "cd …"],
  ];
  for (const [command, label] of cases) {
    const activity = new StudyActivity(project, undefined, () => {});
    call(activity.observe("Analysis"), "bash", { command });
    const stage = activity.finish("complete").stages[0];
    assert.equal(stage.count, 1);
    assert.equal(describe(stage.actions[0]), "Ran " + label, command);
    assert.doesNotMatch(JSON.stringify(stage.actions), /PRIVATE/);
  }
});

test("one Bash AND list keeps the original running and failed status", async () => {
  const snapshots = [];
  const activity = new StudyActivity(project, undefined, view => snapshots.push(view));
  const emit = activity.observe("Analysis");
  const args = { command: "cd /PRIVATE && python analysis.py --token PRIVATE" };
  emit({ type: "tool_execution_start", toolCallId: "id", toolName: "bash", args });
  await delay(130);
  assert.equal(describe(snapshots.at(-1).stages[0].actions[0]), "Running cd … && python analysis.py…");
  emit({ type: "tool_execution_end", toolCallId: "id", toolName: "bash", isError: true });
  const stage = activity.finish("failed").stages[0];
  assert.equal(stage.count, 1);
  assert.equal(describe(stage.actions[0]), "Ran cd … && python analysis.py · failed");
  assert.doesNotMatch(JSON.stringify(snapshots), /PRIVATE/);
});

test("Web progress lists recipes separately within the usual five recent rows", () => {
  const activity = new StudyActivity(project, undefined, () => {});
  const emit = activity.observe("Plan");
  const longName = "ns_multi-" + "x".repeat(96);
  const names = [longName, "ns_a", "ns_b", "ns_other", "ns_other"];
  for (const name of names) call(emit, "read", { path: `/recipes/${name}/SKILL.md` });
  for (let i = 0; i < 5; i++) call(emit, "write", { path: `file${i}` });
  const stage = activity.finish("complete").stages[0];
  const options = { keepRecipes: true };
  for (let i = 0; i <= 5; i++) {
    const count = 5 + i;
    const { visible, omitted } = actionRows({ ...stage, count, actions: stage.actions.slice(0, count) }, false, options);
    assert.equal(visible.length, 5);
    assert.equal(omitted, i);
    assert.deepEqual(visible.filter(row => row.action.kind === "recipe").map(row => row.action.target), names.slice(i));
  }
  assert.equal(actionRows(stage, true, options).visible.length, 10);
});

test("validation, retry, reuse and cancellation retain completed work independently", () => {
  const activity = new StudyActivity(project, undefined, () => { throw new Error("disconnected"); });
  activity.start("Plan");
  activity.complete("Plan", { reused: true, plan_paths: ["plan.md"] });
  call(activity.observe("Analysis", "T1"), "write", { path: "code.py" });
  call(activity.observe("Validation", "T1"), "read", { path: "code.py" });
  call(activity.observe("Analysis", "T1"), "edit", { path: "code.py" });
  call(activity.observe("Validation", "T1"), "read", { path: "code.py" });
  activity.complete("Analysis", {});
  const emit = activity.observe("Report");
  emit({ type: "tool_execution_start", toolCallId: "r", toolName: "write", args: { path: "report.md" } });
  const view = activity.finish("interrupted");
  assert.deepEqual(view.stages.map(s => [s.phase, s.status, s.count]), [
    ["Plan", "reused", 0], ["Analysis", "complete", 2], ["Validation", "complete", 2], ["Report", "interrupted", 1],
  ]);
  assert.equal(view.stages.at(-1).actions[0].status, "interrupted");
  assert.deepEqual(view.stages[0].files, ["plan.md"]);
});

test("parallel tasks with identical call IDs remain independent", () => {
  const activity = new StudyActivity(project, 3, () => {});
  const a = activity.observe("Analysis", "T1"), b = activity.observe("Analysis", "T2");
  for (const emit of [a, b]) emit({ type: "tool_execution_start", toolCallId: "id", toolName: "ls", args: {} });
  b({ type: "tool_execution_end", toolCallId: "id", isError: true });
  a({ type: "tool_execution_end", toolCallId: "id" });
  activity.complete("Analysis", { graph: { status: "complete_with_failures" } });
  const stage = activity.finish("complete").stages[0];
  assert.equal(stage.status, "partial");
  assert.deepEqual(stage.actions.map(a => [a.task, a.status]), [["T1", "complete"], ["T2", "failed"]]);
});

test("workspace creation uses native tool display while study phases use the timeline", () => {
  assert.deepEqual(studyRenderers("seekbrain_research_start"), {});
  for (const name of ["seekbrain_study_run", "seekbrain_plan_generate", "seekbrain_execution_run", "seekbrain_report_generate"]) {
    assert.equal(typeof studyRenderers(name).renderResult, "function");
  }
});

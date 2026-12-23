import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createJiti } from "jiti";
import {
  dependencySummary, evidenceBytes, evidenceForPrompt, taskDetails, taskInventory,
} from "../src/workflows/unified/output-summary.ts";

const record = (path, kind = "data") => ({ path, kind, size: 1024, entry_type: "file", sha256: "a".repeat(64) });
const records = Array.from({ length: 3182 }, (_, i) => record("cache/" + i + ".npy"));
const validation = { decision: "skipped", limits: ["No independent validation."] };
function bundle(outputs) {
  const execution = { summary: "Found four groups." };
  return {
    execution_status: "complete", partial: false,
    evidence: [{ evidence_id: "a", outputs, validation, execution }],
    progress: [{ task_id: "a", outputs: [...outputs, record("withdrawn.csv")], status: "complete", validation, execution }],
    coverage: [{ task_id: "a", included: true, warnings: [] }],
  };
}

test("thousands of checkpoints do not crowd out findings or change persisted evidence", () => {
  const input = bundle([...records, record("plots/result.png", "figure"), record("analysis_notes.md", "markdown")]);
  const original = JSON.stringify(input);
  const summary = evidenceForPrompt(input, "/evidence.json");
  const text = JSON.stringify(summary);
  assert.ok(Buffer.byteLength(text) < 2000);
  assert.equal(text.split("Found four groups.").length, 2);
  assert.doesNotMatch(text, /sha256|withdrawn/);
  assert.equal(summary.evidence_path, "/evidence.json");
  assert.equal(summary.evidence[0].omitted_groups[0].count, 3182);
  assert.deepEqual(summary.evidence[0].outputs.map(o => o.path), ["plots/result.png", "analysis_notes.md"]);
  assert.deepEqual(summary.evidence[0].validation, validation);
  assert.equal(JSON.stringify(input), original);
});

test("many directories, non-ASCII paths, warnings and long summaries stay bounded", () => {
  const outputs = records.map((_, i) => record("文件夹" + i + "/data.npy"));
  const b = bundle(outputs);
  b.coverage[0].warnings = outputs.map(o => "Missing: " + o.path);
  const s = evidenceForPrompt(b, "full.json");
  assert.ok(Buffer.byteLength(JSON.stringify(s)) <= evidenceBytes);
  assert.equal(s.coverage[0].warning_count, outputs.length);
  assert.ok(s.evidence[0].omitted_count > 0);
  const huge = "数据".repeat(20000);
  b.evidence[0].execution.summary = huge;
  const fallback = evidenceForPrompt(b, "full.json");
  assert.equal(fallback.evidence_path, "full.json");
  assert.deepEqual(fallback.validation_by_task[0].validation, validation);
  assert.ok(Buffer.byteLength(JSON.stringify(fallback)) <= evidenceBytes);
  assert.equal(taskDetails(huge, "repair", "state.json").field, "repair");
  assert.equal(taskInventory(outputs, "state.json").full_inventory.field, "result.outputs");
});

test("explicit dependency paths stay visible even in a bulk group", () => {
  const path = records[3010].path;
  const s = dependencySummary([{ task_id: "a", outputs: records, validation }], "inputs.json", new Set([path]));
  assert.equal(s.inputs[0].outputs[0].path, path);
  assert.equal(s.inputs[0].omitted_count, records.length - 1);
  assert.equal(s.usable_inputs_path, "inputs.json");
});

test("validation, repair and report use compact lists and retain the full manifest", async t => {
  const { StudyWorkflow } = await createJiti(import.meta.url).import("../src/workflows/unified/study-workflow.ts");
  const cwd = await mkdtemp(join(tmpdir(), "sb-inventory-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const calls = [];
  let attempts = 0;
  const wf = new StudyWorkflow({ env: {}, directPlanCode: true, validationEnabled: async () => true,
    runAgent: async ({ stage, prompt, workDir }) => {
      calls.push({ stage, prompt });
      if (stage === "plan") {
        await writeFile(join(workDir, "plan.md"), "Test the output list.");
        return { plan_path: "plan.md" };
      }
      if (stage === "code") {
        await mkdir(join(workDir, "cache"), { recursive: true });
        for (const item of records.slice(0, 100)) await writeFile(join(workDir, item.path), "data");
        await writeFile(join(workDir, "results.csv"), "x\n1\n");
        return { summary: "Measured one sample." };
      }
      if (stage === "validation") return ++attempts === 1
        ? { decision: "retry", repair: "Check the sample." } : { decision: "accepted", limits: ["One sample."] };
      assert.equal(stage, "report");
      await writeFile(join(workDir, "report.md"), "# Test report");
      return { report_path: "report.md" };
    },
  });
  await wf.start({ cwd, projectPath: "study", request: "Analyze the observations" });
  const run = await wf.resolve(cwd, { projectPath: join(cwd, "study") });
  await wf.plan(run);
  await wf.execute(run);
  const result = await wf.report(run, undefined, undefined, undefined, { output_formats: ["markdown"] });
  assert.deepEqual(calls.map(c => c.stage), ["plan", "code", "validation", "code", "validation", "report"]);
  for (const { prompt } of calls.slice(2)) {
    assert.match(prompt, /results\.csv/);
    assert.match(prompt, /"omitted_count":100/);
    assert.doesNotMatch(prompt, /"sha256"/);
  }
  assert.ok(calls.at(-1).prompt.includes("One sample."));
  const full = JSON.parse(await readFile(result.evidence_path, "utf8"));
  assert.equal(full.evidence[0].outputs.length, 101);
  assert.ok(full.evidence[0].outputs.every(o => o.sha256.length === 64));
});

test("progress-only files cannot reappear as usable evidence", () => {
  const b = bundle([]);
  b.evidence = [];
  b.partial = true;
  b.progress[0].validation = { decision: "unreviewed", issues: ["Interrupted"] };
  b.coverage[0].included = false;
  const s = evidenceForPrompt(b, "manifest.json");
  assert.deepEqual(s.evidence, []);
  assert.equal(s.progress[0].validation.decision, "unreviewed");
  assert.equal(s.progress[0].output_count, 1);
  assert.doesNotMatch(JSON.stringify(s), /withdrawn\.csv/);
});

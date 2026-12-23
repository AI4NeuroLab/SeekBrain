import { dirname } from "node:path";
import type { OutputRecord } from "./outputs.ts";

type Json = Record<string, any>;

// Limits apply to serialized model input, never to the underlying records.
const inventoryBytes = 12 * 1024;
export const evidenceBytes = 24 * 1024;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export function summarizeOutputs(records: OutputRecord[], budget = inventoryBytes, requested = new Set<string>()) {
  // Group homogeneous batches (checkpoints, image tiles, etc.) without relying
  // on a generated script's choice of filenames or directory layout.
  const groups = new Map<string, { directory: string; kind: string; count: number; example: string }>();
  const key = (o: OutputRecord) => o.kind + "\0" + dirname(o.path);
  for (const o of records) {
    const id = key(o);
    const group = groups.get(id);
    if (group) group.count++;
    else groups.set(id, { directory: dirname(o.path), kind: o.kind, count: 1, example: o.path });
  }

  const pinned: OutputRecord[] = [], named: OutputRecord[] = [], other: OutputRecord[] = [];
  const batches: OutputRecord[] = [];
  for (const o of records) {
    if (requested.has(o.path)) pinned.push(o);
    else if (o.role) named.push(o);
    else if (records.length > 64 && groups.get(key(o))!.count > 16) batches.push(o);
    else other.push(o);
  }
  const outputs = [];
  const omitted_groups = [];
  // Reserve space for directory counts even when the individual names are long.
  let remaining = Math.floor(budget * 0.75);
  for (const bucket of [pinned, named, other, batches]) {
    for (const o of bucket) {
      const group = groups.get(key(o))!;
      // A large batch gets one example in its group instead of dozens of paths.
      if (bucket !== batches && remaining > 0) {
        const item = { path: o.path, kind: o.kind, role: o.role, entry_type: o.entry_type === "directory" ? "directory" : undefined };
        const size = bytes(item) + 1;
        if (size <= remaining) {
          remaining -= size;
          outputs.push(item);
          group.count--;
          continue;
        }
      }
      group.example = o.path;
    }
  }
  if (outputs.length === records.length) return { outputs };
  remaining += Math.floor(budget / 4);
  for (const group of groups.values()) {
    if (!group.count || remaining <= 0) continue;
    const size = bytes(group) + 1;
    if (size > remaining) continue;
    remaining -= size;
    omitted_groups.push(group);
  }
  return { outputs, omitted_count: records.length - outputs.length, omitted_groups };
}

// Missing or changed outputs can produce a warning for every file, including
// on the resume path, before a new report has been requested.
export function coverageForPrompt(coverage: Json[]) {
  return coverage.map(row => {
    const warnings = row.warnings || [];
    if (warnings.length <= 3 && bytes(warnings) <= 1024) return row;
    const sample = warnings.slice(0, 3).map((warning: string) => warning.slice(0, 240));
    return { ...row, warnings: sample, warning_count: warnings.length, warnings_abbreviated: true };
  });
}

// Only point to complete, filtered manifests. In particular, a task's raw
// result.outputs must never be interpreted as a list of usable evidence.
export function evidenceForPrompt(bundle: Json, evidencePath: string): Json {
  const perTask = Math.floor(inventoryBytes / Math.max(1, bundle.evidence.length));
  const included = new Set(bundle.evidence.map((e: Json) => e.evidence_id));
  const evidence = bundle.evidence.map((e: Json) => ({
    evidence_id: e.evidence_id, validation: e.validation, execution: e.execution,
    ...summarizeOutputs(e.outputs, perTask),
  }));
  // Coverage carries the availability warnings. Execution and validation are
  // already attached to each included task, so don't send them a second time.
  const progress = bundle.progress.map((p: Json) => ({
    task_id: p.task_id, status: p.status, output_count: p.outputs.length,
    ...(!included.has(p.task_id) ? { execution: p.execution, validation: p.validation } : {}),
  }));
  const coverage = coverageForPrompt(bundle.coverage);
  const compact = { ...bundle, evidence, progress, coverage };
  const reference = {
    evidence_path: evidencePath,
    inventory_note: "Look up specific entries in the JSON file as needed. Only evidence[].outputs lists usable files. Progress and omitted directory names do not authorize other files.",
  };
  if (evidence.some((e: Json) => e.omitted_count) || coverage.some(row => row.warnings_abbreviated)) Object.assign(compact, reference);
  if (bytes(compact) <= evidenceBytes) return compact;

  // Many tasks, warnings or a verbose model summary can exceed the budget
  // even without paths. Never cut JSON or silently drop scientific limits.
  const fallback = {
    ...reference, execution_status: bundle.execution_status, partial: bundle.partial,
    task_count: bundle.progress.length, evidence_count: evidence.length,
    required_check: "Before citing results, query the manifest for the relevant task's usable outputs, validation decision, limits and coverage warnings.",
  };
  const decisions = evidence.map((e: Json) => ({ evidence_id: e.evidence_id, validation: e.validation }));
  const withDecisions = { ...fallback, validation_by_task: decisions };
  return bytes(withDecisions) <= evidenceBytes ? withDecisions : fallback;
}

export function taskInventory(records: OutputRecord[], statePath: string) {
  const summary = summarizeOutputs(records);
  if (!summary.omitted_count) return summary.outputs;
  return { ...summary, full_inventory: { file: statePath, field: "result.outputs" },
    note: "Query selected entries as needed. A directory summary does not list every file." };
}

export function taskDetails(value: string | Json, field: string, statePath: string) {
  return bytes(value) <= inventoryBytes ? value : {
    file: statePath, field, note: "Large task details. Inspect the relevant entries in this field before proceeding.",
  };
}

export function dependencySummary(inputs: Json[], path: string, requested: Set<string>) {
  const perTask = Math.floor(inventoryBytes / Math.max(1, inputs.length));
  const summarized = inputs.map(({ outputs, ...info }) => ({
    ...info, ...summarizeOutputs(outputs, perTask, requested),
  }));
  const size = bytes(summarized);
  if (size <= evidenceBytes && !summarized.some(input => input.omitted_count)) return summarized;
  return { inputs: size <= evidenceBytes - 1024 ? summarized : undefined,
    usable_inputs_path: path,
    note: "Inspect relevant entries and their validation limits in this JSON file. Use only the listed dependency inputs." };
}

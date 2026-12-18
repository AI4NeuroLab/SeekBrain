import { readFile, writeFile, mkdir, rename, unlink, open, stat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { parseDocument, isMap } from "yaml";

export const MODELSCOPE_CONFIG_MIGRATION = "modelscope-defaults-2026-11-11-v1";
const updates = [
  [["workflow", "debug_disk_writes"], true],
  [["workflow", "seekbrain", "validation", "enabled"], false],
  [["workflow", "seekbrain", "plan_recipe_skills"], true],
  [["agents", "seekbrain_plan", "timeout_seconds"], 1800],
];
const optionalRead = async path => {
  try { return await readFile(path); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
};
async function atomicWrite(path, bytes, mode = 0o600) {
  const temp = `${path}.tmp-${randomUUID()}`;
  try { await writeFile(temp, bytes, { flag: "wx", mode }); await rename(temp, path); }
  finally { await unlink(temp).catch(() => {}); }
}

// Called only by ModelScope installation entry points, using the verified bundle's Node.
// Never import or invoke this as part of the GitHub installation flow.
export async function migrateModelscopeConfig({ cwd = process.cwd(), homeDir = homedir(), env = process.env } = {}) {
  const user = resolve(cwd, env.SEEKBRAIN_USER_CONFIG || join(homeDir, ".config", "seekbrain", "config.yaml"));
  const project = resolve(cwd, env.SEEKBRAIN_CONFIG || "seekbrain.config.yaml");
  const candidates = [user, ...((await optionalRead(project)) !== null ? [project] : [])];
  const canonical = await Promise.all(candidates.map(async path => {
    try { return await realpath(path); } catch (error) { if (error.code === "ENOENT") return path; throw error; }
  }));
  const paths = [...new Set(canonical)].sort();
  const locks = [], plans = [], written = [];
  try {
    for (const path of paths) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const lockPath = `${path}.seekbrain-migration-lock`;
      let lock;
      try { lock = await open(lockPath, "wx", 0o600); }
      catch (error) { if (error.code === "EEXIST") throw new Error(`Another configuration migration is active: ${path}`); throw error; }
      locks.push({ lock, lockPath });
      const markerPath = `${path}.seekbrain-migrations.json`;
      const markerBefore = await optionalRead(markerPath);
      let marker;
      try { marker = markerBefore ? JSON.parse(markerBefore.toString("utf8")) : { schema_version: 1, completed: [] }; }
      catch { throw new Error(`Invalid configuration migration record: ${markerPath}`); }
      if (marker.schema_version !== 1 || !Array.isArray(marker.completed) || marker.completed.some(id => typeof id !== "string")) {
        throw new Error(`Invalid configuration migration record: ${markerPath}`);
      }
      if (marker.completed.includes(MODELSCOPE_CONFIG_MIGRATION)) { plans.push({ path, skipped: true }); continue; }
      const before = await optionalRead(path);
      const document = parseDocument(before?.toString("utf8") || "");
      if (document.errors.length || (document.contents !== null && !isMap(document.contents))) {
        // Parser errors may contain provider credentials; do not print their source excerpts.
        throw new Error(`Cannot migrate invalid YAML configuration: ${path}`);
      }
      if (document.contents === null) document.contents = document.createNode({});
      const changed = updates.some(([keys, value]) => document.getIn(keys) !== value);
      try { for (const [keys, value] of updates) document.setIn(keys, value); }
      catch { throw new Error(`Cannot update configuration structure: ${path}`); }
      const mode = before ? (await stat(path)).mode & 0o777 : 0o600;
      marker.completed.push(MODELSCOPE_CONFIG_MIGRATION);
      plans.push({ path, before, mode, changed, after: Buffer.from(document.toString()), markerPath, markerBefore,
        markerAfter: Buffer.from(JSON.stringify(marker, null, 2) + "\n") });
    }
    // Parse every target before modifying any configuration; keep originals for rollback.
    for (const plan of plans.filter(item => !item.skipped)) {
      const current = await optionalRead(plan.path);
      const unchanged = current === null ? plan.before === null : plan.before !== null && current.equals(plan.before);
      if (!unchanged) throw new Error(`Configuration changed during migration: ${plan.path}`);
      if (plan.changed && plan.before) {
        plan.backup = `${plan.path}.backup-${MODELSCOPE_CONFIG_MIGRATION}-${randomUUID()}`;
        await writeFile(plan.backup, plan.before, { flag: "wx", mode: 0o600 });
      }
      if (plan.changed) { await atomicWrite(plan.path, plan.after, plan.mode); written.push({ path: plan.path, before: plan.before, mode: plan.mode }); }
      await atomicWrite(plan.markerPath, plan.markerAfter);
      written.push({ path: plan.markerPath, before: plan.markerBefore, mode: 0o600 });
    }
    return { migration: MODELSCOPE_CONFIG_MIGRATION, files: plans.map(plan => ({ path: plan.path, changed: Boolean(plan.changed), skipped: Boolean(plan.skipped), ...(plan.backup ? { backup: plan.backup } : {}) })) };
  } catch (error) {
    const failures = [];
    for (const item of written.reverse()) {
      try { if (item.before === null) await unlink(item.path); else await atomicWrite(item.path, item.before, item.mode); }
      catch { failures.push(item.path); }
    }
    if (failures.length) throw new Error(`Configuration migration failed; restore backups for: ${failures.join(", ")}`);
    throw error;
  } finally {
    for (const { lock, lockPath } of locks.reverse()) { await lock.close(); await unlink(lockPath); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await migrateModelscopeConfig();
    for (const file of result.files) {
      process.stdout.write(`SeekBrain configuration: ${file.path} (${file.skipped ? "migration already applied; preferences retained" : file.changed ? "updated" : "already current"})\n`);
      if (file.backup) process.stdout.write(`Configuration backup: ${file.backup}\n`);
    }
    process.stdout.write("Restart an existing SeekBrain Web/CLI process to use the updated configuration.\n");
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}

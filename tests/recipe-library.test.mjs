import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { recipeLibrary, recipeFiles } from "../src/extension/runtime/shared/recipe-library.ts";
import { loadSkills, formatSkillsForPrompt } from "../packages/seekbrain-coding-agent/dist/core/skills.js";

const root = fileURLToPath(new URL("..", import.meta.url));
function library(t, legacyOff = false) {
  const home = mkdtempSync(join(tmpdir(), "seekbrain-recipes-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { SEEKBRAIN_USER_CONFIG: join(home, "config.yaml") };
  if (legacyOff)
    writeFileSync(env.SEEKBRAIN_USER_CONFIG, "workflow:\n  seekbrain:\n    plan_recipe_skills: false\n");
  let current = recipeLibrary(root, env);
  return {
    env,
    group: (c) => current.groups.find((g) => g.category === c),
    edit: (category, action, options = {}) =>
      (current = recipeLibrary(root, env, { category, action, revision: current.revision, ...options })),
    files: (stage, legacy = true) => recipeFiles(root, env, stage, legacy),
  };
}

test("the library reflects the stage inputs and preserves selections on pause", (t) => {
  const { group, edit, files, env } = library(t);
  assert.deepEqual(
    ["analysis", "plan", "report"].map((c) => [
      group(c).items.length,
      group(c).items.filter((i) => i.selected).length,
    ]),
    [
      [68, 10],
      [6, 6],
      [14, 14],
    ],
  );
  assert.equal(files("plan", false).length, 6);
  assert.equal(files("plan").length, 16);
  assert.equal(files("report").length, 14);
  assert.equal(existsSync(env.SEEKBRAIN_USER_CONFIG), false);
  const item = group("analysis").items.find((i) => i.selected);
  edit("analysis", "select", { id: item.id, enabled: false });
  edit("analysis", "group", { enabled: false });
  assert.equal(files("plan").length, 6);
  edit("analysis", "group", { enabled: true });
  assert.equal(files("plan").length, 15);
  assert.ok(!files("plan").some((path) => path.includes(item.id)));
  edit("plan", "group", { enabled: false });
  edit("analysis", "select", { enabled: true });
  const { skills } = loadSkills({ cwd: root, agentDir: root, skillPaths: files("plan"), includeDefaults: false });
  assert.equal(formatSkillsForPrompt(skills).match(/<skill>/g).length, 68);
  edit("analysis", "select", { ids: [item.id], enabled: false });
  assert.equal(files("plan").length, 67);
  edit("analysis", "reset");
  assert.equal(files("plan").length, 10);
  edit("report", "group", { enabled: false });
  assert.deepEqual(files("report"), []);
  assert.throws(() => edit("plan", "delete", { id: group("plan").items[0].id }), /invalid/);
  assert.throws(() => edit("plan", "group", { enabled: false, revision: "stale" }), /conflict/);
});

test("validates user recipes and limits changes to the selected category", (t) => {
  const { group, edit, files, env } = library(t, true);
  const text = "---\nname: study-example\ndescription: Study example\nmetadata:\n  stage: report\n---\nBody";
  const input = { files: { "SKILL.md": text, "references/data.md": "Details" } };
  assert.throws(() => edit("report", "import", { files: { "SKILL.md": "invalid" } }), /format/);
  assert.throws(() => edit("plan", "import", input), /stage/);
  assert.throws(() => edit("report", "import", { files: { ...input.files, "../bad.md": "bad" } }), /file/);
  edit("report", "import", input);
  assert.equal(group("analysis").enabled, false);
  assert.equal(files("report").length, 15);
  assert.equal(files("plan", false).length, 6);
  const item = group("report").items.find((i) => i.custom);
  assert.ok(item.selected);
  assert.equal(edit("report", "view", { id: item.id }).body, "Body");
  assert.throws(() => edit("report", "import", input), /duplicate/);
  edit("report", "select", { id: item.id, enabled: false });
  edit("report", "update", { id: item.id, files: { "SKILL.md": text + " changed" } });
  const updated = group("report").items.find((i) => i.custom);
  assert.equal(updated.selected, false);
  assert.equal(edit("report", "view", { id: updated.id }).body, "Body changed");
  edit("report", "delete", { id: updated.id });
  assert.equal(files("report").length, 14);
  assert.equal(
    group("report").items.some((i) => i.custom),
    false,
  );
  assert.ok(readFileSync(env.SEEKBRAIN_USER_CONFIG, "utf8").includes("plan_recipe_skills: false"));
});

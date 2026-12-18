import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { parse } from "yaml";
import { PLAN_RECIPE_PATHS } from "./plan-skill-paths.ts";

const categories = ["analysis", "plan", "report"] as const;
type Category = (typeof categories)[number];
type Selection = { enabled?: boolean; selected?: string[] };
type Preferences = Partial<Record<Category, Selection>>;
type Source = { id: string; file: string; custom: boolean };
type Edit = {
  category: Category;
  action: string;
  revision: string;
  id?: string;
  ids?: string[];
  enabled?: boolean;
  files?: Record<string, string>;
};
export class RecipeError extends Error {}

function locations(env: NodeJS.ProcessEnv) {
  const config = env.SEEKBRAIN_USER_CONFIG || join(homedir(), ".config", "seekbrain", "config.yaml");
  const folder = join(dirname(config), "recipes");
  return { config, folder, preferences: join(folder, "settings.json") };
}

function preferences(env: NodeJS.ProcessEnv): Preferences {
  const path = locations(env).preferences;
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8"));
}

function entries(root: string, env: NodeJS.ProcessEnv, category: Category, prefs: Preferences, legacy: boolean) {
  const base = category === "analysis" ? join(root, "recipes") : join(root, "skills", category);
  const custom = join(locations(env).folder, category);
  const selection = prefs[category];
  const enabled = selection?.enabled ?? (category !== "analysis" || legacy);
  const selected = selection?.selected && new Set(selection.selected);
  const sources: Source[] = [];
  function walk(dir: string) {
    const files = readdirSync(dir, { withFileTypes: true });
    if (files.some((f) => f.isFile() && f.name === "SKILL.md")) {
      sources.push({ id: relative(base, dir).split(sep).join("/"), file: join(dir, "SKILL.md"), custom: false });
      return;
    }
    for (const f of files) if (f.isDirectory() && !f.name.startsWith(".")) walk(join(dir, f.name));
  }
  if (existsSync(base)) walk(base);
  if (existsSync(custom))
    for (const folder of readdirSync(custom, { withFileTypes: true })) {
      if (!folder.isDirectory() || !/^[a-f0-9-]{36}$/.test(folder.name)) continue;
      const file = join(custom, folder.name, "SKILL.md");
      if (existsSync(file)) sources.push({ id: "user/" + folder.name, file, custom: true });
    }
  return {
    category,
    enabled,
    items: sources.map((s) => ({
      ...s,
      selected: selected
        ? selected.has(s.id)
        : !s.custom && (category !== "analysis" || PLAN_RECIPE_PATHS.some((p) => p === s.id)),
    })),
  };
}

// Only pass explicit files to the agent. Passing a whole directory would re-enable excluded items.
export function recipeFiles(
  root: string,
  env: NodeJS.ProcessEnv,
  stage: "plan" | "report",
  legacy: boolean,
): string[] {
  const prefs = preferences(env);
  const groups: Category[] = stage === "plan" ? ["plan", "analysis"] : ["report"];
  return groups.flatMap((category) => {
    const group = entries(root, env, category, prefs, legacy);
    return group.enabled ? group.items.filter((s) => s.selected).map((s) => s.file) : [];
  });
}

function metadata(text: string, category: Category, importing = false) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n([\s\S]*)$/.exec(text);
  if (!match || !match[2].trim()) throw new RecipeError("format");
  let data;
  try {
    data = parse(match[1], { maxAliasCount: 0 });
  } catch {
    throw new RecipeError("format");
  }
  const name = data?.name,
    description = data?.description;
  if (typeof name !== "string" || !name.trim() || typeof description !== "string" || !description.trim())
    throw new RecipeError("metadata");
  if (importing) {
    if (
      name.length > 200 ||
      /[\r\n<>\\/]/.test(name) ||
      description.length > 4096 ||
      data["disable-model-invocation"] === true
    )
      throw new RecipeError("metadata");
    if (data.metadata?.stage && data.metadata.stage !== category) throw new RecipeError("stage");
  }
  return { name, description, body: match[2].trim() };
}

function validateFiles(files: Record<string, string> | undefined, category: Category) {
  if (!files || !Object.hasOwn(files, "SKILL.md") || Object.keys(files).length > 64)
    throw new RecipeError("format");
  let bytes = 0;
  for (const [path, content] of Object.entries(files)) {
    if (
      typeof content !== "string" ||
      content.includes("\0") ||
      (bytes += Buffer.byteLength(content)) > 4 * 1024 * 1024
    )
      throw new RecipeError("size");
    if (
      path.length > 240 ||
      path.split("/").some((part) => !part || part.startsWith(".") || /[\\:\x00-\x1f]/.test(part)) ||
      !/\.(md|json|ya?ml|txt|csv|py|r|sh)$/i.test(path) ||
      (basename(path).toLowerCase() === "skill.md" && path !== "SKILL.md")
    )
      throw new RecipeError("file");
  }
  return metadata(files["SKILL.md"], category, true);
}

function legacyEnabled(root: string, env: NodeJS.ProcessEnv) {
  for (const file of [locations(env).config, join(root, "config", "default.yaml")]) {
    if (!existsSync(file)) continue;
    const value = parse(readFileSync(file, "utf8"))?.workflow?.seekbrain?.plan_recipe_skills;
    if (typeof value === "boolean") return value;
  }
  return false;
}

// Built-ins are immutable for the lifetime of the installed Web server.
const builtins = new Map<string, { name: string; description: string; digest: string }>();
function describe(source: Source, category: Category) {
  const cached = builtins.get(source.file);
  if (cached) return cached;
  const text = readFileSync(source.file, "utf8");
  const { name, description } = metadata(text, category);
  const info = { name, description, digest: createHash("sha256").update(text).digest("hex") };
  if (!source.custom) builtins.set(source.file, info);
  return info;
}

function snapshot(root: string, env: NodeJS.ProcessEnv, prefs: Preferences) {
  const legacy = legacyEnabled(root, env);
  const groups = categories.map((category) => {
    const group = entries(root, env, category, prefs, legacy);
    return {
      ...group,
      items: group.items
        .map(({ file, ...item }) => {
          return { ...item, ...describe({ ...item, file }, category) };
        })
        .sort((a, b) => Number(b.custom) - Number(a.custom) || a.name.localeCompare(b.name)),
    };
  });
  return { groups, revision: createHash("sha256").update(JSON.stringify(groups)).digest("hex") };
}

export function recipeLibrary(root: string, env: NodeJS.ProcessEnv, edit?: Edit) {
  const prefs = preferences(env);
  const current = snapshot(root, env, prefs);
  if (!edit) return current;
  if (current.revision !== edit.revision) throw new RecipeError("conflict");
  const { category, action, enabled } = edit;
  const group = current.groups.find((g) => g.category === category);
  if (!group) throw new RecipeError("invalid");
  const { folder, preferences: path } = locations(env);
  const item = group.items.find((s) => s.id === edit.id);
  const selected = new Set(group.items.filter((s) => s.selected).map((s) => s.id));
  const selection = (prefs[category] ??= {});
  if (action === "view" && item) {
    const source = entries(root, env, category, prefs, false).items.find((s) => s.id === item.id)!;
    return { ...current, body: metadata(readFileSync(source.file, "utf8"), category).body };
  }
  let staged: string | undefined, destination: string | undefined, previous: string | undefined;
  const temp = join(folder, "." + randomUUID());
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    if (action === "group" && typeof enabled === "boolean") selection.enabled = enabled;
    else if (action === "select" && typeof enabled === "boolean" && (item || edit.id === undefined)) {
      if (edit.ids !== undefined && !Array.isArray(edit.ids)) throw new RecipeError("invalid");
      const ids = edit.ids ? new Set(edit.ids) : undefined;
      for (const target of item ? [item] : group.items) {
        if (ids && !ids.has(target.id)) continue;
        if (enabled) selected.add(target.id);
        else selected.delete(target.id);
      }
    } else if (action === "reset") delete selection.selected;
    else if (action === "delete" && item?.custom) {
      previous = join(folder, category, basename(item.id));
      selected.delete(item.id);
    } else if (action === "import" || (action === "update" && item?.custom)) {
      const { name } = validateFiles(edit.files, category);
      if (
        current.groups.some((g) =>
          g.items.some((i) => (action !== "update" || i !== item) && i.name.toLowerCase() === name.toLowerCase()),
        )
      )
        throw new RecipeError("duplicate");
      const uuid = randomUUID();
      destination = join(folder, category, uuid);
      staged = join(folder, category, "." + uuid);
      for (const [key, text] of Object.entries(edit.files!)) {
        const file = join(staged, ...key.split("/"));
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        writeFileSync(file, text, { flag: "wx", mode: 0o600 });
      }
      if (action === "update" && item) {
        previous = join(folder, category, basename(item.id));
        selected.delete(item.id);
      }
      if (action === "import" || item?.selected) selected.add("user/" + uuid);
    } else throw new RecipeError("invalid");
    if (action !== "group" && action !== "reset") selection.selected = [...selected];
    writeFileSync(temp, JSON.stringify(prefs, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    if (staged && destination) renameSync(staged, destination);
    try {
      renameSync(temp, path);
    } catch (err) {
      if (destination) rmSync(destination, { recursive: true, force: true });
      throw err;
    }
    if (previous) rmSync(previous, { recursive: true, force: true });
  } finally {
    rmSync(temp, { force: true });
    if (staged) rmSync(staged, { recursive: true, force: true });
  }
  return snapshot(root, env, prefs);
}

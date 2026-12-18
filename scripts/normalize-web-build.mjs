import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// Next serializes build-machine paths both as keys and references. Replace
// matching roots together to keep the manifests consistent after relocation.
export async function normalizeWebBuild(output) {
  const { appDir } = JSON.parse(await readFile(join(output, "required-server-files.json"), "utf8"));
  if (!appDir || !appDir.includes(".web-build-")) {
    throw new Error("Expected a staged SeekBrain web build");
  }
  for (const name of ["types", "trace", "trace-build", "diagnostics", "cache"]) {
    await rm(join(output, name), { recursive: true, force: true });
  }
  const replacements = [appDir, dirname(appDir)].flatMap((path, index) =>
    [...new Set([path, path.replaceAll("\\", "/"), JSON.stringify(path).slice(1, -1)])]
      .sort((a, b) => b.length - a.length).flatMap(value => {
        const target = index ? "/seekbrain" : "/seekbrain/web";
        return [[value, target], [encodeURIComponent(value), encodeURIComponent(target)]];
      }));
  for (const name of await readdir(output, { recursive: true })) {
    if (!/\.(?:js|json|html|css|txt|rsc)$/.test(name)) continue;
    const file = join(output, name);
    const before = await readFile(file, "utf8");
    const after = replacements.reduce((text, [from, to]) => text.replaceAll(from, to), before);
    if (after !== before) await writeFile(file, after);
  }
}

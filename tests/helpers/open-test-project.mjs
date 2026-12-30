import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Use an existing plan so contract tests can open a project without a model.
export async function openTestProject(tools, ctx, directory = "study") {
  const root = join(ctx.cwd, directory);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "plan.md"), "# Local test plan\n");
  return tools.seekbrain_plan_generate.execute("plan", {
    project_path: directory, action: "reuse",
  }, undefined, undefined, ctx);
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { selectBundlePython } from "../src/platform/python.mjs";
import { updateInstallation } from "../src/cli/update.mjs";
import { scienceSpec } from "../src/cli/modelscope-science.mjs";
import { RELEASE_CONFIG } from "../scripts/release-lib.mjs";
for (const os of ["linux", "darwin", "win32"]) {
  test(os + " respects explicit, venv and named Conda choices but skips base", () => {
    const choose = env => selectBundlePython(env, "managed", os);
    const base = { CONDA_PREFIX: "/conda", CONDA_DEFAULT_ENV: "base" };
    const active = { ...base, CONDA_DEFAULT_ENV: "analysis" };
    assert.equal(choose({}), "managed");
    assert.equal(choose(base), "managed");
    assert.equal(choose(active), os === "win32" ? "\\conda\\python.exe" : "/conda/bin/python");
    assert.equal(choose({ ...base, VIRTUAL_ENV: "/venv" }), os === "win32" ? "\\venv\\Scripts\\python.exe" : "/venv/bin/python");
    assert.equal(choose({ ...active, VIRTUAL_ENV: "/venv", SEEKBRAIN_PYTHON: "chosen" }), "chosen");
  });
}
test("both release layouts use identical science pins", () => {
  for (const [target, { science }] of Object.entries(RELEASE_CONFIG.targets)) {
    assert.equal(scienceSpec({target, science}), scienceSpec({target, modelscope: { science }}));
    assert.throws(() => scienceSpec({ target, science: { ...science, file: "../pack.zip" } }));
  }
});
test("unmanaged and invalid updates do not invoke a bootstrap", () => {
  assert.throws(() => updateInstallation([], {env:{}}), /managed/);
  for (const arg of ["../1", "0.1.6;cmd", "v0.1.6"]) {
    assert.throws(() => updateInstallation(["--version", arg], {env:{}}), /Usage/);
  }
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { windowsPowerShellEnvironment } from "../src/platform/environment.mjs";

const installer = fileURLToPath(new URL("../scripts/install.ps1", import.meta.url));
const windows = process.platform === "win32";
function run(args, timeout = 30_000) {
  return spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", installer, ...args], {
    encoding: "utf8", windowsHide: true, timeout, env: windowsPowerShellEnvironment(),
  });
}

test("PowerShell installer parses and displays help without installing", { skip: !windows }, () => {
  const result = run(["-Help"]);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /private Node 24/);
});

test("offline Windows installation preserves the previous release and releases its lock", { skip: !windows }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "seekbrain installer 中文 "));
  try {
    const prefix = join(dir, "app");
    await mkdir(prefix);
    const pointer = join(prefix, "current.cmd");
    const sentinel = "@rem SeekBrain managed launcher\r\n@rem previous release\r\n";
    await writeFile(pointer, sentinel);
    const bundle = join(dir, 'broken.zip');
    const checksums = join(dir, 'SHA256SUMS');
    await writeFile(bundle, 'invalid');
    await writeFile(checksums, '0'.repeat(64) + '  seekbrain-0.1.6-windows-x64.zip\n');
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = run(["-Version", "0.1.6", "-Bundle", bundle, "-Checksums", checksums, "-NoModifyPath", "-Prefix", prefix, "-Cache", join(dir, "empty-cache")]);
      assert.ifError(result.error);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stderr, /SHA-256 mismatch/);
      assert.equal(await readFile(pointer, "utf8"), sentinel);
      await assert.rejects(access(join(prefix, ".install.lock")));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

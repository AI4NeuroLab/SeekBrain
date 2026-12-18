import { windowsPowerShellEnvironment } from "../platform/environment.mjs";
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function updateInstallation(args, io = process, run = spawnSync) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    io.stdout.write("Usage: seekbrain update [--version <x.y.z>]\n");
    return 0;
  }
  if (args.length && (args.length !== 2 || args[0] !== "--version" || !/^\d+\.\d+\.\d+$/.test(args[1]))) {
    throw new Error("Usage: seekbrain update [--version <x.y.z>]");
  }
  const { SEEKBRAIN_BUNDLE_ROOT: root, SEEKBRAIN_INSTALL_PREFIX: prefix } = io.env;
  if (!root || !prefix || realpathSync(join(root, "app")) !== realpathSync(fileURLToPath(new URL("../..", import.meta.url))) ||
      realpathSync(resolve(root, "..")) !== realpathSync(join(prefix, "releases"))) {
    throw new Error("Updates require a managed SeekBrain installation. Source checkouts are updated through Git.");
  }
  const { channel, binDir, cache } = JSON.parse(readFileSync(join(root, "install.json"), "utf8"));
  if (!["github", "modelscope"].includes(channel)) throw new Error("Unknown installation channel");
  const windows = process.platform === "win32";
  const script = join(root, "app", "scripts", windows ? "install.ps1" : "install.sh");
  const options = windows
    ? ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-NoModifyPath", "-Prefix", prefix, "-Cache", cache]
    : [script, "--no-modify-path", "--prefix", prefix, "--bin-dir", binDir, "--cache", cache];
  if (args.length) options.push(windows ? "-Version" : "--version", args[1]);
  const env = { ...io.env, SEEKBRAIN_UPDATE_CHANNEL: channel };
  if (!args.length) env.SEEKBRAIN_UPDATE_CURRENT = JSON.parse(readFileSync(join(root, "bundle.json"), "utf8")).releaseVersion;
  else delete env.SEEKBRAIN_UPDATE_CURRENT;
  const result = run(windows ? "powershell.exe" : "bash", options, { stdio: "inherit", env: windows ? windowsPowerShellEnvironment(env) : env, windowsHide: true });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

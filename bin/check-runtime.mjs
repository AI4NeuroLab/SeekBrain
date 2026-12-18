// Release validation only. Run Plan loading and PTY checks in separate processes
// so Windows ConPTY workers cannot keep the Plan check alive after success.
import { fileURLToPath } from "node:url";

async function checkSdkAndPlan() {
  console.log("Loading SDK...");
  await import("@earendil-works/pi-coding-agent");
  console.log("SDK loaded; loading SeekBrain Plan SDK (first load may take a few minutes)...");
  const { createJiti } = await import("jiti");
  const plan = await createJiti(import.meta.url).import(fileURLToPath(new URL("../packages/seekbrain-plan-agent/src/index.ts", import.meta.url)));
  if (typeof plan.createSeekbrainPlanAgent !== "function") throw new Error("Bundled SeekBrain Plan SDK is unavailable");
  console.log("SeekBrain Plan SDK ready");
}

async function checkTerminal() {
  console.log("Checking private terminal runtime...");
  const { default: pty } = await import("node-pty");
  const terminal = pty.spawn(process.execPath, ["-e", "process.stdout.write('seekbrain-pty-ready')"], {
    cols: 80, rows: 24, cwd: process.cwd(), env: process.env,
  });
  let output = "";
  let timeout;
  let dataSubscription;
  let exitSubscription;
  try {
    await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error("PTY startup timed out")), 15000);
      dataSubscription = terminal.onData(data => { output += data; });
      exitSubscription = terminal.onExit(({ exitCode }) => {
        exitCode === 0 && output.includes("seekbrain-pty-ready") ? resolve() : reject(new Error(`PTY failed (${exitCode}): ${output}`));
      });
    });
  } finally {
    clearTimeout(timeout);
    dataSubscription?.dispose();
    exitSubscription?.dispose();
    try { terminal.kill(); } catch { /* process already exited */ }
  }
  console.log("SDK and terminal runtime ready; terminal released");
}

try {
  const mode = process.argv[2];
  if (mode && !["--sdk-plan", "--pty"].includes(mode)) throw new Error(`Unknown runtime check: ${mode}`);
  if (mode !== "--pty") await checkSdkAndPlan();
  if (mode !== "--sdk-plan") await checkTerminal();
  // This short-lived probe must exit even if an imported SDK or ConPTY retains
  // background handles. Exit successfully only after every requested check passes.
  await new Promise(resolve => process.stdout.write("", resolve));
  process.exit(0);
} catch (error) {
  console.error(error);
  await new Promise(resolve => process.stderr.write("", resolve));
  process.exit(1);
}

#!/usr/bin/env node

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli/cli.mjs";
import { configureBundledTools } from "../src/cli/bundled-tools.mjs";

try {
  // A direct source launch must use the same migrated store as the local launcher.
  // Leave installations without a SeekBrain store on their existing Pi defaults.
  const homeAgent = join(homedir(), ".config", "seekbrain", "agent");
  const agentDir = process.env.SEEKBRAIN_CODING_AGENT_DIR || process.env.PI_CODING_AGENT_DIR
    || (existsSync(homeAgent) ? homeAgent : undefined);
  if (agentDir) {
    process.env.SEEKBRAIN_CODING_AGENT_DIR = agentDir;
    process.env.PI_CODING_AGENT_DIR = agentDir;
  }
  const args = process.argv.slice(2);
  if (!args.includes("--help") && !args.includes("-h") && !["-V", "-v", "--version"].includes(args[0])) configureBundledTools();
  if (args[0] === "web" || (args[0] === "--ui" && args[1] === "webui")) {
    const { launchWeb } = await import("../src/cli/web-launcher.mjs");
    process.exitCode = await launchWeb(args.slice(args[0] === "web" ? 1 : 2));
  } else process.exitCode = await main(args);
} catch (error) {
  console.error(`SeekBrain: ${error.message}`);
  process.exitCode = 1;
}

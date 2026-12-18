#!/usr/bin/env node
import { setupCli } from "./cli/setup.ts";
import { planMain } from "./plan-main.ts";

setupCli();
process.title = "seekbrain-plan-agent";
planMain(process.argv.slice(2)).then(
	(code) => {
		process.exitCode = code;
	},
	(error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	},
);

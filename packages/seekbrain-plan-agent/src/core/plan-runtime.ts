import { randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type PlanStatus = "complete" | "incomplete" | "aborted" | "failed";

/** One task's submitted artifact and explicit cancellation. */
export class PlanRuntime {
	readonly startedAt = new Date().toISOString();
	readonly started = performance.now();
	readonly controller = new AbortController();
	readonly outputPath: string;
	task = "";
	markdown?: string;
	stopReason?: "aborted";
	private submitting = false;

	constructor(outputPath: string) {
		this.outputPath = outputPath;
	}

	stop(reason: "aborted"): void {
		if (this.markdown || this.stopReason) return;
		this.stopReason = reason;
		this.controller.abort(new Error("Planning aborted"));
	}

	async submit(markdown: string, signal?: AbortSignal): Promise<void> {
		if (this.markdown || this.submitting) throw new Error("A plan has already been submitted or is being saved.");
		if (!markdown.trim()) throw new Error("Submit the complete non-empty Markdown plan.");
		this.assertActive(signal);
		this.submitting = true;
		const content = `# SeekBrain analysis plan\n\n## Original task\n\n${this.task}\n\n## Plan\n\n${markdown.trim()}\n`;
		const temporary = `${this.outputPath}.${randomUUID()}.tmp`;
		try {
			await mkdir(dirname(this.outputPath), { recursive: true });
			await writeFile(temporary, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
			this.assertActive(signal);
			// Commit and mark success without yielding to a concurrent cancellation callback.
			renameSync(temporary, this.outputPath);
			this.markdown = content;
		} finally {
			this.submitting = false;
			await rm(temporary, { force: true });
		}
	}

	private assertActive(signal?: AbortSignal): void {
		this.controller.signal.throwIfAborted();
		signal?.throwIfAborted();
	}
}

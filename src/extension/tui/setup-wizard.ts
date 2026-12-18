import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	Box,
	CancellableLoader,
	Input,
	Key,
	matchesKey,
	SelectList,
	Text,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";
import {
	createSetupManager,
	literatureSourceOptions,
	validateLiteratureProvider,
} from "../../cli/setup.mjs";

type PrimaryModelReference = { provider: string; model: string };
type PrimaryModelChanged = (model: PrimaryModelReference) => Promise<void>;

export async function activateSetupPrimaryModel(
	pi: Pick<ExtensionAPI, "setModel">,
	ctx: Pick<ExtensionContext, "modelRegistry">,
	reference: PrimaryModelReference,
): Promise<void> {
	await ctx.modelRegistry.refresh({ allowNetwork: false, providers: [reference.provider] });
	const model = ctx.modelRegistry.find(reference.provider, reference.model);
	if (!model) throw new Error(`Model unavailable in this session: ${reference.provider}/${reference.model}`);
	if (!await pi.setModel(model)) throw new Error(`Authentication is not configured for ${reference.provider}/${reference.model}`);
}

type SetupSnapshot = any;
type SetupManager = any;
type SetupRow = {
	id: string;
	section: "providers" | "models" | "research";
	label: string;
	value: string;
	description: string;
	tone?: "accent" | "success" | "warning" | "error" | "muted" | "text";
};
type SelectOption = { value: string; label: string; description?: string };
type OperationResult<T> = { value?: T; error?: unknown; cancelled?: boolean };

const CARD_OVERLAY = {
	overlay: true,
	overlayOptions: { width: "82%" as const, maxHeight: "92%" as const, anchor: "center" as const, margin: 1 },
};

const DIALOG_OVERLAY = {
	overlay: true,
	overlayOptions: { width: "72%" as const, maxHeight: "86%" as const, anchor: "center" as const, margin: 1 },
};

function fit(text: string, width: number): string {
	if (width <= 0) return "";
	const clipped = truncateToWidth(text, width, "");
	return clipped + " ".repeat(Math.max(0, width - visibleWidth(clipped)));
}

function framed(theme: any, lines: string[], width: number): string[] {
	if (width <= 2) return lines.map((line) => truncateToWidth(line, Math.max(1, width), ""));
	const bodyWidth = width - 2;
	const horizontal = "─".repeat(bodyWidth);
	const border = (value: string) => theme.fg("border", value);
	return [
		border(`╭${horizontal}╮`),
		...lines.map((line) => `${border("│")}${fit(line, bodyWidth)}${border("│")}`),
		border(`╰${horizontal}╯`),
	];
}

function renderPanel(
	theme: any,
	width: number,
	renderBody: (bodyWidth: number) => string[],
	options: { paddingY?: number } = {},
): string[] {
	if (width <= 2) return renderBody(Math.max(1, width));
	const paddingX = width < 48 ? 1 : 2;
	const box = new Box(paddingX, options.paddingY ?? 1);
	box.addChild({
		render: (bodyWidth: number) => renderBody(bodyWidth),
		invalidate() {},
	});
	return framed(theme, box.render(width - 2), width);
}

function wrap(text: string, width: number): string[] {
	return new Text(text, 0, 0).render(Math.max(1, width));
}

function selectListTheme(theme: any) {
	return {
		selectedPrefix: (text: string) => theme.fg("accent", text),
		selectedText: (text: string) => theme.bg("selectedBg", theme.fg("accent", text)),
		description: (text: string) => theme.fg("muted", text),
		scrollInfo: (text: string) => theme.fg("dim", text),
		noMatch: (text: string) => theme.fg("warning", text),
	};
}

function statusPresentation(snapshot: SetupSnapshot) {
	if (snapshot.status === "ready") return { label: "Ready", tone: "success" };
	if (snapshot.status === "needs_attention") return { label: "Needs attention", tone: "warning" };
	return { label: "Needs setup", tone: "warning" };
}

function modelDisplay(model: any): string {
	if (!model) return "Choose model";
	return `${model.providerName || model.provider} · ${model.name || model.model}`;
}

export class SeekBrainSetupCard {
	private snapshot: SetupSnapshot;
	private selectedId = "endpoint";
	private busy = false;

	constructor(
		private readonly tui: any,
		private readonly theme: any,
		initialSnapshot: SetupSnapshot,
		private readonly onActivate: (row: SetupRow) => Promise<void>,
		private readonly onClose: () => void,
	) {
		this.snapshot = initialSnapshot;
	}

	getSnapshot() {
		return this.snapshot;
	}

	private providerRows(): SetupRow[] {
		return [{
			id: "endpoint", section: "providers", label: "Base URL",
			value: this.snapshot.endpoint?.baseUrl || "Connect API",
			description: "Enter to edit the URL and API key", tone: "accent",
		}, {
			id: "key", section: "providers", label: "API Key",
			value: this.snapshot.endpoint?.canReuse ? "••••••••" : "Configure",
			description: "Replace the key for this address",
		}];
	}

	private modelRows(): SetupRow[] {
		const primary = this.snapshot.primary;
		const fast = this.snapshot.fast;
		return [
			{
				id: "model:primary",
				section: "models",
				label: "Primary model",
				value: modelDisplay(primary),
				description: primary
					? "Used for planning, analysis, validation, and interpretation"
					: "Required — choose the main model SeekBrain will use",
				tone: !primary || !primary.available ? "warning" : "text",
			},
			{
				id: "model:fast",
				section: "models",
				label: "Fast model",
				value: fast ? modelDisplay(fast) : "Same as primary",
				description: fast
					? "Used by lightweight helper stages"
					: "Optional — helper stages use Primary when this is not set",
				tone: fast && !fast.available ? "warning" : fast ? "text" : "muted",
			},
		];
	}

	private researchRows(): SetupRow[] {
		const research = this.snapshot.research;
		return [{
			id: "research:source",
			section: "research",
			label: "Source",
			value: research.selected ? research.label : "Choose source",
			description: !research.selected
				? "Optional — configure literature retrieval"
				: research.source === "none"
					? "Literature retrieval is off; local data and reference exploration remain available"
					: "Used by literature-grounded research stages",
			tone: !research.selected ? "muted" : !research.configured ? "warning" : research.source === "none" ? "muted" : "text",
		}];
	}

	private rows(): SetupRow[] {
		return [...this.providerRows(), ...this.modelRows(), ...this.researchRows()];
	}

	updateSnapshot(snapshot: SetupSnapshot) {
		this.snapshot = snapshot;
		this.tui.requestRender();
	}

	private move(delta: number) {
		const rows = this.rows();
		const current = Math.max(0, rows.findIndex((row) => row.id === this.selectedId));
		this.selectedId = rows[(current + delta + rows.length) % rows.length]?.id || this.selectedId;
		this.tui.requestRender();
	}

	handleInput(data: string) {
		if (this.busy) return;
		if (matchesKey(data, Key.up)) this.move(-1);
		else if (matchesKey(data, Key.down)) this.move(1);
		else if (matchesKey(data, Key.enter)) {
			const row = this.rows().find((candidate) => candidate.id === this.selectedId);
			if (!row) return;
			this.busy = true;
			void this.onActivate(row).finally(() => {
				this.busy = false;
				this.tui.requestRender();
			});
		} else if (matchesKey(data, Key.escape)) {
			this.onClose();
		}
	}

	private renderRow(row: SetupRow, width: number): string[] {
		const selected = row.id === this.selectedId;
		const marker = selected ? this.theme.fg("accent", "› ") : "  ";
		const label = selected ? this.theme.bold(row.label) : row.label;
		const value = this.theme.fg(row.tone || "text", row.value);
		let lines: string[];
		if (width >= 44) {
			const gap = Math.max(2, width - visibleWidth(marker) - visibleWidth(label) - visibleWidth(value));
			lines = [truncateToWidth(`${marker}${label}${" ".repeat(gap)}${value}`, width, "")];
		} else {
			lines = [truncateToWidth(`${marker}${label}`, width, ""), truncateToWidth(`    ${value}`, width, "")];
		}
		if (selected) lines = lines.map((line) => this.theme.bg("selectedBg", fit(line, width)));
		if (selected && row.description) {
			lines.push(...wrap(this.theme.fg("muted", `  ${row.description}`), width));
		}
		return lines;
	}

	private renderSection(title: string, rows: SetupRow[], width: number): string[] {
		const output = [this.theme.fg("muted", this.theme.bold(title))];
		for (const row of rows) output.push(...this.renderRow(row, width));
		return output;
	}

	render(width: number): string[] {
		return renderPanel(this.theme, width, (bodyWidth) => {
			const status = statusPresentation(this.snapshot);
			const title = this.theme.fg("accent", this.theme.bold("SeekBrain Setup"));
			const statusText = this.theme.fg(status.tone, `● ${status.label}`);
			const headerGap = Math.max(1, bodyWidth - visibleWidth(title) - visibleWidth(statusText));
			const lines = [
				truncateToWidth(`${title}${" ".repeat(headerGap)}${statusText}`, bodyWidth, ""),
				this.theme.fg("dim", "Models and research · changes save immediately"),
				"",
				...this.renderSection("API CONNECTION", this.providerRows(), bodyWidth),
			];
			lines.push(
				"",
				...this.renderSection("MODEL STRATEGY", this.modelRows(), bodyWidth),
				"",
				...this.renderSection("RESEARCH", this.researchRows(), bodyWidth),
				"",
				this.theme.fg("dim", "↑↓ Move     Enter Select     Esc Close"),
			);
			return lines;
		});
	}

	invalidate() {}
}

async function selectOption(
	ctx: any,
	title: string,
	description: string,
	items: SelectOption[],
	currentValue?: string,
	searchable = false,
): Promise<string | undefined> {
	if (!items.length) return undefined;
	return await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: (value?: string) => void) => {
		const search = new Input();
		function buildList(entries: SelectOption[]) {
			const list = new SelectList(entries, Math.min(entries.length, 10), selectListTheme(theme), {
				minPrimaryColumnWidth: 16, maxPrimaryColumnWidth: 55,
			});
			list.onSelect = item => done(item.value);
			list.onCancel = () => done(undefined);
			return list;
		}
		let list = buildList(items);
		const currentIndex = items.findIndex((item) => item.value === currentValue);
		if (currentIndex >= 0) list.setSelectedIndex(currentIndex);

		return {
			render(width: number) {
				return renderPanel(theme, width, (bodyWidth) => [
					theme.fg("accent", theme.bold(title)),
					...wrap(theme.fg("muted", description), bodyWidth),
					"",
					...(searchable ? [theme.fg("muted", "Search  " + search.getValue()), ""] : []),
					...list.render(bodyWidth),
					"",
					...(searchable ? [theme.fg("dim", "Ctrl+R Refresh   Ctrl+N Manual ID   Ctrl+F API format")] : []),
					theme.fg("dim", "↑↓ Move     Enter Select     Esc Back"),
				]);
			},
			handleInput(data: string) {
				if (searchable && matchesKey(data, Key.ctrl("r"))) return done("refresh");
				if (searchable && matchesKey(data, Key.ctrl("n"))) return done("manual");
				if (searchable && matchesKey(data, Key.ctrl("f"))) return done("format");
				if (searchable && ![Key.up, Key.down, Key.enter, Key.escape].some(k => matchesKey(data, k))) {
					search.handleInput(data);
					const query = search.getValue().toLowerCase();
					list = buildList(items.filter(item => !item.value.startsWith("model:") || item.label.toLowerCase().includes(query)));
				} else list.handleInput(data);
				tui.requestRender();
			},
			invalidate() { list.invalidate(); },
		};
	}, DIALOG_OVERLAY);
}

async function promptInput(
	ctx: any,
	options: { title: string; description?: string; initialValue?: string; placeholder?: string; secret?: boolean; allowEmpty?: boolean },
): Promise<string | undefined> {
	return await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: (value?: string) => void) => {
		const input = new Input();
		input.focused = true;
		if (options.initialValue) input.setValue(options.initialValue);
		let error = "";
		input.onSubmit = (raw) => {
			const value = raw.trim();
			if (!value && !options.allowEmpty) {
				error = "A value is required";
				tui.requestRender();
				return;
			}
			done(value);
		};
		input.onEscape = () => done(undefined);
		return {
			render(width: number) {
				return renderPanel(theme, width, (bodyWidth) => {
					const value = input.getValue();
					const inputLines = options.secret
						? [theme.bg("selectedBg", fit(value
							? `  ${"•".repeat(Math.min(value.length, Math.max(1, bodyWidth - 4)))}`
							: `  ${theme.fg("dim", options.placeholder || "Enter credential")}`, bodyWidth))]
						: input.render(bodyWidth);
					return [
						theme.fg("accent", theme.bold(options.title)),
						...(options.description ? wrap(theme.fg("muted", options.description), bodyWidth) : []),
						"",
						...inputLines,
						...(error ? [theme.fg("error", error)] : []),
						"",
						theme.fg("dim", "Enter Continue     Esc Back"),
					];
				});
			},
			handleInput(data: string) {
				input.handleInput(data);
				tui.requestRender();
			},
			invalidate() { input.invalidate(); },
		};
	}, DIALOG_OVERLAY);
}

async function runLoading<T>(
	ctx: any,
	title: string,
	message: string,
	task: (signal: AbortSignal, setMessage: (message: string) => void) => Promise<T>,
): Promise<OperationResult<T>> {
	return await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: (result: OperationResult<T>) => void) => {
		const loader = new CancellableLoader(tui, (text) => theme.fg("accent", text), (text) => theme.fg("text", text), message);
		let settled = false;
		const finish = (result: OperationResult<T>) => {
			if (settled) return;
			settled = true;
			done(result);
		};
		loader.onAbort = () => finish({ cancelled: true });
		void task(loader.signal, (nextMessage) => loader.setMessage(nextMessage))
			.then((value) => finish({ value }))
			.catch((error) => finish({ error }));
		return {
			render(width: number) {
				return renderPanel(theme, width, (bodyWidth) => [
					theme.fg("accent", theme.bold(title)),
					...loader.render(bodyWidth),
					"",
					theme.fg("dim", "Esc Cancel"),
				]);
			},
			handleInput(data: string) { loader.handleInput(data); },
			invalidate() { loader.invalidate(); },
			dispose() { loader.dispose(); },
		};
	}, DIALOG_OVERLAY);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function notifyOperationError(ctx: any, prefix: string, result: OperationResult<unknown>) {
	if (result.cancelled) return;
	if (result.error) ctx.ui.notify(`${prefix}: ${errorMessage(result.error)}`, "error");
}

const formats = [
	{ value: "openai-completions", label: "OpenAI Chat Completions" },
	{ value: "openai-responses", label: "OpenAI Responses" },
	{ value: "anthropic-messages", label: "Anthropic Messages" },
	{ value: "google-generative-ai", label: "Google Gemini" },
];

async function configureEndpoint(ctx: any, manager: SetupManager, snapshot: SetupSnapshot,
	action: string, onPrimaryChanged?: PrimaryModelChanged) {
	const endpoint = snapshot.endpoint;
	const edit = action === "endpoint" || action === "key" || !endpoint.canReuse;
	const role = action === "model:fast" && !edit ? "fast" : "primary";
	let baseUrl = endpoint.baseUrl;
	let key: string | undefined;
	if (edit && (action !== "key" || !baseUrl)) {
		baseUrl = await promptInput(ctx, {
			title: "Connect your model API · Base URL", initialValue: baseUrl,
			description: "Enter the API base address, for example https://api.openai.com/v1",
		});
		if (!baseUrl) return;
	}
	if (edit) {
		const keep = endpoint.canReuse && baseUrl === endpoint.baseUrl;
		key = await promptInput(ctx, {
			title: "API Key", secret: true, allowEmpty: keep,
			description: baseUrl, placeholder: keep ? "Enter to keep saved key" : "Paste API key",
		});
		if (key === undefined) return;
	}
	let api: string | undefined;
	for (;;) {
		const result = await runLoading<any>(ctx, "Model API", "Fetching available models…",
			(signal) => manager.loadEndpoint({ baseUrl, key, api, signal }));
		if (result.cancelled) return;
		if (result.error) {
			const retry = await selectOption(ctx, "Connection failed", errorMessage(result.error), [
				{ value: "retry", label: "Edit URL and API key" }, ...formats,
			]);
			if (!retry) return;
			if (retry === "retry") {
				baseUrl = await promptInput(ctx, { title: "Base URL", initialValue: baseUrl });
				if (!baseUrl) return;
				key = await promptInput(ctx, { title: "API Key", description: baseUrl, secret: true });
				if (!key) return;
				api = undefined;
			} else api = retry;
			continue;
		}
		const listing = result.value;
		const format = formats.find(f => f.value === listing.api)?.label || listing.api;
		const hint = listing.cached ? (listing.ids.length ? "Listing unavailable · cached models" : "Listing unavailable · enter an ID manually")
			: listing.ids.length + " models";
		const current = snapshot[role]?.model;
		const vision = new Set(endpoint.models.filter((m: any) => m.input?.includes("image")).map((m: any) => m.id));
		const options = listing.ids.map((id: string) => ({
			value: "model:" + id, label: id,
			description: endpoint.baseUrl === baseUrl && vision.has(id)
				? "Vision" : "",
		}));
		if (role === "fast") options.unshift({ value: "same", label: "Same as primary" });
		options.push({ value: "manual", label: "Enter model ID manually" },
			{ value: "refresh", label: "Refresh models" }, { value: "format", label: "Change API format" });
		if (action === "key" && key && !listing.cached && listing.ids.includes(current) && listing.api === endpoint.api) {
			const updated = await manager.saveEndpoint({ revision: endpoint.revision, baseUrl, key, model: current, role: "key", api: listing.api, ids: listing.ids });
			if (onPrimaryChanged) {
				try { await onPrimaryChanged(updated.primary); }
				catch { ctx.ui.notify("Key saved. Restart to reload credentials.", "warning"); }
			}
			ctx.ui.notify("API key saved", "info");
			return updated;
		}
		const choice = await selectOption(ctx, role === "fast" ? "Fast model" : "Primary model",
			`${hint} · ${format}`, options, current ? "model:" + current : undefined, true);
		if (!choice) return;
		if (choice === "refresh") continue;
		if (choice === "format" && role === "fast") {
			ctx.ui.notify("Change the shared API format under Primary model.", "info");
			continue;
		}
		if (choice === "format") {
			api = await selectOption(ctx, "API format", "Choose the request format used by your service.", formats, listing.api) || listing.api;
			continue;
		}
		const model = choice === "manual" ? await promptInput(ctx, { title: "Model ID", description: "Use the exact identifier supplied by your API service." })
			: choice === "same" ? snapshot.primary.model : choice.slice(6);
		if (!model) continue;
		if (listing.cached && key) {
			const confirm = await selectOption(ctx, "Unverified API key", "The endpoint could not list models. Save without verification?", [
				{ value: "back", label: "Go back" }, { value: "save", label: "Save anyway" },
			]);
			if (confirm !== "save") continue;
		}
		const updated = await manager.saveEndpoint({ revision: endpoint.revision, baseUrl, key, model, role, api: listing.api, ids: listing.ids });
		if (role === "primary" && onPrimaryChanged) {
			try { await onPrimaryChanged(updated.primary); }
			catch (error) { ctx.ui.notify("Saved. Restart to switch models. " + errorMessage(error), "warning"); }
		}
		return updated;
	}
}

function literatureValidationMessage(error: string): string {
	if (error === "authentication_failed") return "The credential was rejected";
	if (error === "connection_timeout") return "The source did not respond in time";
	return "The literature source could not be reached";
}

async function chooseResearch(ctx: any, manager: SetupManager, card: SeekBrainSetupCard) {
	const snapshot = card.getSnapshot();
	const options = literatureSourceOptions();
	const selected = await selectOption(
		ctx,
		"Research Source",
		"Choose where literature-grounded stages retrieve papers. None is a valid choice.",
		options.map((option: any) => ({ value: option.id, label: option.label, description: option.description })),
		snapshot.research.source || undefined,
	);
	if (!selected) return;
	if (selected === "none") {
		try { card.updateSnapshot(await manager.setResearch({ source: "none", label: "None" })); }
		catch (error) { ctx.ui.notify(`Could not update Research Source: ${errorMessage(error)}`, "error"); }
		return;
	}

	const source: any = options.find((option: any) => option.id === selected);
	if (!source) {
		ctx.ui.notify("Unsupported Research Source", "error");
		return;
	}
	let baseUrl = String(source.defaultBaseUrl || "");
	if (selected === "ailab_rag") {
		const enteredBaseUrl = await promptInput(ctx, {
			title: source.label,
			description: "Enter the deployment base URL.",
			initialValue: snapshot.research.source === selected
				? snapshot.research.baseUrl
				: String(process.env.SEEKBRAIN_AILAB_RAG_BASE_URL || ""),
			placeholder: "https://…",
		});
		if (!enteredBaseUrl) return;
		baseUrl = enteredBaseUrl;
	}
	if (!baseUrl) {
		ctx.ui.notify("Research Source requires a base URL", "error");
		return;
	}
	let apiKey = "";
	if (source.requiresKey) {
		apiKey = await promptInput(ctx, {
			title: `${source.label} credential`,
			description: "Stored in SeekBrain's protected credential store, never in config.yaml.",
			placeholder: selected === "pubmed" ? "NCBI API key" : "API key",
			secret: true,
		}) || "";
		if (!apiKey) return;
	}
	const literature = {
		source: selected,
		label: source.label,
		baseUrl,
		...(source.requiresKey ? { credentialRef: `${selected}_default`, apiKey } : {}),
	};
	const validation = await runLoading(ctx, `Validate ${source.label}`, "Checking literature source…", async (signal) => (
		await validateLiteratureProvider(literature, { signal })
	));
	if (!validation.value) {
		notifyOperationError(ctx, `Could not validate ${source.label}`, validation);
		return;
	}
	if (!validation.value.ok) {
		ctx.ui.notify(literatureValidationMessage(validation.value.error || "connection_failed"), "error");
		return;
	}
	for (const warning of validation.value.warnings || []) ctx.ui.notify(warning, "warning");
	try { card.updateSnapshot(await manager.setResearch(literature)); }
	catch (error) { ctx.ui.notify(`Could not update Research Source: ${errorMessage(error)}`, "error"); }
}

export async function runPiSetupWizard(ctx: any, options: { manager?: SetupManager; onPrimaryChanged?: PrimaryModelChanged } = {}) {
	if (!ctx.hasUI || ctx.mode !== "tui") {
		throw new Error("SeekBrain setup requires the interactive Pi interface");
	}
	let manager = options.manager;
	if (!manager) {
		const loaded = await runLoading(ctx, "SeekBrain Setup", "Loading API settings…", async () => (
			await createSetupManager({
				userConfigPath: process.env.SEEKBRAIN_USER_CONFIG,
				allowModelNetwork: false,
				env: process.env,
			})
		));
		if (loaded.cancelled) throw new Error("Setup cancelled");
		if (loaded.error || !loaded.value) throw loaded.error || new Error("Unable to initialize Setup");
		manager = loaded.value;
	}
	const initialSnapshot = await manager.snapshot();
	if (!initialSnapshot.primary) {
		const saved = await configureEndpoint(ctx, manager, initialSnapshot, "endpoint", options.onPrimaryChanged);
		if (saved || process.env.SEEKBRAIN_SETUP === "1") return saved || initialSnapshot;
	}
	return await ctx.ui.custom((tui: any, theme: any, _keybindings: any, done: (result: any) => void) => {
		let card: SeekBrainSetupCard;
		const activate = async (row: SetupRow) => {
			try {
				if (row.section === "research") return await chooseResearch(ctx, manager, card);
				const saved = await configureEndpoint(ctx, manager, card.getSnapshot(), row.id, options.onPrimaryChanged);
				if (saved) card.updateSnapshot(saved);
			} catch (error) { ctx.ui.notify(errorMessage(error), "error"); }
		};
		card = new SeekBrainSetupCard(tui, theme, initialSnapshot, activate, () => {
			const snapshot = card.getSnapshot();
			done({ ok: true, ...snapshot });
		});
		return card;
	}, CARD_OVERLAY);
}

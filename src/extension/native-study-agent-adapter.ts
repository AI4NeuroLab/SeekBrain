import { omitSubagentDocs } from "./runtime/shared/subagent-docs.ts";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { withModelEnvironment } from "./runtime/shared/scoped-model-runtime.ts";
import { mergeEnvironment } from "../platform/environment.mjs";
import { pythonProcessEnvironment, resolvePythonCommand } from "../platform/python.mjs";
import type { ExistingPiAgentRequest, ExistingPiAgentResult } from "./existing-pi-agent-adapter.ts";

type Json = Record<string, any>;
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const jiti = createJiti(import.meta.url);
let planSdk: Promise<any> | undefined;
const nativeTools = ["read", "bash", "edit", "write", "grep", "find", "ls"];

/** Independent native sessions. Code ends naturally; Plan owns its finish_plan lifecycle. */
export async function runNativeStudyAgent(
  request: ExistingPiAgentRequest,
  options: { agentDir?: string; environment?: NodeJS.ProcessEnv; codingSdkLoader?: () => Promise<any>; planSdkLoader?: () => Promise<any> } = {},
): Promise<ExistingPiAgentResult> {
  const started = performance.now();
  let session: any, planner: any, unsubscribe: (() => void) | undefined;
  let abortListener: (() => void) | undefined;
  try {
    request.signal?.throwIfAborted();
    const isPlan = request.agentKind === "plan";
    const sdk = isPlan
      ? await (options.planSdkLoader?.() ?? (planSdk ??= jiti.import(join(packageRoot, "packages/seekbrain-plan-agent/src/index.ts"))))
      : await (options.codingSdkLoader?.() ?? import("@earendil-works/pi-coding-agent"));
    const environment = options.environment ?? process.env;
    const agentDir = options.agentDir || environment.SEEKBRAIN_CODING_AGENT_DIR || environment.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent");
    const runtime = withModelEnvironment(await sdk.ModelRuntime.create({
      authPath: join(agentDir, "auth.json"), modelsPath: join(agentDir, "models.json"), allowModelNetwork: false,
    }), environment, { agentDir }) as any;
    await runtime.getAvailable();
    const config = request.agentConfig || {};
    let model: any;
    if (config.provider && config.model) {
      model = runtime.getModel(config.provider, config.model);
      if (!model) throw new Error(`Configured model is unavailable: ${config.provider}/${config.model}`);
    }
    const settings = sdk.SettingsManager.create(request.runDir, agentDir);
    settings.applyOverrides({ cacheWarming: "off" });
    const customTools: any[] = isPlan ? [...(request.customTools || [])] : [];
    // Preserve the released scientific Python environment through native Bash.
    if (sdk.createBashToolDefinition) {
      const bash = sdk.createBashToolDefinition(request.runDir, {
        shellPath: settings.getShellPath(), commandPrefix: settings.getShellCommandPrefix(),
        spawnHook: (context: any) => ({ ...context, env: mergeEnvironment(context.env, {
          ...pythonProcessEnvironment(environment), SEEKBRAIN_PYTHON: resolvePythonCommand(environment),
        }) }),
      });
      bash.promptGuidelines = [...(bash.promptGuidelines || []), 'Run Python with "$SEEKBRAIN_PYTHON" to use the configured scientific environment.'];
      customTools.push(bash);
    }
    const sessionDir = request.sessionDir || join(request.runDir, ".seekbrain", "sessions", isPlan ? "plan" : "code");
    await mkdir(sessionDir, { recursive: true });
    const sessionManager = sdk.SessionManager.create(request.runDir, sessionDir);
    const shared = { cwd: request.runDir, agentDir, modelRuntime: runtime, settingsManager: settings, sessionManager,
      ...(model ? { model } : {}), ...(config.thinking ? { thinkingLevel: config.thinking } : {}) };
    if (isPlan) {
      const targets = request.planOutputPaths || [join(request.runDir, "plan.md")];
      const outputPath = extname(targets[0]).toLowerCase() === ".md" ? targets[0] : join(sessionDir, "analysis-plan.md");
      planner = await sdk.createSeekbrainPlanAgent({ ...shared, outputPath, customTools, skillPaths: request.skillPaths });
      session = planner.session;
      const result = await planner.run(`${request.prompt}\n\nUse available skills and tools when relevant to resolve scientific or data-access uncertainty. Preserve evidence and source limitations.\nSubmit the complete Markdown analysis plan with finish_plan; it saves ${outputPath}. ${targets.length > 1 || targets[0] !== outputPath ? `Also write the requested plan files in their requested formats before finish_plan: ${JSON.stringify(targets)}.` : "This is the requested plan file."}\nDo not call finalize_scientific_plan.`, {
        signal: request.signal, onEvent: request.onEvent,
      });
      const stats = { ...session.getSessionStats(), duration_ms: performance.now() - started };
      if (result.status !== "complete") return { ok: false, error: result.error || result.status, stats };
      const payload = { plan_path: targets[0], plan_paths: targets };
      await request.onFinalize?.(payload);
      return { ok: true, normal_end: true, result: payload, stats };
    }
    const loader = new sdk.DefaultResourceLoader({ cwd: request.runDir, agentDir, settingsManager: settings,
      extensionFactories: [omitSubagentDocs], noExtensions: true, noPromptTemplates: true, noThemes: true });
    await loader.reload();
    ({ session } = await sdk.createAgentSession({ ...shared, resourceLoader: loader,
      tools: nativeTools, customTools }));
    await session.bindExtensions({});
    unsubscribe = request.onEvent ? session.subscribe(request.onEvent) : undefined;
    abortListener = () => { void session.abort(); };
    request.signal?.addEventListener("abort", abortListener, { once: true });
    request.signal?.throwIfAborted();
    await session.prompt(request.prompt, { expandPromptTemplates: false });
    request.signal?.throwIfAborted();
    const last = session.messages.findLast((message: any) => message.role === "assistant");
    const summary = (last?.content || []).filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n");
    const stats = { ...session.getSessionStats(), duration_ms: performance.now() - started };
    if (!last || last.stopReason !== "stop") return { ok: false, error: last?.errorMessage || `Code ended with ${last?.stopReason || "no response"}`, stats };
    await writeFile(join(sessionDir, "final-response.md"), summary, "utf8");
    const payload = { summary };
    await request.onFinalize?.(payload);
    return { ok: true, normal_end: true, result: payload, stats };
  } catch (error) {
    return { ok: false, error: String(error), ...(session ? { stats: { ...session.getSessionStats(), duration_ms: performance.now() - started } } : {}) };
  } finally {
    if (abortListener) request.signal?.removeEventListener("abort", abortListener);
    unsubscribe?.();
    if (planner) await planner.dispose();
    else if (session) { await session.abort(); session.dispose(); }
  }
}

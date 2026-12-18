import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { FileRunRepository } from "../core/index.ts";
import { RunLifecycleWorkflow } from "../workflows/index.ts";
import { createRuntimeServices } from "../extension/runtime/create-runtime-services.ts";
import { createConfigService } from "../extension/runtime/shared/config-service.ts";
import { createRuntimeSession } from "../extension/runtime/create-runtime-session.ts";
import { createSubagentRunner } from "../extension/runtime/shared/subagent-runner.ts";
import { createObservabilityService } from "../extension/runtime/shared/observability-service.ts";
import { ExistingPiAgentAdapter } from "../extension/existing-pi-agent-adapter.ts";
import { runDirectPipeline } from "../workflows/unified/direct-pipeline.ts";
import { configureNativeNetwork } from "./native-network.mjs";

export async function runLocalStudy(input: {
  packageRoot: string; cwd: string; request: string; env: NodeJS.ProcessEnv;
  planOnly?: boolean; reportProject?: string; reportGoal?: string;
  modelOverride?: Record<string, string>; signal?: AbortSignal;
  onProgress?: (progress: Record<string, any>) => void;
}): Promise<Record<string, any>> {
  const { packageRoot, cwd, env } = input;
  await configureNativeNetwork();
  const configService = createConfigService({ projectRoot: cwd, defaultConfigPath: join(packageRoot, "config/default.yaml"), configFile: "seekbrain.config.yaml", env });
  await configService.syncWorkflowWritePolicy(cwd);
  const config = await configService.loadConfigCached(cwd);
  const loadConfig = async () => {
    if (input.modelOverride && Object.keys(input.modelOverride).length) {
      const copy = structuredClone(config);
      for (const name of ["seekbrain_plan", "seekbrain_code", "seekbrain_report", "seekbrain_validate"]) {
        copy.agents ||= {}; copy.agents[name] = { ...(copy.agents[name] || {}), ...input.modelOverride };
      }
      return copy;
    }
    return config;
  };
  const session = createRuntimeSession({ projectRoot: cwd, configFile: "seekbrain.config.yaml", invalidateConfig: configService.invalidateConfigCache, loadConfig, env });
  const adapter = new ExistingPiAgentAdapter({ agentDir: env.SEEKBRAIN_CODING_AGENT_DIR || env.PI_CODING_AGENT_DIR, loadEnvironment: () => configService.loadEnv(cwd) });
  const observability = createObservabilityService({ debugDiskWritesEnabled: configService.debugDiskWritesEnabled });
  const runSubagent = createSubagentRunner({ adapter, debugDiskWritesEnabled: configService.debugDiskWritesEnabled, ...observability });
  const unused = async (): Promise<any> => { throw new Error("Legacy workflow is unavailable in the direct local runner"); };
  const services = createRuntimeServices({
    pi: {} as any, session, packageRoot, projectRoot: cwd, env,
    runLifecycle: new RunLifecycleWorkflow(new FileRunRepository()),
    loadConfig, workflowConfig: configService.seekbrainWorkflowConfig, pickAgentConfig: configService.pickAgentConfig,
    literatureAgentConfig: configService.literatureAgentConfig, humanGateEnabled: configService.humanGateEnabled,
    readPrompt: name => readFile(join(packageRoot, "prompts", `${name}.md`), "utf8"),
    runSubagent, resolveRun: unused, snapshotRunArtifacts: unused, appendStateEntry: unused, summarize: value => value,
    reportFinalizeSchema: () => ({}),
  });
  try {
    const workflow = services.studyWorkflow;
    if (input.reportProject) {
      const run = await workflow.resolve(cwd, { projectPath: input.reportProject });
      return await workflow.report(run, input.reportGoal, input.signal);
    }
    const start = await workflow.start({ cwd, projectPath: env.SEEKBRAIN_RUN_ROOT, request: input.request });
    const run = await workflow.resolve(cwd, { runId: start.run_id });
    const result = await runDirectPipeline(workflow, run, { signal: input.signal, planOnly: input.planOnly, onProgress: input.onProgress });
    await observability.flushUsageSummaries();
    return result;
  } finally { session.stopConfigWatcher(); }
}

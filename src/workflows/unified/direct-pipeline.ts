import type { StudyWorkflow } from "./study-workflow.ts";
import type { WorkflowRunContext } from "../seekbrain/run-lifecycle.ts";
import type { UserRequest } from "./user-request.ts";

/** Program sequencing; no model call is used to hand one stage to the next. */
export async function runDirectPipeline(workflow: StudyWorkflow, run: WorkflowRunContext, options: {
  signal?: AbortSignal; userRequest?: UserRequest; planOnly?: boolean;
  onProgress?: (progress: Record<string, any>) => void;
} = {}): Promise<Record<string, any>> {
  const progress = (stage: string) => options.onProgress?.({ stage, project_dir: run.state.project_dir });
  options.signal?.throwIfAborted();
  progress("plan_started");
  const plan = await workflow.plan(run, options.signal, { userRequest: options.userRequest });
  run.activity?.complete("Plan", plan);
  progress("plan_completed");
  if (options.planOnly) return { ...plan, next_tool: undefined, awaiting_input: true };
  run.activity?.start("Analysis");
  progress("code_started");
  let executionChanged = false;
  const execution = await workflow.execute(run, 1, options.signal, event => { executionChanged = true; options.onProgress?.(event); }, options.userRequest);
  if (!options.signal?.aborted) run.activity?.complete("Analysis", execution, !executionChanged);
  progress("code_completed");
  options.signal?.throwIfAborted();
  if (plan.reused && !executionChanged && await workflow.reportComplete(run)) {
    run.activity?.start("Report");
    run.activity?.complete("Report", { report: run.state.report }, true);
    return { ...execution, reused: true, next_tool: undefined, report_path: run.state.report.path, pdf_path: run.state.report.pdf_path };
  }
  run.activity?.start("Report");
  progress("report_started");
  const result = await workflow.report(run, undefined, options.signal, undefined, {}, options.userRequest);
  run.activity?.complete("Report", result);
  progress("report_completed");
  return { ...result, next_tool: result.deep_research ? result.next_tool : undefined, plan_paths: plan.plan_paths };
}

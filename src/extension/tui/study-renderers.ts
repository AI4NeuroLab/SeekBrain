import { Text } from "@earendil-works/pi-tui";
import type { SeekBrainToolDefinition } from "../runtime/runtime-types.ts";
import { actionRows, describe, elapsed, isStudyTool, studyTools, type StudyView } from "../../workflows/unified/activity-view.ts";

type Renderers = Pick<SeekBrainToolDefinition, "renderShell" | "renderCall" | "renderResult">;
const safe = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").slice(0, 180);

export function studyRenderers(name: string): Renderers {
  if (!isStudyTool(name)) return {};
  return {
    renderShell: "self",
    renderCall: (_args, theme, ctx) => ctx.executionStarted || !ctx.isPartial
      ? { render: () => [], invalidate() {} }
      : new Text(theme.fg("muted", studyTools[name] + "…"), ctx.outputPad, 0),
    renderResult(result, options, theme, ctx) {
      const study = result.details?.study as StudyView | undefined;
      const lines: string[] = [];
      const dim = (s: string) => theme.fg("muted", s);
      const error = result.details?.error || (ctx.isError && result.content.find(c => c.type === "text")?.text);
      const failed = ctx.isError || result.details?.ok === false;
      if (ctx.state.timer) clearTimeout(ctx.state.timer);
      if (!study?.stages?.length) {
        const title = studyTools[name];
        lines.push(failed ? theme.fg("error", "× " + title) : dim("✓ " + title));
      } else {
        if (study.round) lines.push(dim("Round " + study.round));
        for (const stage of study.stages) {
          const active = stage.status === "running" && options.isPartial;
          const warn = ["failed", "interrupted", "partial"].includes(stage.status);
          const mark = active ? theme.fg("accent", "●") : warn ? theme.fg("warning", "!") : theme.fg("success", "✓");
          const count = stage.count ? stage.count + (stage.count === 1 ? " action" : " actions") : "";
          const status = stage.status === "reused" ? "Reused" : warn ? stage.status : "";
          const duration = elapsed((stage.end ?? Date.now()) - stage.start);
          lines.push(mark + " " + theme.bold(stage.phase) + dim("  " + [status, count, duration].filter(Boolean).join(" · ")));
          if (active || options.expanded) {
            const { visible, omitted } = actionRows(stage, options.expanded);
            if (omitted) lines.push(dim("  … " + omitted + " earlier actions" + (options.expanded ? "" : " · Ctrl+O")));
            for (const { action, count } of visible) {
              const live = action.status === "running";
              const bad = action.status === "failed" || action.status === "interrupted";
              lines.push(theme.fg(live ? "accent" : bad ? "warning" : "muted",
                (live ? "  ● " : bad ? "  × " : "  · ") + safe(describe(action, count))));
            }
            if (active && stage.exporting) lines.push(theme.fg("accent", "  ● Exporting PDF…"));
          }
          if (stage.files.length) {
            const paths = options.expanded ? stage.files : stage.files.slice(0, 2);
            lines.push(dim("  " + paths.map(safe).join(" · ") + (stage.files.length > paths.length ? " …" : "")));
          }
        }
        if (!options.expanded && !options.isPartial) lines.push(dim("  Ctrl+O for details"));
        if (options.isPartial) {
          // Local redraw only. No timer traffic to the session or the model.
          ctx.state.timer = setTimeout(ctx.invalidate, 1000);
          ctx.state.timer.unref?.();
        }
      }
      if (error && !study?.stages.some(s => s.status === "interrupted")) lines.push(theme.fg("error", safe(String(error))));
      if (result.details?.pdf_export?.ok === false) lines.push(theme.fg("warning", "PDF export failed"));
      return new Text(lines.join("\n"), ctx.outputPad, 0);
    },
  };
}

"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import type { ToolResultMessage } from "@/lib/types";
import { actionRows, describe, elapsed, studyTools, type Stage, type StudyView } from "../../src/workflows/unified/activity-view";

type Open = (filePath: string) => void;
type Metadata = {
  study?: StudyView; ok?: boolean; error?: string; pdf_export?: { ok?: boolean };
  report_path?: string; plan_paths?: string[]; pdf_path?: string;
};
const names = {
  Study: ["Study", "研究", "研究"], Plan: ["Plan", "计划", "計畫"], Analysis: ["Analysis", "分析", "分析"],
  Report: ["Report", "报告", "報告"], Validation: ["Validation", "验证", "驗證"], Decision: ["Decision", "决策", "決策"],
  reused: ["Reused", "已复用", "已重用"], interrupted: ["Interrupted", "已中断", "已中斷"],
  failed: ["Failed", "失败", "失敗"], partial: ["Partial", "部分完成", "部分完成"],
};

function StageRow({ stage, root, onOpenFile, lang }: { stage: Stage; root: string; onOpenFile?: Open; lang: number }) {
  const { locale } = useI18n();
  const running = stage.status === "running";
  const [expanded, setExpanded] = useState(running);
  const [full, setFull] = useState(!running);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const { visible, omitted } = actionRows(stage, full, { keepRecipes: true });
  const warning = ["partial", "failed", "interrupted"].includes(stage.status);
  const count = stage.count;
  const files = expanded && full ? stage.files : stage.files.slice(0, 2);
  const status = stage.status === "complete" || stage.status === "running" ? "" : names[stage.status][lang];
  const toggle = () => { setExpanded(!expanded); if (!running) setFull(true); };
  return <div className="sb-stage" data-status={stage.status}>
    <button className="sb-stage-head" type="button" aria-expanded={expanded} onClick={toggle}>
      <span className="sb-chevron" aria-hidden="true">›</span>
      <span className="sb-mark" aria-hidden="true">{running ? "●" : warning ? "!" : "✓"}</span>
      <strong>{names[stage.phase][lang]}</strong>
      {status && <span className="sb-status">{status}</span>}
      {count > 0 && <span>{count} {lang ? "次操作" : count === 1 ? "action" : "actions"}</span>}
      <time>{elapsed((stage.end ?? now) - stage.start)}</time>
    </button>
    {expanded && <div className="sb-actions">
      {(omitted > 0 || (!full && visible.length < count)) && (full ? <div>{lang ? `省略 ${omitted} 次早期操作` : `${omitted} earlier actions omitted`}</div> :
        <button type="button" onClick={() => setFull(true)}>{[`Show all ${count} actions`, `显示全部 ${count} 次操作`, `顯示全部 ${count} 次操作`][lang]}</button>)}
      {visible.map(({ action, count }, index) => <div key={index} className="sb-action" data-status={action.status} data-kind={action.kind}>
        <span aria-hidden="true">{action.status === "running" ? "●" : action.status === "failed" ? "×" : "·"}</span>
        {describe(action.kind === "recipe"
          ? { ...action, target: [lang ? "Recipe" : "recipe", action.target].filter(Boolean).join(" ") }
          : action, count, locale)}
      </div>)}
      {running && stage.exporting && <div className="sb-action" data-status="running">{["Exporting PDF…", "正在导出 PDF…", "正在匯出 PDF…"][lang]}</div>}
    </div>}
    {files.length > 0 && <div className="sb-files">{files.map(path => {
      const label = path.split(/[\\/]/).pop();
      const absolute = /^(?:[a-z]:[\\/]|[/\\])/i.test(path);
      const target = absolute ? path : root.replace(/[\\/]$/, "") + (root.includes("\\") ? "\\" : "/") + path;
      return onOpenFile && (root || absolute) ? <button type="button" key={path} title={path} onClick={() => onOpenFile(target)}>{label}</button> :
        <span key={path}>{label}</span>;
    })}</div>}
  </div>;
}

export function StudyProgress({ name, result, onOpenFile }: {
  name: keyof typeof studyTools; result?: ToolResultMessage; onOpenFile?: Open;
}) {
  const { locale } = useI18n();
  const lang = locale === "zh-CN" ? 1 : locale === "zh-TW" ? 2 : 0;
  const meta = result?.details as Metadata | undefined;
  const study = meta?.study;
  const error = meta?.error || (result?.isError && result.content?.find(c => c.type === "text")?.text);
  const failed = result?.isError || meta?.ok === false;
  if (!study?.stages?.length) {
    const title = names[studyTools[name]][lang];
    return <div className="sb-study">{!result ? "●" : failed ? "×" : "✓"} {title}{error && <div role="alert">{error}</div>}
      {result && !error &&
        <div className="sb-files">{[...(meta?.plan_paths || []), meta?.report_path, meta?.pdf_path].filter(Boolean).map(path =>
          <button type="button" key={path} onClick={() => onOpenFile?.(path!)}>{path?.split(/[\\/]/).pop()}</button>)}</div>}
    </div>;
  }
  return <div className="sb-study">
    {study.round && <div className="sb-round">{[`Round ${study.round}`, `第 ${study.round} 轮`, `第 ${study.round} 輪`][lang]}</div>}
    {study.stages.map(s => <StageRow key={s.phase + (s.end === undefined ? "-live" : "-done")}
      stage={s} root={study.root} onOpenFile={onOpenFile} lang={lang} />)}
    {error && !study.stages.some(s => s.status === "interrupted") && <div role="alert">{error}</div>}
    {meta?.pdf_export?.ok === false && <div role="alert">{["PDF export failed", "PDF 导出失败", "PDF 匯出失敗"][lang]}</div>}
  </div>;
}

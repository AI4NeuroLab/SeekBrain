// The same small, serializable view is read by the terminal and the browser.
export const studyTools = {
  seekbrain_study_run: "Study",
  seekbrain_plan_generate: "Plan",
  seekbrain_execution_run: "Analysis",
  seekbrain_report_generate: "Report",
  seekbrain_research_decide: "Decision",
} as const;
export function isStudyTool(name: string): name is keyof typeof studyTools {
  return Object.hasOwn(studyTools, name);
}

export type Phase = "Plan" | "Analysis" | "Validation" | "Report" | "Decision";
export type Status = "running" | "complete" | "failed" | "interrupted" | "partial" | "reused";
export interface Action {
  kind: string;
  target?: string;
  task?: string;
  status: Status;
}
export interface Stage {
  phase: Phase;
  start: number;
  end?: number;
  status: Status;
  count: number;
  actions: Action[];
  files: string[];
  exporting?: boolean;
}
export interface StudyView {
  stages: Stage[];
  round?: number;
  root: string;
}
export function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + String(s % 60).padStart(2, "0") + "s";
}

const verbs: Record<string, string[]> = {
  read: ["Reading", "Read", "读取", "讀取"],
  image: ["Viewing", "Viewed", "查看图片", "檢視圖片"],
  recipe: ["Consulting", "Consulted", "查阅", "查閱"],
  write: ["Writing", "Wrote", "写入", "寫入"],
  edit: ["Editing", "Edited", "修改", "修改"],
  plan: ["Writing", "Created", "生成", "產生"],
  ls: ["Exploring", "Explored", "浏览", "瀏覽"],
  grep: ["Searching", "Searched", "搜索", "搜尋"],
  run: ["Running", "Ran", "运行", "執行"],
  literature: ["Searching literature", "Searched literature", "检索文献", "檢索文獻"],
  web: ["Searching the web", "Searched the web", "搜索网页", "搜尋網頁"],
  fetch: ["Retrieving web content", "Retrieved web content", "获取网页内容", "取得網頁內容"],
  search: ["Searching retrieved content", "Searched retrieved content", "检索已获取的内容", "檢索已取得的內容"],
  finalize: ["Finalizing", "Finalized", "整理", "整理"],
  tool: ["Using tool", "Used tool", "调用工具", "呼叫工具"],
};
const nouns: Record<string, string[]> = {
  read: ["files", "个文件", "個檔案"], image: ["images", "张图片", "張圖片"],
  ls: ["directories", "个目录", "個目錄"], recipe: ["recipes", "个 Recipe", "個 Recipe"],
};
export function describe(action: Action, count = 1, locale = "en") {
  const running = action.status === "running";
  const lang = locale === "zh-CN" ? 2 : locale === "zh-TW" ? 3 : 0;
  const verb = verbs[action.kind] || verbs.tool;
  const noun = nouns[action.kind];
  let target = action.target || "";
  if (count > 1 && noun) target = count + " " + noun[lang ? lang - 1 : 0];
  else if (count > 1) target = (target ? target + " " : "") + "× " + count;
  const text = [verb[lang || (running ? 0 : 1)], target].filter(Boolean).join(" ");
  const suffix = action.status === "failed" ? ["failed", "失败", "失敗"] :
    action.status === "interrupted" ? ["interrupted", "中断", "中斷"] : undefined;
  return (action.task ? action.task + " · " : "") + text +
    (running ? "…" : suffix ? " · " + suffix[lang ? lang - 1 : 0] : "");
}

// In the full view each call is visible separately, including failed attempts.
export function actionRows(stage: Stage, full: boolean, { keepRecipes = false } = {}) {
  const rows: { action: Action; count: number }[] = [];
  for (const action of stage.actions) {
    const last = rows.at(-1);
    if (!full && !(keepRecipes && action.kind === "recipe") && last && last.action.kind === action.kind && last.action.task === action.task &&
        last.action.status === "complete" && action.status === "complete" &&
        (nouns[action.kind] || action.target === last.action.target)) last.count++;
    else rows.push({ action, count: 1 });
  }
  const visible = full ? rows : rows.filter((row, i) =>
    i >= rows.length - 5 || row.action.status === "running" || (keepRecipes && row.action.kind === "recipe"));
  return { visible, omitted: stage.count - visible.reduce((n, row) => n + row.count, 0) };
}

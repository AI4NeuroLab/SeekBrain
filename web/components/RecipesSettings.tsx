"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { ConfigSwitch } from "./SettingsUi";
import s from "./RecipesSettings.module.css";

type Category = "analysis" | "plan" | "report";
type Item = { id: string; name: string; description: string; selected: boolean; custom: boolean };
type Group = { category: Category; enabled: boolean; items: Item[] };
type Library = { revision: string; groups: Group[] };
const url = "/api/seekbrain/recipes";
const names = { analysis: "Analysis", plan: "Plan", report: "Report" };
const icons = {
  analysis: "M3 4v16h18M7 15l4-5 4 3 6-8",
  plan: "M9 5h12M9 12h12M9 19h12M3 5h1m-1 7h1m-1 7h1",
  report: "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4",
};

function title(item: Item) {
  if (item.custom) return item.name;
  return item.name
    .replace(/^(?:ns_[a-z]+|plan|report)-/, "")
    .replaceAll("_", " ")
    .split("-")
    .map((word) =>
      /^(anova|gam|glm|pca|umap|sc|fc|psth|cca|svm|rna|eeg|fmri|lda|nblast)$/i.test(word)
        ? word.toUpperCase()
        : word[0]?.toUpperCase() + word.slice(1),
    )
    .join(" · ");
}

export function RecipesSettings() {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const tr = (cn: string, en: string) => (zh ? cn : en);
  const labels = {
    analysis: tr("分析方法", "Analysis methods"),
    plan: tr("研究规划", "Research planning"),
    report: tr("报告撰写", "Report writing"),
  };
  const [data, setData] = useState<Library>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Category>();
  const [query, setQuery] = useState("");
  const [upload, setUpload] = useState<{ category: Category; item?: Item }>();
  const [detail, setDetail] = useState<{ id: string; body: string }>();
  const errors: Record<string, string> = {
    conflict: tr(
      "其他窗口已修改配置，请刷新后重试。",
      "Settings changed in another window. Refresh and try again.",
    ),
    duplicate: tr(
      "已有同名 Recipe，请修改名称或更新原条目。",
      "This name already exists. Rename the recipe or update the existing entry.",
    ),
    format: tr(
      "请提供带 YAML 文件头和正文的 Markdown 文件，压缩包内需有一个 RECIPE.md。",
      "Use Markdown with a YAML header and body, or a ZIP containing one RECIPE.md.",
    ),
    metadata: tr(
      "请检查文件头中的 name、description 和调用权限。",
      "Check name, description and invocation permissions in the header.",
    ),
    stage: tr("文件指定的阶段与所选分类不符。", "The stage in the file does not match this category."),
    size: tr("请将文件控制在 4 MB、64 个文件以内。", "Use up to 64 files and 4 MB in total."),
    file: tr("压缩包包含不支持的文件或路径。", "The archive contains an unsupported file or path."),
    storage: tr(
      "无法访问 Recipes，请检查配置文件和目录权限。",
      "Cannot access Recipes. Check your settings and folder permissions.",
    ),
  };
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        setData(await r.json());
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("storage");
      });
    return () => controller.abort();
  }, []);
  async function send(
    category?: Category,
    action?: string,
    id?: string,
    enabled?: boolean,
    form?: FormData,
    ids?: string[],
  ) {
    setBusy(true);
    setError("");
    try {
      const edit = { category, action, id, enabled, revision: data?.revision };
      if (form) for (const [k, v] of Object.entries(edit)) if (v !== undefined) form.set(k, String(v));
      const response = await fetch(
        url,
        action
          ? {
              method: "POST",
              headers: form ? {} : { "Content-Type": "application/json" },
              body: form ?? JSON.stringify({ ...edit, ids }),
            }
          : {},
      );
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "storage");
        return;
      }
      setData(result);
      if (action === "view" && id) setDetail({ id, body: result.body });
      if (form || !action) {
        setOpen(category);
        setQuery("");
        setUpload(undefined);
        setDetail(undefined);
      }
    } catch {
      setError("storage");
    } finally {
      setBusy(false);
    }
  }
  const importLabel = tr("导入", "Import");
  const update = tr("更新", "Update");
  return (
    <div className={s.panel}>
      <header className={s.head}>
        <h2>Recipes</h2>
        {!upload && (
          <button
            className={s.action}
            disabled={!data || busy}
            onClick={() => {
              setError("");
              setUpload({ category: open ?? "analysis" });
            }}
          >
            <span aria-hidden="true">＋</span> {importLabel}
          </button>
        )}
      </header>
      {upload && (
        <form
          className={s.upload}
          onSubmit={(e) => {
            e.preventDefault();
            void send(
              upload.category,
              upload.item ? "update" : "import",
              upload.item?.id,
              undefined,
              new FormData(e.currentTarget),
            );
          }}
        >
          <strong>{upload.item ? update + " · " + upload.item.name : tr("导入 Recipe", "Import recipe")}</strong>
          <div className={s.fields}>
            <select
              aria-label={tr("分类", "Category")}
              disabled={busy || !!upload.item}
              value={upload.category}
              onChange={(e) => setUpload({ category: e.target.value as Category })}
            >
              {data?.groups.map((g) => (
                <option key={g.category} value={g.category}>
                  {names[g.category]}
                </option>
              ))}
            </select>
            <input aria-label={tr("选择文件", "Choose file")} required name="file" type="file" accept=".md,.zip" />
          </div>
          <p>
            {tr(
              "选择带有 name 和 description 的 Markdown 文件，或包含 RECIPE.md 的 ZIP 包。仅导入可信来源的内容。",
              "Choose Markdown with name and description, or a ZIP containing RECIPE.md. Only import from trusted sources.",
            )}
          </p>
          <div className={s.actions}>
            <a
              download="RECIPE.md"
              href={
                "data:text/markdown;charset=utf-8," +
                encodeURIComponent(
                  "---\nname: my-recipe\ndescription: Describe when to use this recipe.\n---\n\n# My recipe\n\nDescribe the procedure and limitations.\n",
                )
              }
            >
              {tr("下载模板", "Template")}
            </a>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setUpload(undefined);
                setError("");
              }}
            >
              {tr("取消", "Cancel")}
            </button>
            <button className={s.primary} disabled={busy}>
              {upload.item ? update : importLabel}
            </button>
          </div>
        </form>
      )}
      {error && (
        <div role="alert" className={s.error}>
          {errors[error] ?? errors.storage}
          <button disabled={busy} onClick={() => void send()}>
            {tr("刷新", "Refresh")}
          </button>
        </div>
      )}
      {!data && !error && <p role="status">{tr("正在加载…", "Loading…")}</p>}
      {!upload &&
        data?.groups.map(({ category, enabled, items }) => {
          const expanded = open === category;
          const matches = items.filter((i) =>
            [i.name, title(i), i.description].join(" ").toLowerCase().includes(query.toLowerCase().trim()),
          );
          const allMatched = matches.every((i) => i.selected);
          const count = items.filter((i) => i.selected).length;
          return (
            <section key={category} className={s.group}>
              <div className={s.summary}>
                <button
                  className={s.expand}
                  aria-expanded={expanded}
                  onClick={() => {
                    setOpen(expanded ? undefined : category);
                    setQuery("");
                    setDetail(undefined);
                  }}
                >
                  <span className={s.icon}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d={icons[category]} />
                    </svg>
                  </span>
                  <span>
                    <strong>{names[category]}</strong>
                    <small>{labels[category]}</small>
                  </span>
                  <span className={s.count}>{enabled ? count + " / " + items.length : tr("已关闭", "Off")}</span>
                  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
                    <path d={expanded ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} />
                  </svg>
                </button>
                <ConfigSwitch
                  label={names[category]}
                  checked={enabled}
                  disabled={busy}
                  onChange={(v) => void send(category, "group", undefined, v)}
                />
              </div>
              {expanded && (
                <div className={s.list}>
                  <div className={s.tools}>
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={tr("搜索名称或描述", "Search names or descriptions")}
                      aria-label={tr("搜索", "Search")}
                    />
                    <button
                      disabled={busy || !matches.length}
                      onClick={() =>
                        void send(
                          category,
                          "select",
                          undefined,
                          !allMatched,
                          undefined,
                          matches.map((i) => i.id),
                        )
                      }
                    >
                      {allMatched && matches.length ? tr("全不选", "Deselect all") : tr("全选", "Select all")}
                    </button>
                    {!query && (
                      <button disabled={busy} onClick={() => void send(category, "reset")}>
                        {tr("恢复默认", "Reset")}
                      </button>
                    )}
                  </div>
                  {!enabled && (
                    <p>
                      {tr(
                        "此分类已关闭。重新开启后将使用选中的条目。",
                        "This category is off. Selections apply when you turn it back on.",
                      )}
                    </p>
                  )}
                  {!matches.length && <p>{tr("没有匹配的条目", "No matches")}</p>}
                  {matches.map((i) => (
                    <div className={s.entry} key={i.id}>
                      <div className={s.line}>
                        <button
                          className={s.name}
                          disabled={busy}
                          aria-expanded={detail?.id === i.id}
                          onClick={() =>
                            detail?.id === i.id ? setDetail(undefined) : void send(category, "view", i.id)
                          }
                        >
                          {title(i)} <small>{i.custom ? tr("自定义", "Custom") : tr("内置", "Built-in")}</small>
                        </button>
                        <ConfigSwitch
                          size="small"
                          label={title(i)}
                          checked={i.selected}
                          disabled={busy}
                          onChange={(v) => void send(category, "select", i.id, v)}
                        />
                      </div>
                      {detail?.id === i.id && (
                        <>
                          <p>{i.description}</p>
                          <pre>{detail.body}</pre>
                          {i.custom && (
                            <div className={s.actions}>
                              <button
                                disabled={busy}
                                onClick={() => {
                                  setUpload({ category, item: i });
                                  setError("");
                                }}
                              >
                                {update}
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => {
                                  if (window.confirm(tr("确定删除 ", "Delete ") + i.name + "?"))
                                    void send(category, "delete", i.id);
                                }}
                              >
                                {tr("删除", "Delete")}
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
    </div>
  );
}

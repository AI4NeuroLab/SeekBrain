"use client";

import { publishPrimaryModel, waitForModelSave } from "@/lib/primary-model";
import { listenForStackedDialogEscape } from "@/lib/stacked-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import s from "./EndpointSettings.module.css";

type Model = { id: string; input?: string[]; vision?: boolean; reasoning?: boolean; contextWindow?: number; maxTokens?: number };
type Role = "primary" | "fast";
type Settings = { provider?: string; baseUrl: string; api: string; revision: string; canReuse: boolean; ready: boolean; primary: string; fast: string; models: Model[] };
const empty: Settings = { baseUrl: "", api: "", revision: "", canReuse: false, ready: false, primary: "", fast: "", models: [] };
const route = "/api/seekbrain/setup";
const formats: Record<string,string> = {
  "openai-completions": "OpenAI Chat Completions", "openai-responses": "OpenAI Responses", "anthropic-messages": "Anthropic Messages",
  "google-generative-ai": "Google Gemini",
};
const paths = {
  server: "M4 4h16v6H4zM4 14h16v6H4zM7 7h1m-1 10h1",
  down: "m6 9 6 6 6-6",
  edit: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4",
  sliders: "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 0-4 0 2 2 0 1 0 4 0M17 17a2 2 0 1 0-4 0 2 2 0 1 0 4 0",
  check: "m4 12 5 5L20 6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6",
  refresh: "M20 11a8 8 0 1 0-2 7M20 4v7h-7",
  close: "m6 6 12 12M6 18 18 6",
  plus: "M4 12h16M12 4v16",
};
function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function useText() {
  const { locale } = useI18n();
  return (en: string, zh: string, tw = zh) => locale === "en" ? en : locale === "zh-TW" ? tw : zh;
}

function Picker({ role, settings, select, configure, refresh, busy }: {
  role: Role; settings: Settings; select: (id: string) => void; configure: (model: Model) => void;
  refresh: () => void; busy: boolean;
}) {
  const t = useText();
  const [search, setSearch] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const query = search.trim();
  const current = settings[role];
  const same = t("Same as primary", "跟随主模型", "跟隨主模型");
  const matches = settings.models.filter(m => m.id.toLowerCase().includes(query.toLowerCase()));
  if (!query) {
    matches.sort((a,b) => Number(b.id === current) - Number(a.id === current));
    if (role === "fast") matches.unshift({ id: "" });
  }
  const manual = !!query && !/[\s\p{Cc}]/u.test(query) && query.length <= 512 && !matches.some(m => m.id === query);
  if (manual) matches.push({ id: query });
  const active = Math.min(index, matches.length - 1);
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active, search]);
  return <>
    <div className={s.search}>
      <Icon name="search" />
      <input autoFocus aria-label={t("Search models", "搜索模型", "搜尋模型")} placeholder={t("Search or enter a model ID", "搜索或输入模型 ID", "搜尋或輸入模型 ID")}
        value={search} onChange={e => { setSearch(e.target.value); setIndex(0); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || busy || !matches.length) return;
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            select(matches[active].id);
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault(); setIndex((active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
          }
        }} />
      <button className={s.quiet} disabled={busy} onClick={refresh}><Icon name="refresh" />{t("Refresh", "刷新", "重新整理")}</button>
    </div>
    <div className={s.list} ref={list}>
      {matches.map((m,i) => {
        const add = manual && i === matches.length - 1;
        const label = t("Configure", "配置", "設定") + " " + m.id;
        return <div key={m.id} className={active === i ? s.highlight : undefined}>
          <button className={s.option} disabled={busy} onClick={() => select(m.id)} aria-pressed={m.id === current}>
            {add && <Icon name="plus" />}
            <span title={m.id}>{add ? t("Use ", "使用 ") : ""}{m.id || same}</span>
            {m.input?.includes("image") && <small>{t("Vision", "视觉", "視覺")}</small>}
            {m.reasoning && <small>{t("Reasoning", "推理")}</small>}
            {m.id === current && <Icon name="check" />}
          </button>
          {m.id && !add && <button className={s.icon} disabled={busy} title={label} aria-label={label} onClick={() => configure(m)}><Icon name="sliders" /></button>}
        </div>;
      })}
      {!matches.length && <p>{t("Enter a model ID without spaces.", "请输入不含空格的模型 ID。", "請輸入不含空格的模型 ID。")}</p>}
    </div>
  </>;
}

function Advanced({ model, apply, busy }: { model: Model; apply: (m: Model) => void; busy: boolean }) {
  const t = useText();
  const [edit, setEdit] = useState(model);
  return <form className={s.form} onSubmit={e => { e.preventDefault(); apply(edit); }}>
    {(["contextWindow", "maxTokens"] as const).map(field => <label key={field}>
      {field === "contextWindow" ? t("Context window", "上下文长度", "上下文長度") : t("Max output tokens", "最大输出 Token", "最大輸出 Token")}
      <input type="number" min="1" required={model[field] !== undefined} value={edit[field] ?? ""}
        onChange={e => setEdit({ ...edit, [field]: e.target.value ? Number(e.target.value) : undefined })} />
    </label>)}
    <label className={s.toggle}>{t("Image input", "图片输入", "圖片輸入")}<input type="checkbox" checked={edit.vision ?? !!edit.input?.includes("image")}
      onChange={e => setEdit({ ...edit, vision: e.target.checked })} /></label>
    <label className={s.toggle}>{t("Reasoning", "推理")}<input type="checkbox" checked={!!edit.reasoning}
      onChange={e => setEdit({ ...edit, reasoning: e.target.checked })} /></label>
    <div className={s.actions}><button className={s.primary} disabled={busy}>{t("Apply", "应用", "套用")}</button></div>
  </form>;
}

export function EndpointSettings({ onClose }: { onClose: () => void }) {
  const t = useText();
  const [saved, setSaved] = useState(empty);
  const [draft, setDraft] = useState(empty);
  const [view, setView] = useState<"overview" | "connect" | "confirm">("overview");
  const [key, setKey] = useState("");
  const [picker, setPicker] = useState<Role>();
  const [advanced, setAdvanced] = useState<Model>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(true);
  const [verified, setVerified] = useState(false);
  const [tested, setTested] = useState("");
  const [reload, setReload] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const modal = !!(picker || advanced);
  const reuse = draft.baseUrl.trim() === saved.baseUrl && saved.canReuse;
  const canConnect = draft.baseUrl.trim() && (key.trim() || reuse);
  const first = !saved.ready || !saved.canReuse;
  const overview = view === "overview";
  const clear = () => { setError(""); setMessage(""); };
  function closePicker() { setPicker(undefined); setAdvanced(undefined); }
  const reset = useCallback((data: Settings) => {
    setSaved(data); setDraft(data.baseUrl ? data : empty); setKey(""); setConflict(false);
    setView(data.ready && data.canReuse ? "overview" : "connect");
    setPicker(undefined); setAdvanced(undefined); setError(""); setMessage(""); setVerified(false); setTested("");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    (async () => {
      await waitForModelSave();
      const r = await fetch(route, { signal: controller.signal, cache: "no-store" });
      if (!r.ok) throw new Error("Could not load API settings");
      const data: Settings = await r.json();
      if (!controller.signal.aborted) reset(data);
    })().catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [reload, reset]);
  useEffect(() => {
    if (modal) return listenForStackedDialogEscape(document, () => {
      if (!busy) { setPicker(undefined); setAdvanced(undefined); }
    });
  }, [modal, busy]);
  useEffect(() => {
    const el = dialog.current;
    if (modal) { el?.showModal(); el?.querySelector("input")?.focus(); }
    return () => el?.close();
  }, [modal]);
  useEffect(() => {
    if (!message || !overview || modal) return;
    const timer = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(timer);
  }, [message, overview, modal]);

  async function run(action: "discover" | "refresh" | "test" | "save", next = draft) {
    if (busy) return;
    setBusy(true); clear();
    if (action === "test") setTested("");
    try {
      const response = await fetch(route, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action, key: key.trim(), revision: saved.revision, baseUrl: next.baseUrl.trim(), api: next.api,
          model: next.primary, fast: next.fast, ids: next.models.map(m => m.id),
          overrides: next.models.filter(m => !saved.models.includes(m) && Object.keys(m).length > 1),
        }),
      });
      const data = await response.json();
      if (response.status === 409) setConflict(true);
      if (!response.ok) throw new Error(data.error);
      if (action === "refresh") {
        setSaved(data);
        setDraft(data);
        setMessage(data.cached
          ? t("Live list unavailable. Showing saved models.", "暂时无法获取列表，正在显示已保存的模型。")
          : t(`Found ${data.models.length} models`, `找到 ${data.models.length} 个模型`));
      } else if (action === "save") {
        reset(data);
        if (data.provider && data.primary && (data.provider !== saved.provider || data.primary !== saved.primary)) {
          publishPrimaryModel({ provider: data.provider, modelId: data.primary });
        }
        if (first) onClose();
        else setMessage(t("Saved", "已保存", "已儲存"));
      } else if (action === "test") {
        setTested(next.primary); setMessage(t("Model responded", "模型响应正常", "模型回應正常"));
      } else {
        const ids: string[] = data.ids;
        const byId = new Map(next.models.map(m => [m.id, m]));
        for (const id of ids) if (!byId.has(id)) byId.set(id, { id });
        setDraft({ ...next, api: data.api, models: [...byId.values()],
          primary: next.primary || (ids.length === 1 ? ids[0] : "") });
        if (view === "connect") { setView("confirm"); setTested(""); }
        setVerified(!data.cached || (reuse && !key && saved.api === data.api));
        if (data.cached) setMessage(t("Live list unavailable. Select a saved model or enter an ID.", "暂时无法获取列表，可选择已有模型或输入 ID。"));
        else if (picker) setMessage(t(`Found ${ids.length} models`, `找到 ${ids.length} 个模型`));
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  }

  function update(next: Settings) {
    if (overview) void run("save", next);
    else { setDraft(next); closePicker(); clear(); }
  }
  function select(role: Role, id: string) {
    const models = id && !draft.models.some(m => m.id === id) ? [...draft.models, { id }] : draft.models;
    update({ ...draft, [role]: id, models });
  }
  const title = (role: Role) => role === "primary" ? t("Primary model", "主模型") : t("Fast model", "快速模型");
  const status = <div role="status" className={error ? s.error : s.notice}>
    {busy ? t("Working…", "处理中…", "處理中…") : error || message}
    {!busy && (conflict || !saved.revision) && <button className={s.quiet} onClick={() => { closePicker(); setReload(v => v + 1); }}>
      {t("Reload", "重新加载", "重新載入")}</button>}
  </div>;
  function modelRow(role: Role) {
    const model = draft.models.find(m => m.id === draft[role]);
    const label = title(role);
    return <div className={s.row} key={role}>
      <div className={s.caption}>
        <strong>{label}</strong>
        {overview && <p>{role === "primary" ? t("Chat, research and analysis", "对话、研究与分析", "對話、研究與分析") :
          t("Lightweight tasks", "轻量辅助任务", "輕量輔助任務")}</p>}
      </div>
      <div className={s.controls}>
        <button className={s.choose} aria-label={label} aria-haspopup="dialog" onClick={() => { clear(); setPicker(role); }}>
          <span>{draft[role] || (role === "fast" ? t("Same as primary", "跟随主模型", "跟隨主模型") : t("Choose a model", "选择模型", "選擇模型"))}</span>
          <Icon name="down" />
        </button>
        {model ? <button className={s.icon} aria-label={t("Configure", "配置", "設定") + " " + model.id}
          title={t("Model settings", "模型参数", "模型參數")} onClick={() => { clear(); setAdvanced(model); }}><Icon name="sliders" /></button>
          : overview && <span className={s.space} />}
      </div>
    </div>;
  }
  const test = <button className={s.quiet} disabled={!draft.primary} onClick={() => run("test")}
    title={t("Send a short request to this model", "向此模型发送一条简短请求", "向此模型傳送一則簡短請求")}>{t("Test model", "测试模型", "測試模型")}</button>;

  return <div className={s.panel}>
    {saved.revision && <fieldset disabled={busy} className={overview ? s.overview : s.wizard}>
      {view === "connect" ? <form className={s.form} onSubmit={e => { e.preventDefault(); void run("discover"); }}>
        <h2>{first ? t("Connect your API", "连接模型服务", "連接模型服務") : t("Edit connection", "编辑连接", "編輯連線")}</h2>
        <label>Base URL<input type="url" required placeholder="https://api.example.com/v1" value={draft.baseUrl}
          onChange={e => {
            clear(); setKey(""); setVerified(false);
            const baseUrl = e.target.value;
            setDraft(baseUrl === saved.baseUrl ? saved : { ...empty, baseUrl });
          }} /></label>
        <label>API Key<input type="password" autoComplete="new-password" value={key} required={!reuse}
          placeholder={reuse ? t("Leave blank to keep saved key", "留空保留原密钥", "留空保留原金鑰") : t("Paste API key", "输入密钥", "輸入金鑰")}
          onChange={e => { setKey(e.target.value); clear(); }} /></label>
        <details><summary>{t("Advanced", "高级设置", "進階設定")}</summary>
          <label>{t("API format", "接口协议", "API 格式")}<select value={draft.api} onChange={e => { setDraft({ ...draft, api: e.target.value }); clear(); }}>
            <option value="">{t("Auto-detect", "自动识别", "自動偵測")}</option>
            {Object.entries(formats).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
        </details>
        <div className={s.actions}>
          {!first && <button type="button" className={s.quiet} onClick={() => reset(saved)}>{t("Cancel", "取消")}</button>}
          <button className={s.primary} disabled={!canConnect}>{t("Connect", "连接", "連接")}</button>
        </div>
      </form> : overview ? <>
        <h2>{t("API connection", "API 连接", "API 連線")}</h2>
        <div className={s.connection}>
          <div className={s.server} data-tested={tested === saved.primary}><Icon name="server" /></div>
          <div className={s.caption}>
            <strong title={saved.baseUrl}>{new URL(saved.baseUrl).host}</strong>
            <p>{formats[saved.api] || saved.api} · {saved.models.length} {t("models", "个模型", "個模型")}</p>
          </div>
          <div className={s.controls}>{test}
            <button className={s.edit} onClick={() => { clear(); setView("connect"); }}><Icon name="edit" />{t("Edit", "编辑", "編輯")}</button>
          </div>
        </div>
        <h2>{t("Default models", "默认模型", "預設模型")}</h2>
        {modelRow("primary")}{modelRow("fast")}
      </> : <>
        <h2>{t("Choose a primary model", "选择主模型", "選擇主模型")}</h2>
        <p className={s.meta}>{new URL(draft.baseUrl).host} · {draft.models.length} {t("models", "个模型", "個模型")}</p>
        {modelRow("primary")}
        {!verified && draft.primary && tested !== draft.primary && <p className={s.meta}>{t("Test this model before saving.", "请先测试该模型。", "請先測試此模型。")}</p>}
        <div className={s.actions}>
          <button className={s.quiet} onClick={() => { setView("connect"); clear(); }}>{t("Back", "返回")}</button>
          {test}
          <button className={s.primary} disabled={!draft.primary || (!verified && tested !== draft.primary) || !!error} onClick={() => run("save")}>
            {first ? t("Finish setup", "完成设置", "完成設定") : t("Save connection", "保存连接", "儲存連線")}
          </button>
        </div>
      </>}
    </fieldset>}
    {!modal && status}
    <dialog ref={dialog} className={s.dialog} aria-labelledby="sb-model-title"
      onCancel={e => { e.preventDefault(); if (!busy) closePicker(); }}
      onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget && !busy) closePicker(); }}>
      <section>
        <header><h3 id="sb-model-title">{advanced?.id || title(picker || "primary")}</h3>
          <button className={s.icon} aria-label={t("Close", "关闭", "關閉")} disabled={busy} onClick={closePicker}><Icon name="close" /></button>
        </header>
        {advanced ? <Advanced model={advanced} apply={m => update({ ...draft, models: draft.models.map(item => item.id === m.id ? m : item) })} busy={busy} /> :
          picker && <Picker role={picker} settings={draft} select={id => select(picker, id)} busy={busy} refresh={() => run(overview ? "refresh" : "discover")} configure={setAdvanced} />}
        {modal && status}
      </section>
    </dialog>
  </div>;
}

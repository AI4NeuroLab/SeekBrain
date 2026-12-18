"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import { useTheme } from "@/hooks/useTheme";
import { THEME_OPTIONS } from "@/lib/theme";
import {
  CHAT_CONTENT_WIDTH_DEFAULT,
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_FONT_SIZE_DEFAULT,
  useChatAppearance,
} from "@/hooks/useChatAppearance";
import { useEnterSendMode, setEnterSendMode } from "@/hooks/useEnterSendMode";
import { setLastSettingsSection, type SettingsSection } from "@/lib/settings-navigation";
import { focusModalPanel, listenForPanelEscape } from "@/lib/stacked-dialog";
import { isThinkingExpandedByDefault, setThinkingExpandedByDefault } from "@/lib/thinking-expansion-preference";
import { EndpointSettings } from "./EndpointSettings";
import { setTaskNotifications, taskNotificationsEnabled } from "@/lib/push-client";
import { RecipesSettings } from "./RecipesSettings";
import { ConfigButton, ConfigSwitch } from "./SettingsUi";

interface Props {
  initialSection: SettingsSection;
  onClose: () => void;
  quoteSelectionEnabled: boolean;
  onQuoteSelectionChange: (enabled: boolean) => void;
}

export function SettingsSectionIcon({
  section,
  size = 16,
  strokeWidth = 1.8,
}: {
  section: SettingsSection;
  size?: number;
  strokeWidth?: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "settings-section-icon",
  };

  if (section === "general")
    return (
      <svg {...common}>
        <path d="M20 7h-9M14 17H5" />
        <circle cx="7" cy="7" r="3" />
        <circle cx="17" cy="17" r="3" />
      </svg>
    );
  if (section === "models")
    return (
      <svg {...common}>
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <rect x="9" y="9" width="6" height="6" />
        <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 15h3M1 9h3M1 15h3" />
      </svg>
    );
  return (
    <svg {...common}>
      <path d="m12 2-10 5 10 5 10-5-10-5Z" />
      <path d="m2 12 10 5 10-5M2 17l10 5 10-5" />
    </svg>
  );
}

function GeneralSettings({
  quoteSelectionEnabled,
  onQuoteSelectionChange,
}: Pick<Props, "quoteSelectionEnabled" | "onQuoteSelectionChange">) {
  const { locale, setLocale, supportedLocales, t } = useI18n();
  const { preference, setThemePreference } = useTheme();
  const { width: chatContentWidth, setWidth: setChatContentWidth, fontSize, setFontSize } = useChatAppearance();
  const enterSendMode = useEnterSendMode();
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  const [webAuthEnabled, setWebAuthEnabled] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    setThinkingExpanded(isThinkingExpandedByDefault());
    void fetch("/api/web-auth")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { enabled?: boolean } | null) => setWebAuthEnabled(data?.enabled === true))
      .catch(() => {});
  }, []);

  const logOut = async () => {
    setLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/web-auth", { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      window.location.replace("/login");
    } catch {
      setLogoutError(t("auth.logoutFailed"));
    } finally {
      setLoggingOut(false);
    }
  };

  const zh = locale.startsWith("zh");
  const label = (cn: string, en: string) => (zh ? cn : en);
  const [notifications, setNotifications] = useState(taskNotificationsEnabled);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const notify = label("任务完成时通知我", "Notify me when a task finishes");
  const sizes = [
    [12, label("小", "Small")],
    [CHAT_CONTENT_FONT_SIZE_DEFAULT, label("标准", "Standard")],
    [18, label("大", "Large")],
  ] as const;
  const widths = [
    [CHAT_CONTENT_WIDTH_DEFAULT, label("标准", "Standard")],
    [1100, label("宽", "Wide")],
    [CHAT_CONTENT_WIDTH_MAX, label("全宽", "Full width")],
  ] as const;
  const preset = (
    title: string,
    value: number,
    options: readonly (readonly [number, string])[],
    set: (n: number) => void,
  ) => (
    <label className="sb-row">
      {title}
      <select value={value} onChange={(e) => set(Number(e.target.value))}>
        {!options.some(([n]) => n === value) && <option value={value}>{value}px</option>}
        {options.map(([n, text]) => (
          <option key={n} value={n}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const mainThemes = ["auto", "light", "dark"];
  const thinking = label("默认展开思考过程", "Expand thinking by default");
  const quote = label("选中文字时显示提问", "Show Ask when selecting text");
  return (
    <div className="sb-preferences">
      <section>
        <h3>{t("settings.appearance")}</h3>
        <label className="sb-row">
          {t("common.language")}
          <select value={locale} onChange={(e) => setLocale(e.target.value as typeof locale)}>
            {supportedLocales.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>
        <label className="sb-row">
          {label("主题", "Theme")}
          <select value={preference} onChange={(e) => setThemePreference(e.target.value as typeof preference)}>
            {THEME_OPTIONS.filter((o) => mainThemes.includes(o.id)).map((o) => (
              <option key={o.id} value={o.id}>
                {t(o.label)}
              </option>
            ))}
            <optgroup label={label("更多主题", "More themes")}>
              {THEME_OPTIONS.filter((o) => !mainThemes.includes(o.id)).map((o) => (
                <option key={o.id} value={o.id}>
                  {t(o.label)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {preset(label("文字大小", "Text size"), fontSize, sizes, setFontSize)}
        {preset(label("对话宽度", "Chat width"), chatContentWidth, widths, setChatContentWidth)}
      </section>
      <section>
        <h3>{t("settings.chat")}</h3>
        <label className="sb-row">
          {label("发送快捷键", "Send message")}
          <select value={enterSendMode} onChange={(e) => setEnterSendMode(e.target.value as typeof enterSendMode)}>
            <option value="enter">Enter</option>
            <option value="ctrlEnter">{t("settings.enterSendModeCtrlEnter")}</option>
          </select>
        </label>
        <div className="sb-row">
          {thinking}
          <ConfigSwitch
            label={thinking}
            checked={thinkingExpanded}
            onChange={(v) => {
              setThinkingExpandedByDefault(v);
              setThinkingExpanded(v);
            }}
          />
        </div>
        <div className="sb-row">
          {quote}
          <ConfigSwitch label={quote} checked={quoteSelectionEnabled} onChange={onQuoteSelectionChange} />
        </div>
      </section>
      <section>
        <h3>{label("通知", "Notifications")}</h3>
        <div className="sb-row">
          {notify}
          <ConfigSwitch
            label={notify}
            checked={notifications}
            loading={busy}
            onChange={async (v) => {
              setNotice("");
              setBusy(true);
              try {
                if (!(await setTaskNotifications(v, locale)))
                  setNotice(
                    label("请在浏览器中允许本站发送通知。", "Allow notifications for this site in your browser."),
                  );
                setNotifications(taskNotificationsEnabled());
              } catch {
                setNotice(label("无法更新通知设置。", "Could not update notifications."));
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        {notice && <p role="status">{notice}</p>}
      </section>
      {webAuthEnabled && (
        <section>
          <ConfigButton variant="secondary" disabled={loggingOut} onClick={() => void logOut()}>
            {loggingOut ? t("auth.loggingOut") : t("auth.logOut")}
          </ConfigButton>
          {logoutError && <p role="alert">{logoutError}</p>}
        </section>
      )}
    </div>
  );
}

export function SettingsPanel({ initialSection, onClose, quoteSelectionEnabled, onQuoteSelectionChange }: Props) {
  const { t } = useI18n();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [mountedSections, setMountedSections] = useState<ReadonlySet<SettingsSection>>(() => new Set([section]));
  const sections = [
    { id: "general", label: t("settings.general") },
    { id: "models", label: t("common.models") },
    { id: "recipes", label: "Recipes" },
  ] as const;

  useEffect(() => setLastSettingsSection(initialSection), [initialSection]);

  useEffect(() => listenForPanelEscape(document, onClose), [onClose]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () =>
      focusModalPanel(document, dialogRef.current, {
        restoreTextEntry: !window.matchMedia?.("(pointer: coarse)").matches,
      }),
    [],
  );

  const activateSection = (nextSection: SettingsSection) => {
    setMountedSections((current) => new Set(current).add(nextSection));
    setSection(nextSection);
    setLastSettingsSection(nextSection);
  };

  const sectionHost = (id: SettingsSection, content: ReactNode) =>
    mountedSections.has(id) ? (
      <div key={id} hidden={section !== id} className="settings-section-host">
        {content}
      </div>
    ) : null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("settings.title")}
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="settings-dialog-backdrop"
    >
      <div className="settings-dialog-surface">
        <div className="settings-dialog-header">
          <strong className="settings-dialog-title">{t("settings.title")}</strong>
          <nav aria-label={t("settings.title")} className="settings-section-tabs">
            {sections.map((item) => {
              const selected = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="settings-section-tab"
                  title={item.label}
                  aria-current={selected ? "page" : undefined}
                  onClick={() => activateSection(item.id)}
                >
                  <SettingsSectionIcon section={item.id} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          <button
            type="button"
            onClick={onClose}
            title={t("i18n.close")}
            aria-label={t("i18n.close")}
            className="config-close-button settings-dialog-close"
          >
            ×
          </button>
        </div>

        <main className="settings-dialog-main">
          {sectionHost(
            "general",
            <GeneralSettings
              quoteSelectionEnabled={quoteSelectionEnabled}
              onQuoteSelectionChange={onQuoteSelectionChange}
            />,
          )}
          {sectionHost("models", <EndpointSettings onClose={onClose} />)}
          {sectionHost("recipes", <RecipesSettings />)}
        </main>
      </div>
    </div>
  );
}

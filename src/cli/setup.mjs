import { createHash, randomUUID } from "node:crypto";
import lockfile from "proper-lockfile";
import { endpointUrl, discoverModels, validModelId, officialApi } from "./endpoint.mjs";
import { rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";
import { ANTHROPIC_RELAY_COMPAT, ensureRelayCompatibility, relayModel, catalogCapabilities, unlistedCapabilities } from "./relay-compat.mjs";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_USER_CONFIG_TEMPLATE = readFileSync(join(PACKAGE_ROOT, "config", "default.yaml"), "utf8");

async function defaultRuntimeFactory(runtimeOptions) {
  const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
  return await ModelRuntime.create(runtimeOptions);
}

const CORE_AGENTS = [
  "seekbrain",
  "seekbrain_survey",
  "seekbrain_research_planning",
  "seekbrain_research_reviewer",
  "seekbrain_skill_match",
  "seekbrain_skill_context",
  "seekbrain_skill_generate",
  "seekbrain_plan",
  "seekbrain_formulation",
  "seekbrain_report",
  "seekbrain_code",
  "seekbrain_validate",
  "seekbrain_interpret",
];

const FAST_AGENTS = [
  "seekbrain_default",
  "seekbrain_research_route",
  "seekbrain_refine_image",
];

const OFFICIAL_PROVIDERS = {
  anthropic: { label: "Anthropic", relayId: "anthropic-relay" },
  openai: { label: "OpenAI", relayId: "openai-relay" },
  google: { label: "Google Gemini", relayId: "google-relay" },
};

const LITERATURE_PROVIDERS = {
  semantic_scholar: {
    label: "Semantic Scholar",
    defaultBaseUrl: "https://api.semanticscholar.org/graph/v1",
    requiresKey: true,
  },
  pubmed: {
    label: "PubMed/PMC",
    defaultBaseUrl: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils",
    requiresKey: true,
  },
  ailab_rag: {
    label: "Literature RAG",
    defaultBaseUrl: "",
    requiresKey: false,
  },
};

const MAINSTREAM_MODELS = {
  anthropic: [
    "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6",
    "claude-sonnet-5", "claude-sonnet-4-6", "claude-haiku-4-5",
  ],
  openai: [
    "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna",
    "gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.5-pro",
    "gpt-5.5", "gpt-5.4-pro", "gpt-5.4", "gpt-5.4-mini",
  ],
  google: [
    "gemini-3.5-flash", "gemini-3.1-pro-preview", "gemini-3-flash-preview",
    "gemini-2.5-pro", "gemini-2.5-flash", "gemini-flash-latest",
  ],
};

function readJson(path, fallback = {}) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw new Error(`Unable to read JSON '${path}': ${error.message}`, { cause: error });
  }
}

function readYaml(path, fallback = {}) {
  try {
    const document = parseDocument(readFileSync(path, "utf8"));
    if (document.errors.length) throw document.errors[0];
    const parsed = document.toJS();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw new Error(`Unable to read YAML '${path}': ${error.message}`, { cause: error });
  }
}

function atomicWrite(path, content, mode) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temporary, content, { encoding: "utf8", mode: mode ?? 0o600 });
  if (mode !== undefined) chmodSync(temporary, mode);
  renameSync(temporary, path);
}

function normalizeUrl(value) {
  const normalized = String(value).trim();
  if (!normalized) throw new Error("Base URL is required");
  const url = new URL(normalized);
  if (!/^https?:$/.test(url.protocol)) throw new Error("Base URL must use http:// or https://");
  return url.toString().replace(/\/$/, "");
}

function customModel(id, vision) {
  return {
    id,
    name: id,
    reasoning: true,
    input: vision ? ["text", "image"] : ["text"],
    contextWindow: 200000,
    maxTokens: 32000,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
}

function catalogModel(model) {
  return {
    id: model.id,
    name: model.name || model.id,
    ...(model.api ? { api: model.api } : {}),
    reasoning: Boolean(model.reasoning),
    ...(model.thinkingLevelMap ? { thinkingLevelMap: structuredClone(model.thinkingLevelMap) } : {}),
    input: [...(model.input || ["text"])],
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    cost: structuredClone(model.cost),
    ...(model.headers ? { headers: structuredClone(model.headers) } : {}),
    ...(model.compat ? { compat: structuredClone(model.compat) } : {}),
  };
}

export function relayProviderConfig({ name, baseUrl, api, models, modelIds = [], visionModelIds = new Set() }) {
  return {
    name,
    baseUrl: normalizeUrl(baseUrl),
    api,
    ...(api === "openai-completions" ? {
      authHeader: true,
      compat: { supportsDeveloperRole: false, supportsReasoningEffort: true,
        ...(new URL(baseUrl).hostname === "api.deepseek.com" ? {
          thinkingFormat: "deepseek", supportsStore: false, maxTokensField: "max_tokens",
          requiresReasoningContentOnAssistantMessages: true,
        } : {}),
      },
    } : api === "openai-responses" ? { authHeader: true } : api === "google-generative-ai" ? {} : {
      compat: { forceAdaptiveThinking: true, supportsEagerToolInputStreaming: false, ...ANTHROPIC_RELAY_COMPAT },
    }),
    models: (models?.map(catalogModel) || modelIds.map((id) => customModel(id, visionModelIds.has(id))))
      .map(model => relayModel({ ...model, api: model.api || api })),
  };
}

export function applyModelRouting(document, core, fast = core) {
  for (const name of CORE_AGENTS) {
    document.setIn(["agents", name, "provider"], core.provider);
    document.setIn(["agents", name, "model"], core.model);
  }
  for (const name of FAST_AGENTS) {
    document.setIn(["agents", name, "provider"], fast.provider);
    document.setIn(["agents", name, "model"], fast.model);
  }
  return document;
}

export function mainstreamModels(models, family) {
  const visionModels = models.filter((model) => (model.input || []).includes("image"));
  const byId = new Map(visionModels.map((model) => [model.id, model]));
  const preferred = (MAINSTREAM_MODELS[family] || []).map((id) => byId.get(id)).filter(Boolean);
  const preferredIds = new Set(preferred.map((model) => model.id));
  return [...preferred, ...visionModels.filter((model) => !preferredIds.has(model.id))];
}

async function collectRelay(prompter, family, provider, models) {
  const api = family === "anthropic" ? "anthropic-messages"
    : family === "openai" ? "openai-responses" : "openai-completions";
  const id = provider.relayId || `${family}-relay`;
  const baseUrl = normalizeUrl(await prompter.text("API base URL"));
  const selectedModels = mainstreamModels(models, family);
  if (!selectedModels.length) throw new Error(`No supported ${provider.label} models are available`);
  const key = await prompter.secret(`${provider?.label || "Custom endpoint"} API key`);
  return {
    id,
    family,
    runtimeProvider: id,
    key,
    config: relayProviderConfig({
      name: `${provider.label} custom endpoint`,
      baseUrl,
      api,
      models: selectedModels,
    }),
  };
}

async function collectProvider(prompter, runtime) {
  const family = await prompter.select("Choose a model provider", [
    { id: "anthropic", label: "Anthropic", description: "Claude models" },
    { id: "openai", label: "OpenAI", description: "GPT models" },
    { id: "google", label: "Google Gemini", description: "Gemini models" },
  ], { defaultId: "anthropic" });
  const provider = OFFICIAL_PROVIDERS[family];
  const endpoint = await prompter.select(`${provider.label} API`, [
    { id: "official", label: "Official API", description: "Recommended; uses the official URL" },
    { id: "custom", label: "Custom URL", description: "Use a relay or company gateway" },
  ], { defaultId: "official" });
  if (endpoint === "custom") {
    return await collectRelay(prompter, family, provider, runtime.getModels(family));
  }
  return {
    id: family,
    family,
    runtimeProvider: family,
    key: await prompter.secret(`${provider.label} API key`),
  };
}

export async function collectLiteratureProvider(prompter, env = process.env) {
  const source = await prompter.select("Choose a literature provider", [
    { id: "semantic_scholar", label: "Semantic Scholar - https://api.semanticscholar.org/graph/v1" },
    { id: "pubmed", label: "PubMed/PMC - https://eutils.ncbi.nlm.nih.gov/entrez/eutils" },
    { id: "ailab_rag", label: LITERATURE_PROVIDERS.ailab_rag.label },
    { id: "none", label: "None", description: "Disable Research Survey, Deep Research, and Recipe Crystallization" },
  ], { defaultId: "none" });
  if (source === "none") return { source: "none", label: "None" };
  const provider = LITERATURE_PROVIDERS[source];
  if (!provider) throw new Error(`Unsupported literature provider: ${source}`);
  const deploymentBaseUrl = source === "ailab_rag" ? String(env.SEEKBRAIN_AILAB_RAG_BASE_URL || "").trim() : "";
  const baseUrl = source === "ailab_rag"
    ? normalizeUrl(String(await prompter.text(`${provider.label} base URL`, { required: !deploymentBaseUrl }) || deploymentBaseUrl))
    : provider.defaultBaseUrl;
  const credentialRef = provider.requiresKey ? `${source}_default` : undefined;
  const apiKey = provider.requiresKey ? String(await prompter.secret(`${provider.label} API key`)).trim() : "";
  if (provider.requiresKey && !apiKey) throw new Error(`${provider.label} API key is required`);
  return { source, label: provider.label, baseUrl, credentialRef, apiKey };
}

function retryAfterMs(response) {
  const value = response.headers.get("retry-after");
  if (!value) return 500;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(2000, Math.max(0, seconds * 1000));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(2000, Math.max(0, date - Date.now())) : 500;
}

export async function validateLiteratureProvider(literature, options = {}) {
  if (!literature || literature.source === "none") return { ok: true, warnings: [] };
  const fetchImpl = options.fetchImpl || fetch;
  const sleep = options.sleep || ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  const requestSignal = () => options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(15_000)])
    : AbortSignal.timeout(15_000);
  const request = async () => {
    if (literature.source === "semantic_scholar") {
      const url = new URL(`${literature.baseUrl.replace(/\/$/, "")}/paper/search`);
      url.search = new URLSearchParams({ query: "neuroscience", limit: "1", fields: "paperId" }).toString();
      return await fetchImpl(url, { headers: { "x-api-key": literature.apiKey }, signal: requestSignal() });
    }
    if (literature.source === "pubmed") {
      const url = new URL(`${literature.baseUrl.replace(/\/$/, "")}/einfo.fcgi`);
      url.search = new URLSearchParams({ db: "pubmed", retmode: "json", tool: "seekbrain", api_key: literature.apiKey }).toString();
      return await fetchImpl(url, { signal: requestSignal() });
    }
    return await fetchImpl(`${literature.baseUrl.replace(/\/$/, "")}/queryfull`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "SeekBrain setup connectivity check", top_k: 1, require_github: false }),
      signal: requestSignal(),
    });
  };
  try {
    let response = await request();
    if (literature.source === "semantic_scholar" && response.status === 429) {
      await sleep(retryAfterMs(response));
      response = await request();
      if (response.status === 429) return { ok: true, warnings: ["Semantic Scholar is reachable but rate limited; validation will continue at runtime"] };
    }
    if (response.status === 401 || response.status === 403) return { ok: false, error: "authentication_failed", warnings: [] };
    if (!response.ok) return { ok: false, error: `connection_failed_http_${response.status}`, warnings: [] };
    if (literature.source === "pubmed") {
      const body = await response.clone().json().catch(() => ({}));
      if (body?.error) return { ok: false, error: "authentication_failed", warnings: [] };
    }
    return { ok: true, warnings: [] };
  } catch (error) {
    const timedOut = String(error).toLowerCase().includes("timeout") || error?.name === "TimeoutError";
    return { ok: false, error: timedOut ? "connection_timeout" : "connection_failed", warnings: [] };
  }
}

function friendlyProvider(provider) {
  if (provider === "anthropic") return "Anthropic";
  if (provider === "openai") return "OpenAI";
  if (provider === "google") return "Google Gemini";
  if (provider === "anthropic-proxy" || provider === "anthropic-relay") return "Custom endpoint (Anthropic-compatible)";
  if (provider === "llm-proxy" || provider === "openai-relay") return "Custom endpoint (OpenAI-compatible)";
  return "Custom endpoint";
}

export function selectableModelOptions(models) {
  return models
    .filter((model) => !String(model.provider).startsWith("neuro-"))
    .map((model) => ({
    id: `${model.provider}/${model.id}`,
    label: `${model.name || model.id} · ${friendlyProvider(model.provider)}`,
    description: `${model.reasoning ? "reasoning" : "standard"}, ${(model.input || []).includes("image") ? "vision" : "text-only"}`,
  }));
}

export function readPrimaryModel(config) {
  const configuredCore = config.agents?.seekbrain || {};
  const provider = String(configuredCore.provider || "").trim();
  const model = String(configuredCore.model || "").trim();
  if (!provider || !model) return undefined;
  return { provider, model };
}

export function readFastModel(config, primary = readPrimaryModel(config)) {
  const configuredFast = config.agents?.seekbrain_default || {};
  if (!configuredFast.provider || !configuredFast.model) return undefined;
  const fast = {
    provider: String(configuredFast.provider),
    model: String(configuredFast.model),
  };
  if (primary && fast.provider === primary.provider && fast.model === primary.model) return undefined;
  return fast;
}

function existingModelConfiguration(_settings, config) {
  const core = readPrimaryModel(config);
  if (!core) return undefined;
  const fast = readFastModel(config, core) || core;
  return { core, fast };
}

function existingLiteratureConfiguration(config, credentialsPath, env = process.env) {
  const source = String(config.literature?.paper_source || "").trim();
  if (source === "none") {
    return { literature: { source: "none", label: "None" } };
  }
  const provider = LITERATURE_PROVIDERS[source];
  if (!provider) return undefined;
  const configured = config.literature?.providers?.[source] || {};
  const baseUrl = String(configured.base_url || provider.defaultBaseUrl).trim();
  if (!baseUrl) return undefined;
  const credentialRef = String(configured.credential_ref || `${source}_default`).trim();
  let apiKey = "";
  if (provider.requiresKey) {
    const envName = source === "semantic_scholar" ? "SEMANTIC_SCHOLAR_API_KEY" : "NCBI_API_KEY";
    apiKey = String(env[envName] || "").trim();
    if (!apiKey && credentialRef.startsWith("env:")) {
      apiKey = String(env[credentialRef.slice(4).trim()] || "").trim();
    }
    if (!apiKey) {
      const stored = readJson(config.literature?.credential_store || credentialsPath, { credentials: {} });
      apiKey = String(stored.credentials?.[credentialRef]?.api_key || "").trim();
    }
    if (!apiKey) return undefined;
  }
  return {
    literature: {
      source,
      label: provider.label,
      baseUrl,
      ...(provider.requiresKey ? { credentialRef, apiKey } : {}),
    },
  };
}

async function chooseModel(prompter, models, label) {
  const options = selectableModelOptions(models);
  if (!options.length) throw new Error("No supported vision-capable model is available");
  const reference = await prompter.select(`Choose the ${label}`, options);
  const model = models.find((candidate) => `${candidate.provider}/${candidate.id}` === reference);
  return { provider: model.provider, model: model.id, thinking: "high" };
}

function mergeProviderConfigs(modelsPath, additions) {
  const models = readJson(modelsPath, { providers: {} });
  models.providers ||= {};
  for (const addition of additions) {
    if (addition.config) models.providers[addition.id] = addition.config;
  }
  if (additions.some((addition) => addition.config)) {
    atomicWrite(modelsPath, `${JSON.stringify(models, null, 2)}\n`);
  }
}

async function persistCredentials(runtime, additions) {
  for (const addition of additions) {
    await runtime.login(addition.id, "api_key", {
      async prompt(prompt) {
        if (prompt.type === "select") return prompt.options[0]?.id || "";
        return addition.key;
      },
      notify() {},
    });
  }
}

export function writePrimarySettings(settingsPath, core) {
  const settings = readJson(settingsPath, {});
  settings.defaultProvider = core.provider;
  settings.defaultModel = core.model;
  atomicWrite(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
}

export function applyLiteratureConfiguration(document, literature, credentialStorePath) {
  const enabled = literature.source !== "none";
  document.setIn(["literature", "paper_source"], literature.source);
  if (credentialStorePath) document.setIn(["literature", "credential_store"], credentialStorePath);
  if (enabled) {
    document.setIn(["literature", "providers", literature.source, "base_url"], literature.baseUrl);
    if (literature.credentialRef) {
      document.setIn(["literature", "providers", literature.source, "credential_ref"], literature.credentialRef);
    }
  }
  document.setIn(["workflow", "seekbrain", "research_survey"], enabled);
  document.setIn(["workflow", "seekbrain", "targeted_skill_generate"], enabled);
  // Preserve the current AILab consumers exactly until the compatibility router
  // is introduced. New providers use the global literature block later.
  if (literature.source === "ailab_rag") {
    document.setIn(["agents", "seekbrain_survey", "rag", "paper_source"], "ailab_rag");
    document.setIn(["agents", "seekbrain_survey", "rag", "base_url"], literature.baseUrl);
    document.setIn(["modules", "targeted_skill", "rag_base_url"], literature.baseUrl);
  }
  return document;
}

export function writeLiteratureCredentials(path, literature) {
  if (!literature.credentialRef || !literature.apiKey) return false;
  const stored = readJson(path, { version: 1, credentials: {} });
  stored.version = 1;
  stored.credentials ||= {};
  stored.credentials[literature.credentialRef] = { api_key: literature.apiKey };
  atomicWrite(path, `${JSON.stringify(stored, null, 2)}\n`, 0o600);
  return true;
}

function writeSeekBrainConfig(userConfigPath, userTemplate, core, fast, literature, credentialStorePath) {
  const source = existsSync(userConfigPath)
    ? readFileSync(userConfigPath, "utf8")
    : userTemplate || DEFAULT_USER_CONFIG_TEMPLATE;
  const document = parseDocument(source);
  if (document.errors.length) throw new Error(`Invalid SeekBrain user config: ${document.errors[0].message}`);
  applyModelRouting(document, core, fast);
  applyLiteratureConfiguration(document, literature, credentialStorePath);
  atomicWrite(userConfigPath, document.toString());
}

const PREFERRED_PROVIDER_IDS = [
  "openai",
  "anthropic",
  "google",
  "openai-codex",
  "openrouter",
  "deepseek",
  "github-copilot",
  "xai",
  "groq",
  "mistral",
  "together",
  "amazon-bedrock",
  "azure-openai-responses",
];

// Setup intentionally exposes only providers that can be configured with one
// straightforward credential flow. Complex cloud providers remain available
// through Pi's own configuration and config files.
const SIMPLE_SETUP_PROVIDER_IDS = new Set([
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "deepseek",
  "xai",
  "groq",
  "mistral",
  "together",
  "cerebras",
  "fireworks",
  "huggingface",
  "nvidia",
  "moonshotai",
  "moonshotai-cn",
  "kimi-coding",
  "minimax",
  "minimax-cn",
  "vercel-ai-gateway",
  "zai",
  "zai-coding-cn",
]);

export function literatureSourceOptions() {
  return [
    { id: "none", label: "None", description: "Turn off literature retrieval" },
    ...Object.entries(LITERATURE_PROVIDERS).map(([id, provider]) => ({
      id,
      label: provider.label,
      description: id === "ailab_rag" ? "Private Paper RAG deployment" : provider.defaultBaseUrl,
      defaultBaseUrl: provider.defaultBaseUrl,
      requiresKey: provider.requiresKey,
    })),
  ];
}

function setupPaths(options = {}) {
  const userHome = options.homeDir || homedir();
  const agentDir = options.agentDir || process.env.PI_CODING_AGENT_DIR || join(userHome, ".pi", "agent");
  return {
    userHome,
    agentDir,
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
    settingsPath: join(agentDir, "settings.json"),
    userConfigPath: options.userConfigPath
      || process.env.SEEKBRAIN_USER_CONFIG
      || join(userHome, ".config", "seekbrain", "config.yaml"),
    literatureCredentialsPath: options.literatureCredentialsPath
      || process.env.SEEKBRAIN_LITERATURE_CREDENTIALS
      || join(userHome, ".config", "seekbrain", "literature-credentials.json"),
  };
}

function customProviderId(providerId) {
  return OFFICIAL_PROVIDERS[providerId]?.relayId || providerId + "-relay";
}

function customBaseProvider(providerId, knownProviderIds) {
  for (const [base, provider] of Object.entries(OFFICIAL_PROVIDERS)) {
    if (provider.relayId === providerId && knownProviderIds.has(base)) return base;
  }
  if (!providerId.endsWith("-relay")) return undefined;
  const base = providerId.slice(0, -"-relay".length);
  return knownProviderIds.has(base) ? base : undefined;
}

function providerRank(provider) {
  const preferred = PREFERRED_PROVIDER_IDS.indexOf(provider.id);
  return preferred === -1 ? PREFERRED_PROVIDER_IDS.length : preferred;
}

export function customProviderConfig(provider, baseUrl, models) {
  if (!models.length) throw new Error(provider.name + " has no models available for a custom endpoint");
  const copied = models.map(catalogModel).map(relayModel);
  const apis = new Set(copied.map((model) => model.api).filter(Boolean));
  const openAICompatible = [...apis].every((api) => api === "openai-completions" || api === "openai-responses");
  return {
    name: provider.name + " Custom",
    baseUrl: normalizeUrl(baseUrl),
    ...(apis.size === 1 ? { api: copied[0].api } : {}),
    ...(openAICompatible ? { authHeader: true } : {}),
    models: copied,
  };
}

function writeModelsProvider(modelsPath, providerId, config) {
  const models = readJson(modelsPath, { providers: {} });
  models.providers ||= {};
  models.providers[providerId] = config;
  atomicWrite(modelsPath, JSON.stringify(models, null, 2) + "\n");
}

function removeModelsProvider(modelsPath, providerId) {
  const models = readJson(modelsPath, { providers: {} });
  if (!models.providers || !Object.hasOwn(models.providers, providerId)) return false;
  delete models.providers[providerId];
  atomicWrite(modelsPath, JSON.stringify(models, null, 2) + "\n");
  return true;
}

function readConfigDocument(path, template = DEFAULT_USER_CONFIG_TEMPLATE) {
  const existed = existsSync(path);
  const source = existed ? readFileSync(path, "utf8") : template;
  const document = parseDocument(source);
  if (document.errors.length) {
    throw new Error("Invalid SeekBrain user config: " + document.errors[0].message);
  }
  return { document, existed, config: document.toJS() || {} };
}

function writeAgentModels(document, names, model) {
  for (const name of names) {
    document.setIn(["agents", name, "provider"], model.provider);
    document.setIn(["agents", name, "model"], model.model);
  }
}

function migrateProviderReferences(userConfigPath, settingsPath, fromProvider, toProvider) {
  if (fromProvider === toProvider) return;
  if (existsSync(userConfigPath)) {
    const { document, config } = readConfigDocument(userConfigPath);
    for (const [name, agent] of Object.entries(config.agents || {})) {
      if (agent && typeof agent === "object" && agent.provider === fromProvider) {
        document.setIn(["agents", name, "provider"], toProvider);
      }
    }
    atomicWrite(userConfigPath, document.toString());
  }
  const settings = readJson(settingsPath, {});
  if (settings.defaultProvider === fromProvider) {
    settings.defaultProvider = toProvider;
    atomicWrite(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  }
}

function providerIsReferenced(userConfigPath, settingsPath, providerId) {
  const config = readYaml(userConfigPath, {});
  if (Object.values(config.agents || {}).some((agent) => (
    agent && typeof agent === "object" && agent.provider === providerId
  ))) return true;
  return readJson(settingsPath, {}).defaultProvider === providerId;
}

function modelScore(model, family, currentModelId) {
  if (model.id === currentModelId) return -10000;
  const preferred = (MAINSTREAM_MODELS[family] || []).indexOf(model.id);
  if (preferred !== -1) return preferred - 1000;
  let score = 0;
  if (!(model.input || []).includes("image")) score += 1000;
  if (!model.reasoning) score += 100;
  score -= Math.min(50, Math.floor(Number(model.contextWindow || 0) / 100000));
  return score;
}

class SetupManager {
  constructor(paths, runtime, options = {}) {
    this.paths = paths;
    this.runtime = runtime;
    this.options = options;
  }

  async reload() {
    await this.runtime.refresh({ allowNetwork: false });
  }

  providerEntries() {
    const runtimeProviders = [...this.runtime.getProviders()].filter((provider) => (
      SIMPLE_SETUP_PROVIDER_IDS.has(provider.id)
    ));
    const knownIds = new Set(runtimeProviders.map((provider) => provider.id));
    const modelsConfig = readJson(this.paths.modelsPath, { providers: {} });
    const entries = [];
    for (const provider of runtimeProviders) {
      if (customBaseProvider(provider.id, knownIds)) continue;
      const relayId = customProviderId(provider.id);
      const customConfigured = Boolean(modelsConfig.providers?.[relayId]);
      const runtimeId = customConfigured ? relayId : provider.id;
      const status = this.runtime.getProviderAuthStatus(runtimeId);
      const authOptions = [];
      if (provider.auth?.apiKey?.login) {
        authOptions.push({ id: "api_key", label: provider.auth.apiKey.name || "API key" });
      }
      if (provider.auth?.oauth) {
        authOptions.push({
          id: "oauth",
          label: provider.auth.oauth.loginLabel || provider.auth.oauth.name || "OAuth",
        });
      }
      entries.push({
        id: provider.id,
        name: provider.name || provider.id,
        mode: customConfigured ? "custom" : status.configured ? "official" : "none",
        runtimeProvider: runtimeId,
        customProvider: relayId,
        connected: Boolean(status.configured),
        authLabel: status.label || status.source || "",
        modelCount: this.runtime.getModels(runtimeId).length,
        authOptions,
        baseUrl: customConfigured
          ? String(modelsConfig.providers?.[relayId]?.baseUrl || "")
          : provider.baseUrl || "",
      });
    }
    return entries.sort((left, right) => (
      providerRank(left) - providerRank(right)
      || left.name.localeCompare(right.name)
    ));
  }

  providerEntry(providerId) {
    const entry = this.providerEntries().find((candidate) => candidate.id === providerId);
    if (!entry) throw new Error("Unknown provider: " + providerId);
    return entry;
  }

  providerNameForRuntime(runtimeProvider) {
    const entry = this.providerEntries().find((candidate) => candidate.runtimeProvider === runtimeProvider);
    return entry?.name || this.runtime.getProvider(runtimeProvider)?.name || runtimeProvider;
  }

  modelState(reference) {
    if (!reference) return undefined;
    const model = this.runtime.getModel(reference.provider, reference.model);
    return {
      ...reference,
      name: model?.name || reference.model,
      providerName: this.providerNameForRuntime(reference.provider),
      available: Boolean(model && this.runtime.hasConfiguredAuth(reference.provider)),
    };
  }

  researchState(config) {
    const rawSource = String(config.literature?.paper_source || "").trim();
    if (!rawSource) {
      return { selected: false, source: "", label: "Choose source", configured: false };
    }
    if (rawSource === "none") {
      return { selected: true, source: "none", label: "None", configured: true };
    }
    const provider = LITERATURE_PROVIDERS[rawSource];
    if (!provider) {
      return { selected: true, source: rawSource, label: rawSource, configured: false };
    }
    const existing = existingLiteratureConfiguration(
      config,
      this.paths.literatureCredentialsPath,
      this.options.env || process.env,
    );
    return {
      selected: true,
      source: rawSource,
      label: provider.label,
      configured: Boolean(existing),
      baseUrl: String(config.literature?.providers?.[rawSource]?.base_url || provider.defaultBaseUrl || ""),
    };
  }

  async snapshot() {
    const configExists = existsSync(this.paths.userConfigPath);
    const config = readYaml(this.paths.userConfigPath, {});
    const defaults = readJson(this.paths.settingsPath);
    const primaryReference = readPrimaryModel(config) || (defaults.defaultProvider && defaults.defaultModel
      ? { provider: defaults.defaultProvider, model: defaults.defaultModel } : undefined);
    const fastReference = readFastModel(config, primaryReference);
    const providers = this.providerEntries();
    const connectedProviders = providers.filter((provider) => provider.mode !== "none" && provider.connected);
    const primary = this.modelState(primaryReference);
    const fast = this.modelState(fastReference);
    const research = this.researchState(config);
    const hasUsableProvider = connectedProviders.length > 0 || Boolean(primary?.available) || Boolean(fast?.available);
    const missingRequired = !hasUsableProvider || !primaryReference;
    const needsAttention = Boolean(
      (primaryReference && !primary?.available)
      || (fastReference && !fast?.available)
      || (research.selected && !research.configured),
    );
    const status = needsAttention ? "needs_attention" : missingRequired ? "needs_setup" : "ready";
    return {
      endpoint: this.currentEndpoint(),
      providers,
      connectedProviders,
      primary,
      fast,
      research,
      status,
      ready: status === "ready",
      configExists,
      firstTime: !configExists && !primaryReference && !research.selected,
      paths: { ...this.paths },
    };
  }

  endpointRevision() {
    const hash = createHash("sha256");
    for (const path of [this.paths.userConfigPath, this.paths.modelsPath, this.paths.authPath])
      hash.update(existsSync(path) ? readFileSync(path) : "").update("\0");
    return hash.digest("hex");
  }

  endpointKey(provider) {
    const auth = readJson(this.paths.authPath)[provider];
    if (auth?.type === "api_key" && auth.key) return auth.key;
    const legacy = readJson(this.paths.modelsPath).providers?.[provider]?.apiKey;
    if (typeof legacy === "string" && !/^[!$]/.test(legacy)) return legacy;
  }

  async saveEndpoint(options) {
    return this.withEndpointLock(options.revision, () => this.commitEndpoint(options));
  }

  async withEndpointLock(revision, commit) {
    mkdirSync(this.paths.agentDir, { recursive: true });
    const release = await lockfile.lock(this.paths.modelsPath, {
      realpath: false, lockfilePath: join(this.paths.agentDir, ".seekbrain-setup.lock"),
      retries: { retries: 4, minTimeout: 100 },
    });
    try {
      if (revision && revision !== this.endpointRevision())
        throw new Error("Settings changed. Reload before saving.");
      return await commit();
    } finally { await release(); }
  }

  currentEndpoint() {
    const primary = readPrimaryModel(readYaml(this.paths.userConfigPath));
    const provider = primary?.provider || readJson(this.paths.settingsPath).defaultProvider;
    const entry = readJson(this.paths.modelsPath).providers?.[provider];
    const api = entry?.api || entry?.models?.find(m => m.id === primary?.model)?.api || "openai-completions";
    let baseUrl = entry?.baseUrl || "";
    // Do not render URLs containing embedded credentials from a legacy import.
    if (baseUrl) {
      try { endpointUrl(baseUrl, api); } catch { baseUrl = ""; }
    }
    const canReuse = Boolean(baseUrl && this.endpointKey(provider));
    return { revision: this.endpointRevision(), baseUrl, api, provider, canReuse,
      models: (entry?.models || []).map(({ id, input, reasoning, contextWindow, maxTokens }) =>
        ({ id, input, reasoning, contextWindow: entry.modelOverrides?.[id]?.contextWindow ?? contextWindow, maxTokens })) };
  }

  endpointAccess(baseUrl, key) {
    endpointUrl(baseUrl);
    const current = this.currentEndpoint();
    const same = current.baseUrl && current.baseUrl.replace(/\/+$/, "") === baseUrl.replace(/\/+$/, "");
    if (!key && (!same || !current.canReuse)) throw new Error("Enter an API key for this URL");
    const credential = key || this.endpointKey(current.provider);
    return { current, same, credential };
  }

  async loadEndpoint({ baseUrl, key, api, signal }) {
    const { current, same, credential } = this.endpointAccess(baseUrl, key);
    const cached = same ? current.models : [];
    const official = officialApi(baseUrl);
    const preferred = api || (same ? current.api : official || "openai-completions");
    const fallback = preferred === "anthropic-messages" ? "openai-completions" : "anthropic-messages";
    let denied = false;
    for (const format of api || official ? [preferred] : [preferred, fallback]) {
      signal?.throwIfAborted();
      let result;
      try {
        result = await discoverModels({ baseUrl, key: credential, api: format, signal });
      } catch {
        signal?.throwIfAborted();
        break;
      }
      if (result.ids.length) return { api: format, ids: result.ids, cached: false };
      if ([401, 403].includes(result.status)) denied = true;
      if (result.status === 200) break;
    }
    if (denied && (key || !cached.length)) throw new Error("Model listing denied (401/403). Check API key, protocol and permissions.");
    return { api: preferred, ids: cached.map(m => m.id), cached: true };
  }

  setCatalog(config, models, api) {
    const previous = new Map([...(config.seekbrainArchivedModels || []), ...(config.models || [])].map(m => [m.id, m]));
    const catalog = new Map(this.runtime.getModels(api === "anthropic-messages" ? "anthropic" : api === "google-generative-ai" ? "google" : "openai")
      .filter(m => m.api === api).map(m => [m.id, m]));
    config.models = [...models].map(id => {
      if (previous.has(id)) return previous.get(id);
      const known = catalogCapabilities(id) ?? catalog.get(id);
      if (!known) return { ...customModel(id, false), ...unlistedCapabilities(), api };
      // Only copy capability metadata, never upstream transport settings or headers.
      return {
        ...customModel(id, known.input?.includes("image")), reasoning: Boolean(known.reasoning), api,
        contextWindow: known.contextWindow, maxTokens: known.maxTokens,
        ...(known.thinkingLevelMap ? { thinkingLevelMap: structuredClone(known.thinkingLevelMap) } : {}),
      };
    });
    // Retain capabilities and overrides for models that later return to the endpoint.
    const archived = [...previous.values()].filter(m => !models.has(m.id));
    if (archived.length) config.seekbrainArchivedModels = archived;
    else delete config.seekbrainArchivedModels;
  }

  // Refresh only the active provider's catalog. Never rewrite credentials or model choices.
  async refreshEndpointCatalog(signal) {
    const current = this.currentEndpoint();
    if (!current.canReuse) return false;
    const listing = await this.loadEndpoint({ baseUrl: current.baseUrl, api: current.api, signal });
    if (listing.cached || !listing.ids.length) return false;
    return this.withEndpointLock(current.revision, async () => {
      const settings = readYaml(this.paths.userConfigPath, {});
      const models = new Set(listing.ids);
      // A private deployment may allow an explicitly configured ID it does not enumerate.
      for (const agent of Object.values(settings.agents || {})) {
        if (agent?.provider === current.provider && validModelId(agent.model)) models.add(agent.model);
      }
      const defaults = readJson(this.paths.settingsPath);
      if (defaults.defaultProvider === current.provider && validModelId(defaults.defaultModel)) models.add(defaults.defaultModel);
      if (models.size === current.models.length && current.models.every(m => models.has(m.id))) return true;
      const config = readJson(this.paths.modelsPath).providers[current.provider];
      this.setCatalog(config, models, current.api);
      const original = readFileSync(this.paths.modelsPath);
      try {
        writeModelsProvider(this.paths.modelsPath, current.provider, config);
        await this.reload();
        if ([...models].some(id => !this.runtime.getModel(current.provider, id)))
          throw new Error("Unable to register the endpoint catalog");
      } catch (error) {
        atomicWrite(this.paths.modelsPath, original);
        await this.reload();
        throw error;
      }
      return true;
    });
  }

  async commitEndpoint({ baseUrl, key, api, ids, model, role, fastModel, overrides = [] }) {
    if (!["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"].includes(api) ||
        !Array.isArray(ids) || !ids.every(validModelId) || (fastModel && !validModelId(fastModel)))
      throw new Error("Invalid API format or model list");
    if (!validModelId(model)) throw new Error("Enter a valid model ID");
    const { current, same, credential } = this.endpointAccess(baseUrl, key);
    // Sessions cache the URL but resolve the key by provider ID on each request.
    // Never give a new destination the credential slot of an existing session.
    const provider = same && current.canReuse ? current.provider : "seekbrain-endpoint-" + randomUUID();
    const sameEndpoint = same && current.api === api && current.provider === provider;
    const loaded = readConfigDocument(this.paths.userConfigPath);
    const primary = readPrimaryModel(loaded.config);
    const fast = readFastModel(loaded.config, primary);
    const models = new Set([...ids, model]);
    if (role === "fast") {
      if (!sameEndpoint || !primary) throw new Error("Configure the Primary model first");
      models.add(primary.model);
    }
    const reference = { provider, model };
    const nextPrimary = role === "fast" ? primary : reference;
    if (sameEndpoint && fast?.provider === provider) models.add(fast.model);
    if (fastModel) models.add(fastModel);
    if (sameEndpoint) for (const existing of current.models) models.add(existing.id);
    const nextFast = fastModel !== undefined ? (fastModel ? { provider, model: fastModel } : nextPrimary) :
      role === "fast" ? reference :
      sameEndpoint && fast?.provider === provider && models.has(fast.model) ? fast : nextPrimary;
    const config = sameEndpoint ? readJson(this.paths.modelsPath).providers[provider] :
      relayProviderConfig({ name: "SeekBrain API", baseUrl: endpointUrl(baseUrl, api), api });
    config.api = api;
    const migrateKey = sameEndpoint && !!config.apiKey;
    delete config.apiKey;
    this.setCatalog(config, models, api);
    for (const edit of overrides) {
      const target = config.models.find(m => m.id === edit.id);
      if (!target) throw new Error("Unknown model");
      for (const field of ["maxTokens", "contextWindow"]) {
        if (edit[field] === undefined) continue;
        if (!Number.isSafeInteger(edit[field]) || edit[field] < 1) throw new Error("Invalid token limit");
        target[field] = edit[field];
        if (config.modelOverrides?.[edit.id]) delete config.modelOverrides[edit.id][field];
      }
      if (typeof edit.vision === "boolean") target.input = edit.vision ? ["text", "image"] : ["text"];
      if (typeof edit.reasoning === "boolean") target.reasoning = edit.reasoning;
    }
    const backups = [this.paths.modelsPath, this.paths.authPath, this.paths.userConfigPath, this.paths.settingsPath]
      .map(path => [path, existsSync(path) ? readFileSync(path) : undefined]);
    try {
      writeModelsProvider(this.paths.modelsPath, provider, config);
      await this.reload();
      if (key || migrateKey) await this.runtime.login(provider, "api_key", { async prompt() { return credential; }, notify() {} });
      await this.reload();
      if (!this.runtime.getModel(provider, model) || !this.runtime.hasConfiguredAuth(provider))
        throw new Error("Model or credentials unavailable after saving");
      if (!same && /^seekbrain-endpoint(?:-[a-f0-9-]{36})?$/.test(current.provider || "")) {
        await this.runtime.logout(current.provider);
        removeModelsProvider(this.paths.modelsPath, current.provider);
      }
      if (role === "key") return await this.snapshot();
      const agents = new Set([...CORE_AGENTS, ...Object.keys(loaded.config.agents || {}).filter(id => id.startsWith("seekbrain_"))]);
      if (role !== "fast" && (primary?.provider !== provider || primary.model !== model))
        writeAgentModels(loaded.document, agents, nextPrimary);
      writeAgentModels(loaded.document, FAST_AGENTS, nextFast);
      if (!loaded.existed && !loaded.config.literature?.paper_source) {
        loaded.document.setIn(["workflow", "seekbrain", "research_survey"], false);
        loaded.document.setIn(["workflow", "seekbrain", "targeted_skill_generate"], false);
      }
      atomicWrite(this.paths.userConfigPath, loaded.document.toString(), 0o600);
      writePrimarySettings(this.paths.settingsPath, nextPrimary);
      return await this.snapshot();
    } catch (error) {
      for (const [path, content] of backups) {
        if (content === undefined) rmSync(path, { force: true });
        else atomicWrite(path, content, 0o600);
      }
      await this.reload();
      throw error;
    }
  }

  async listModels(providerId, options = {}) {
    const entry = this.providerEntry(providerId);
    if (!entry.connected || entry.mode === "none") return [];
    let models;
    try {
      models = [...await this.runtime.getAvailable(entry.runtimeProvider)];
    } catch {
      models = [];
    }
    if (options.requireVision === true) {
      models = models.filter((model) => (model.input || []).includes("image"));
    }
    const currentModelId = options.current?.provider === entry.runtimeProvider
      ? options.current.model
      : undefined;
    return models.sort((left, right) => (
      modelScore(left, providerId, currentModelId) - modelScore(right, providerId, currentModelId)
      || String(left.name || left.id).localeCompare(String(right.name || right.id))
    ));
  }

  async connectOfficial(providerId, authType, interaction) {
    const provider = this.runtime.getProvider(providerId);
    if (!provider) throw new Error("Unknown provider: " + providerId);
    await this.runtime.login(providerId, authType, interaction);
    const relayId = customProviderId(providerId);
    const models = readJson(this.paths.modelsPath, { providers: {} });
    if (models.providers?.[relayId]) {
      migrateProviderReferences(
        this.paths.userConfigPath,
        this.paths.settingsPath,
        relayId,
        providerId,
      );
      try {
        await this.runtime.logout(relayId);
      } catch {}
      removeModelsProvider(this.paths.modelsPath, relayId);
    }
    await this.reload();
    return await this.snapshot();
  }

  async connectCustom(providerId, baseUrl, apiKey, signal) {
    const provider = this.runtime.getProvider(providerId);
    if (!provider) throw new Error("Unknown provider: " + providerId);
    const models = [...this.runtime.getModels(providerId)];
    const relayId = customProviderId(providerId);
    const previousModels = readJson(this.paths.modelsPath, { providers: {} });
    try {
      writeModelsProvider(
        this.paths.modelsPath,
        relayId,
        customProviderConfig(provider, baseUrl, models),
      );
      await this.reload();
      await this.runtime.login(relayId, "api_key", {
        signal,
        async prompt() {
          if (signal?.aborted) throw new Error("Login cancelled");
          return apiKey;
        },
        notify() {},
      });
      migrateProviderReferences(
        this.paths.userConfigPath,
        this.paths.settingsPath,
        providerId,
        relayId,
      );
      try {
        await this.runtime.logout(providerId);
      } catch {}
      await this.reload();
      return await this.snapshot();
    } catch (error) {
      try {
        await this.runtime.logout(relayId);
      } catch {}
      atomicWrite(this.paths.modelsPath, JSON.stringify(previousModels, null, 2) + "\n");
      await this.reload();
      throw error;
    }
  }

  async disconnectProvider(providerId) {
    const entry = this.providerEntry(providerId);
    if (entry.mode === "none") return await this.snapshot();
    if (providerIsReferenced(
      this.paths.userConfigPath,
      this.paths.settingsPath,
      entry.runtimeProvider,
    )) {
      throw new Error(entry.name + " is currently used by a configured model");
    }
    await this.runtime.logout(entry.runtimeProvider);
    if (entry.mode === "custom") {
      removeModelsProvider(this.paths.modelsPath, entry.runtimeProvider);
    }
    await this.reload();
    return await this.snapshot();
  }

  setThinkingPreference(level) {
    writeThinkingPreference(this.paths.userConfigPath, level);
  }

  async setPrimary(model, thinkingLevel) {
    if (!this.runtime.getModel(model.provider, model.model)) {
      throw new Error("Model is not available: " + model.provider + "/" + model.model);
    }
    const loaded = readConfigDocument(this.paths.userConfigPath);
    const oldPrimary = readPrimaryModel(loaded.config);
    const fast = readFastModel(loaded.config, oldPrimary);
    writeAgentModels(loaded.document, CORE_AGENTS, model);
    if (thinkingLevel) loaded.document.setIn(["agents", "seekbrain", "thinking"], thinkingLevel);
    writeAgentModels(loaded.document, FAST_AGENTS, fast || model);
    if (!loaded.existed && !loaded.config.literature?.paper_source) {
      loaded.document.setIn(["workflow", "seekbrain", "research_survey"], false);
      loaded.document.setIn(["workflow", "seekbrain", "targeted_skill_generate"], false);
    }
    atomicWrite(this.paths.userConfigPath, loaded.document.toString());
    writePrimarySettings(this.paths.settingsPath, model);
    return await this.snapshot();
  }

  async setFast(model) {
    const loaded = readConfigDocument(this.paths.userConfigPath);
    const primary = readPrimaryModel(loaded.config);
    if (!primary) throw new Error("Choose a Primary model first");
    const effective = model || primary;
    if (!this.runtime.getModel(effective.provider, effective.model)) {
      throw new Error("Model is not available: " + effective.provider + "/" + effective.model);
    }
    writeAgentModels(loaded.document, FAST_AGENTS, effective);
    atomicWrite(this.paths.userConfigPath, loaded.document.toString());
    return await this.snapshot();
  }

  async setResearch(literature) {
    writeLiteratureCredentials(this.paths.literatureCredentialsPath, literature);
    const loaded = readConfigDocument(this.paths.userConfigPath);
    applyLiteratureConfiguration(
      loaded.document,
      literature,
      this.paths.literatureCredentialsPath,
    );
    atomicWrite(this.paths.userConfigPath, loaded.document.toString());
    return await this.snapshot();
  }
}

export function writeThinkingPreference(path, level) {
  if (!["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(level))
    throw new Error("Invalid thinking level");
  const { document } = readConfigDocument(path);
  document.setIn(["agents", "seekbrain", "thinking"], level);
  atomicWrite(path, document.toString());
}

export async function createSetupManager(options = {}) {
  const paths = setupPaths(options);
  ensureRelayCompatibility(paths);
  const runtimeFactory = options.runtimeFactory || defaultRuntimeFactory;
  const runtime = await runtimeFactory({
    authPath: paths.authPath,
    modelsPath: paths.modelsPath,
    allowModelNetwork: options.allowModelNetwork ?? true,
    modelRefreshTimeoutMs: 4000,
  });
  return new SetupManager(paths, runtime, options);
}

export async function runSetup(options = {}) {
  const output = options.output || { write() {} };
  const userHome = options.homeDir || homedir();
  const agentDir = options.agentDir || process.env.PI_CODING_AGENT_DIR || join(userHome, ".pi", "agent");
  const authPath = join(agentDir, "auth.json");
  const modelsPath = join(agentDir, "models.json");
  const settingsPath = join(agentDir, "settings.json");
  const userConfigPath = options.userConfigPath || process.env.SEEKBRAIN_USER_CONFIG || join(userHome, ".config", "seekbrain", "config.yaml");
  const literatureCredentialsPath = options.literatureCredentialsPath
    || process.env.SEEKBRAIN_LITERATURE_CREDENTIALS
    || join(userHome, ".config", "seekbrain", "literature-credentials.json");
  const prompter = options.prompter;
  if (!prompter) throw new Error("Setup requires the interactive Pi interface");
  const runtimeFactory = options.runtimeFactory || defaultRuntimeFactory;
  try {
    output.write("SeekBrain setup\n");
    output.write("Model credentials are stored by Pi; literature keys use SeekBrain's protected credential store. API keys are never written to YAML.\n");
    const existingConfig = readYaml(userConfigPath, {});
    const existingModels = existingModelConfiguration(readJson(settingsPath, {}), existingConfig);
    let core;
    let fast;
    if (existingModels && await prompter.confirm(
      `Keep existing model setup (${existingModels.core.provider}/${existingModels.core.model})?`,
      true,
    )) {
      ({ core, fast } = existingModels);
    } else {
      const initialRuntime = await runtimeFactory({ authPath, modelsPath, allowModelNetwork: true, modelRefreshTimeoutMs: 4000 });
      const selectedProvider = await collectProvider(prompter, initialRuntime);
      const additions = [selectedProvider];
      mergeProviderConfigs(modelsPath, additions);
      const runtime = await runtimeFactory({ authPath, modelsPath, allowModelNetwork: false });
      await persistCredentials(runtime, additions);
      await runtime.refresh({ allowNetwork: false });
      const available = [...await runtime.getAvailable(selectedProvider.runtimeProvider)];
      const visionModels = mainstreamModels(available, selectedProvider.family);
      if (!visionModels.length) throw new Error("No authenticated vision-capable model is available; SeekBrain validation requires image input support");
      core = await chooseModel(prompter, visionModels, "Core model");
      fast = core;
      if (await prompter.confirm("Use a separate faster/cheaper model for helper stages?", false)) {
        fast = await chooseModel(prompter, visionModels, "Fast model");
      }
    }
    let literature;
    const literatureValidator = options.literatureValidator || validateLiteratureProvider;
    const existingLiterature = existingLiteratureConfiguration(
      existingConfig,
      literatureCredentialsPath,
      options.env || process.env,
    );
    let reuseExistingLiterature = Boolean(existingLiterature) && await prompter.confirm(
      `Keep existing literature setup (${existingLiterature.literature.label})?`,
      true,
    );
    while (true) {
      if (reuseExistingLiterature) {
        literature = existingLiterature.literature;
        reuseExistingLiterature = false;
      } else {
        literature = await collectLiteratureProvider(prompter);
      }
      const validation = await literatureValidator(literature, { fetchImpl: options.fetchImpl });
      for (const warning of validation.warnings || []) output.write(`  Literature warning: ${warning}\n`);
      if (validation.ok) break;
      output.write(`  Literature validation failed: ${validation.error}. No new literature credentials were saved.\n`);
      if (!await prompter.confirm("Retry literature provider setup?", true)) {
        literature = { source: "none", label: "None" };
        break;
      }
    }
    writePrimarySettings(settingsPath, core);
    writeLiteratureCredentials(literatureCredentialsPath, literature);
    writeSeekBrainConfig(userConfigPath, options.userTemplate, core, fast, literature, literatureCredentialsPath);
    output.write("\nSeekBrain setup complete.\n");
    output.write(`  Core: ${core.provider}/${core.model}:${core.thinking}\n`);
    output.write(`  Fast: ${fast.provider}/${fast.model}:${fast.thinking}${fast === core ? " (same as core)" : ""}\n`);
    output.write(`  Literature: ${literature.label}\n`);
    output.write(`  Research Survey: ${literature.source === "none" ? "disabled" : "enabled"}\n`);
    output.write("  Deep Research: disabled (enable manually in config if needed)\n");
    output.write(`  Recipe Crystallization: ${literature.source === "none" ? "disabled" : "enabled"}\n`);
    output.write(`  User config: ${userConfigPath}\n`);
    output.write(`  Pi agent dir: ${agentDir}\n`);
    return { ok: true, core, fast, literature_provider: literature.source, userConfigPath, agentDir };
  } finally {
    prompter.close?.();
  }
}

export async function hasUsableModelConfiguration(options = {}) {
  const userHome = options.homeDir || homedir();
  const agentDir = options.agentDir || process.env.PI_CODING_AGENT_DIR || join(userHome, ".pi", "agent");
  const settings = readJson(join(agentDir, "settings.json"), {});
  let selectedProvider = options.provider || settings.defaultProvider;
  let selectedModel = (options.model || settings.defaultModel)?.replace(/:(off|minimal|low|medium|high|xhigh|max)$/, "");
  if (!selectedProvider || !selectedModel) return false;
  if (!options.runtimeFactory) {
    const auth = readJson(join(agentDir, "auth.json"), {});
    if (auth[selectedProvider]) return true;
    const models = readJson(join(agentDir, "models.json"), {});
    const configuredKey = models.providers?.[selectedProvider]?.apiKey;
    if (typeof configuredKey === "string" && configuredKey) {
      if (configuredKey.startsWith("$") && !configuredKey.startsWith("$$")) {
        const envName = configuredKey.replace(/^\$\{?/, "").replace(/\}?$/, "");
        if (process.env[envName]) return true;
      } else {
        return true;
      }
    }
    const providerEnv = {
      anthropic: "ANTHROPIC_API_KEY",
      openai: "OPENAI_API_KEY",
      google: "GEMINI_API_KEY",
      deepseek: "DEEPSEEK_API_KEY",
      openrouter: "OPENROUTER_API_KEY",
      xai: "XAI_API_KEY",
      mistral: "MISTRAL_API_KEY",
      groq: "GROQ_API_KEY",
      cerebras: "CEREBRAS_API_KEY",
      together: "TOGETHER_API_KEY",
      fireworks: "FIREWORKS_API_KEY",
      "vercel-ai-gateway": "AI_GATEWAY_API_KEY",
      kimi: "KIMI_API_KEY",
      "kimi-coding": "KIMI_API_KEY",
    }[selectedProvider];
    return Boolean(providerEnv && process.env[providerEnv]);
  }
  try {
    const runtimeFactory = options.runtimeFactory;
    const runtime = await runtimeFactory({
      authPath: join(agentDir, "auth.json"),
      modelsPath: join(agentDir, "models.json"),
      allowModelNetwork: false,
    });
    let model = runtime.getModel(selectedProvider, selectedModel);
    if (!model && selectedModel.includes("/")) {
      const separator = selectedModel.indexOf("/");
      const candidateProvider = selectedModel.slice(0, separator);
      const candidateModel = selectedModel.slice(separator + 1);
      const candidate = runtime.getModel(candidateProvider, candidateModel);
      if (candidate) {
        selectedProvider = candidateProvider;
        model = candidate;
      }
    }
    return Boolean(model && runtime.hasConfiguredAuth(selectedProvider));
  } catch {
    return false;
  }
}

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSetupManager } from "../src/cli/setup.mjs";
import { ensureRelayCompatibility } from "../src/cli/relay-compat.mjs";
import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { endpointUrl, validModelId } from "../src/cli/endpoint.mjs";

test("normalize base URLs and reject malformed identifiers", () => {
  assert.equal(endpointUrl("https://example.org/"), "https://example.org/v1");
  assert.equal(endpointUrl("https://example.org/api/v1/"), "https://example.org/api/v1");
  assert.equal(endpointUrl("https://example.org/api/v1", "anthropic-messages"), "https://example.org/api");
  assert.throws(() => endpointUrl("https://key@example.org"));
  assert.equal(validModelId("x\x1b[2J"), false);
  assert.equal(validModelId("org/new-model:free"), true);
});

test("endpoint discovery, registration, model changes, fallback and authentication", async t => {
  const homeDir = mkdtempSync(join(tmpdir(), "seekbrain-endpoint-"));
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/v1/models" && req.headers.authorization === "Bearer test") {
      res.end(JSON.stringify({ data: [{id:"fresh"}, {id:"fresh"}, {id:"text-only"}, {}] }));
    } else if (url.pathname === "/a/v1/models" && req.headers["x-api-key"] === "abc") {
      assert.equal(req.headers["anthropic-version"], "2023-06-01");
      res.end(JSON.stringify(url.searchParams.has("after_id") ? {data:[{id:"two"}]} :
        {data:[{id:"one"}], has_more:true, last_id:"one"}));
    } else {
      res.writeHead(401).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
  const manager = await createSetupManager({
    homeDir, agentDir: join(homeDir, "agent"), userConfigPath: join(homeDir, "config.yaml"),
    literatureCredentialsPath: join(homeDir, "lit.json"), allowModelNetwork: false,
  });
  const catalog = await manager.loadEndpoint({ baseUrl, key: "test" });
  assert.deepEqual(catalog.ids, ["fresh", "text-only"]);
  const first = await manager.saveEndpoint({ ...catalog, baseUrl, key:"test", model:"text-only", role:"primary" });
  assert.equal(first.ready, true);
  assert.equal(first.primary.available, true);
  assert.equal(first.research.selected, false);
  assert.equal((await manager.loadEndpoint({ baseUrl })).cached, false);
  const fast = await manager.saveEndpoint({ ...catalog, baseUrl, model:"manual", role:"fast" });
  assert.equal(fast.fast.model, "manual");
  assert.equal(fast.primary.model, "text-only");
  const saved = await manager.saveEndpoint({ ...catalog, baseUrl, model: "fresh", role: "primary",
    fastModel: "text-only", revision: fast.endpoint.revision,
    overrides: [{ id: "manual", contextWindow: 64123, vision: true, maxTokens: 2048, reasoning: true }] });
  const refreshed = await manager.saveEndpoint({ ...catalog, baseUrl, model: "fresh", role: "primary",
    revision: saved.endpoint.revision, ids: ["fresh", "new"] });
  assert.equal(refreshed.fast.model, "text-only");
  assert.deepEqual(refreshed.endpoint.models.find(m => m.id === "manual"), {
    id: "manual", contextWindow: 64123, maxTokens: 2048, reasoning: true, input: ["text","image"],
  });
  assert.equal(refreshed.endpoint.models.filter(m => m.id === "fresh").length, 1);
  assert.equal(refreshed.endpoint.models.some(m => m.id === "new"), true);
  await assert.rejects(manager.saveEndpoint({ ...catalog, baseUrl, model: "fresh", role: "primary",
    overrides: [{ id: "fresh", contextWindow: -1 }] }), /token limit/);
  assert.equal(manager.endpointRevision(), refreshed.endpoint.revision);
  await assert.rejects(manager.loadEndpoint({ baseUrl, key:"invalid" }), /401/);
  await assert.rejects(manager.loadEndpoint({ baseUrl:baseUrl + "/other" }), /API key/);
  const url = baseUrl.replace("/v1", "/a/v1");
  const anthropic = await manager.loadEndpoint({ baseUrl:url, key:"abc" });
  assert.equal(anthropic.api, "anthropic-messages");
  assert.deepEqual(anthropic.ids, ["one", "two"]);
  const changed = await manager.saveEndpoint({ ...anthropic, baseUrl:url, key:"abc", model:"two", role:"primary" });
  assert.equal(changed.primary.available, true);
  assert.equal(changed.fast, undefined);
  assert.notEqual(changed.primary.provider, first.primary.provider);
  const credentials = JSON.parse(readFileSync(manager.paths.authPath));
  assert.equal(credentials[changed.primary.provider].key, "abc");
  assert.equal(credentials[first.primary.provider], undefined);
  await assert.rejects(manager.saveEndpoint({ revision: first.endpoint.revision }), /Settings changed/);
  await new Promise(resolve => server.close(resolve));
  const cached = await manager.loadEndpoint({ baseUrl:changed.endpoint.baseUrl });
  assert.equal(cached.cached, true);
  assert.deepEqual(cached.ids, ["one", "two"]);
});

test("sync replaces stale discovery results while keeping the endpoint, manual defaults and capabilities", async t => {
  const homeDir = mkdtempSync(join(tmpdir(), "seekbrain-model-catalog-"));
  t.after(() => rmSync(homeDir, {recursive: true, force: true}));
  let ids = ["org/model:free", "org/team/model", "org/model:free"];
  const server = createServer((req,res) => {
    if (req.url !== "/v1/models" || req.headers.authorization !== "Bearer test") return res.writeHead(401).end();
    res.end(JSON.stringify({data:ids.map(id=>({id}))}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
  const manager = await createSetupManager({
    homeDir, agentDir:join(homeDir,"agent"), userConfigPath:join(homeDir,"config.yaml"), allowModelNetwork:false,
  });
  await manager.saveEndpoint({baseUrl,api:"openai-responses",key:"test",role:"primary",model:"custom",
    ids:["stale","custom"], overrides:[{id:"stale",contextWindow:44123}]});
  const files = [manager.paths.authPath,manager.paths.settingsPath,manager.paths.userConfigPath];
  const config = ()=>files.map(path=>readFileSync(path,"utf8"));
  const before = config();
  assert.equal(await manager.refreshEndpointCatalog(),true);
  assert.deepEqual(manager.currentEndpoint().models.map(m=>m.id),["org/model:free","org/team/model","custom"]);
  const revision=manager.endpointRevision();
  ids=[];
  assert.equal(await manager.refreshEndpointCatalog(),false);
  assert.equal(manager.endpointRevision(),revision);
  ids=["stale","custom"];
  assert.equal(await manager.refreshEndpointCatalog(),true);
  assert.equal(manager.currentEndpoint().models.find(m=>m.id==="stale").contextWindow,44123);
  assert.deepEqual(config(),before);
});

test("Responses discovery and legacy placeholders use the same supported Astra levels", async t => {
  const homeDir = mkdtempSync(join(tmpdir(), "seekbrain-astra-"));
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));
  const manager = await createSetupManager({
    homeDir, agentDir: join(homeDir, "agent"), userConfigPath: join(homeDir, "config.yaml"), allowModelNetwork: false,
  });
  const id = "gpt-6.3-astra";
  const api = "openai-responses";
  const config = { api };
  manager.setCatalog(config, new Set([id, "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-astra", "gpt-6.3-astra-other"]), api);
  const levels = ["low", "medium", "high", "xhigh", "max"];
  for (const model of config.models.slice(0, 4)) {
    assert.deepEqual(getSupportedThinkingLevels(model), levels);
    assert.equal(clampThinkingLevel(model, "off"), "low");
    assert.equal(clampThinkingLevel(model, "minimal"), "low");
    assert.equal(clampThinkingLevel(model, "max"), "max");
  }
  const unknown = config.models.at(-1);
  assert.deepEqual(getSupportedThinkingLevels(unknown), ["off", "minimal", ...levels]);
  const { thinkingLevelMap, ...base } = unknown;
  const placeholder = { ...base, id, name: id, reasoning: false };
  const edited = { ...placeholder, contextWindow: 32123 };
  const modelsPath = join(homeDir, "models.json");
  writeFileSync(modelsPath, JSON.stringify({providers:{
    "openai-relay": {api, models:[placeholder]},
    "seekbrain-endpoint-demo": {api, models:[edited]},
    custom: {api, models:[placeholder]},
  }}));
  assert.equal(ensureRelayCompatibility({ modelsPath }), true);
  const data = JSON.parse(readFileSync(modelsPath));
  const migrated = data.providers["openai-relay"].models[0];
  assert.deepEqual(migrated, config.models[0]);
  assert.deepEqual(data.providers["seekbrain-endpoint-demo"].models[0], edited);
  assert.deepEqual(data.providers.custom.models[0], placeholder);
  migrated.reasoning = false;
  writeFileSync(modelsPath, JSON.stringify(data));
  assert.equal(ensureRelayCompatibility({ modelsPath }), false);
});

test("Chat Completions migrates aliases, leaves custom settings alone and preserves the request ID", t => {
  const homeDir = mkdtempSync(join(tmpdir(), "seekbrain-gateway-"));
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));
  const modelsPath = join(homeDir, "models.json");
  const api = "openai-completions";
  const cases = [
    ["gpt-6.3-astra-azure", "off", "low"],
    ["gemini-4-neon", "max", "xhigh"],
    ["gemini-3.1-pro-gcp", "off", "low"],
    ["claude-opus-5-5-aws-dxkp", "off", "low"],
    ["deepseek-v4.1-flash-1214-official", "medium", "high"],
    ["gpt-4o-azure", "max", "off"],
    ["unknown-generation", "max", "max"],
  ];
  const models = cases.map(([id]) => ({
    id, name: id, reasoning: false, input: ["text"], api, contextWindow: 200000, maxTokens: 32000,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }));
  const provider = { api, models, compat: { supportsDeveloperRole: false, supportsReasoningEffort: false } };
  writeFileSync(modelsPath, JSON.stringify({providers:{"seekbrain-endpoint-test": provider}}));
  assert.equal(ensureRelayCompatibility({ modelsPath }), true);
  const upgraded = JSON.parse(readFileSync(modelsPath)).providers["seekbrain-endpoint-test"];
  assert.equal(upgraded.compat.supportsReasoningEffort, true);
  for (const [index, [id, requested, effective]] of cases.entries()) {
    assert.equal(upgraded.models[index].id, id);
    assert.equal(clampThinkingLevel(upgraded.models[index], requested), effective);
  }
  assert.equal(ensureRelayCompatibility({ modelsPath }), false);
});

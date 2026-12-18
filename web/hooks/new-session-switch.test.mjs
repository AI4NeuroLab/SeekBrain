import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

// A fresh composer's first send, with the user switching to another session at
// each step of its startup (#1146). Switching unmounts the composer, which
// closes its event stream; the prompt must still reach the new session.
const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { react: shimPath } });
const { renderHook } = await import(shimPath);
const { useAgentSession } = await jiti.import("./useAgentSession.ts");

globalThis.document ??= Object.assign(new EventTarget(), { visibilityState: "visible" });
globalThis.window ??= new EventTarget();

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const settle = async () => { for (let index = 0; index < 10; index++) await new Promise((resolve) => setImmediate(resolve)); };

async function sendAndSwitch(stage) {
  const creation = Promise.withResolvers();
  const acceptance = Promise.withResolvers();
  const commands = [];
  const sources = [];
  const created = [];
  globalThis.EventSource = class {
    readyState = 0;
    onmessage = null;
    onerror = null;
    constructor(url) { this.url = url; sources.push(this); }
    close() { this.readyState = 2; }
    connect() {
      this.readyState = 1;
      this.onmessage?.({ data: JSON.stringify({ type: "connected", isStreaming: false }) });
    }
  };
  globalThis.fetch = async (url, init = {}) => {
    const command = init.body ? JSON.parse(init.body) : null;
    if (url.startsWith("/api/models")) return json({ models: {}, modelList: [] });
    if (url === "/api/agent/new") return creation.promise;
    if (url === "/api/agent/s1" && command) {
      commands.push(command.type);
      return command.type === "prompt" ? acceptance.promise : json({ success: true });
    }
    if (url === "/api/agent/s1") return json({ running: true, state: { isStreaming: true, isPromptRunning: true } });
    throw new Error(`unexpected fetch ${url} ${init.body ?? ""}`);
  };

  const hook = renderHook(useAgentSession, {
    session: null,
    newSessionCwd: "/project",
    newSessionDraftKey: "new:draft",
    onSessionCreated: (session) => created.push(session.id),
  });
  await settle();
  hook.flush();
  const originalError = console.error;
  console.error = () => {};
  try {
    const sending = hook.result.handleSend("first message");
    await settle();
    if (stage === "creating") hook.unmount();
    creation.resolve(json({ sessionId: "s1" }));
    await settle();
    if (stage === "connecting") hook.unmount();
    else sources.at(-1)?.connect();
    await settle();
    if (stage === "prompting") hook.unmount();
    acceptance.resolve(json({ success: true, data: null }));
    await sending;
    await settle();
  } finally {
    console.error = originalError;
    for (const source of sources) source.close();
  }
  if (stage === "mounted") hook.unmount();
  return { commands, created, opened: sources.length };
}

for (const stage of ["mounted", "creating", "connecting", "prompting"]) {
  test(`a first prompt reaches its new session when the user switches away (${stage})`, async () => {
    const result = await sendAndSwitch(stage);
    assert.deepEqual(result.commands, ["prompt"]);
    assert.deepEqual(result.created, ["s1"]);
  });
}

test("a composer unmounted before its session exists opens no event stream for it", async () => {
  assert.equal((await sendAndSwitch("creating")).opened, 0);
  assert.equal((await sendAndSwitch("mounted")).opened, 1);
});

test("a composer pick saves the primary model, and settings can replace that pick without another write", async (t) => {
  const { publishPrimaryModel, waitForModelSave } = await jiti.import("../lib/primary-model.ts");
  const first = { provider: "test", modelId: "old" };
  const second = { provider: "test", modelId: "org/new" };
  const writes = [];
  const saving = Promise.withResolvers();
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async (url, options) => {
    if (url === "/api/models/default") {
      assert.equal(options.method, "PUT");
      writes.push(JSON.parse(options.body));
      return writes.length === 1 ? saving.promise : Response.json({ error: "save failed" }, { status: 409 });
    }
    if (url.startsWith("/api/models?")) return json({
      defaultModel: first, models: {},
      modelList: [first, second].map(({ provider, modelId }) => ({ provider, id: modelId, name: modelId })),
    });
    throw new Error("unexpected fetch " + url);
  };
  const hook = renderHook(useAgentSession, { session: null, newSessionCwd: "/project", newSessionDraftKey: "new:draft" });
  t.after(() => hook.unmount());
  await settle();
  hook.flush();
  const change = hook.result.handleModelChange(second.provider, second.modelId);
  hook.flush();
  assert.deepEqual(writes, [{ cwd: "/project", ...second }]);
  assert.ok(waitForModelSave());
  assert.deepEqual(hook.result.displayModel, first);
  saving.resolve(json({ ok: true }));
  await change;
  hook.flush();
  assert.equal(waitForModelSave(), undefined);
  assert.deepEqual(hook.result.displayModel, second);
  hook.result.setAgentRunning(true);
  hook.flush();
  publishPrimaryModel(first);
  hook.flush();
  assert.deepEqual(hook.result.displayModel, second);
  hook.result.setAgentRunning(false);
  hook.flush();
  assert.deepEqual(hook.result.displayModel, first);
  assert.equal(writes.length, 1);
  await hook.result.handleModelChange(second.provider, second.modelId);
  hook.flush();
  assert.equal(waitForModelSave(), undefined);
  assert.deepEqual(hook.result.displayModel, first);
  assert.equal(writes.length, 2);
});

test("a thinking preference survives a model switch and a failed save", async t => {
  const writes = [];
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  globalThis.fetch = async (url, init) => {
    if (url === "/api/models/default") {
      const body = JSON.parse(init.body);
      writes.push(body);
      return body.thinkingLevel === "low" ? Response.json({ error: "write failed" }, { status: 409 }) : json({ ok: true });
    }
    return json({ models: {}, modelList: [], defaultThinkingLevel: "off", savedDefaultThinkingLevel: "off" });
  };
  const hook = renderHook(useAgentSession, { session: null, newSessionCwd: "/project", newSessionDraftKey: "new:test" });
  t.after(() => hook.unmount());
  await settle();
  hook.flush();
  assert.equal(hook.result.thinkingLevel, "off");
  await hook.result.handleThinkingLevelChange("max");
  hook.flush();
  await hook.result.handleModelChange("proxy", "gemini-4-neon");
  hook.flush();
  assert.deepEqual(writes[0], { cwd: "/project", thinkingLevel: "max" });
  assert.equal(hook.result.thinkingLevel, "max");
  await hook.result.handleThinkingLevelChange("low");
  hook.flush();
  assert.equal(hook.result.thinkingLevel, "max");
});

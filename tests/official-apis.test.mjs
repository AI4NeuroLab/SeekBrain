import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clampThinkingLevel } from "@earendil-works/pi-ai";
import { createSetupManager, relayProviderConfig } from "../src/cli/setup.mjs";
import { officialApi, discoverModels, testModel, endpointUrl } from "../src/cli/endpoint.mjs";
import { installAnthropicThinkingCompatibility } from "../src/compat/anthropic-thinking.mjs";

const cases = [
  ["api.openai.com", "openai-responses", "gpt-6.3-astra", "/v1/models", "/v1/responses"],
  ["api.anthropic.com", "anthropic-messages", "claude-opus-5-5", "/v1/models", "/v1/messages"],
  ["generativelanguage.googleapis.com", "google-generative-ai", "gemini-4-neon", "/v1beta/models", "/v1beta/models/gemini-4-neon:streamGenerateContent"],
  ["api.deepseek.com", "openai-completions", "deepseek-flash", "/v1/models", "/v1/chat/completions"],
];
function streamReply(api, id, res) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  let seq = 0;
  const send = (type, data) => res.write((type ? "event: " + type + "\n" : "") + "data: " +
    JSON.stringify(type ? { type, sequence_number: seq++, ...data } : data) + "\n\n");
  if (api === "google-generative-ai") {
    send(null, { candidates: [{ content: { role: "model", parts: [{ text: "OK" }] }, finishReason: "STOP" }] });
  } else if (api === "anthropic-messages") {
    send("message_start", { message: { id: "msg_test", role: "assistant", model: id, content: [], usage: {input_tokens: 3, output_tokens: 0} } });
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "OK" } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } });
    send("message_stop", {});
  } else if (api === "openai-completions") {
    for (const [delta, finish_reason] of [[{ role: "assistant", content: "OK" }, null], [{}, "stop"]]) {
      send(null, { id: "chatcmpl-test", model: id, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] });
    }
    res.write("data: [DONE]\n\n");
  } else {
    const response = { id: "resp_test", model: id, object: "response", status: "in_progress", output: [] };
    const item = { id: "msg_test", type: "message", role: "assistant", content: [] };
    send("response.created", { response });
    send("response.output_item.added", { item, output_index: 0 });
    const fields = { item_id: item.id, output_index: 0, content_index: 0 };
    const part = { type: "output_text", text: "", annotations: [] };
    send("response.content_part.added", { ...fields, part });
    part.text = "OK";
    send("response.output_text.delta", { ...fields, delta: part.text });
    send("response.output_text.done", { ...fields, text: part.text });
    send("response.content_part.done", { ...fields, part });
    item.content.push(part);
    send("response.output_item.done", { item, output_index: 0 });
    send("response.completed", { response: { ...response, status: "completed", output: [item], usage: { input_tokens: 3, output_tokens: 1, total_tokens: 4 } } });
  }
  res.end();
}

for (const [host, api, id, modelsPath, generationPath] of cases) {
  test(host + " discovery, authentication, connection test and streamed reasoning", async t => {
    const homeDir = mkdtempSync(join(tmpdir(), "seekbrain-api-"));
    t.after(() => rmSync(homeDir, { recursive: true, force: true }));
    const calls = [];
    const google = api === "google-generative-ai";
    const server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const url = new URL(req.url, "http://localhost");
      calls.push({ url, headers: req.headers, body });
      if (req.method === "GET") {
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify(google ? url.searchParams.has("pageToken")
          ? { models: [{ name: "models/" + id, supportedGenerationMethods: ["generateContent"] }] }
          : { models: [{ name: "models/embedding", supportedGenerationMethods: ["embedContent"] }], nextPageToken: "page2" }
          : { data: [{ id }] }));
      }
      if (body.stream || url.pathname.endsWith(":streamGenerateContent")) return streamReply(api, id, res);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ candidates: [{}], choices: [{}], content: [{}], output: [{}] }));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const official = "https://" + host;
    assert.equal(officialApi(official), api);
    const root = endpointUrl(official, api);
    // Only the host changes. All requests go to the local recorder.
    const baseUrl = root.replace(official, "http://127.0.0.1:" + server.address().port);
    const key = "test-key";
    const manager = await createSetupManager({ homeDir, agentDir: homeDir, allowModelNetwork: false });
    const discovered = await discoverModels({ baseUrl, api, key });
    assert.deepEqual(discovered.ids, [id]);
    assert.equal(calls[0].url.pathname, modelsPath);
    await testModel({ baseUrl, api, key, model: id, signal: AbortSignal.timeout(5000) });
    assert.equal(calls.at(-1).url.pathname, generationPath.replace(":streamGenerateContent", ":generateContent"));
    const config = relayProviderConfig({ name: "Test", baseUrl: root, api });
    config.baseUrl = baseUrl;
    manager.setCatalog(config, new Set([id]), api);
    const provider = "seekbrain-endpoint-test";
    writeFileSync(manager.paths.modelsPath, JSON.stringify({ providers: { [provider]: config } }));
    writeFileSync(manager.paths.authPath, JSON.stringify({ [provider]: { type: "api_key", key } }));
    await manager.reload();
    const runtime = installAnthropicThinkingCompatibility(manager.runtime, { agentDir: homeDir });
    const model = runtime.getModel(provider, id);
    assert.ok(model, runtime.getError());
    const level = clampThinkingLevel(model, google ? "max" : api === "openai-completions" ? "medium" : "off");
    const reply = await runtime.completeSimple(model, { messages: [{ role: "user", content: "OK", timestamp: Date.now() }] },
      { reasoning: level, signal: AbortSignal.timeout(8000), maxRetries: 0 });
    assert.equal(reply.content.find(p => p.type === "text")?.text, "OK", reply.errorMessage);
    const { url, body } = calls.at(-1);
    assert.equal(url.pathname, generationPath);
    for (const call of calls) {
      assert.equal(call.url.searchParams.has("key"), false);
      if (google) assert.equal(call.headers["x-goog-api-key"], key);
      else if (api === "anthropic-messages") {
        assert.equal(call.headers["x-api-key"], key);
        assert.equal(call.headers["anthropic-version"], "2023-06-01");
      } else assert.equal(call.headers.authorization, "Bearer " + key);
    }
    if (!google) assert.equal(body.model, id);
    if (google) assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "XHIGH");
    if (api === "openai-responses") assert.equal(body.reasoning.effort, "low");
    if (api === "anthropic-messages") assert.equal(body.output_config.effort, "low");
    if (api === "openai-completions") {
      assert.equal(body.thinking.type, "enabled");
      assert.equal(body.reasoning_effort, "high");
    }
  });
}

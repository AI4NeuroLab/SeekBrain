export function officialApi(baseUrl) {
  const { hostname, pathname } = new URL(baseUrl);
  if (hostname === "api.openai.com") return "openai-responses";
  if (hostname === "api.anthropic.com") return "anthropic-messages";
  if (hostname === "generativelanguage.googleapis.com")
    return /\/openai\/?$/.test(pathname) ? "openai-completions" : "google-generative-ai";
  if (hostname === "api.deepseek.com") return "openai-completions";
}

function authHeaders(api, key) {
  if (api === "google-generative-ai") return { "x-goog-api-key": key };
  if (api === "anthropic-messages") return { "x-api-key": key, "anthropic-version": "2023-06-01" };
  return { Authorization: "Bearer " + key };
}

// The OpenAI clients append /chat/completions or /responses, while the
// Anthropic client appends /v1/messages itself.
export function endpointUrl(value, api = "openai-completions") {
  let url;
  try { url = new URL(value); } catch { throw new Error("Enter a valid API Base URL"); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("Use an HTTP(S) Base URL without credentials, query or fragment");
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = api === "anthropic-messages" ? path.replace(/\/v1$/, "") : path || (api === "google-generative-ai" ? "/v1beta" : "/v1");
  return url.href.replace(/\/$/, "");
}

export function validModelId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= 512 && !/[\s\p{Cc}]/u.test(id);
}

export async function discoverModels({ baseUrl, key, api, signal }) {
  const google = api === "google-generative-ai";
  const anthropic = api === "anthropic-messages";
  const root = endpointUrl(baseUrl, api);
  const url = new URL(root + (anthropic ? "/v1/models" : "/models"));
  const headers = authHeaders(api, key);
  const ids = new Set();
  const timeout = AbortSignal.timeout(10000);
  for (let page = 0; page < 50; page++) {
    const response = await fetch(url, {
      headers, redirect: "error", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status, ids: [] };
    }
    const body = await response.json();
    if (google) {
      for (const item of Array.isArray(body?.models) ? body.models : []) {
        if (!item?.supportedGenerationMethods?.includes("generateContent")) continue;
        const id = item.name?.replace(/^models\//, "");
        if (validModelId(id)) ids.add(id);
      }
      if (!body.nextPageToken || url.searchParams.get("pageToken") === body.nextPageToken) break;
      url.searchParams.set("pageToken", body.nextPageToken);
      continue;
    }
    for (const item of Array.isArray(body?.data) ? body.data : []) {
      if (validModelId(item?.id)) ids.add(item.id);
    }
    if (!anthropic || !body.has_more || !validModelId(body.last_id) || url.searchParams.get("after_id") === body.last_id) break;
    url.searchParams.set("after_id", body.last_id);
  }
  return { status: 200, ids: [...ids].sort() };
}

// Explicit, user-initiated probe. Keep credentials and upstream response data server-side.
export async function testModel({ baseUrl, key, api, model, signal }) {
  if (!validModelId(model)) throw new Error("Invalid model ID");
  const google = api === "google-generative-ai";
  const anthropic = api === "anthropic-messages";
  const responses = api === "openai-responses";
  const path = google ? "/models/" + encodeURIComponent(model) + ":generateContent" : anthropic ? "/v1/messages" : responses ? "/responses" : "/chat/completions";
  const prompt = "Reply with OK only.";
  const headers = authHeaders(api, key);
  const input = responses ? { input: prompt, max_output_tokens: 32, store: false } :
    { messages: [{ role: "user", content: prompt }], max_tokens: 32 };
  const response = await fetch(endpointUrl(baseUrl, api) + path, {
    method: "POST", redirect: "error", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(google
      ? { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 64 } }
      : { model, ...input }), signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Model test failed (HTTP " + response.status + ")");
  }
  const data = await response.json();
  if (data.error || !(google ? data.candidates?.length : anthropic ? data.content?.length : responses ? data.output?.length : data.choices?.length))
    throw new Error("Unexpected response. Check the API format.");
}

import { publicSettings, setupService, syncSavedCatalog } from "@/lib/seekbrain-setup";
import { invalidateModelsCache } from "@/lib/models-cache";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
const conflict = () => Response.json({ error: "Settings changed. Reload before saving." }, { status: 409 });
const fail = (error: string) => Response.json({ error }, { status: 400 });

export async function GET() {
  await syncSavedCatalog().catch(() => false);
  const { manager } = await setupService();
  return Response.json(publicSettings(await manager.snapshot()), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isApiRequestAllowed(request) || !hasJsonContentType(request)) return fail("Invalid request");
  try {
    const body = await request.json();
    if (body.action === "refresh" && typeof body.revision === "string") {
      const live = await syncSavedCatalog(true, body.revision);
      const { manager } = await setupService();
      return Response.json({ ...publicSettings(await manager.snapshot()), cached: !live });
    }
    const { manager, endpoint } = await setupService();
    if (body.revision !== manager.endpointRevision()) return conflict();
    const { baseUrl, key, api, model, fast, ids, overrides, action } = body;
    if (typeof baseUrl !== "string" || typeof key !== "string" || /[\r\n]/.test(key) ||
        (api && !["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"].includes(api))) return fail("Invalid connection");
    const connection = { baseUrl, key, api: api || undefined, signal: request.signal };
    if (action === "discover") return Response.json(await manager.loadEndpoint(connection));
    if (!api || !endpoint.validModelId(model)) return fail("Choose a model and API format");
    if (action === "test") {
      const { credential } = manager.endpointAccess(baseUrl, key);
      await endpoint.testModel({ ...connection, key: credential, model });
      return Response.json({ ok: true });
    }
    if (action !== "save" || !Array.isArray(ids) || !Array.isArray(overrides) || typeof fast !== "string")
      return fail("Invalid model settings");
    const saved = await manager.saveEndpoint({
      revision: body.revision, baseUrl, key, api, model, fastModel: fast, role: "primary", ids, overrides,
    });
    invalidateModelsCache();
    return Response.json(publicSettings(saved));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("Settings changed")) return conflict();
    return fail(/^(Enter |Use an HTTP|Model listing denied|Model test failed|Invalid token limit|Unexpected response)/.test(message)
      ? message : "Unable to complete the request. Check the URL, API key, model and format.");
  }
}

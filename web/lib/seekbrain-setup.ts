import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function setupService() {
  const root = process.env.SEEKBRAIN_PACKAGE_ROOT || resolve(process.cwd(), "..");
  const load = (name: string) => import(/* webpackIgnore: true */ pathToFileURL(resolve(root, "src/cli", name)).href);
  const [setup, endpoint] = await Promise.all([load("setup.mjs"), load("endpoint.mjs")]);
  const manager = await setup.createSetupManager({ agentDir: getAgentDir(), allowModelNetwork: false });
  return { manager, endpoint };
}

// Only serialize fields displayed in Settings. Never expose credential or path metadata.
interface Snapshot {
  endpoint: { baseUrl: string; api: string; provider?: string; revision: string; canReuse: boolean; models: unknown[] };
  primary?: { provider: string; model: string; available: boolean };
  fast?: { provider: string; model: string };
}

export function publicSettings(snapshot: Snapshot) {
  const { endpoint, primary, fast } = snapshot;
  const { baseUrl, api, provider, revision, canReuse, models } = endpoint;
  return {
    baseUrl, api, provider, revision, canReuse, models, primary: primary?.model || "", fast: fast?.provider === primary?.provider ? fast?.model || "" : "",
    ready: Boolean(primary?.available),
  };
}

// /api/models and the Settings bootstrap run together. Share a single discovery
// and avoid hitting the upstream API again for every project or chat.
type CatalogState = { revision?: string; until: number; pending?: Promise<boolean> };
declare global {
  var __seekbrainCatalog: CatalogState | undefined;
}
export async function syncSavedCatalog(force = false, expectedRevision?: string) {
  const state = globalThis.__seekbrainCatalog ??= { until: 0 } as CatalogState;
  if (state.pending) return state.pending;
  const sync = async () => {
    const { manager } = await setupService();
    const revision = manager.endpointRevision();
    if (expectedRevision && revision !== expectedRevision) throw Error("Settings changed");
    if (!force && state.revision === revision && Date.now() < state.until) return false;
    let ok = false;
    try {
      ok = await manager.refreshEndpointCatalog(AbortSignal.timeout(force ? 10000 : 4000));
      return ok;
    } finally {
      state.revision = ok ? manager.endpointRevision() : revision;
      state.until = Date.now() + (ok ? 300000 : 30000);
    }
  };
  state.pending = sync().finally(() => { state.pending = undefined; });
  return state.pending;
}

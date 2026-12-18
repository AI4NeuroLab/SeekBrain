import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

let configured = false;
/** Use the same proxy-aware transport as Pi's CLI, including ordinary web fetches. */
export async function configureNativeNetwork() {
  if (configured) return;
  const sdkRoot = dirname(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))));
  const { configureHttpDispatcher } = await import(pathToFileURL(join(sdkRoot, "dist/core/http-dispatcher.js")).href);
  configureHttpDispatcher();
  configured = true;
}

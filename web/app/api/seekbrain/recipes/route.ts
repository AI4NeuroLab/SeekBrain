import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
const limit = 4 * 1024 * 1024;

async function unpack(file: File) {
  if (!file.size || file.size > limit) throw Error("size");
  const files: Record<string, string> = Object.create(null);
  const decode = new TextDecoder("utf8", { fatal: true });
  const buffer = await file.arrayBuffer();
  if (/\.md$/i.test(file.name)) return { "SKILL.md": decode.decode(buffer) };
  if (!/\.zip$/i.test(file.name)) throw Error("format");
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files).filter((e) => !e.dir && !e.name.startsWith("__MACOSX/"));
  if (entries.length > 64) throw Error("size");
  const main = entries.filter((e) => /(^|\/)(?:SKILL|RECIPE)\.md$/i.test(e.name));
  if (main.length !== 1) throw Error("format");
  const prefix = main[0].name.slice(0, main[0].name.lastIndexOf("/") + 1);
  let bytes = 0;
  for (const entry of entries) {
    if (
      !entry.name.startsWith(prefix) ||
      entry.unsafeOriginalName !== entry.name ||
      (typeof entry.unixPermissions === "number" && (entry.unixPermissions & 0o170000) === 0o120000)
    )
      throw Error("file");
    const chunks: Buffer[] = [];
    await new Promise<void>((done, reject) => {
      const stream = entry.nodeStream();
      stream
        .on("error", reject)
        .on("end", done)
        .on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > limit) {
            stream.pause();
            reject(Error("size"));
            return;
          }
          chunks.push(chunk);
        });
    });
    files[entry === main[0] ? "SKILL.md" : entry.name.slice(prefix.length)] = decode.decode(Buffer.concat(chunks));
  }
  return files;
}

const fail = (error: string, status = 400) => Response.json({ error }, { status });
async function handle(request: Request) {
  if (!isApiRequestAllowed(request)) return fail("invalid", 403);
  let edit;
  if (request.method === "POST") {
    if (Number(request.headers.get("content-length")) > limit + 8192) return fail("size");
    try {
      if (hasJsonContentType(request)) {
        edit = await request.json();
        if (!edit || typeof edit !== "object" || "files" in edit) return fail("invalid");
      } else {
        const form = await request.formData();
        const file = form.get("file");
        const action = form.get("action");
        if (!(file instanceof File) || (action !== "import" && action !== "update")) return fail("invalid");
        edit = {
          action,
          category: form.get("category"),
          revision: form.get("revision"),
          id: action === "update" ? form.get("id") : undefined,
          files: await unpack(file),
        };
      }
    } catch (err) {
      return fail(err instanceof Error && ["size", "file"].includes(err.message) ? err.message : "format");
    }
  }
  const root = process.env.SEEKBRAIN_PACKAGE_ROOT || resolve(process.cwd(), "..");
  try {
    const loader = await import(
      /* webpackIgnore: true */ pathToFileURL(resolve(root, "src/cli/web-host.mjs")).href
    );
    const lib = await loader.loadRecipeLibrary(root);
    try {
      return Response.json(lib.recipeLibrary(root, process.env, edit), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (err) {
      if (err instanceof Error && err instanceof lib.RecipeError)
        return fail(err.message, err.message === "conflict" ? 409 : 400);
      throw err;
    }
  } catch {
    return fail("storage", 500);
  }
}

export { handle as GET, handle as POST };

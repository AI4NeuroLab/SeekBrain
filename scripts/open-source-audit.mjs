import { readFile, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import process from "node:process";

const listed = spawnSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { cwd: process.cwd(), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
);

if (listed.status !== 0) {
  console.error("open-source audit requires a Git worktree");
  process.exit(1);
}

const files = listed.stdout
  .split("\0")
  .filter(Boolean);
const forbiddenFiles = [
  /(^|\/)\.env$/,
  /(^|\/)auth\.json$/,
  /(^|\/)(?:id_rsa|id_ed25519)$/,
];
const contentRules = [
  ["private key", /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/],
  ["provider credential", /\b(?:sk-ant-|sk-(?:live|proj)-|gh[pousr]_)[A-Za-z0-9_-]{16,}/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["personal shared-storage path", /\/mnt\/shared-storage-user\//],
  ["personal home path", /\/(?:home|Users)\/[A-Za-z0-9._-]+\//],
  ["hard-coded IP service URL", /https?:\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?/],
];

// Reviewed upstream examples remain useful tests/documentation. Match the
// example value, never skip an entire test file or disable credential checks.
function isKnownExample(path, rule, value) {
  const fixture = /(?:\.test\.[cm]?[jt]s$|^tests\/|\/__fixtures__\/)/.test(path);
  if (rule === "provider credential" && fixture) {
    if (/^gh[pousr]_/.test(value) && value.length < 40) return true;
    return /(?:test|fake|example|placeholder|redacted|dummy|not-a-real|secret|stored|sensitive|hidden|broken|abcdefgh|12345678)/i.test(value);
  }
  if (rule === "AWS access key" && fixture) return value === "AKIA" + "IOSFODNN7EXAMPLE";
  if (rule === "personal home path") {
    if (path === "packages/seekbrain-coding-agent/examples/extensions/overlay-qa-tests.ts" && value === ["/Users", "nicobailon", ""].join("/")) return true;
    return /^\/(?:home|Users)\/(?:me|u|a|alex|Alex|username|example|dev|user|foo)\/$/.test(value);
  }
  if (rule === "hard-coded IP service URL") {
    if (/^http:\/\/127\.0\.0\.1(?::\d+)?$/.test(value)) return true;
    // AWS SDK container and instance metadata endpoints in the vendored SDK.
    if (path.startsWith("packages/seekbrain-coding-agent/dist/bundle/") && ["169.254.169.254", "169.254.170.2"].includes(new URL(value).host)) return true;
    const { host } = new URL(value);
    if (fixture && ["93.184.216.34", "192.168.1.5:3000", "192.168.32.7:30141"].includes(host)) return true;
    return /^web\/lib\/i18n\/messages\//.test(path) && host === "192.168.32.7:30141";
  }
  return false;
}

const findings = [];
for (const path of files) {
  const vendoredReference = /^library\/skills\/trajectory\/[^/]+\/references\/matched_files\//.test(path);
  for (const pattern of forbiddenFiles) {
    if (pattern.test(path)) findings.push({ path, rule: "sensitive file name" });
  }
  let info;
  try {
    info = await stat(path);
  } catch {
    continue;
  }
  if (!info.isFile() || info.size > 32_000_000) continue;
  const buffer = await readFile(path);
  if (buffer.includes(0)) continue;
  const source = buffer.toString("utf8");
  for (const [rule, pattern] of contentRules) {
    // Matched repository files are verbatim upstream evidence. Author-local
    // example paths are expected there and are not SeekBrain deployment paths.
    if (vendoredReference && (rule === "personal shared-storage path" || rule === "personal home path")) continue;
    const matches = source.matchAll(new RegExp(pattern.source, "g"));
    if ([...matches].some(match => !isKnownExample(path, rule, match[0]))) findings.push({ path, rule });
  }
}

if (findings.length) {
  console.error("Open-source audit failed. Findings (values intentionally hidden):");
  for (const finding of findings) console.error(`- ${finding.path}: ${finding.rule}`);
  process.exit(1);
}

console.log(`Open-source audit passed (${files.length} source files checked; ignored local files excluded).`);

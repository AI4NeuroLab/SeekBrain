import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export async function sha256(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
export function scienceSpec(bundle) {
  const spec = bundle.science ?? bundle.modelscope?.science;
  if (!spec || !/^[a-f0-9]{20}$/.test(spec.id) || !/^[a-f0-9]{64}$/.test(spec.sha256) ||
      spec.file !== `seekbrain-science-${spec.id}-${bundle.target}.zip` ||
      !['linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64', 'win32-x64'].includes(bundle.target)) {
    throw new Error('This bundle is missing valid scientific environment metadata.');
  }
  return spec;
}
export async function prepareModelscopeScience({ root, prefix, cache, base = 'https://github.com/AI4NeuroLab/SeekBrain/releases', run = spawnSync }) {
  const bundle = JSON.parse(await readFile(join(root, 'bundle.json'), 'utf8'));
  const spec = scienceSpec(bundle);
  const python = join(root, 'runtime/python', process.platform === 'win32' ? 'python.exe' : 'bin/python3');
  const args = ['-X', 'utf8', '-I', join(root, 'app/src/cli/modelscope-science.py'), '--root', root, '--prefix', prefix];
  const check = run(python, [...args, '--check'], { stdio: 'inherit', windowsHide: true });
  if (check.status === 0) return;
  if (check.status !== 3) throw check.error || new Error('Existing scientific environment failed verification. Previous installation retained.');
  await mkdir(cache, { recursive: true });
  const archive = join(cache, spec.file);
  if (await sha256(archive).catch(() => '') !== spec.sha256) {
    const partial = archive + '.partial';
    const url = `${base}/download/v${bundle.releaseVersion}/${spec.file}`;
    const curl = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe') : 'curl';
    process.stdout.write('SeekBrain: Downloading scientific environment (percentage, speed and ETA below)...\n');
    let verified = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const result = run(curl, ['--disable', '--fail', '--location', '--show-error', '--connect-timeout', '15',
        '--max-time', '1800', '--speed-limit', '1024', '--speed-time', '60', '--continue-at', '-', '--output', partial, url], { stdio: 'inherit', windowsHide: true });
      if (!result.error && result.status === 0 && await sha256(partial).catch(() => '') === spec.sha256) {
        await rename(partial, archive); verified = true; break;
      }
      // Range errors and complete-but-invalid downloads must restart from zero.
      if ([0, 22, 33].includes(result.status)) await unlink(partial).catch(() => {});
      process.stderr.write(`SeekBrain: Scientific environment download attempt ${attempt} failed.\n`);
    }
    if (!verified) throw new Error('Scientific environment download/checksum failed; retry the installation.');
  }
  const result = run(python, [...args, '--archive', archive], { stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Scientific environment preparation failed; the previous installation is retained.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [root, prefix, cache, base] = process.argv.slice(2);
    if (!root || !prefix || !cache) throw new Error('Usage: modelscope-science.mjs BUNDLE_ROOT INSTALL_PREFIX CACHE');
    await prepareModelscopeScience({ root: resolve(root), prefix: resolve(prefix), cache: resolve(cache), base });
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}

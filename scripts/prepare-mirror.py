"""Prepare the domestic bootstrap and publish only on explicit request."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REPO = 'SeekBrain/seekbrain-releases'


def prepare(assets, dest, partial=False):
    manifest = json.loads((assets / 'release-manifest.json').read_text())
    version = manifest['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+', version) or manifest['appVersion'] != version:
        raise ValueError('Expected matching stable application and release versions')
    targets = json.loads((ROOT / 'release/targets.json').read_text())['targets']
    records = manifest['artifacts']
    if not partial and (not manifest['complete'] or len(records) != len(targets)
                        or {r['target'] for r in records} != set(targets)):
        raise ValueError('A public release needs every platform')
    sums = {}
    for line in (assets / 'SHA256SUMS').read_text().splitlines():
        digest, name = line.split('  ')
        if not re.fullmatch(r'[a-zA-Z0-9._+-]+', name) or name.startswith('.') or name in sums:
            raise ValueError('Invalid checksum manifest')
        sums[name] = digest
    for r in records:
        if (not r['features']['web'] or r['sourceDirty'] or r['sourceCommit'] != manifest['sourceCommit']
                or r['releaseVersion'] != version or r['appVersion'] != version
                or r['science'] != targets[r['target']]['science']):
            raise ValueError('Inconsistent build metadata')
        for item in [r, r['science']]:
            if sums.get(item['file']) != item['sha256']:
                raise ValueError('Asset missing from SHA256SUMS')
    for name, digest in sums.items():
        with (assets / name).open('rb') as file:
            result = hashlib.sha256()
            for block in iter(lambda: file.read(1024 * 1024), b''):
                result.update(block)
            if result.hexdigest() != digest:
                raise ValueError(f'Invalid checksum for {name}')
    if (assets / 'version.txt').read_text().strip() != version:
        raise ValueError('Inconsistent version pointer')
    latest = dest / 'latest/download'
    latest.mkdir(parents=True, exist_ok=True)
    (latest / 'version.txt').write_text(version + '\n')
    for name, source, replace in [('install.sh', '  channel=github', '  channel=modelscope'),
                                  ('install.ps1', "$channel = 'github'", "$channel = 'modelscope'")]:
        text = (assets / name).read_text()
        if text.count(source) != 1:
            raise ValueError(f'Bootstrap channel marker missing in {name}')
        text = text.replace(source, replace).replace('GitHub Release installer', 'ModelScope installer')
        for folder in [latest, dest]:
            (folder / name).write_text(text, encoding='utf8', newline='\n')
    doc = (ROOT / 'release/modelscope.md').read_text(encoding='utf8').replace('{{version}}', version)
    for name in ['README.md', 'MODELSCOPE-INSTALL.md']:
        (dest / name).write_text(doc, encoding='utf8')
    return version, [*sums, 'SHA256SUMS']


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('assets', type=Path)
    parser.add_argument('--preview', type=Path)
    parser.add_argument('--publish', choices=['stage', 'activate'])
    args = parser.parse_args()
    if args.preview and args.publish:
        parser.error('Preview is local only')
    with tempfile.TemporaryDirectory() as tmp:
        dest = args.preview or Path(tmp)
        version, files = prepare(args.assets, dest, partial=bool(args.preview))
        if args.publish:
            from modelscope_hub import HubApi
            api = HubApi(token=os.environ['MODELSCOPE_TOKEN'], endpoint='https://www.modelscope.cn')
            stage = args.publish == 'stage'
            api.upload_folder(repo_id=REPO, repo_type='dataset', revision='master',
                              folder_path=str(args.assets if stage else dest),
                              path_in_repo=f'download/v{version}' if stage else '',
                              allow_patterns=files if stage else None, use_cache=False,
                              commit_message=f'SeekBrain v{version} {args.publish}')
        print('SeekBrain', version, args.publish or 'local mirror validation passed')

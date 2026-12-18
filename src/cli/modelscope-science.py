"""Install a hash-pinned, offline scientific environment for SeekBrain bundles."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile


def digest(path):
    h = hashlib.sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def run(args, **kwargs):
    subprocess.run([str(x) for x in args], check=True, **kwargs)


def prepare(root, prefix, archive):
    bundle = json.loads((root / 'bundle.json').read_text(encoding='utf-8'))
    spec = bundle.get('science') or bundle['modelscope']['science']
    identity = spec['id']
    if not identity.isalnum():
        raise RuntimeError('Invalid scientific environment identifier')
    environment = prefix / 'environments' / ('python-' + bundle['python']['version'] + '-science-' + identity)
    python = environment / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    marker = environment / 'seekbrain-science.json'
    expected = {'id': identity, 'archive_sha256': spec['sha256']}
    if environment.exists() and archive is None:
        if not python.exists() or not marker.exists() or json.loads(marker.read_text(encoding='utf-8')) != expected:
            raise RuntimeError(f'Incomplete or mismatched environment. Move it aside before retrying: {environment}')
        smoke = root / 'app/src/cli/modelscope-science-smoke.py'
        run([python, '-X', 'utf8', '-I', smoke, '--imports-only'])
        status = subprocess.call([python, '-X', 'utf8', '-I', smoke, '--check-atlas'])
        if status:
            raise SystemExit(status)
        print('SeekBrain: Reusing verified scientific environment: ' + str(environment), flush=True)
        return
    if archive is None:
        raise SystemExit(3)
    if digest(archive) != spec['sha256']:
        raise RuntimeError('Scientific environment archive SHA-256 mismatch')
    environment.parent.mkdir(parents=True, exist_ok=True)
    lock = environment.with_name(environment.name + '.lock')
    # Exclusive file creation also protects direct helper invocations outside the installer.
    lock_handle = lock.open('x')
    try:
        with tempfile.TemporaryDirectory(prefix='.science-', dir=environment.parent) as temporary:
            unpacked = Path(temporary)
            with zipfile.ZipFile(archive) as z:
                for item in z.infolist():
                    name = Path(item.filename)
                    if name.is_absolute() or '..' in name.parts or '\\' in item.filename:
                        raise RuntimeError('Unsafe scientific archive entry')
                z.extractall(unpacked)
            manifest = json.loads((unpacked / 'manifest.json').read_text(encoding='utf-8'))
            if manifest['id'] != identity or manifest['target'] != bundle['target']:
                raise RuntimeError('Scientific environment metadata does not match this platform')
            for entry in manifest['files']:
                path = unpacked / entry['path']
                if not path.is_relative_to(unpacked) or digest(path) != entry['sha256']:
                    raise RuntimeError('Scientific dependency checksum mismatch')
            if environment.exists():
                if not python.exists() or not marker.exists() or json.loads(marker.read_text(encoding='utf-8')) != expected:
                    raise RuntimeError(f'Cannot replace existing environment: {environment}')
                run([python, '-X', 'utf8', '-I', root / 'app/src/cli/modelscope-science-smoke.py',
                     '--atlas-source', unpacked / 'atlas'])
                return
            try:
                print('SeekBrain: Creating private scientific Python environment...', flush=True)
                run([sys.executable, '-X', 'utf8', '-I', '-m', 'venv', environment])
                print('SeekBrain: Installing scientific packages offline (no PyPI downloads)...', flush=True)
                run([python, '-X', 'utf8', '-I', '-m', 'pip', '--isolated', 'install', '--no-compile', '--no-index',
                     '--find-links', unpacked / 'wheels', '--require-hashes', '--disable-pip-version-check',
                     '-r', unpacked / 'requirements.lock.txt'])
                run([python, '-X', 'utf8', '-I', '-m', 'pip', '--isolated', 'check'])
                site = Path(subprocess.check_output([str(python), '-X', 'utf8', '-I', '-c',
                    'import sysconfig; print(sysconfig.get_path("purelib"))'], text=True).strip())
                shutil.copytree(root / 'app/src/cli/science-helpers/seekbrain_jld2', site / 'seekbrain_jld2')
                run([python, '-X', 'utf8', '-I', root / 'app/src/cli/modelscope-science-smoke.py'])
                run([python, '-X', 'utf8', '-I', root / 'app/src/cli/modelscope-science-smoke.py',
                     '--atlas-source', unpacked / 'atlas'])
                marker.write_text(json.dumps(expected) + '\n', encoding='utf-8')
            except BaseException:
                shutil.rmtree(environment, ignore_errors=True)
                raise
            print('SeekBrain: Scientific Python ready: ' + str(python), flush=True)
    finally:
        lock_handle.close()
        lock.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--prefix', type=Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--archive', type=Path)
    mode.add_argument('--check', action='store_true')
    options = parser.parse_args()
    prepare(options.root.resolve(), options.prefix.resolve(), None if options.check else options.archive.resolve())

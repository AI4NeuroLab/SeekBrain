#!/usr/bin/env bash
# GitHub Release bootstrap. Parse the whole function before reading piped input.
set -euo pipefail
install_seekbrain_release() {
  say() { printf 'SeekBrain: %s\n' "$*"; }
  die() { printf 'SeekBrain: %s\n' "$*" >&2; exit 1; }
  quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
  usage() {
    cat <<'EOF'
SeekBrain GitHub Release installer (Linux glibc / macOS, x64 / arm64)
Installs private Node 24, Python, fd, rg and SeekBrain; no npm, Python or sudo needed.
  --version <version>   Pin a release, e.g. 0.1.6 (default: latest stable)
  --prefix <directory>  Private app/runtime directory
  --bin-dir <directory> Command directory (default: ~/.local/bin)
  --cache <directory>   Archive cache
  --bundle <archive>    Install an already downloaded bundle (requires --version)
  --checksums <file>    SHA256SUMS for the local bundle
  --no-modify-path      Do not update shell startup files
  -h, --help            Show help

SEEKBRAIN_RELEASE_BASE_URL defaults to https://github.com/AI4NeuroLab/SeekBrain/releases
SEEKBRAIN_INSTALL_PREFIX and SEEKBRAIN_INSTALL_CACHE override default directories.
Science dependencies are verified and installed automatically.
EOF
  }
  version= bundle= checksums= modify_path=1
  prefix=${SEEKBRAIN_INSTALL_PREFIX:-${XDG_DATA_HOME:-$HOME/.local/share}/seekbrain/install}
  bin_dir=$HOME/.local/bin
  cache=${SEEKBRAIN_INSTALL_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/seekbrain/install}
  channel=github
  channel=${SEEKBRAIN_UPDATE_CHANNEL:-$channel}
  base=https://github.com/AI4NeuroLab/SeekBrain/releases
  if [ "$channel" = modelscope ]; then base=https://www.modelscope.cn/datasets/SeekBrain/seekbrain-releases/resolve/master; fi
  base=${SEEKBRAIN_RELEASE_BASE_URL:-$base}
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --version|--prefix|--bin-dir|--cache|--bundle|--checksums)
        [ "$#" -ge 2 ] && [ -n "$2" ] && [[ "$2" != --* ]] || die "Missing value for $1"
        case "$1" in
          --version) version=$2 ;; --prefix) prefix=$2 ;; --bin-dir) bin_dir=$2 ;;
          --cache) cache=$2 ;; --bundle) bundle=$2 ;; --checksums) checksums=$2 ;;
        esac
        shift 2 ;;
      --no-modify-path) modify_path=0; shift ;;
      -h|--help) usage; return ;;
      *) die "Unknown option: $1 (see --help)" ;;
    esac
  done
  case "$(uname -s)" in Linux) system=linux ;; Darwin) system=macos ;; *) die 'Use install.ps1 on native Windows.' ;; esac
  case "$(uname -m)" in x86_64|amd64) cpu=x64 ;; aarch64|arm64) cpu=arm64 ;; *) die 'Supported architectures: x64 and arm64.' ;; esac
  target=$system-$cpu
  internal_target=$target
  [ "$system" != macos ] || internal_target=darwin-$cpu
  for cmd in tar mktemp awk sed grep chmod mkdir mv rm rmdir ln cp tr readlink; do command -v "$cmd" >/dev/null || die "Required command missing: $cmd"; done
  if command -v sha256sum >/dev/null; then checksum() { sha256sum "$1" | awk '{print $1}'; }
  elif command -v shasum >/dev/null; then checksum() { shasum -a 256 "$1" | awk '{print $1}'; }
  else die 'SHA-256 verification requires sha256sum or shasum.'; fi
  [ -z "$bundle" ] || [ -n "$version" ] || die '--bundle requires --version and --checksums.'
  [ -z "$bundle" ] || [ -n "$checksums" ] || die '--bundle requires --checksums.'
  if [ -n "$version" ]; then
    [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?$ ]] || die 'Invalid release version.'
  fi
  case "$prefix" in /*) ;; *) prefix=$PWD/$prefix ;; esac
  case "$bin_dir" in /*) ;; *) bin_dir=$PWD/$bin_dir ;; esac
  case "$cache" in /*) ;; *) cache=$PWD/$cache ;; esac
  mkdir -p "$prefix" "$bin_dir" "$cache"
  prefix=$(cd "$prefix" && pwd -P); bin_dir=$(cd "$bin_dir" && pwd -P); cache=$(cd "$cache" && pwd -P)
  for command in seekbrain seekbrain-pdf; do
    dest=$bin_dir/$command
    if [ -e "$dest" ] || [ -L "$dest" ]; then grep -q '^# SeekBrain managed launcher$' "$dest" 2>/dev/null || die "Command already exists: $dest"; fi
  done
  if [ -e "$prefix/current" ] || [ -L "$prefix/current" ]; then
    [ -L "$prefix/current" ] || die 'Existing current path is not a managed installation symlink.'
    case "$(readlink "$prefix/current")" in "$prefix"/releases/*) ;; *) die 'Existing current symlink is not owned by this installation.' ;; esac
  fi
  mkdir -p "$prefix/releases"
  mkdir "$prefix/.install-lock" 2>/dev/null || die 'Another installation is active (or left a stale .install-lock).'
  transaction= stage= created_env= committed=0 created_commands=
  cleanup() {
    if [ "$committed" = 0 ]; then
      [ -z "$stage" ] || rm -rf "$stage"
      [ -z "$created_env" ] || rm -rf "$created_env"
      for command in $created_commands; do rm -f "$bin_dir/$command"; done
    fi
    [ -z "$transaction" ] || rm -rf "$transaction"
    rm -f "$prefix/.current-$$"
    rmdir "$prefix/.install-lock" 2>/dev/null || true
  }
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  transaction=$(mktemp -d "$cache/.transaction-XXXXXXXX")
  ventura=0
  if [ "$target" = macos-x64 ] && [[ "$(sw_vers -productVersion)" = 13.* ]]; then ventura=1; fi
  fetch() {
    command -v curl >/dev/null || die 'Downloading requires curl.'
    local options=(--connect-timeout 15)
    if [ "$ventura" = 1 ]; then options=(--http1.1 --connect-timeout 60); fi
    local meter=--silent
    if [ "${3:-}" = progress ] && [ -t 2 ]; then meter=--progress-bar; fi
    curl --fail --location "$meter" --show-error --retry 2 "${options[@]}" --max-time 600 "$1" -o "$2" || die "Download failed: $1"
  }
  if [ -z "$version" ]; then
    fetch "${base%/}/latest/download/version.txt" "$transaction/version.txt"
    version=$(tr -d '\r\n' < "$transaction/version.txt")
    [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?$ ]] || die 'Release metadata contains an invalid version.'
  fi
  if [ "${SEEKBRAIN_UPDATE_CURRENT:-}" = "$version" ]; then
    say "SeekBrain $version is already installed."
    return 0
  fi
  # An out-of-date mirror must never roll a newer client back implicitly.
  if [ -n "${SEEKBRAIN_UPDATE_CURRENT:-}" ]; then
    [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'Expected a stable version for update.'
    if ! awk -v current="$SEEKBRAIN_UPDATE_CURRENT" -v next_version="$version" 'BEGIN {
      split(current, a, "[.]"); split(next_version, b, "[.]")
      for (i=1; i<=3; i++) if (a[i]+0 != b[i]+0) exit (b[i]+0 > a[i]+0 ? 0 : 1)
      exit 1
    }'; then
      say "Keeping SeekBrain $SEEKBRAIN_UPDATE_CURRENT. Use update --version to select an older release."
      return 0
    fi
  fi
  asset=seekbrain-$version-$target.tar.gz
  if [ -z "$checksums" ]; then
    checksums=$transaction/SHA256SUMS
    fetch "${base%/}/download/v$version/SHA256SUMS" "$checksums"
  fi
  [ -f "$checksums" ] || die 'Checksum file not found.'
  expected=$(awk -v asset="$asset" 'NF == 2 && $2 == asset && length($1) == 64 && $1 ~ /^[0-9a-f]+$/ { print $1 }' "$checksums")
  [ "${#expected}" -eq 64 ] || die "Missing or ambiguous SHA-256 for $asset"
  if [ -z "$bundle" ]; then
    bundle=$cache/$asset
    if [ ! -f "$bundle" ] || [ "$(checksum "$bundle")" != "$expected" ]; then
      say "Downloading $asset"
      fetch "${base%/}/download/v$version/$asset" "$transaction/$asset" progress
      [ "$(checksum "$transaction/$asset")" = "$expected" ] || die 'SHA-256 mismatch; the current installation was preserved.'
      mv "$transaction/$asset" "$bundle"
    fi
  fi
  [ -f "$bundle" ] || die "Bundle not found: $bundle"
  [ "$(checksum "$bundle")" = "$expected" ] || die 'SHA-256 mismatch; remove the cached archive and retry.'
  stage=$(mktemp -d "$prefix/releases/$version-XXXXXXXX")
  say "Preparing SeekBrain $version ($target)"
  tar -xzf "$bundle" -C "$stage"
  node=$stage/runtime/node/bin/node
  [ -x "$node" ] || die 'Bundle is missing its private Node runtime.'
  "$node" "$stage/verify-release.mjs" --target "$internal_target" --version "$version" || die 'Bundle validation failed; Linux requires supported glibc (not Alpine/musl).'
  python_version=$("$node" -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).python.version' "$stage/bundle.json")
  [[ "$python_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'Invalid Python version in bundle.'
  if "$node" -e 'process.exit(require(process.argv[1]).science ? 0 : 1)' "$stage/bundle.json"; then
    science="$stage/app/src/cli/modelscope-science.mjs"
    if [ "$ventura" = 1 ] && [ "$version" = 0.1.6 ]; then
      # The published Intel pack pins macOS 14 wheels. Adapt only temporary
      # copies of its helpers. The verified bundle and archive stay intact.
      export SEEKBRAIN_UPDATE_CHANNEL="$channel"
      cat > "$transaction/science.py" <<'PY'
def add_ventura_wheels(unpacked):
    origins = ['https://files.pythonhosted.org']
    if os.environ['SEEKBRAIN_UPDATE_CHANNEL'] == 'modelscope':
        origins.insert(0, 'https://mirrors.cloud.tencent.com/pypi')
    pins = [
        ('44/37/e669fe6cbb2b96c62f6bbedc6a81c0f3b7362f6a59230b23caa673a85721',
         'numpy-2.3.5-cp312-cp312-macosx_10_13_x86_64.whl',
         '74ae7b798248fe62021dbf3c914245ad45d1a6b0cb4a29ecb4b31d0bfbc4cc3e'),
        ('18/f7/240c110c08693826b4513a52f5717d62ec7c7af72f2920821247c03b17b3',
         'scipy-1.18.1-cp312-cp312-macosx_10_15_x86_64.whl',
         '457fd7a2a8edeb044ab6ffbc0aa03ff6cd18491356e5e0c834d76ce621b916d1'),
    ]
    lock = unpacked / 'requirements.lock.txt'
    lines = lock.read_text().splitlines()
    for path, filename, sha in pins:
        name, version, _ = filename.split('-', 2)
        key = f'{name}=={version} '
        matches = [i for i, line in enumerate(lines) if line.startswith(key)]
        if len(matches) != 1:
            raise RuntimeError(f'Unexpected dependency lock for {name}')
        wheel = unpacked / 'wheels' / filename
        for origin in origins:
            print(f'SeekBrain: Downloading {filename} from {origin}', flush=True)
            result = subprocess.run(['curl', '--disable', '--http1.1', '--fail', '--location',
                                     '--show-error', '--retry', '2', '--connect-timeout', '60',
                                     '--max-time', '600', '--output', str(wheel),
                                     f'{origin}/packages/{path}/{filename}'])
            if result.returncode == 0 and digest(wheel) == sha:
                break
        else:
            raise RuntimeError(f'Download or SHA-256 check failed for {filename}')
        lines[matches[0]] += f' --hash=sha256:{sha}'
    lock.write_text('\n'.join(lines) + '\n')

PY
      # Run after archive verification and only when creating an environment.
      sed '/^                run(\[sys.executable, .*venv.*environment\])/i\
                add_ventura_wheels(unpacked)
' "$stage/app/src/cli/modelscope-science.py" >> "$transaction/science.py"
      sed -e "s|join(root, 'app/src/cli/modelscope-science.py')|fileURLToPath(new URL('./science.py', import.meta.url))|" \
          -e "s/'--connect-timeout', '15'/'--http1.1', '--connect-timeout', '60'/" \
          "$science" > "$transaction/science.mjs"
      grep -q '^                add_ventura_wheels(unpacked)' "$transaction/science.py" &&
        grep -q "new URL('./science.py'" "$transaction/science.mjs" || die 'Unexpected scientific installation helper.'
      science="$transaction/science.mjs"
    fi
    "$node" "$science" "$stage" "$prefix" "$cache" "${base%/}" || die 'Science setup failed. Previous installation retained.'
  elif [[ "$version" == *-modelscope.* ]]; then
    "$node" "$stage/app/src/cli/modelscope-science.mjs" "$stage" "$prefix" "$cache"
  elif [ "$version" = 0.1.4 ]; then
    environment=$prefix/environments/python-$python_version
    if [ ! -e "$environment" ]; then
      mkdir -p "$prefix/environments"
      created_env=$environment
      "$stage/runtime/python/bin/python3" -I -m venv "$environment"
    fi
    "$environment/bin/python" -I -c 'import ssl,sqlite3; print("Private Python is ready")'
  else
    die 'Missing scientific environment metadata.'
  fi
  "$node" -e 'const [file,channel,binDir,cache]=process.argv.slice(1);require("node:fs").writeFileSync(file,JSON.stringify({channel,binDir,cache}))' "$stage/install.json" "$channel" "$bin_dir" "$cache"
  for command in seekbrain seekbrain-pdf; do
    pdf_arg=
    [ "$command" != seekbrain-pdf ] || pdf_arg='--pdf-command '
    launcher=$transaction/$command
    {
      printf '#!/bin/sh\n# SeekBrain managed launcher\n'
      printf 'root=%s\nexport SEEKBRAIN_INSTALL_PREFIX="$root"\n' "$(quote "$prefix")"
      printf 'if [ -x "$root/current/runtime/node/bin/node" ]; then\n'
      printf '  exec "$root/current/runtime/node/bin/node" "$root/current/launch.mjs" %s"$@"\n' "$pdf_arg"
      printf 'fi\n'
      script=seekbrain.mjs; [ "$command" != seekbrain-pdf ] || script=seekbrain-pdf.mjs
      printf 'exec "$root/current/runtime/bin/node" "$root/current/npm/lib/node_modules/seekbrain/bin/%s" "$@"\n' "$script"
    } > "$launcher"
    chmod 755 "$launcher"
    [ -e "$bin_dir/$command" ] || created_commands="$created_commands $command"
    cp "$launcher" "$bin_dir/.$command-install-$$"
    "$node" -e 'require("node:fs").renameSync(process.argv[1],process.argv[2])' "$bin_dir/.$command-install-$$" "$bin_dir/$command"
  done
  "$node" -e 'const fs=require("node:fs");const [root,target]=process.argv.slice(1);const tmp=root+"/.current-"+process.ppid;fs.symlinkSync(target,tmp);fs.renameSync(tmp,root+"/current")' "$prefix" "$stage"
  committed=1
  if [ "$modify_path" = 1 ]; then
    path_line="export PATH=$(quote "$bin_dir"):\$PATH # SeekBrain command"
    for rc in "$HOME/.profile" "$HOME/.bashrc" "$HOME/.zshrc"; do
      if ! grep -Fqx "$path_line" "$rc" 2>/dev/null; then
        if ! printf '\n%s\n' "$path_line" >> "$rc"; then say "Add $bin_dir to your PATH manually."; fi
      fi
    done
  fi
  say "Installed: $bin_dir/seekbrain"
  say "Next: $(quote "$bin_dir/seekbrain") setup"
  say 'Open a new terminal to use seekbrain from PATH. Existing model configuration is retained.'
}
install_seekbrain_release "$@"

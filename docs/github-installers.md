# Installing and updating SeekBrain

Use the [one-command installer](../README.md#-install) or [ModelScope](https://www.modelscope.cn/datasets/SeekBrain/seekbrain-releases). The supported platforms are Linux with glibc and macOS on x64 and arm64, plus Windows x64. Start a new terminal and run `seekbrain doctor` to check the installation.

The first installation downloads the application and a separate archive of pinned Python wheels and atlas resources. The installer checks SHA-256 hashes before extraction, installs the wheels offline into a private virtual environment and runs scientific import and data checks. Windows also downloads PortableGit.

| Item | Linux and macOS | Windows |
| --- | --- | --- |
| Command | `~/.local/bin/seekbrain` | `%LOCALAPPDATA%\SeekBrain\bin\seekbrain.cmd` |
| Installation | `~/.local/share/seekbrain/install` | `%LOCALAPPDATA%\SeekBrain` |
| Archive cache | `~/.cache/seekbrain/install` | `%LOCALAPPDATA%\SeekBrain\cache` |

Set `SEEKBRAIN_INSTALL_PREFIX` and `SEEKBRAIN_INSTALL_CACHE` before installation to override these paths. Unix installations honor XDG data and cache directories. Run `seekbrain doctor` to see the selected Python executable. The CLI and Web server inherit their environment at launch.

1. An explicit `SEEKBRAIN_PYTHON` takes precedence.
2. An active venv or a named Conda environment supplies its own Python and dependencies.
3. With no active environment or Conda base, the managed launcher selects the private Python in `environments/`. To explicitly use base, set `SEEKBRAIN_PYTHON` to its interpreter.

## Reproduce a published version

The GitHub installer gets the application and scientific dependencies from GitHub Releases. It does not require a ModelScope account or access to ModelScope. In mainland China, the [ModelScope installer](https://www.modelscope.cn/datasets/SeekBrain/seekbrain-releases) provides the same archives and checksums.

For a reproducible installation, pin both the installer and the application to the version used in the study. For example, after v0.1.6 is published, run the following command on Linux or macOS.

```bash
curl -fsSL https://github.com/AI4NeuroLab/SeekBrain/releases/download/v0.1.6/install.sh | bash -s -- --version 0.1.6
```

On Windows x64, run this command in PowerShell.

```powershell
& ([scriptblock]::Create((irm https://github.com/AI4NeuroLab/SeekBrain/releases/download/v0.1.6/install.ps1))) -Version 0.1.6
```

Open a new terminal and run `seekbrain --version` and `seekbrain doctor`. To use the included Python packages, deactivate any virtual environment or named Conda environment and unset `SEEKBRAIN_PYTHON`. Conda base can stay active.

## Upgrades and rollback

Run `seekbrain update` to use the current channel or rerun either installer to switch channels. Older managed installations need the installer once. Keep the same installation prefix. The installer leaves user configuration, keys, sessions and custom recipes in place. It prepares and validates a new directory before switching the active version. Restart running clients to load the new code.

To reinstall an earlier stable version from your channel, use `seekbrain update --version 0.1.6`, substituting an available version. For legacy GitHub 0.1.4 use the GitHub channel. Older versions lack the update command. To return to the newest version rerun the one-command installer. Do not manually delete old release directories because a reused environment may reference their Python runtime. The download cache can be cleared after installation.

The installer refuses to replace an unmanaged executable, including a development launcher or an npm command. Use a separate command directory or move the previous launcher first.

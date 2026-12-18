# Windows x64

Open 64-bit PowerShell 5.1 or later.

```powershell
irm https://github.com/AI4NeuroLab/SeekBrain/releases/latest/download/install.ps1 | iex
```

You do not need administrator rights.

Reopen the terminal. Run `seekbrain doctor`, then `seekbrain setup`. Start the CLI with `seekbrain` or open the browser with `seekbrain web`. If the command is missing, try `& "$env:LOCALAPPDATA\SeekBrain\bin\seekbrain.cmd" doctor`.

See [installation and upgrades](github-installers.md) for interpreter selection and recovery.

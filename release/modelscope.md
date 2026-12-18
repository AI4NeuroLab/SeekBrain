# SeekBrain v{{version}}

[项目源码](https://github.com/AI4NeuroLab/SeekBrain) · [版本说明](https://github.com/AI4NeuroLab/SeekBrain/releases/tag/v{{version}})

适用于 Windows x64、macOS Intel 和 Apple Silicon、Linux x64 和 arm64。安装程序会下载并校验 SeekBrain、内置 Python 和独立的科学计算依赖。Windows 还会下载 Git Bash。

## Linux 和 macOS

```bash
curl -fsSL https://www.modelscope.cn/datasets/SeekBrain/seekbrain-releases/resolve/master/install.sh | bash
```

## Windows PowerShell

```powershell
irm https://www.modelscope.cn/datasets/SeekBrain/seekbrain-releases/resolve/master/install.ps1 | iex
```

重新打开终端，运行 `seekbrain setup` 配置服务地址、密钥和模型。运行 `seekbrain` 或 `seekbrain web` 开始使用。

旧版本用户可重新执行安装命令。从 0.1.6 起可以运行 `seekbrain update`。升级会复用已验证的科学计算环境，保留用户配置。运行 `seekbrain doctor` 查看当前 Python 路径。

默认使用内置环境，激活自定义 Conda 环境或 venv 后使用该环境。Conda 的 base 环境沿用内置 Python。可通过 `SEEKBRAIN_PYTHON` 指定解释器。

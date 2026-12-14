# oh-my-rex

个人使用的 Rex 工作流、Lua 脚本和 Python 工具。每个工作流都有独立的说明、示例和测试，可以单独复制使用。

## 工作流

| 名称 | 用途 |
| --- | --- |
| [Rex Council](workflows/rex-council/) | 在 Rex 分屏中同时询问多个本机 Agent，支持原生 TUI、草稿广播、汇总、暂停与继续。 |
| [Code Review](workflows/code-review/) | 多仓库批量审查 PR，Claude Code、OMP、Codex 并行初审，Codex 独立复核。默认并发 5 个 PR。 |

## Bun 版验收

[Council Next 使用与安装](workflows/rex-council/NEXT.md) 使用 TypeScript、Bun 和 pi-tui。运行同目录的 `install-next.sh`，在可信项目中执行 `council-next draft .`。独立安装，不覆盖原 `council`。

## Rex Council 快速开始（Python 版）

适用于 macOS。安装 Rex、Python 3.11+ 和需要使用的 Agent CLI 后，在可信目录中运行以下命令。Council 默认启用各 CLI 提供的自动批准权限，多个 Agent 可能同时修改文件。

```sh
git clone https://github.com/coderPerseus/oh-my-rex.git
cd oh-my-rex
./workflows/rex-council/install.sh
export PATH="$HOME/.local/bin:$PATH"
council config
```

进入目标项目后运行 `council draft .`，在各个面板里检查草稿，再用 `/go` 统一提交。详见[使用说明与实现原理](workflows/rex-council/README.md)。

## Code Review 快速开始

在已安装 Rex 的环境中运行以下命令，按示例修改本地仓库路径和分支名。

```sh
git clone https://github.com/coderPerseus/oh-my-rex.git
cd oh-my-rex
cp workflows/code-review/targets.example.json targets.json
```

配置好 [审查角色和目标](workflows/code-review/README.md) 后，运行以下命令生成报告。

```sh
rex do workflows/code-review/code-review.lua --args @targets.json --json > review.json
```

本地目标文件和报告已加入 Git 忽略列表。审查会把代码和需求交给所配置的 AI 工具，请按项目授权选择服务。

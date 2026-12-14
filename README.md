# oh-my-rex

个人使用的 Rex Lua 脚本、工作流和配置示例。每个工作流都有独立的说明、示例和测试，可以单独复制使用。

## 工作流

| 名称 | 用途 |
| --- | --- |
| [Code Review](workflows/code-review/) | 多仓库批量审查 PR，Claude Code、OMP、Codex 并行初审，Codex 独立复核。默认并发 5 个 PR。 |

## 快速开始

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

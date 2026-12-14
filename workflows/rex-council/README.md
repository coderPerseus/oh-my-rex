# Rex Council

在 Rex 的底部输入一次问题，上方的 Agent 分屏各自回答。用 `draft` 检查每个输入框，用 `tui` 直接提交，或用 `direct` 收集结果并生成 Markdown 记录。

> [!WARNING]
> 只在可信项目中运行。所有模式都启用各 CLI 提供的自动批准和完整工具权限。多个 Agent 共享同一个工作目录，可能并发写入同一文件。修改代码建议只发给一个 Agent，其他 Agent 用来审查。

## Bun 版验收

[Council Next 使用与安装](NEXT.md) 使用 TypeScript、Bun 和 pi-tui。运行同目录的 `install-next.sh`，在可信项目中执行 `council-next draft .`。独立安装，不覆盖原 `council`。

## 安装与首次使用（Python 版）

需要 macOS、安装在 `/Applications/Rex.app` 的 Rex、Python 3.11+ 和至少一个已登录的 Agent CLI。安装脚本会创建独立虚拟环境并更新本机的 `council` 命令。Magpie 可选。

在仓库根目录运行以下命令。用方向键移动、空格多选、Tab 切换按钮，选择本机已登录的 Agent。

```sh
./workflows/rex-council/install.sh
export PATH="$HOME/.local/bin:$PATH"
council list
council config
```

切换到需要分析的项目后运行 `council draft .`，输入问题后在各面板核对草稿，输入 `/go` 提交。输入 `/` 可查看当前可用命令。

## 启动命令

| 命令 | 行为 |
|---|---|
| `council config` | 多选默认 Agent，再选默认模式。方向键移动，空格勾选，Tab 切换按钮，回车确认 |
| `council pick .` | 仅为本次选择 Agent 和模式，使用当前目录 |
| `council list` | 查看可用 Agent、默认选择与 Magpie 标记 |
| `council .` | 使用保存的默认组合在当前项目新建 |
| `council tui .` | 启动原生 TUI，输入后自动提交。也可用 `council tun .` |
| `council draft .` | 启动原生 TUI，只填入草稿。等价于 `council tui . --draft` |
| `council direct .` | 使用汇总问答模式 |
| `council tui . --agents codex,pi` | 这次只启动 Codex 和 Pi |
| `council --agents claude,codex,pi --draft --save` | 保存组合和模式，不启动 |
| `council tui . --model pi=magpie/auto/gpt-6.2-astra` | 仅覆盖本次 Pi 模型，模型 ID 需在本机可用 |
| `council` | 复用与默认配置匹配的最近会话，否则在默认目录创建 |

在 Rex 内运行 TUI 命令时，直接打开同一会话的新标签。加 `--new` 可强制独立会话。从其他终端启动时，在 Rex 按 ⌘K 选择命令返回的会话。可把点替换成项目路径。明确指定 TUI 模式但省略路径时使用当前目录。默认目录为 ~/.local/share/rex-council/workspace。

## 一键暂停和继续

焦点放在底部提问框。按 **Ctrl+G** 在暂停和继续之间切换，已经打出的草稿会保留。也可按 F6 暂停、F7 继续。Mac 如果把功能键用于系统操作，按住 Fn 再按对应键。

- 在行首输入 `/` 查看本模式的命令和中文说明，用 ↑↓ 选择，Tab 补全，回车执行。继续输入可筛选，例如 `/pa`。正文中和完整路径里的斜杠不触发菜单。
- `/pause` 和 `/stop` 暂停本标签所有 Agent。原生模式下即使使用了 /to，暂停仍作用于本页全部面板。底栏显示暂停的 Agent，暂停期间不广播。
- `/resume` 和 `/continue` 只恢复由本控制台暂停的进程组，不重新提问。汇总模式下，仅在任务执行中可暂停，`/cancel` 或 Ctrl+C 会取消本轮，不能继续。
- 暂停作用于本机 Agent 的进程组，独立进程组中的工具和已经发出的云端请求仍可能继续、计费或超时。暂停不会撤回已经发生的操作。结束工作前请先恢复。

## 原生 TUI

上方是常驻的原生交互式 Agent，可以直接编辑、切换模型和继续对话。底部仅负责广播。已填入表示面板已接收粘贴并发生画面变化，已按回车表示已发送按键。请在上方检查实际提交和执行结果。

| 在底部输入 | 行为 |
|---|---|
| `/draft` 或 `/send` | 之后的问题只填入，或填入后回车 |
| `/draft 请检查测试覆盖` | 仅这次填入，不回车 |
| `/send @codex 检查当前变更` | 仅这次向 Codex 直接提交 |
| `/to` 或 `/to claude,pi` | 多选或指定接收者，持续生效 |
| `/all` | 恢复全选 |
| `@codex,pi 问题` | 仅本次指定接收者 |
| `/go` | 对当前选中的待提交面板发送回车，提交的是框内现有内容 |
| `/done` | 手动处理后清除底部的草稿标记，不改变上方输入框 |
| `/help` | 查看快捷操作和当前目录 |

草稿会插入原生光标处。手动提交、修改或删除后，Council 无法同步实际草稿状态，请用 /done 清除标记。重复粘贴可能追加内容。请先完成登录或首次使用提示，保持面板处于正常输入状态。TUI 传递原文及路径，文件读取和图片支持由各原生客户端处理。需要统一解析附件或汇总时使用汇总问答模式。

## 汇总问答

直接输入问题广播，或用 `@pi 问题` 单问。每轮独立调用 CLI，附带该 Agent 最近 6 轮、最多 24000 字符的对话历史。已取消原来的 5 分钟超时，Ctrl+C 可取消本轮。输入 `/tui` 或 `/draft` 可在同一目录新建同组合的原生标签，对话历史不跨模式迁移。

- `/sum` 将上一轮的成功回答交给 Codex 汇总。没有 Codex 时使用列表第一位。可用 `/sum claude` 指定。
- `/retry` 重试失败项。若任务已部分执行，重试可能再次修改文件。
- `/new` 清空上下文，`/open` 打开本地明文记录。记录保存在 ~/.local/share/rex-council/runs/。
- 可粘贴截图、文件或目录，例如 `对比 ./README.md 和 "./docs/接口 说明.md"`。多个路径留空格。会直接发送，附件清单仅供查看。输入 `/text 问题` 跳过自动附件解析。
- 内置解析覆盖 UTF-8 文本、代码、PDF 前 30 页文字、DOCX、PPTX 和 XLSX 可见工作表的前 200 行 × 50 列缓存值。PDF 需要 Homebrew pdftotext。目录文本快照最多 40 个文件、8 万字符，每个文件最多 24000 字符。图片最多 8 张，每张 5 MiB。Claude、Codex、Pi 支持直接传图，其他 CLI 依赖自身工具和模型能力。
- 快照过滤隐藏文件、Git 忽略项和疑似凭证。原始路径也会发给模型，快照限制不约束模型自行读取。避免发送不希望共享的内容。

## 配置与权限

配置保存在 ~/.config/rex-council/config.json。可设置 agents 数组、mode（direct、draft、send）和 models 映射。未指定模型沿用各 CLI 配置。用 `--model pi=` 清除覆盖，搭配 `--save` 可持久保存。Magpie 标记来自本机 applied.json，表示检测到接管记录，不代表账号、路由或余额一定可用。使用现有本机登录和计费，不复制密钥。需要本地网关时会尝试启动已安装的 Magpie。

Claude Code 以 bypass permissions 运行，Codex 跳过审批、沙箱和 hook 信任检查，Pi 信任项目，OMP 自动审批，Gemini 与 Kimi 使用 YOLO，OpenCode 使用 auto 且仍遵循显式拒绝。系统权限、账号登录、组织政策和各 CLI 自身限制仍然生效。无需修改全局 CLI 权限配置。旧版已运行的标签保持原行为。

## 实现原理

```mermaid
flowchart TD
  Start["council 命令"] --> Config["读取 Agent 组合和模式"]
  Config --> Rex["Rex CLI 创建会话、标签和分屏"]
  Rex --> Console["底部输入框 · prompt_toolkit"]
  Console --> Native["TUI / draft"]
  Console --> Direct["direct"]
  Native --> Paste["校验面板与进程，向各面板粘贴"]
  Paste --> Draft["保留草稿"]
  Paste --> Enter["发送回车"]
  Direct --> Jobs["并行启动各 CLI，收集最终输出"]
  Jobs --> Records["逐轮 Markdown 与分屏状态"]
  Records --> Summary["按需执行 /sum"]
```

| 源码 | 关键职责 |
|---|---|
| [council.py](council.py) | 启动入口，调用 Rex CLI 布局，记录 session 和 block ID。汇总模式用 asyncio 调度子进程，后台线程等待输出，避免暂停子进程时阻塞输入。 |
| [council_agents.py](council_agents.py) | 发现本机 CLI，读取选择与模型覆盖，为各 Agent 构造参数。Magpie 标记来自本机接管记录。 |
| [council_tui.py](council_tui.py) | 核对面板的子进程、前台 PID 和粘贴模式，通过 Rex 发送带边界的粘贴文本，提交时再发回车。 |
| [council_files.py](council_files.py) | 为汇总问答解析本地路径，准备文本快照和图片数据。 |
| [council_controls.py](council_controls.py) | 根据输入状态提供命令补全，验证进程组归属后发送 SIGSTOP 或 SIGCONT，记录本控制台暂停的进程。 |

安装时脚本会复制运行模块。拉取仓库更新后重新运行安装脚本并新开 Council，已启动的控制台会继续使用旧代码。

## 测试

在仓库根目录安装后可执行离线测试。测试覆盖 CLI 参数、配置、广播、进程控制、命令补全和附件读取，无需向模型提问。

```sh
~/.local/share/rex-council/venv/bin/python -B -m unittest discover -s workflows/rex-council
```

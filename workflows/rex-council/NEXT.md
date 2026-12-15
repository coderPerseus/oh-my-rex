# MultiAG

在可信项目中运行 `multiag draft .`，先核对上方各 Agent 的输入框，再在底栏用 `/go` 提交。项目路径的点代表执行命令时所在的文件夹。所有 Agent 共用目录，启用各 CLI 支持的最高自动批准权限，可能同时修改文件。账号、组织策略和系统权限仍然有效。

## 安装或换电脑

适用于 macOS。先安装 Rex 和要用的 Agent CLI，分别完成登录。自带的 pi-tui 是底栏组件，使用其他 Agent 时无需安装 Pi CLI。MultiAG 本身无需 Python、Node、Magpie 或后台服务。各 CLI 自己需要的解释器、路由、登录和额度仍由各工具管理，MultiAG 不会自动打开网关。

- Apple 芯片的预编译包解压后，进入包含安装脚本的目录，执行 `./install-next.sh --binary ./multiag`。这是本机构建的验收包，没有 Apple 公证。其他设备遇到系统限制时可选择源码构建。
- 源码包解压后进入 rex-council 目录，使用 Bun 1.4.4 执行 `./install-next.sh`。脚本按 bun.lock 安装依赖并编译单个可执行文件。
- 确保 `~/.local/bin` 在 PATH 里。可在 zsh 中执行 `export PATH="$HOME/.local/bin:$PATH"`。执行 `multiag doctor` 检查工具，再用 `multiag config` 选择默认组合。方向键移动，空格多选，回车进入模式选择，Esc 取消。

换电脑只需迁移需要的配置项。若设置过绝对路径，请在新机重选。命令 `council-next` 仍可作为 `multiag` 的别名。新版配置不存在时，先读取 `~/.config/rex-council-next/config.json`，再尝试 Python 版配置。保存写入 `~/.config/multiag/config.json`。模型覆盖和 CLI 路径属于个人设置，不要把密钥写入配置。旧标签继续运行，原工作区和历史记录保留在 `~/.local/share/rex-council-next/`。

## 启动

| 命令 | 作用 |
| --- | --- |
| `multiag` | 在独立 workspace 使用保存的组合，复用匹配且存活的最近会话 |
| `multiag .` | 在当前目录打开保存的组合 |
| `multiag pick .` | 临时选 Agent 和模式 |
| `multiag draft .` | 填入原生输入框，不回车 |
| `multiag tui .` | 填入并提交，别名 tun、send |
| `multiag direct .` | 并行问答、收集回答和记录 Markdown |
| `multiag list` | 只定位本机程序，列出默认选择和同名入口 |
| `multiag doctor` | 并行探测版本，登录状态需在原 CLI 确认 |
| `multiag draft . --agents codex,pi --new` | 只启用指定 Agent 并开独立会话 |
| `multiag --agents codex,pi --draft --save` | 只保存组合，不启动 |
| `multiag --path codex=/opt/homebrew/bin/codex --model pi=模型ID --save` | 指定可执行入口和模型，等号后留空可移除覆盖 |

Rex 内启动原生模式会在当前会话新建标签。外部启动后在 Rex 用 ⌘K 搜索返回的会话名。路径可以用绝对目录替换点。显式指定原生模式且不带路径时使用当前目录。默认独立目录是 `~/.local/share/multiag/workspace`。

## 底栏

输入 `/` 查看当前可用命令，输入 `/pa` 筛选。↑↓ 选择，Tab 补全，Enter 执行，Esc 收起。输入 `@` 选择单次接收者。路径使用 `./`、`~/` 或绝对路径，按 Tab 补全。可多行粘贴或用 Option+Enter 换行。

- **暂停**用 F6 或 `/pause`，**继续**用 F7 或 `/resume`。Ctrl+G 切换。Mac 可能需要 Fn 键。只作用于本页已核验的本机进程组，远端请求或另起进程组的工具可能继续运行并计费。附件解析期间也可暂停。解析可以完成，Agent 会等到继续后才启动，取消则不启动。关闭底栏时会尝试恢复本页暂停的原生进程，强制杀死底栏时无法保证执行清理。
- **原生模式**支持 `/to` 多选、`/to claude,pi`、`/all` 和 `@codex 问题`。用 `/send` 或 `/draft` 切换策略，命令后附问题只改变本次。用 `/raw /model` 将命令传给原生 CLI。已填入后可手改，`/go` 对待提交面板各按一次回车。手动提交后用 `/done` 清除待提交标记。原生界面自行管理附件与历史。回车回执只代表按键已发送。
- **汇总模式**支持 `/sum [名称]`、`/retry`、`/new`、`/open`、`/tui` 和 `/draft`。默认交给 Codex 或首个 Agent 汇总成功项。每路带自己的最近 6 轮、最多 24000 字符。失败项重试沿用上一轮快照，可能重复已经执行的操作。Ctrl+C 或 `/cancel` 取消本轮，无法恢复。没有固定问答超时。
- **附件**支持粘贴 Rex 截图、拖入文件或目录。多个路径用空格分隔，含空格的路径加引号。示例为 `分析 "./资料/产品 介绍.docx" 和 @./src`。Claude、Codex、Pi、OMP 使用各自的图片输入方式，其余请求工具读取路径。识图结果取决于模型。输入 `/text 内容` 跳过自动解析。

汇总模式快照限制为 UTF-8 文本单个 2 MiB、24000 字，合计 40 文件、80000 字。目录只采集文本，跳过生成物、隐藏项、符号链接、Git 忽略和疑似凭证。图片最多 8 张、每张 5 MiB。单份文档上限 10 MiB。PDF 需 pdftotext，只读前 30 页文字。DOCX、PPTX 提取正文。XLSX 只读可见表前 200 行 × 50 列，包含隐藏行列，公式取缓存。解析失败时保留输入并提示，不自动降级发送。快照过滤无法限制全权限模型自行读取文件。

## 常见问题与回滚

- 同名程序按 PATH 顺序选择，终端与 Rex 实际入口不同会中止启动。用 `list` 查看候选，用 `--path` 指定绝对路径。缺失的已选工具请用 `config` 调整。Agent 继承 Rex 启动环境的 PATH 和 umask。MultiAG 单独保护本地记录和临时文件。登录或路由失败请先单独运行相应 CLI。
- 面板未就绪时先完成原生登录或首次信任选择。前台进程、面板或粘贴回显无法确认时不会自动回车。先检查上方内容，避免重发。
- `/open` 打开本地明文记录，位于 `~/.local/share/multiag/runs/`。清空上下文不会删除历史。运行目录包含项目路径和提问内容，请勿公开。
- 验收期间随时可用原 `council`。升级新版后可执行 `./install-next.sh --rollback` 切回上一个已安装的候选版本。版本存于 `~/.local/share/multiag/releases/`。旧标签继续使用启动时的程序。验收通过后再决定是否替换默认命令。

## 源码与自测

入口在 `src/cli.ts`。配置、命令探测与 Agent 调用分别由 `config.ts`、`agents/discovery.ts` 和 `agents/registry.ts` 管理。新增工具时在注册表中指定原生参数、单轮请求构造和结果读取方式。

`commands/registry.ts` 定义菜单、别名、参数和各模式支持的操作。底栏在 `console.ts`，原生和汇总模式分别在 `native.ts`、`direct.ts` 绑定处理函数。`rex/client.ts` 异步调用 Rex，`rex/layout.ts` 管理分屏。暂停与继续由 `controls.ts` 核验进程身份后执行。

`files.ts` 和 `documents.ts` 处理附件，`storage.ts` 管理私有记录。附件、历史、探测与面板等待限制见 [limits.ts](src/limits.ts)。超出历史预算时按整轮移除最旧记录，单轮仍超长时在字段内截断，保证 JSON 完整。

在本目录执行 `bun install --frozen-lockfile`、`bun run check`、`bun run build` 和 `bun run compile`。自动测试用模拟 CLI 和 Rex，不消耗模型额度。macOS 需要 Git 和 zip。运行真实 CLI 前，请确认当前工作目录可信。

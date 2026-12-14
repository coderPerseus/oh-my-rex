# 批量 Code Review

脚本在本地解析 Git 引用，固定 base、head 和 merge-base，再并行启动各个审查角色。每个目标由一个新的 Codex 会话复核，报告按输入顺序输出。

## 运行一个 GitHub PR

需要 Git、Rex 和已登录的审查 CLI。请确保 Rex 服务能在 PATH 中找到所选工具。下面的命令从 oh-my-rex 根目录执行，用 jq 生成配置并读取结果。将前两行改成待审仓库的绝对路径和 PR 编号。示例假设目标分支为 main。

```sh
repo=/absolute/path/to/repo
pr=101
git -C "$repo" fetch origin '+refs/heads/main:refs/remotes/origin/main' \
  "+refs/pull/$pr/head:refs/remotes/origin/pr/$pr" &&
jq --arg repo "$repo" --arg head "refs/remotes/origin/pr/$pr" \
  '.targets = [{repo: $repo, base: "origin/main", head: $head}]' \
  workflows/code-review/targets.example.json > targets.json &&
rex do workflows/code-review/code-review.lua --args @targets.json --json > review.json
```

查看报告和失败角色，最后检查整批是否完成。

```sh
jq -r '.results[] | [.repo, .head, .status, (.report // .error // ""), (.failures[]?)] | join("\n")' review.json
jq -e '.ok' review.json
```

## 批量和模型配置

在 [示例配置](targets.example.json) 的 `targets` 数组中追加目标即可跨仓库审查。每个 `repo` 都要用绝对路径，`base` 和 `head` 可以是本地可解析的分支、标签或提交 SHA。填写 `spec` 可启用需求审查。脚本不会拉取远端分支，也不会向 PR 发布评论。

| 角色 | 默认 CLI | 任务 |
| --- | --- | --- |
| correctness | claude | 检查行为、重试、兼容性与测试缺口 |
| standards | omp | 对照仓库明文规范 |
| spec | codex | 按验收条件检查遗漏与偏差 |
| verification | codex | 复查初审证据、合并重复问题并标注未验证项 |

初审可任选 `claude`、`omp`、`codex`。每个角色都可设置 `model`，例如 `"correctness": {"provider": "claude", "model": "sonnet"}`。省略模型时使用对应 CLI 的默认选择。最终复核固定使用 Codex。

`concurrency` 接受正整数，默认 5。每个 PR 从初审到复核结束占一个名额，空位会立即补入下一个目标。5 个带需求的 PR 最多同时运行 15 个初审进程。初审、复核和整批均无时间上限，单条 Git 命令限制为 30 秒。

Claude Code 和 OMP 读取临时 diff，查阅的工作目录可能与目标提交不同。Codex 按固定 SHA 核对源码。

## 结果

- `complete` 表示审查流程完成，具体问题见 `report`。
- `empty` 表示目标没有引入差异。
- `partial` 表示部分初审失败，复核已完成。
- `failed` 表示目标准备失败、全部初审失败或复核失败。

出现 `partial` 或 `failed` 时，批次 `ok` 为 false。每项的 `reviews` 保存初审意见，`failures` 和 `error` 记录失败信息。

## 测试

需要 Node.js 和 Rex。测试模拟 Git 和审查进程，覆盖并发调度、模型传参、部分失败和配置校验。找不到 Rex 时测试会跳过，可通过 `REX_BINARY` 指定可执行文件路径。

```sh
node --test workflows/code-review/code-review.test.mjs
```

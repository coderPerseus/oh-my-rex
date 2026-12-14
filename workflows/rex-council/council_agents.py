"""Per-launch agent settings. No credentials or changes to CLI profiles."""

from pathlib import Path
import json
import os
import shutil

CONFIG = Path.home() / ".config/rex-council/config.json"
NAMES = {
    "claude": "Claude Code",
    "codex": "Codex",
    "pi": "Pi",
    "omp": "Oh My Pi",
    "gemini": "Gemini",
    "opencode": "OpenCode",
    "kimi": "Kimi Code",
}
MODES = {
    "direct": "汇总问答  ·  并行执行、收集回答、/sum",
    "send": "原生 TUI  ·  填入并提交",
    "draft": "原生 TUI  ·  只填入，手动回车",
}
DEFAULT = {"agents": ["claude", "codex", "pi"], "mode": "direct", "models": {}}


def magpie():
    try:
        return set(
            json.loads((Path.home() / ".config/magpie/applied.json").read_text())
        ) & set(NAMES)
    except (ValueError, OSError, TypeError):
        return set()


def load_config():
    conf = DEFAULT.copy()
    if CONFIG.exists():
        conf.update(json.loads(CONFIG.read_text()))
    return conf


def validate(conf):
    names = conf["agents"]
    if (
        not isinstance(names, list)
        or not names
        or len(names) != len(set(names))
        or not set(names) <= NAMES.keys()
    ):
        raise ValueError("请选择不重复的 Agent  ·  " + ", ".join(NAMES))
    if conf["mode"] not in MODES:
        raise ValueError("模式可选 direct / send / draft")
    if not isinstance(conf["models"], dict) or any(
        k not in NAMES
        or not isinstance(v, str)
        or not v.strip()
        or v.startswith("-")
        or not v.isprintable()
        for k, v in conf["models"].items()
    ):
        raise ValueError("模型请使用 agent=模型名")
    missing = [n for n in names if not shutil.which(n)]
    if missing:
        raise ValueError("未找到可执行文件  " + " ".join(missing))
    return conf


def persist(conf):
    validate(conf)
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG.with_suffix(f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(conf, ensure_ascii=False, indent=2) + "\n")
    tmp.replace(CONFIG)
    print("  已保存到", CONFIG)


def catalog(conf):
    managed = magpie()
    return [
        (
            n,
            f"{NAMES[n]:<14}  {n:<10}  "
            + ("Magpie" if n in managed else "本机配置")
            + "  ·  "
            + conf["models"].get(n, "默认模型"),
        )
        for n in NAMES
        if shutil.which(n)
    ]


def choose(conf):
    from prompt_toolkit.shortcuts import checkboxlist_dialog, radiolist_dialog
    from prompt_toolkit.styles import Style

    style = Style.from_dict(
        {
            "dialog": "bg:#102336",
            "dialog.body": "bg:#f0f7fa #142638",
            "dialog frame.label": "bg:#103449 #9affdd bold",
            "button.focused": "bg:#036958 #ffffff",
            "checkbox-checked": "#007562 bold",
            "radio-checked": "#007562 bold",
        }
    )
    names = checkboxlist_dialog(
        title=" Rex Council  /  1 · 选择 Agent ",
        text="↑↓ 移动，空格多选，Tab 到下一步。沿用本机登录和模型。",
        values=catalog(conf),
        default_values=conf["agents"],
        ok_text="下一步",
        cancel_text="取消",
        style=style,
    ).run()
    if not names:
        raise SystemExit("已取消")
    mode = radiolist_dialog(
        title=" Rex Council  /  2 · 选择模式 ",
        text="所有模式均以完整工具权限运行，可修改同一工作目录。",
        values=list(MODES.items()),
        default=conf["mode"],
        ok_text="确定",
        cancel_text="取消",
        style=style,
    ).run()
    if not mode:
        raise SystemExit("已取消")
    return dict(conf, agents=names, mode=mode)


def command(name, model=None, out=None):
    native = out is None
    flags = {
        "claude": ["--dangerously-skip-permissions"],
        "codex": [
            "--dangerously-bypass-approvals-and-sandbox",
            "--dangerously-bypass-hook-trust",
        ],
        "pi": ["--approve"],
        "omp": ["--auto-approve", "--approval-mode=yolo"],
        "gemini": ["--yolo", "--skip-trust"],
        "opencode": ["--auto"],
        "kimi": ["--yolo"],
    }[name]
    cmd = [name]
    if not native:
        if name == "codex":
            cmd.append("exec")
        if name == "opencode":
            cmd.append("run")
    cmd += flags
    if model:
        cmd += ["--model", model]
    if native:
        return cmd
    return (
        cmd
        + {
            "claude": ["-p", "--output-format", "text", "--no-session-persistence"],
            "codex": ["--ephemeral", "--skip-git-repo-check", "-o", str(out), "-"],
            "pi": ["-p", "--no-session"],
            "omp": ["-p", "--no-session"],
            "gemini": ["-p", "请处理标准输入中的请求。"],
            "kimi": ["-p"],
            "opencode": [],
        }[name]
    )

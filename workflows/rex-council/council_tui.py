"""Route bracketed paste to live, dedicated Rex panes."""

import json
import os
import re
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
import atexit
import signal
from council_controls import NativeControls, prompt
from prompt_toolkit.formatted_text import HTML


def select(text, names):
    items = list(
        dict.fromkeys(s.strip().lstrip("@") for s in re.split("[,， ]+", text) if s)
    )
    if items == ["all"]:
        return list(names)
    if not items or not set(items) <= set(names):
        raise ValueError("可选  " + ", ".join(names))
    return items


def deliver(rex, exe, state, folder, name, text, submit):
    sid = state["session"]
    block = state["panes"][name]
    target = ["-s", sid, "-b", block]

    def read(method):
        return json.loads(rex("block", "call", *target, method, "{}"))

    def check():
        proc = read("process")
        pid = int((folder / (name + ".pid")).read_text())
        if (proc.get("child") or {}).get("pid") != pid or (
            proc.get("foreground") or {}
        ).get("pid") != pid:
            raise ValueError("Agent 未在前台")
        if not any(m["number"] == 2004 and m["set"] for m in read("modes")["modes"]):
            raise ValueError("输入框尚未就绪")
        screen = rex("capture", *target, "--trim")[-1800:]
        if re.search(
            r"Yes, I (?:accept|trust)|Do you trust|Press enter to confirm|Select login method|Enter to confirm|Enter to select|Sign in with|Bypass Permissions mode:|Choose login",
            screen,
            re.I,
        ):
            raise ValueError("请先在该面板完成启动选择")
        return screen

    try:
        prev = check()
        if text:
            payload = "\x1b[200~" + text + "\x1b[201~"
            subprocess.run(
                [exe, "send", *target],
                input=payload,
                text=True,
                check=True,
                stderr=subprocess.PIPE,
            )
            time.sleep(0.3)
            for _ in range(10):
                if rex("capture", *target, "--trim")[-1800:] != prev:
                    break
                time.sleep(0.1)
            else:
                return "未检测到输入变化，未回车"
        if not submit:
            return "已填入，未回车"
        check()
        rex("send-key", *target, "enter")
        return "已按回车"
    except (OSError, ValueError, subprocess.SubprocessError, KeyError) as exc:
        return (
            f"未回车 · {exc}"
            if isinstance(exc, ValueError)
            else "面板未就绪或已关闭，未回车"
        )


def console(folder, rex, exe):
    path = folder / "layout.json"
    for _ in range(600):
        if path.exists():
            break
        time.sleep(0.1)
    state = json.loads(path.read_text())
    names = list(state["panes"])
    active = names[:]
    mode = state["mode"]
    controls = NativeControls(rex, state, folder)
    atexit.register(controls.resume)

    def exit_console(signum, frame):
        raise SystemExit(0)

    for sig in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, exit_console)
    session = prompt("tui", controls)

    def help_text():
        print("  F6 暂停全部    F7 继续    Ctrl+G 切换    输入 / 查看命令")
        print(
            "  /send 直接提交    /draft 仅填入    /to claude,pi 选择接收者    /all 全选"
        )
        print("  @codex 问题  单次指定    /go 给上次填入的面板按回车    /help 帮助")
        print(
            "  输入 /send 问题 或 /draft 问题 仅改变本次。原生界面请先完成登录、启动提示。"
        )
        print("  工作目录", os.getcwd())

    print(
        "\033[2J\033[H\033[1;36m  REX  /  COUNCIL    TUI\033[0m    完整权限  ·  "
        + "  ".join(names)
    )
    help_text()
    pending = []
    while True:
        try:
            label = "直接发送" if mode == "send" else "仅填入"
            raw = session.prompt(
                HTML(f"<ansicyan><b>  {label}  ·  {','.join(active)} ❯ </b></ansicyan>")
            ).strip()
            if not raw:
                continue
            if controls.handle(raw):
                continue
            if raw == "/":
                help_text()
                continue
            if raw == "/help":
                help_text()
                continue
            if raw in ("/send", "/draft"):
                mode = raw[1:]
                continue
            if raw == "/all":
                active = names[:]
                continue
            if raw.startswith("/to "):
                active = select(raw[4:], names)
                continue
            if raw == "/to":
                from prompt_toolkit.shortcuts import checkboxlist_dialog

                chosen = checkboxlist_dialog(
                    title="接收 Agent",
                    text="空格多选，Tab 确认",
                    values=[(n, n) for n in names],
                    default_values=active,
                ).run()
                if chosen:
                    active = chosen
                continue
            submit = mode == "send"
            targets = active
            if raw.startswith(("/send ", "/draft ")):
                verb, raw = raw.split(None, 1)
                submit = verb == "/send"
            if (
                re.fullmatch(r"@[a-zA-Z][a-zA-Z0-9_,@-]*", raw.split()[0])
                and raw.split()[0].lstrip("@").split(",")[0] not in names
            ):
                raise ValueError("该 Agent 未启动，未发送。可选  " + ", ".join(names))
            if (
                raw.startswith("@")
                and raw.split()[0].lstrip("@").split(",")[0] in names
            ):
                parts = raw.split(None, 1)
                if len(parts) < 2:
                    raise ValueError("请填写问题")
                targets = select(parts[0], names)
                raw = parts[1]
            if raw == "/go":
                targets = [n for n in targets if n in pending]
                if not targets:
                    raise ValueError("没有待提交的草稿")
                raw = ""
                submit = True
            if re.search(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]", raw):
                raise ValueError("输入含终端控制字符，请使用纯文本")
            if raw == "/done":
                pending = [n for n in pending if n not in targets]
                continue
            if submit and raw and any(n in pending for n in targets):
                raise ValueError("仍有草稿，请先 /go，或自行处理后输入 /done")

            if controls.requested:
                print("  已暂停，请先按 F7 恢复；↑ 可找回刚才的输入")
                continue

            def send(name):
                return deliver(rex, exe, state, folder, name, raw, submit)

            with ThreadPoolExecutor(max_workers=len(targets)) as pool:
                for name, result in zip(targets, pool.map(send, targets)):
                    if (
                        result.startswith("已填入")
                        or result.startswith("未检测到输入变化")
                    ) and name not in pending:
                        pending.append(name)
                    if result == "已按回车" and name in pending:
                        pending.remove(name)
                    print("  " + name + "  ·  " + result)
            if pending:
                print(
                    "  待提交  "
                    + ",".join(pending)
                    + "   /go 提交  ·  已手动处理用 /done"
                )
        except (EOFError, KeyboardInterrupt):
            continue
        except ValueError as exc:
            print("  " + str(exc))

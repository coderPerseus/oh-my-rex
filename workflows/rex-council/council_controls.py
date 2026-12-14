"""Shared slash menu and reversible process-group controls."""

import asyncio
import json
import os
import re
import signal
import subprocess
from prompt_toolkit import PromptSession
from prompt_toolkit.completion import Completer, Completion
from prompt_toolkit.key_binding import KeyBindings
from prompt_toolkit.styles import Style

PAUSE = {"/pause", "/stop"}
RESUME = {"/resume", "/continue"}
COMMON = {"/pause": "暂停本页全部 Agent · F6", "/resume": "继续已暂停的 Agent · F7"}
TUI = {
    "/draft": "只填入，不回车",
    "/send": "填入并直接发送",
    "/to": "选择接收者",
    "/all": "恢复全选",
    "/go": "提交已填入的草稿",
    "/done": "清除手动处理过的草稿标记",
    "/help": "查看用法与工作目录",
}
DIRECT = {
    "/sum": "汇总上一轮回答",
    "/retry": "重试失败项",
    "/new": "清空对话上下文",
    "/open": "打开本地记录",
    "/tui": "启动原生发送模式",
    "/draft": "启动原生草稿模式",
    "/text": "跳过附件解析，仅发送文字",
    "/help": "查看用法与工作目录",
}
BUSY = {"/cancel": "取消本轮，不可恢复 · Ctrl+C"}


class Menu(Completer):
    def __init__(self, mode):
        self.mode = mode

    def get_completions(self, document, complete_event):
        prefix = document.text_before_cursor
        if document.text_after_cursor or not re.fullmatch(r"/[a-z]*", prefix):
            return
        options = dict(COMMON)
        options.update({"tui": TUI, "direct": DIRECT, "busy": BUSY}[self.mode])
        if prefix != "/":
            options.update(
                {"/stop": "暂停 · 同 /pause", "/continue": "继续 · 同 /resume"}
            )
        for name, desc in options.items():
            if name.startswith(prefix):
                yield Completion(name, start_position=-len(prefix), display_meta=desc)


class Controls:
    def __init__(self, resolve):
        self.resolve = resolve
        self.held = {}
        self.message = ""
        self.requested = False

    def signal_group(self, name, pid, sig):
        # Only signal the session leader we launched. Never match by executable name.
        if (
            pid <= 1
            or pid == os.getpgrp()
            or self.resolve().get(name) != pid
            or os.getpgid(pid) != pid
        ):
            raise ProcessLookupError(name)
        os.killpg(pid, sig)

    def pause(self):
        targets = self.resolve()
        if not targets:
            self.message = "没有可暂停的进程"
            return
        failed = []
        for name, pid in targets.items():
            if name in self.held:
                continue
            try:
                self.signal_group(name, pid, signal.SIGSTOP)
                self.held[name] = pid
            except (OSError, ValueError, subprocess.SubprocessError):
                failed.append(name)
        self.requested = bool(self.held)
        self.message = ("未暂停 " + ",".join(failed)) if failed else ""

    def resume(self):
        for name, pid in self.held.copy().items():
            try:
                self.signal_group(name, pid, signal.SIGCONT)
            except ProcessLookupError:
                pass
            except (OSError, ValueError, subprocess.SubprocessError):
                continue
            self.held.pop(name, None)
        self.requested = bool(self.held)
        self.message = "请重试恢复" if self.held else "已继续"

    def handle(self, text):
        if text in PAUSE:
            self.pause()
        elif text in RESUME:
            self.resume()
        else:
            return False
        return True

    def toolbar(self):
        if self.requested:
            return [
                (
                    "bg:#ffd580 #132638 bold",
                    "  Ⅱ 已暂停 "
                    + ",".join(self.held)
                    + "  ·  F7 继续  ·  Ctrl+G 切换  "
                    + self.message,
                )
            ]
        return [
            (
                "bg:#16394a #aff7e5",
                "  / 命令  ↑↓ 选择  Tab 补全  ·  F6 暂停  F7 继续  ·  Ctrl+G 切换  "
                + self.message,
            )
        ]


class NativeControls(Controls):
    def __init__(self, rex, state, folder):
        super().__init__(lambda: self.pids)
        self.pids = {}
        self.rex = rex
        self.state = state
        for name in state["panes"]:
            self.pids[name] = 0
        self.folder = folder

    def signal_group(self, name, pid, sig):
        block = self.state["panes"][name]
        record = json.loads(
            self.rex(
                "block",
                "call",
                "-s",
                self.state["session"],
                "-b",
                block,
                "process",
                "{}",
            )
        )
        actual = int((self.folder / (name + ".pid")).read_text())
        if (record.get("child") or {}).get("pid") != actual or pid != actual:
            raise ProcessLookupError(name)
        self.pids[name] = actual
        super().signal_group(name, actual, sig)

    def pause(self):
        for name in self.pids:
            try:
                self.pids[name] = int((self.folder / (name + ".pid")).read_text())
            except (ValueError, OSError):
                self.pids[name] = 0
        super().pause()


class JobControls(Controls):
    def __init__(self):
        self.processes = {}
        super().__init__(
            lambda: {
                n: p.pid for n, p in self.processes.items() if p.returncode is None
            }
        )

    def pause(self):
        super().pause()
        self.requested = True
        if not self.held:
            self.message = "启动中，已请求暂停"

    def register(self, name, proc):
        self.processes[name] = proc
        if self.requested:
            self.pause()

    def remove(self, name):
        self.processes.pop(name, None)
        self.held.pop(name, None)


def prompt(mode, controls=None):
    kb = KeyBindings()

    @kb.add("escape", "enter")
    def newline(event):
        event.current_buffer.insert_text("\n")

    if controls:

        @kb.add("f6", eager=True)
        def pause(event):
            controls.pause()

        @kb.add("f7", eager=True)
        def resume(event):
            controls.resume()

        @kb.add("c-g", eager=True)
        def toggle(event):
            if controls.requested:
                controls.resume()
            else:
                controls.pause()

    style = Style.from_dict(
        {
            "completion-menu.completion": "bg:#173546 #e4f5ff",
            "completion-menu.meta.completion": "bg:#173546 #a6cdd8",
            "completion-menu.completion.current": "bg:#76e4ce #0c2732 bold",
            "completion-menu.meta.completion.current": "bg:#76e4ce #0c2732",
        }
    )
    return PromptSession(
        key_bindings=kb,
        completer=Menu(mode),
        complete_while_typing=True,
        reserve_space_for_menu=5,
        style=style,
        bottom_toolbar=controls.toolbar
        if controls
        else "  / 命令  ↑↓ 选择  Tab 补全  ·  任务中 F6 暂停  F7 继续",
    )


async def supervise(jobs, control):
    session = prompt("busy", control)

    async def listen():
        while True:
            try:
                text = (
                    await session.prompt_async("  本轮执行中 · Ctrl+C 取消 ❯ ")
                ).strip()
                if text == "/cancel":
                    break
                if text and not control.handle(text):
                    print("  本轮仅支持 /pause、/resume、/cancel")
            except (KeyboardInterrupt, EOFError):
                break
        for task in jobs:
            task.cancel()

    loop = asyncio.get_running_loop()

    def shutdown():
        for task in jobs:
            task.cancel()

    for sig in (signal.SIGHUP, signal.SIGTERM):
        loop.add_signal_handler(sig, shutdown)
    listener = asyncio.create_task(listen())
    try:
        await asyncio.gather(*jobs, return_exceptions=True)
    finally:
        for sig in (signal.SIGHUP, signal.SIGTERM):
            loop.remove_signal_handler(sig)
        listener.cancel()
        await asyncio.gather(listener, return_exceptions=True)
        control.resume()

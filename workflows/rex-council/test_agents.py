import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from council_agents import command, DEFAULT, persist, load_config
from council_tui import select, deliver


class CouncilTest(unittest.TestCase):
    def test_permissions(self):
        for name, flag in {
            "claude": "--dangerously-skip-permissions",
            "codex": "--dangerously-bypass-approvals-and-sandbox",
            "pi": "--approve",
            "gemini": "--yolo",
            "opencode": "--auto",
            "kimi": "--yolo",
            "omp": "--auto-approve",
        }.items():
            for out in (None, Path("answer")):
                cmd = command(name, "model-id", out)
                self.assertIn(flag, cmd)
                self.assertIn("model-id", cmd)
                self.assertFalse(
                    set(cmd)
                    & {
                        "--no-tools",
                        "read-only",
                        "--strict-mcp-config",
                        "--ignore-user-config",
                        "--no-mcp",
                    }
                )

    def test_targets(self):
        names = DEFAULT["agents"]
        self.assertEqual(select("@codex,pi,codex", names), ["codex", "pi"])
        with self.assertRaises(ValueError):
            select("bad", names)

    def test_config(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("council_agents.CONFIG", Path(tmp) / "settings.json"),
            patch("shutil.which", return_value="/agent"),
        ):
            cfg = dict(
                DEFAULT, agents=["pi"], mode="draft", models={"pi": "magpie/example"}
            )
            persist(cfg)
            self.assertEqual(load_config(), cfg)

    def test_paste(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("council_tui.subprocess.run") as run,
            patch("council_tui.time.sleep"),
        ):
            folder = Path(tmp)
            (folder / "pi.pid").write_text("2468")
            state = {"session": "sid", "panes": {"pi": "block"}}
            calls = []

            def rex(*args):
                calls.append(args)
                if args[0] == "capture":
                    return "ready" if not run.called else "pasted"
                if args[0] == "block":
                    return json.dumps(
                        {
                            "child": {"pid": 2468},
                            "foreground": {"pid": 2468},
                            "modes": [{"number": 2004, "set": True}],
                        }
                    )

            self.assertIn(
                "已填入", deliver(rex, "rex", state, folder, "pi", "abc\ndef", False)
            )
            self.assertEqual(
                run.call_args.kwargs["input"], "\033[200~abc\ndef\033[201~"
            )
            self.assertNotIn("send-key", [c[0] for c in calls])
            deliver(rex, "rex", state, folder, "pi", "", True)
            self.assertEqual(
                calls[-1], ("send-key", "-s", "sid", "-b", "block", "enter")
            )
            (folder / "pi.pid").write_text("9999")
            run.reset_mock()
            deliver(rex, "rex", state, folder, "pi", "another draft", True)
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()

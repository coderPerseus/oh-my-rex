import os
import signal
import subprocess
import sys
import unittest
from unittest.mock import patch
from prompt_toolkit.document import Document
from council_controls import Controls, JobControls, Menu


class ControlTests(unittest.TestCase):
    def options(self, mode, text):
        return [c.text for c in Menu(mode).get_completions(Document(text), None)]

    def test_context_and_prefix(self):
        self.assertIn("/draft", self.options("tui", "/"))
        self.assertNotIn("/sum", self.options("tui", "/"))
        self.assertIn("/sum", self.options("direct", "/s"))
        self.assertEqual(["/resume"], self.options("busy", "/r"))
        self.assertIn("/cancel", self.options("busy", "/"))
        self.assertFalse(self.options("tui", "/Users/me"))
        self.assertFalse(self.options("direct", "see /"))

    def test_process_group(self):
        p = subprocess.Popen(
            [sys.executable, "-c", "import time;time.sleep(30)"], start_new_session=True
        )
        c = JobControls()
        try:
            c.pause()
            c.register("sample", p)
            self.assertEqual(c.held, {"sample": p.pid})
            self.assertTrue(os.WIFSTOPPED(os.waitpid(p.pid, os.WUNTRACED)[1]))
            c.pause()
            self.assertTrue(c.handle("/continue"))
            self.assertFalse(c.held)
            p.terminate()
            p.wait(timeout=3)
        finally:
            p.kill()
            p.wait()

    def test_no_other_groups(self):
        with patch("os.killpg") as kill:
            c = Controls(lambda: {"self": os.getpgrp(), "missing": 0})
            c.pause()
            self.assertFalse(c.requested)
            kill.assert_not_called()

    def test_stale_pid(self):
        group = {"agent": 12345}
        c = Controls(lambda: group)
        with (
            patch("os.getpgid", side_effect=lambda pid: pid),
            patch("os.killpg") as kill,
        ):
            c.handle("/stop")
            group["agent"] = 54321
            c.handle("/resume")
            kill.assert_called_once_with(12345, signal.SIGSTOP)


if __name__ == "__main__":
    unittest.main()

"""Run by tests/integration/libraryService.test.ts. Uses a mock desktop: no key or window is touched."""
import os
import subprocess
import sys
import time
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))
import keyboard_bridge as kb  # noqa: E402


class MockDesktop:
    def __init__(self):
        self.foreground = True
        self.has_window = True
        self.accepts_keys = True
        self.focus_attempts = 0
        self.sent = []

    def attach(self, pid):
        pass

    def owns_foreground(self):
        return self.foreground

    def focus(self):
        if self.has_window:
            self.focus_attempts += 1
        return self.has_window

    def send_key(self, name, down):
        if self.accepts_keys:
            self.sent.append(("+" if down else "-") + name)
        return self.accepts_keys


class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.messages = []
        self.real_emit = kb.emit
        kb.emit = self.messages.append
        self.desktop = MockDesktop()
        self.bridge = kb.Bridge(self.desktop)

    def tearDown(self):
        kb.emit = self.real_emit

    def focus_states(self):
        return [message["ok"] for message in self.messages if message.get("type") == "focus"]

    def tick(self, times):
        for _ in range(times):
            self.bridge.tick()

    def test_refused_release_is_retried(self):
        self.bridge.handle({"target": 7})
        self.bridge.handle({"slot": 0, "keys": ["W"]})
        self.desktop.accepts_keys = False
        self.bridge.handle({"slot": 0, "keys": []})
        self.tick(3)
        self.assertEqual(self.desktop.sent, ["+W"])
        self.desktop.accepts_keys = True
        self.tick(3)
        self.assertEqual(self.desktop.sent, ["+W", "-W"])

    def test_foreground_is_taken_once_and_focus_changes_are_reported(self):
        self.desktop.foreground = False
        self.desktop.has_window = False
        self.bridge.handle({"target": 7})
        self.tick(3)
        self.assertEqual((self.desktop.focus_attempts, self.focus_states()), (0, []))
        self.desktop.has_window = True
        self.tick(20)  # Windows denied the attempt
        self.assertEqual((self.desktop.focus_attempts, self.focus_states()), (1, [False]))
        self.desktop.foreground = True  # the player clicked the game
        self.tick(5)
        self.desktop.foreground = False  # and switched away
        self.tick(5)
        self.assertEqual((self.desktop.focus_attempts, self.focus_states()), (1, [False, True, False]))

    def test_keys_are_released_while_another_window_is_in_front(self):
        self.bridge.handle({"target": 7})
        self.bridge.handle({"slot": 0, "keys": ["W"]})
        self.desktop.foreground = False
        self.tick(1)
        self.desktop.foreground = True
        self.tick(1)
        self.assertEqual(self.desktop.sent, ["+W", "-W", "+W"])


class ProcessTreeTest(unittest.TestCase):
    def tree(self, rows, root_created):
        created = {pid: at for pid, _parent, at in rows}
        pairs = [(pid, parent) for pid, parent, _at in rows]
        return set(kb.process_tree(pairs, 10, root_created, created.get))

    def test_younger_descendants_belong_to_the_root(self):
        rows = [(10, 1, 100), (11, 10, 110), (12, 11, 120), (20, 1, 130)]
        self.assertEqual(self.tree(rows, 100), {10, 11, 12})

    def test_a_process_older_than_its_parent_is_not_its_child(self):
        # 13 and 14 were started by dead processes whose pids the root and 11 have now.
        rows = [(10, 1, 100), (11, 10, 110), (13, 10, 50), (14, 11, 105), (15, 13, 140)]
        self.assertEqual(self.tree(rows, 100), {10, 11})

    def test_a_dead_root_owns_nothing_even_when_its_pid_is_reused(self):
        self.assertEqual(self.tree([(11, 10, 110)], None), set())
        self.assertEqual(self.tree([(10, 1, 500), (11, 10, 510)], None), set())

    def test_processes_that_cannot_be_inspected_are_left_out(self):
        self.assertEqual(self.tree([(10, 1, 100), (11, 10, None), (12, 11, 120)], 100), {10})


@unittest.skipUnless(sys.platform == "win32", "Windows only")
class WindowsDesktopTest(unittest.TestCase):
    def test_tree_follows_the_attached_process_until_it_exits(self):
        desktop = kb.WindowsDesktop()
        child = subprocess.Popen([sys.executable, "-c", "input()"], stdin=subprocess.PIPE)
        try:
            desktop.attach(os.getpid())
            self.assertIn(child.pid, desktop.current_tree())
            desktop.attach(child.pid)
            self.assertIn(child.pid, desktop.current_tree())
            self.assertNotIn(os.getpid(), desktop.current_tree())
        finally:
            child.communicate(b"\n")
        self.assertEqual(desktop.current_tree(), {})
        # The handle we still hold must not make the exited root look alive to the orphan sweep.
        deadline = time.monotonic() + 5
        while child.pid in dict(desktop.process_rows()) and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertNotIn(child.pid, dict(desktop.process_rows()))
        desktop.attach(None)


if __name__ == "__main__":
    unittest.main()

"""
Keyboard cluster and window focus helper for native library games (Windows, standard library only).

Reads JSON lines on stdin from Node.js:
  {"target": <pid>}                 game process: its window is focused, and keys go only to it
  {"target": null}                  no game: release everything
  {"slot": 0, "keys": ["A", ...]}   complete set of keys this player holds
Writes JSON lines on stdout: {"status": ...}, {"type": "warning", "error": ...} and
{"type": "focus", "ok": bool} whenever that changes. With --dry-run it writes
{"type": "key", "key": ..., "down": bool} instead of touching the desktop.

Keys are injected only while the foreground window belongs to the game's process tree, so a phone
can never type into another program. ALT and the Windows key are not in the vocabulary
(keyboard_keys.json: name -> [set-1 scan code, extended flag]). Closing stdin releases every key.
"""
import json
import os
import queue
import sys
import threading
import time

TICK_SECONDS = 0.05
FOCUS_TIMEOUT_SECONDS = 10.0
TREE_REFRESH_SECONDS = 1.0
MAX_SLOTS = 4

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "keyboard_keys.json"), encoding="utf-8") as _fh:
    KEYS = json.load(_fh)


def emit(message):
    print(json.dumps(message), flush=True)


def process_tree(rows, root, root_created, created_of):
    """
    Live members of a process tree as {pid: creation time}; rows are (pid, parent pid).

    Windows never updates a parent pid, so it may name a process that died and whose pid is in use
    again: a child counts only when it is not older than its parent. `root_created` is None once the
    root has exited, and nothing belongs to the tree then.
    """
    if root_created is None:
        return {}
    children = {}
    for pid, parent in rows:
        children.setdefault(parent, []).append(pid)
    tree = {root: root_created}
    pending = [root]
    while pending:
        parent = pending.pop()
        for pid in children.get(parent, ()):
            if pid in tree:
                continue
            created = created_of(pid)
            if created is not None and created >= tree[parent]:
                tree[pid] = created
                pending.append(pid)
    return tree


class DryRunDesktop:
    """Reports what would be injected; the desktop is never touched."""

    def attach(self, pid):
        pass

    def owns_foreground(self):
        return True

    def focus(self):
        return True

    def send_key(self, name, down):
        emit({"type": "key", "key": name, "down": down})
        return True


class WindowsDesktop:
    KEYEVENTF_EXTENDEDKEY = 0x0001
    KEYEVENTF_KEYUP = 0x0002
    KEYEVENTF_SCANCODE = 0x0008
    INPUT_KEYBOARD = 1
    TH32CS_SNAPPROCESS = 0x00000002
    SYNCHRONIZE = 0x00100000
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    WAIT_TIMEOUT = 0x102
    SW_RESTORE = 9

    def __init__(self):
        import ctypes
        from ctypes import wintypes

        ulong_ptr = ctypes.c_size_t

        class KeyboardInput(ctypes.Structure):
            _fields_ = [
                ("wVk", wintypes.WORD),
                ("wScan", wintypes.WORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ulong_ptr),
            ]

        class MouseInput(ctypes.Structure):
            # Largest member of the INPUT union; present only so the size matches what Windows expects.
            _fields_ = [
                ("dx", wintypes.LONG),
                ("dy", wintypes.LONG),
                ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ulong_ptr),
            ]

        class InputUnion(ctypes.Union):
            _fields_ = [("ki", KeyboardInput), ("mi", MouseInput)]

        class Input(ctypes.Structure):
            _fields_ = [("type", wintypes.DWORD), ("u", InputUnion)]

        class ProcessEntry(ctypes.Structure):
            _fields_ = [
                ("dwSize", wintypes.DWORD),
                ("cntUsage", wintypes.DWORD),
                ("th32ProcessID", wintypes.DWORD),
                ("th32DefaultHeapID", ulong_ptr),
                ("th32ModuleID", wintypes.DWORD),
                ("cntThreads", wintypes.DWORD),
                ("th32ParentProcessID", wintypes.DWORD),
                ("pcPriClassBase", wintypes.LONG),
                ("dwFlags", wintypes.DWORD),
                ("szExeFile", wintypes.WCHAR * 260),
            ]

        user32 = ctypes.WinDLL("user32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        enum_proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(Input), ctypes.c_int]
        user32.SendInput.restype = wintypes.UINT
        user32.GetForegroundWindow.restype = wintypes.HWND
        user32.SetForegroundWindow.argtypes = [wintypes.HWND]
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
        user32.EnumWindows.argtypes = [enum_proc, wintypes.LPARAM]
        user32.IsWindowVisible.argtypes = [wintypes.HWND]
        user32.IsIconic.argtypes = [wintypes.HWND]
        user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
        kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
        kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]
        kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel32.WaitForSingleObject.restype = wintypes.DWORD
        kernel32.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4

        self.ctypes = ctypes
        self.wintypes = wintypes
        self.user32 = user32
        self.kernel32 = kernel32
        self.enum_proc = enum_proc
        self.KeyboardInput = KeyboardInput
        self.InputUnion = InputUnion
        self.Input = Input
        self.ProcessEntry = ProcessEntry
        self.root = None
        self.root_handle = None
        self.tree = {}
        self.tree_at = float("-inf")

    def attach(self, pid):
        if self.root_handle:
            self.kernel32.CloseHandle(self.root_handle)
        self.root = pid
        self.root_handle = None
        self.tree_at = float("-inf")
        if pid is not None:
            # While this handle is open Windows cannot give the pid to another process.
            access = self.SYNCHRONIZE | self.PROCESS_QUERY_LIMITED_INFORMATION
            self.root_handle = self.kernel32.OpenProcess(access, False, pid)

    def created_by_handle(self, handle):
        created, exited, kernel, user = (self.wintypes.FILETIME() for _ in range(4))
        byref = self.ctypes.byref
        if not self.kernel32.GetProcessTimes(handle, byref(created), byref(exited), byref(kernel), byref(user)):
            return None
        return created.dwHighDateTime << 32 | created.dwLowDateTime

    def created_of(self, pid):
        handle = self.kernel32.OpenProcess(self.PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return None
        try:
            return self.created_by_handle(handle)
        finally:
            self.kernel32.CloseHandle(handle)

    def root_created(self):
        if not self.root_handle or self.kernel32.WaitForSingleObject(self.root_handle, 0) != self.WAIT_TIMEOUT:
            return None
        return self.created_by_handle(self.root_handle)

    def process_rows(self):
        rows = []
        snapshot = self.kernel32.CreateToolhelp32Snapshot(self.TH32CS_SNAPPROCESS, 0)
        if snapshot != self.wintypes.HANDLE(-1).value:
            try:
                entry = self.ProcessEntry()
                entry.dwSize = self.ctypes.sizeof(entry)
                more = self.kernel32.Process32FirstW(snapshot, self.ctypes.byref(entry))
                while more:
                    rows.append((entry.th32ProcessID, entry.th32ParentProcessID))
                    more = self.kernel32.Process32NextW(snapshot, self.ctypes.byref(entry))
            finally:
                self.kernel32.CloseHandle(snapshot)
        return rows

    def current_tree(self):
        root_created = self.root_created()
        if root_created is None:
            return {}
        now = time.monotonic()
        if now - self.tree_at >= TREE_REFRESH_SECONDS:
            self.tree = process_tree(self.process_rows(), self.root, root_created, self.created_of)
            self.tree_at = now
        return self.tree

    def window_pid(self, hwnd):
        owner = self.wintypes.DWORD()
        self.user32.GetWindowThreadProcessId(hwnd, self.ctypes.byref(owner))
        return owner.value

    def owns_window(self, hwnd):
        tree = self.current_tree()
        owner = self.window_pid(hwnd)
        # The tree is cached; the creation time shows whether the pid is still the same process.
        return owner in tree and (owner == self.root or self.created_of(owner) == tree[owner])

    def owns_foreground(self):
        hwnd = self.user32.GetForegroundWindow()
        return bool(hwnd) and self.owns_window(hwnd)

    def focus(self):
        """Asks Windows for the foreground; False while the game has no window yet."""
        found = []

        def visit(hwnd, _param):
            if self.user32.IsWindowVisible(hwnd) and self.owns_window(hwnd):
                found.append(hwnd)
                return False
            return True

        self.user32.EnumWindows(self.enum_proc(visit), 0)
        if not found:
            return False
        if self.user32.IsIconic(found[0]):
            self.user32.ShowWindow(found[0], self.SW_RESTORE)
        # Windows may deny this to a background process; the host then shows "click the game".
        self.user32.SetForegroundWindow(found[0])
        return True

    def send_key(self, name, down):
        scan, extended = KEYS[name]
        flags = self.KEYEVENTF_SCANCODE
        if extended:
            flags |= self.KEYEVENTF_EXTENDEDKEY
        if not down:
            flags |= self.KEYEVENTF_KEYUP
        event = self.Input(
            type=self.INPUT_KEYBOARD,
            u=self.InputUnion(ki=self.KeyboardInput(wVk=0, wScan=scan, dwFlags=flags, time=0, dwExtraInfo=0)),
        )
        return self.user32.SendInput(1, self.ctypes.byref(event), self.ctypes.sizeof(event)) == 1


class Bridge:
    def __init__(self, desktop):
        self.desktop = desktop
        self.target = None
        self.focus_until = None
        self.focused = None
        self.wanted = {}
        self.held = set()
        self.send_failed = False

    def handle(self, message):
        if "target" in message:
            self.set_target(message["target"])
        elif "slot" in message:
            slot = message["slot"]
            keys = message["keys"]
            if type(slot) is int and 0 <= slot < MAX_SLOTS and isinstance(keys, list):
                self.wanted[slot] = {key for key in keys if isinstance(key, str) and key in KEYS}
        self.reconcile()

    def set_target(self, pid):
        self.wanted.clear()
        self.reconcile()
        valid = type(pid) is int and pid > 0
        self.target = pid if valid else None
        self.focus_until = time.monotonic() + FOCUS_TIMEOUT_SECONDS if valid else None
        self.focused = None
        self.desktop.attach(self.target)

    def tick(self):
        if self.target is not None:
            self.update_focus()
        self.reconcile()

    def update_focus(self):
        """Takes the foreground at most once; after that the player decides which window has it."""
        focused = self.desktop.owns_foreground()
        if self.focus_until is not None:
            if focused or time.monotonic() > self.focus_until:
                self.focus_until = None
            else:
                if self.desktop.focus():
                    self.focus_until = None
                return
        if focused != self.focused:
            self.focused = focused
            emit({"type": "focus", "ok": focused})

    def reconcile(self):
        wanted = set().union(*self.wanted.values())
        if wanted and (self.target is None or not self.desktop.owns_foreground()):
            wanted = set()
        for key in sorted(self.held - wanted):
            # A release that Windows refused is tried again on the next tick.
            if self.send(key, False):
                self.held.discard(key)
        for key in sorted(wanted - self.held):
            if self.send(key, True):
                self.held.add(key)

    def send(self, key, down):
        ok = self.desktop.send_key(key, down)
        if not ok and not self.send_failed:
            # Typical cause: the game runs elevated and Windows blocks injected input.
            self.send_failed = True
            emit({"type": "warning", "error": "Windows refused injected keys (is the game running as administrator?)"})
        return ok


def read_lines(lines):
    for raw in sys.stdin:
        lines.put(raw)
    lines.put(None)


def main():
    if "--dry-run" in sys.argv[1:]:
        desktop = DryRunDesktop()
    elif sys.platform == "win32":
        desktop = WindowsDesktop()
    else:
        emit({"status": "unsupported", "error": "Keyboard injection is only implemented on Windows."})
        return

    bridge = Bridge(desktop)
    lines = queue.Queue(maxsize=1024)
    threading.Thread(target=read_lines, args=(lines,), daemon=True).start()
    emit({"status": "ready"})
    next_tick = time.monotonic() + TICK_SECONDS
    try:
        while True:
            now = time.monotonic()
            if now >= next_tick:
                bridge.tick()
                next_tick = now + TICK_SECONDS
            try:
                raw = lines.get(timeout=max(0.001, next_tick - time.monotonic()))
            except queue.Empty:
                continue
            if raw is None:
                return
            if raw.strip():
                try:
                    bridge.handle(json.loads(raw))
                except (ValueError, KeyError, TypeError) as exc:
                    emit({"status": "bad_message", "error": str(exc)})
    finally:
        bridge.wanted.clear()
        bridge.reconcile()


if __name__ == "__main__":
    main()

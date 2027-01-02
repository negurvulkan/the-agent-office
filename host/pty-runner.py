#!/usr/bin/env python3
"""
Lightweight PTY runner for The Agent Office.
Uses macOS/POSIX built-in `pty`, `termios`, `fcntl`, `selectors` so interactive CLIs
(claude, codex, opencode, zsh) run inside a real TTY with zero C++ native addons.

Protocol (UTF-8 JSON lines):
  stdin  -> {"t":"in","b64":"..."} | {"t":"resize","cols":N,"rows":N} | {"t":"sig","sig":"SIGTERM"}
  stdout <- {"t":"data","b64":"..."} | {"t":"exit","code":N}
"""

import argparse
import base64
import errno
import fcntl
import json
import os
import pty
import selectors
import signal
import struct
import sys
import termios
import time

ALLOWED_SIGNALS = {
    "SIGTERM": signal.SIGTERM,
    "SIGINT": signal.SIGINT,
    "SIGHUP": signal.SIGHUP,
    "SIGKILL": signal.SIGKILL,
    "SIGQUIT": signal.SIGQUIT,
}


def set_winsize(fd, rows, cols):
    rows = max(4, min(200, int(rows)))
    cols = max(10, min(400, int(cols)))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def emit(obj):
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cwd", default=os.path.expanduser("~"))
    parser.add_argument("--cols", type=int, default=80)
    parser.add_argument("--rows", type=int, default=24)
    parser.add_argument("--strict-cwd", action="store_true")
    parser.add_argument("cmd", nargs=argparse.REMAINDER)
    args = parser.parse_args()

    cmd = args.cmd
    if cmd and cmd[0] == "--":
        cmd = cmd[1:]
    if not cmd:
        cmd = [os.environ.get("SHELL", "/bin/zsh"), "-il"]

    cwd = args.cwd if args.strict_cwd or os.path.isdir(args.cwd) else os.path.expanduser("~")
    master_fd, slave_fd = pty.openpty()
    set_winsize(master_fd, args.rows, args.cols)

    pid = os.fork()
    if pid == 0:
        try:
            os.close(master_fd)
            os.setsid()
            fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
            os.dup2(slave_fd, 0)
            os.dup2(slave_fd, 1)
            os.dup2(slave_fd, 2)
            if slave_fd > 2:
                os.close(slave_fd)
            os.chdir(cwd)
            env = os.environ.copy()
            env.setdefault("TERM", "xterm-256color")
            env.setdefault("COLORTERM", "truecolor")
            os.execvpe(cmd[0], cmd, env)
        except Exception as err:
            sys.stderr.write(f"pty exec failed: {err}\n")
            os._exit(127)

    os.close(slave_fd)
    os.set_blocking(master_fd, False)
    os.set_blocking(sys.stdin.fileno(), False)

    sel = selectors.DefaultSelector()
    pty_interest = selectors.EVENT_READ
    sel.register(master_fd, pty_interest, "pty")
    sel.register(sys.stdin.fileno(), selectors.EVENT_READ, "stdin")

    initial_ppid = os.getppid()
    stdin_buf = b""
    pty_write_buf = bytearray()
    alive = True
    reaped = False
    exit_code = 0
    signal_shutdown = False
    stdin_eof_deadline = None
    kill_deadline = None

    def kill_child(sig_num):
        try:
            os.killpg(pid, sig_num)
        except ProcessLookupError:
            pass
        except Exception:
            try:
                os.kill(pid, sig_num)
            except Exception:
                pass

    def update_pty_interest():
        nonlocal pty_interest
        want = selectors.EVENT_READ | (selectors.EVENT_WRITE if pty_write_buf else 0)
        if want == pty_interest:
            return
        try:
            sel.modify(master_fd, want, "pty")
            pty_interest = want
        except Exception:
            pass

    def flush_pty_write():
        nonlocal alive
        while pty_write_buf:
            try:
                written = os.write(master_fd, pty_write_buf)
                if written <= 0:
                    break
                del pty_write_buf[:written]
            except BlockingIOError:
                break
            except OSError as err:
                if err.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                    break
                alive = False
                return False
        update_pty_interest()
        return True

    def request_shutdown():
        nonlocal kill_deadline, stdin_eof_deadline
        stdin_eof_deadline = None
        if kill_deadline is None:
            kill_child(signal.SIGHUP)
            kill_deadline = time.monotonic() + 0.4

    def on_signal(_signum, _frame):
        nonlocal signal_shutdown
        signal_shutdown = True

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGHUP, on_signal)

    while alive:
        if signal_shutdown:
            signal_shutdown = False
            request_shutdown()
        if stdin_eof_deadline is not None and (os.getppid() != initial_ppid or time.monotonic() >= stdin_eof_deadline):
            request_shutdown()
        if kill_deadline is not None and time.monotonic() >= kill_deadline:
            kill_child(signal.SIGKILL)
            kill_deadline = None
            alive = False
            break

        timeout = 0.05 if (kill_deadline is not None or stdin_eof_deadline is not None) else 0.25
        try:
            events = sel.select(timeout=timeout)
        except InterruptedError:
            continue

        for key, mask in events:
            if key.data == "pty":
                if mask & selectors.EVENT_WRITE:
                    if not flush_pty_write():
                        break
                if mask & selectors.EVENT_READ:
                    try:
                        data = os.read(master_fd, 16384)
                    except OSError as err:
                        if err.errno in (errno.EIO, errno.EBADF):
                            data = b""
                        elif err.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                            continue
                        else:
                            data = b""
                    if not data:
                        alive = False
                        break
                    emit({"t": "data", "b64": base64.b64encode(data).decode("ascii")})
            elif key.data == "stdin":
                try:
                    chunk = os.read(sys.stdin.fileno(), 16384)
                except OSError:
                    chunk = b""
                if not chunk:
                    try:
                        sel.unregister(sys.stdin.fileno())
                    except Exception:
                        pass
                    if os.getppid() != initial_ppid:
                        request_shutdown()
                    elif kill_deadline is None and stdin_eof_deadline is None:
                        stdin_eof_deadline = time.monotonic() + 0.35
                    continue
                stdin_buf += chunk
                while b"\n" in stdin_buf:
                    line, stdin_buf = stdin_buf.split(b"\n", 1)
                    s = line.decode("utf-8", errors="replace").strip()
                    if not s:
                        continue
                    try:
                        msg = json.loads(s)
                    except Exception:
                        continue
                    if not isinstance(msg, dict):
                        continue
                    kind = msg.get("t")
                    if kind == "in" and isinstance(msg.get("b64"), str) and msg["b64"]:
                        try:
                            raw = base64.b64decode(msg["b64"], validate=True)
                        except Exception:
                            continue
                        if raw:
                            pty_write_buf.extend(raw)
                            if not flush_pty_write():
                                break
                    elif kind == "resize":
                        try:
                            set_winsize(master_fd, msg.get("rows", 24), msg.get("cols", 80))
                        except Exception:
                            pass
                    elif kind == "sig":
                        sig_name = str(msg.get("sig", "SIGTERM"))
                        sig_num = ALLOWED_SIGNALS.get(sig_name)
                        if sig_num is not None:
                            kill_child(sig_num)

        try:
            wpid, status = os.waitpid(pid, os.WNOHANG)
            if wpid == pid:
                reaped = True
                while True:
                    try:
                        rest = os.read(master_fd, 16384)
                        if not rest:
                            break
                        emit({"t": "data", "b64": base64.b64encode(rest).decode("ascii")})
                    except OSError:
                        break
                exit_code = os.waitstatus_to_exitcode(status)
                alive = False
                break
        except ChildProcessError:
            reaped = True
            exit_code = 0
            alive = False
            break

    if not reaped:
        kill_child(signal.SIGHUP)
        grace_end = time.monotonic() + 0.4
        while time.monotonic() < grace_end:
            try:
                wpid, status = os.waitpid(pid, os.WNOHANG)
                if wpid == pid:
                    reaped = True
                    exit_code = os.waitstatus_to_exitcode(status)
                    break
            except ChildProcessError:
                reaped = True
                exit_code = 0
                break
            time.sleep(0.02)
        if not reaped:
            kill_child(signal.SIGKILL)
            try:
                wpid, status = os.waitpid(pid, 0)
                if wpid == pid:
                    exit_code = os.waitstatus_to_exitcode(status)
            except ChildProcessError:
                exit_code = 0

    emit({"t": "exit", "code": exit_code})

    try:
        sel.close()
    except Exception:
        pass
    try:
        os.close(master_fd)
    except Exception:
        pass


if __name__ == "__main__":
    main()

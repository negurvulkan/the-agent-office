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
    parser.add_argument("cmd", nargs=argparse.REMAINDER)
    args = parser.parse_args()

    cmd = args.cmd
    if cmd and cmd[0] == "--":
        cmd = cmd[1:]
    if not cmd:
        cmd = [os.environ.get("SHELL", "/bin/zsh"), "-il"]

    cwd = args.cwd if os.path.isdir(args.cwd) else os.path.expanduser("~")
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
    sel.register(master_fd, selectors.EVENT_READ, "pty")
    sel.register(sys.stdin.fileno(), selectors.EVENT_READ, "stdin")

    stdin_buf = b""
    alive = True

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

    signal.signal(signal.SIGTERM, lambda *_: kill_child(signal.SIGTERM))
    signal.signal(signal.SIGHUP, lambda *_: kill_child(signal.SIGHUP))

    while alive:
        try:
            events = sel.select(timeout=0.25)
        except InterruptedError:
            continue

        for key, _ in events:
            if key.data == "pty":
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
                    if os.getppid() == 1:
                        kill_child(signal.SIGHUP)
                        alive = False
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
                    kind = msg.get("t")
                    if kind == "in" and msg.get("b64"):
                        raw = base64.b64decode(msg["b64"])
                        try:
                            os.write(master_fd, raw)
                        except OSError:
                            alive = False
                            break
                    elif kind == "resize":
                        try:
                            set_winsize(master_fd, msg.get("rows", 24), msg.get("cols", 80))
                        except Exception:
                            pass
                    elif kind == "sig":
                        sig_name = str(msg.get("sig", "SIGTERM"))
                        sig_num = getattr(signal, sig_name, signal.SIGTERM)
                        kill_child(sig_num)

        try:
            flags = 0 if not alive else os.WNOHANG
            wpid, status = os.waitpid(pid, flags)
            if wpid == pid:
                while True:
                    try:
                        rest = os.read(master_fd, 16384)
                        if not rest:
                            break
                        emit({"t": "data", "b64": base64.b64encode(rest).decode("ascii")})
                    except OSError:
                        break
                code = os.waitstatus_to_exitcode(status)
                emit({"t": "exit", "code": code})
                alive = False
                break
        except ChildProcessError:
            emit({"t": "exit", "code": 0})
            alive = False
            break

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

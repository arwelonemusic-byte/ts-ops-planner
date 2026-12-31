"""AI testbed: plays fights on a local Arma server without players and checks
what the AI did. README.md explains everything; the short version:

  python testbed.py list                     scenarios and what they check
  python testbed.py run push                 run one (or several, or "all"), up to 4 at once
  python testbed.py run dead --times 3       the same fight three times
  python testbed.py run orders:stream        navmesh loads piece by piece, as in Workbench
  python testbed.py run push --set suppressMaxAge=30     change a TS AI setting for this run
  python testbed.py free --minutes 20        no scenario: drive it by hand
  python testbed.py cmd us 5230 6360 5400 6200           ... with commands like this one
  python testbed.py report [folder]          print the last (or that) run again
"""

import argparse
import base64
import ctypes
import datetime
import itertools
import json
import msvcrt
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
WEB = HERE.parents[1] / "web"
WORK = HERE / "work"
ADDONS = WORK / "addons"
SERVERS = WORK / "servers"  # one profile folder per server that runs at the same time
RUNS = WORK / "runs"

HOME = Path.home()
MY_GAMES = HOME / "Documents" / "My Games"
SERVER = Path(os.environ.get("REFORGER_SERVER", r"C:\Program Files (x86)\Steam\steamapps\common\Arma Reforger Server"))
WORKBENCH_ADDONS = Path(os.environ.get("REFORGER_WB_ADDONS", MY_GAMES / "ArmaReforgerWorkbench" / "addons"))
GAME_ADDONS = Path(os.environ.get("REFORGER_ADDONS", MY_GAMES / "ArmaReforger" / "addons"))
BUILDER = Path(os.environ.get("TS_MISSION_BUILDER", HERE.parents[2] / "ts-mission-builder"))
# TS Ops Planner needs it; everything else is a working copy in the Workbench addons folder.
BETTER_MARKERS = "TSBetterMarkers_686B4A229ED16D71"
MUST_LOAD = ["TS Ops Planner", "TS AI", "TS Replay", "TS Mission Toolkit"]

# Other ports let a second copy of this repo run its own testbed at the same time.
SITE_PORT = int(os.environ.get("TESTBED_SITE_PORT", 3003))
SITE = f"http://localhost:{SITE_PORT}"
PROXY_PORT = int(os.environ.get("TESTBED_PROXY_PORT", 3004))
GAME_PORT = int(os.environ.get("TESTBED_GAME_PORT", 2901))  # + 1 for every further server
SERVER_EXE = "ArmaReforgerServerDiag.exe"

JOBS = 4  # servers at once
GB_PER_SERVER = 6  # one takes 4 to 5
GB_KEEP_FREE = 6
START_GAP_SEC = 10  # they load the world with all cores, one after the other is kinder
STATS_SEC = 10
LOW_FPS = 50  # of 60. Below that the AI thinks and moves late, and times are not worth much


class TestbedError(Exception):
    pass


class Stopped(Exception):
    """Ctrl+C, or another run of the batch broke down."""


stopping = threading.Event()
_print_lock = threading.Lock()
_here = threading.local()  # .label: which run this thread plays


def show(text):
    with _print_lock:
        print(text, flush=True)


def say(text):
    label = getattr(_here, "label", "")
    show(f"{datetime.datetime.now():%H:%M:%S}  {f'[{label}] ' if label else ''}{text}")


def nap(sec):
    if stopping.wait(sec):
        raise Stopped()


def free_gb():
    class Memory(ctypes.Structure):
        _fields_ = [("size", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [(n, ctypes.c_ulonglong) for n in ("total", "free", "tp", "fp", "tv", "fv", "fx")]

    m = Memory(size=ctypes.sizeof(Memory))
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
    return m.free / 2**30


def profile_of(slot):
    return SERVERS / str(slot) / "profile"


# --------------------------------------------------------------------------
# What the server wrote
# --------------------------------------------------------------------------


def seconds(stamp):
    """"21:36:59.123" -> seconds since midnight."""
    h, m, s = stamp.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


class Log:
    """The server's console.log, read as it grows."""

    LINE = re.compile(r"^\s*(\d\d:\d\d:\d\d\.\d+)\s+SCRIPT\s+: \[TB\] (.*)$")
    FPS = re.compile(r"^\s*(\d\d:\d\d:\d\d\.\d+)\s+DEFAULT\s+: FPS: ([\d.]+)")

    def __init__(self, path):
        self.path = Path(path)
        self.offset = 0
        self.rest = ""
        self.raw = []
        self.men = []  # dicts with t, g, i, ...
        self.groups = []
        self.reports = []  # dicts with t, g, re, kind, data
        self.down = []  # dicts with t, g, id, role: men a command killed or knocked out
        self.counts = []  # (t, living AI soldiers on foot), for the command `count`
        self.link = None
        self.fps = []  # (t, frames per second over the last STATS_SEC)

    def update(self):
        with open(self.path, encoding="utf-8", errors="replace") as f:
            f.seek(self.offset)
            text = self.rest + f.read()
            self.offset = f.tell()
        *lines, self.rest = text.split("\n")
        for line in lines:
            self.raw.append(line)
            m = self.LINE.match(line)
            if m:
                self._take(seconds(m[1]), m[2])
            elif "FPS:" in line and (m := self.FPS.match(line)):
                self.fps.append((seconds(m[1]), float(m[2])))
        return self

    def _take(self, t, text):
        kind, _, body = text.partition(" ")
        if kind in ("MAN", "GROUP", "DOWN"):
            row = {"t": t}
            for pair in body.split():
                key, _, value = pair.partition("=")
                try:
                    row[key] = float(value) if "." in value else int(value)
                except ValueError:
                    row[key] = value
            {"MAN": self.men, "GROUP": self.groups, "DOWN": self.down}[kind].append(row)
        elif kind == "REPORT":
            gid, re_seq, what, data = body.split(" ", 3)
            self.reports.append({"t": t, "g": int(gid), "re": int(re_seq), "kind": what, "data": json.loads(data)})
        elif kind == "COUNT":
            self.counts.append((t, int(body)))
        elif kind == "LINK":
            self.link = body.strip()

    def resources(self):
        """Resources of our mods the engine doesn't know. Only noise in the log, so no reason to stop a run."""
        # Known: TS AI's roadCost at another value than its default uses a file in the profile
        lines = [line for line in self.raw if re.search(r"RESOURCES\s+\(E\):.*TS_", line) and not re.search(r"road_cost_(?!3\.conf)", line)]
        return [f"{sum(what in line for line in lines)} x {what}" for what in sorted({line.split("(E):", 1)[1].strip()[:200] for line in lines})]

    def problems(self):
        """Compile errors, missing mods and script errors of ours."""
        found = []
        for line in self.raw:
            if re.search(r"SCRIPT\s+\(E\): @|can't be added", line):
                found.append(line.strip()[:220])
        text = "\n".join(self.raw)
        for block in re.findall(r"Virtual Machine Exception.*?(?=\n\d\d:\d\d:\d\d)", text, re.S):
            if re.search(r"TS_|AiTestbed", block):
                found.append("script exception: " + " ".join(block.split())[:300])
        return found


# --------------------------------------------------------------------------
# One run
# --------------------------------------------------------------------------


class Page:
    """The PL's page as the website sees it: while this is open he is online. `start` is what it gets first."""

    def __init__(self, code):
        self._answer = urllib.request.urlopen(f"{SITE}/api/opfor/{code}/stream", timeout=20)
        for line in self._answer:
            if line.startswith(b"data: "):
                self.start = json.loads(line[6:])
                return
        raise TestbedError("the website closed the page's stream")

    def close(self):
        self._answer.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


class Testbed:
    """What a scenario works with."""

    def __init__(self, log, cmds):
        self.log = log
        self.cmds = cmds
        self.code = None
        self.marks = {}
        self.note = []
        self.data = {}  # kept with the run, for the scenario's check

    # ---- time ----
    def wait(self, sec):
        nap(sec)
        self.log.update()

    def mark(self, name):
        """Remembers this moment; the report counts seconds from it."""
        now = datetime.datetime.now()
        self.marks[name] = now.hour * 3600 + now.minute * 60 + now.second + now.microsecond / 1e6
        say(f"-- {name}")
        self.note.append([self.marks[name], f"-- {name}"])

    def wait_for(self, what, test, limit=120):
        end = time.time() + limit
        while time.time() < end:
            self.log.update()
            got = test()
            if got:
                return got
            nap(1)
        raise TestbedError(f"waited {limit} s for: {what}")

    # ---- the PL's side ----
    def post(self, path, body):
        req = urllib.request.Request(
            f"{SITE}/api/opfor/{self.code}/{path}",
            json.dumps(body).encode(),
            {"content-type": "application/json"},
        )
        try:
            return json.load(urllib.request.urlopen(req, timeout=20))
        except urllib.error.HTTPError as e:
            return {"error": f"{e.code} {e.read()[:80].decode('utf-8', 'replace')}"}

    def page(self):
        return Page(self.code)

    def new_link(self, line):
        """Takes the seat again with a link from `cmd("open")`."""
        token = re.search(r"\?k=(\w+)", line)[1]
        self.wait(4)  # until the game has sent it: before that the seat is still his, and lost a moment later
        self.wait_for("the seat", lambda: self.post("claim", {"k": token}).get("ok"), 30)

    def order(self, gid, kind, **data):
        """kind: move, defend (r=), sd (assault), withdraw, regroup, roe (roe=), sitrep, checkin. Returns its number."""
        body = {"gid": gid, "kind": kind, **{k: round(v) if isinstance(v, float) else v for k, v in data.items()}}
        got = self.post("order", body)
        for _ in range(8):
            if '"group"' not in str(got.get("error")):
                break
            nap(1)  # the log has his first report a moment before the website does
            got = self.post("order", body)
        if "seq" not in got:
            raise TestbedError(f"order {body} was not taken: {got}")
        text = f"order {got['seq']} to #{gid}: {kind} {data or ''}"
        say(text)
        now = datetime.datetime.now()
        self.note.append([now.hour * 3600 + now.minute * 60 + now.second, text])
        nap(1.1)  # the site takes one order a second
        return got["seq"]

    def cmd(self, *words):
        """A command for the test mod, see the README."""
        line = " ".join(str(w) for w in words)
        with open(self.cmds, "a", encoding="utf-8", newline="\n") as f:
            f.write(line + "\n")
        say("command: " + line)
        now = datetime.datetime.now()
        self.note.append([now.hour * 3600 + now.minute * 60 + now.second, "command: " + line])

    # ---- groups ----
    def squads(self):
        """Commandable groups on foot: number -> last known place and strength."""
        self.log.update()
        found = {}
        for r in self.log.reports:
            if r["kind"] == "join" and r["data"].get("gk") == "group" and not r["data"].get("veh") and not r["data"].get("fix"):
                found[r["g"]] = {"n": r["data"].get("n", 0)}
        # A squad can report in up to SAMPLE_SEC before its men are sampled for the first time
        sampled = {m["g"] for m in self.log.men}
        found = {gid: squad for gid, squad in found.items() if gid in sampled}
        for gid in found:
            found[gid]["x"], found[gid]["z"] = self.place(gid)
        return found

    def place(self, gid):
        """Where the group really is (centre of its men)."""
        rows = [m for m in self.log.men if m["g"] == gid]
        if not rows:
            raise TestbedError(f"#{gid} has no men")
        last = rows[-1]["t"]
        rows = [m for m in rows if last - m["t"] < 0.5]
        return sum(m["x"] for m in rows) / len(rows), sum(m["z"] for m in rows) / len(rows)

    def nearest(self, x=5486, z=6087, count=1, men=2):
        """The squads closest to a point (default: Provins), at least that strong."""
        squads = {g: s for g, s in self.squads().items() if s["n"] >= men}
        ranked = sorted(squads, key=lambda g: (squads[g]["x"] - x) ** 2 + (squads[g]["z"] - z) ** 2)
        if len(ranked) < count:
            raise TestbedError(f"only {len(ranked)} squads with {men}+ men")
        return ranked[:count]

    def answers(self, seq):
        """What the leader said to that order: [kind, ...]"""
        return [r for r in self.log.reports if r["re"] == seq]

    def wait_answer(self, seq, kinds, limit=120):
        return self.wait_for(
            f"{'/'.join(kinds)} to order {seq}",
            lambda: next((r for r in self.answers(seq) if r["kind"] in kinds), None),
            limit,
        )

    # ---- for the checks ----
    def men(self, gid=None, since=None, until=None, side=None):
        """Samples of soldiers. side: "red" (the PL's), "blue" (the spawned US squads)."""
        return [
            m
            for m in self.log.men
            if (gid is None or m["g"] == gid)
            and (since is None or m["t"] >= since)
            and (until is None or m["t"] <= until)
            and (side is None or (m["g"] > 0) == (side == "red"))
        ]

    STOPPED = re.compile(r"^\s*(\d\d:\d\d:\d\d\.\d+).*suppression stopped \((.*?)\): .*? at <([-\d.]+) [-\d.]+ ([-\d.]+)>")

    def stop_reason(self, gid, t):
        """Why TS AI last stopped the squad's suppressive fire, in its own words ("" = never).
        TS AI logs the soldier and his place, not our number: he belongs to the squad sampled closest to it."""
        reason = ""
        for line in self.log.raw:
            m = self.STOPPED.match(line) if "suppression stopped" in line else None
            if not m or seconds(m[1]) > t:
                continue
            x, z = float(m[3]), float(m[4])
            near = [s for s in self.log.men if s["g"] > 0 and abs(s["t"] - seconds(m[1])) <= 4]
            who = min(near, key=lambda s: (s["x"] - x) ** 2 + (s["z"] - z) ** 2, default=None)
            if who and who["g"] == gid:
                reason = m[2]
        return reason


# --------------------------------------------------------------------------
# Starting and stopping everything a run needs
# --------------------------------------------------------------------------


def env_value(name):
    for file in (".env.local", ".env"):
        try:
            text = (WEB / file).read_text(encoding="utf-8")
        except FileNotFoundError:
            continue
        m = re.search(rf"^{name}=(.*)$", text, re.M)
        if m:
            return m[1].strip().strip("\"'")
    return ""


def answers(url):
    try:
        urllib.request.urlopen(url, timeout=60)
        return True
    except urllib.error.HTTPError:
        return True
    except OSError:
        return False


def stop_tree(proc):
    subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)


class Ground:
    """What all servers of a batch share: website, proxy, mods. Stops only what it started itself."""

    def __init__(self, near=False):
        self.near = near  # the mission's areas spawn only when players come near
        self.procs = []
        self.junction = None
        self.lock = None

    def __enter__(self):
        try:
            self._start()
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_):
        for proc in reversed(self.procs):
            stop_tree(proc)
        self.procs = []
        if self.junction and self.junction.exists():
            os.rmdir(self.junction)  # removes the link, not what it points at
        if self.lock:
            self.lock.close()

    def _start(self):
        WORK.mkdir(exist_ok=True)
        # Windows lets go of the lock by itself when this process dies
        lock = open(WORK / "lock", "w")
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            lock.close()
            raise TestbedError("the testbed is already running in another window") from None
        self.lock = lock
        for path in (SERVER / SERVER_EXE, WORKBENCH_ADDONS, GAME_ADDONS / BETTER_MARKERS, BUILDER / "generator"):
            if not path.exists():
                raise TestbedError(f"not found: {path}")
        # Left over when a batch was killed: the file with the website's password for the game
        for old in SERVERS.glob("*/profile/ts_replay.json"):
            old.unlink()
        self._website()
        self.mods()

    def _website(self):
        if env_value("DATABASE_URL"):
            raise TestbedError("web/.env.local has a DATABASE_URL: a test would write into that database")
        if not answers(SITE):
            say("starting the local website")
            # Web files edited while it was off leave a cache that makes the page reload without end
            shutil.rmtree(WEB / ".next" / "dev", ignore_errors=True)
            self._spawn(f"npm run dev -- -p {SITE_PORT}", "website.log", shell=True)
            for _ in range(60):
                nap(1)
                if answers(SITE):
                    break
            else:
                raise TestbedError("the local website did not start, see work/website.log")
        # The engine can't talk to `next dev` directly, see the head of that script.
        if not answers(f"http://127.0.0.1:{PROXY_PORT}/api/opfor/ZZTEST/sync"):
            self._spawn(["node", "scripts/wb-dev-proxy.mjs", str(SITE_PORT), str(PROXY_PORT)], "proxy.log")
            nap(1.5)

    def _spawn(self, command, log, shell=False):
        out = open(WORK / log, "w", encoding="utf-8")
        self.procs.append(subprocess.Popen(command, cwd=WEB, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, shell=shell))

    def mods(self):
        ADDONS.mkdir(parents=True, exist_ok=True)
        subprocess.run(["node", "build-mission.mjs", str(BUILDER), str(ADDONS / "AiTestbedMission")], cwd=HERE, check=True, stdout=subprocess.DEVNULL, env={**os.environ, **({"TESTBED_NEAR": "1"} if self.near else {})})
        shutil.copytree(HERE / "addon", ADDONS / "AiTestbed", dirs_exist_ok=True)
        link = ADDONS / BETTER_MARKERS
        if not link.exists():
            subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(GAME_ADDONS / BETTER_MARKERS)], check=True, capture_output=True)
        self.junction = link


class Rig:
    """One game server with a folder of its own."""

    _gate = threading.Lock()
    _last_start = 0.0

    def __init__(self, stream, settings, slot=1):
        self.stream = stream
        self.settings = settings
        self.profile = profile_of(slot)
        self.port = GAME_PORT + slot - 1
        self.proc = None
        self.log = None

    def __enter__(self):
        try:
            self._profile()
            self._server()
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_):
        if self.proc:
            stop_tree(self.proc)
            self.proc = None
        (self.profile / "ts_replay.json").unlink(missing_ok=True)

    def _profile(self):
        (self.profile / "TS_AI").mkdir(parents=True, exist_ok=True)
        (self.profile / "cmds.txt").unlink(missing_ok=True)
        shutil.rmtree(self.profile / "TS_Opfor", ignore_errors=True)  # written anew with the defaults
        ai = json.loads((HERE / "ai-settings.json").read_text(encoding="utf-8-sig"))
        ai.update({k: v for k, v in self.settings.items() if not k.startswith("opfor.")})
        ai["debug"] = True
        (self.profile / "TS_AI" / "settings.json").write_text(json.dumps(ai, indent=1), encoding="utf-8")
        opfor = {k.removeprefix("opfor."): v for k, v in self.settings.items() if k.startswith("opfor.")}
        if opfor:  # keys left out keep their default
            (self.profile / "TS_Opfor").mkdir(parents=True)
            (self.profile / "TS_Opfor" / "settings.json").write_text(json.dumps(opfor), encoding="utf-8")

        auth = base64.b64encode(f"{env_value('PLANNER_USER')}:{env_value('PLANNER_PASS')}".encode()).decode()
        replay = {"contextURL": f"http://127.0.0.1:{PROXY_PORT}/", "authBasic": auth}
        (self.profile / "ts_replay.json").write_text(json.dumps(replay), encoding="utf-8")

    def _server(self):
        with Rig._gate:
            nap(max(0.0, Rig._last_start + START_GAP_SEC - time.time()))
            Rig._last_start = time.time()
        say("starting the game server" + (" (navmesh streaming on)" if self.stream else ""))
        # -addr is not in the wiki (found in the program, 1.9). With -server the engine ignores -bindIP and
        # -bindPort and takes 0.0.0.0:2001, and a second server on that port closes itself.
        args = [
            str(SERVER / SERVER_EXE),
            "-gproj", str(ADDONS / "AiTestbedMission" / "addon.gproj"),
            "-addonsDir", f"{SERVER / 'addons'},{WORKBENCH_ADDONS},{ADDONS}",
            "-addr", f"127.0.0.1:{self.port}",
            "-server", "Worlds/AiTestbedMission.ent",
            "-MissionHeader", "Missions/AiTestbedMission.conf",
            "-profile", str(self.profile.parent),
            "-maxFPS", "60", "-logStats", str(STATS_SEC * 1000),
            "-rplEncodeAsLongJobs", "-nothrow",
        ]  # fmt: skip
        if not self.stream:
            args.append("-disableNavmeshStreaming")  # as on the TS server
        logs = self.profile.parent / "logs"
        before = set(logs.glob("*")) if logs.exists() else set()
        info = subprocess.STARTUPINFO()
        info.dwFlags = subprocess.STARTF_USESHOWWINDOW
        info.wShowWindow = 7  # minimised, without taking the focus
        self.proc = subprocess.Popen(args, cwd=SERVER, startupinfo=info, creationflags=subprocess.CREATE_NEW_CONSOLE)
        for _ in range(60):
            nap(1)
            new = [p for p in (set(logs.glob("*")) if logs.exists() else set()) - before if (p / "console.log").exists()]
            if new:
                self.log = Log(new[0] / "console.log")
                return
        raise TestbedError("the server wrote no log")

    def ready(self):
        """Waits for the link, takes the PL's seat, waits for the squads near Provins."""
        tb = Testbed(self.log, self.profile / "cmds.txt")
        end = time.time() + 180
        while not self.log.update().link:
            problems = self.log.problems()
            if problems:
                raise TestbedError("the mods did not load:\n  " + "\n  ".join(problems[:8]))
            if time.time() > end:
                raise TestbedError("no PL link after 3 minutes, see " + str(self.log.path))
            if self.proc.poll() is not None:
                raise TestbedError("the server closed by itself, see " + str(self.log.path))
            nap(1)
        loaded = "\n".join(self.log.raw)
        for mod in MUST_LOAD:
            if not re.search(rf"gproj: .*{re.escape(mod)}/addon\.gproj", loaded):
                raise TestbedError(f"{mod} is not loaded from the Workbench addons folder")

        tb.code, token = re.search(r"opfor/(\w+)\?k=(\w+)", self.log.link).groups()
        for _ in range(30):
            if tb.post("claim", {"k": token}).get("ok"):
                break
            nap(1)
        else:
            raise TestbedError("the PL seat could not be taken")
        say(f"session {tb.code}: waiting for the groups")
        near = 3
        if self.stream:
            # The toolkit's patrols do not spawn on a navmesh tile that is not loaded yet, only the
            # squads placed in the mission do: one in Provins, the others about 2 km away
            near = 1
        tb.wait_for(
            f"3 squads on foot, {near} of them near Provins",
            lambda: len(squads := tb.squads()) >= 3 and len([s for s in squads.values() if abs(s["x"] - 5486) < 500 and abs(s["z"] - 6087) < 500]) >= near,
            240,
        )
        return tb


# --------------------------------------------------------------------------
# Report
# --------------------------------------------------------------------------


def report(tb, scenario, out=print):
    """A line per sample: who fires at a place, who bounds, what was said and ordered."""
    zero = tb.marks.get(scenario.zero, min(tb.marks.values(), default=0)) if tb.marks else 0
    rows = [(t, 0, text) for t, text in tb.note]
    for r in tb.log.reports:
        if r["g"] > 0 and r["kind"] != "join":
            data = {k: v for k, v in r["data"].items() if k not in ("v", "tone", "mood", "veh")}
            rows.append((r["t"], 1, f"   #{r['g']} says {r['kind']}{' to ' + str(r['re']) if r['re'] else ''} {data}"))
    samples = {}
    for m in tb.log.men:
        if m["g"] > 0 and (m.get("area") or m.get("role")):
            samples.setdefault((round(m["t"]), m["g"]), []).append(m)
    for (t, gid), men in samples.items():
        cover = [m for m in men if m.get("role") == 2]
        bound = [m for m in men if m.get("role") == 1]
        fire = [m for m in men if m.get("area") and not m.get("held")]
        one = men[0]
        text = f"      #{gid} {len(fire)} fire at a place"
        if cover or bound:
            text += f" | cover {len(cover)} ({len([m for m in cover if m in fire])} firing)"
            if bound:
                text += f", {len(bound)} bounding, first at {min(m['toenemy'] for m in bound)} m"
        text += f" | enemy {one.get('alive')} alive {one.get('dead')} dead, last sign {one.get('age')} s ago"
        text += "".join(f" {flag}" for flag, key in (("CEASED", "ceased"), ("HELD", "held")) if one.get(key))
        rows.append((t, 2, text))
    for t, _, text in sorted(rows, key=lambda r: (r[0], r[1])):
        if t >= zero - 60:
            out(f"{t - zero:+6.0f}{text if text.startswith(' ') else '  ' + text}")


def verdict(results):
    """FAIL beats UNCLEAR beats PASS. None = the run never put the AI to the test."""
    if any(good is False for _, good, _ in results):
        return "FAIL"
    if any(good is None for _, good, _ in results):
        return "UNCLEAR"
    return "PASS"


def frame_rate(tb):
    """(line for the report, is it too low?) from the first mark on: loading the world is always slow."""
    start = min(tb.marks.values(), default=0)
    values = [fps for t, fps in tb.log.fps if t >= start]
    if not values:
        return "Frame rate: not measured", False
    average, lowest = sum(values) / len(values), min(values)
    low = [v for v in values if v < LOW_FPS]
    text = f"Frame rate: {average:.0f} on average, {lowest:.0f} in the worst stretch"
    if low:
        text = f"WARNING  {text}. Below {LOW_FPS} in {len(low)} of {len(values)} samples: the AI was slow, don't trust the times. Try fewer --jobs."
    return text, bool(low)


def finish(tb, scenario, rig, folder):
    tb.log.update()
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copy2(tb.log.path, folder / "console.log")
    state = {"scenario": scenario.name, "stream": rig.stream, "settings": rig.settings, "marks": tb.marks, "note": tb.note, "data": tb.data}
    (folder / "run.json").write_text(json.dumps(state, indent=1), encoding="utf-8")
    return write_report(tb, scenario, folder)


def write_report(tb, scenario, folder):
    """Returns the verdict and whether the frame rate was too low."""
    problems = tb.log.problems()
    results = scenario.check(tb) + [("no script errors of ours", not problems, "; ".join(problems[:2]))]
    unknown = tb.log.resources()
    if unknown:
        results.append(("no unknown resources of ours", False, "; ".join(unknown[:2])))
    fps, slow = frame_rate(tb)
    lines = [f"{scenario.name}: {scenario.about}", ""]
    for name, good, detail in results:
        lines.append(f"{'UNCLEAR' if good is None else 'PASS' if good else 'FAIL'}  {name}" + (f": {detail}" if detail else ""))
    lines.append(fps)
    show("\n".join([f"---- {folder.name}: {verdict(results)}"] + lines[2:] + [f"      {folder / 'report.txt'}"]))
    lines.append("\nSeconds count from: " + str(scenario.zero))
    report(tb, scenario, lines.append)
    (folder / "report.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return verdict(results), slow


# --------------------------------------------------------------------------
# Command line
# --------------------------------------------------------------------------


def parse_setting(text):
    key, _, value = text.partition("=")
    if not value:
        raise argparse.ArgumentTypeError("use key=value")
    try:
        return key, json.loads(value)
    except json.JSONDecodeError:
        return key, value


def load_run(folder):
    state = json.loads((folder / "run.json").read_text(encoding="utf-8"))
    tb = Testbed(Log(folder / "console.log").update(), None)
    tb.marks, tb.note, tb.data = state["marks"], state["note"], state["data"]
    return tb, state["scenario"]


def play(scenario, stream, settings, slots):
    """One run on the next free server. Returns (verdict, was it slow)."""
    slot = slots.get()
    _here.label = f"{slot} {scenario.name}{':stream' if stream else ''}"
    rig = Rig(stream, settings, slot)
    try:
        if stopping.is_set():
            raise Stopped()
        with rig:
            for line in getattr(scenario, "early", ()):  # carried out as soon as Opfor PL is open
                with open(rig.profile / "cmds.txt", "a", encoding="utf-8", newline="\n") as f:
                    f.write(line + "\n")
            tb = rig.ready()
            stamp = f"{datetime.datetime.now():%Y-%m-%d_%H-%M-%S}_{slot}_{scenario.name}{'-stream' if stream else ''}"
            scenario.play(tb)
            return finish(tb, scenario, rig, RUNS / stamp)
    except TestbedError as e:
        say(f"could not finish: {e}" + (f"\n          log: {rig.log.path}" if rig.log else ""))
        return "BROKEN", False
    finally:
        slots.put(slot)


def batch(work, jobs):
    """work: [(name, scenario, stream, settings)]. Prints a table, returns the exit code."""
    room = max(1, int((free_gb() - GB_KEEP_FREE) / GB_PER_SERVER))
    count = min(jobs, len(work), room)
    if room < min(jobs, len(work)):
        say(f"only {free_gb():.0f} GB of memory free: {count} at once instead of {min(jobs, len(work))}")
    say(f"{len(work)} runs, {count} at once")
    slots = queue.Queue()
    for slot in range(1, count + 1):
        slots.put(slot)
    results = [None] * len(work)
    todo = queue.Queue()
    for item in enumerate(work):
        todo.put(item)

    def worker():
        while not stopping.is_set():
            try:
                index, (_, scenario, stream, settings) = todo.get_nowait()
            except queue.Empty:
                return
            try:
                results[index] = play(scenario, stream, settings, slots)
            except Stopped:
                return
            except Exception as e:  # a bug in a scenario must not leave the others without a result
                say(f"broke down: {type(e).__name__}: {e}")
                results[index] = ("BROKEN", False)

    near = {getattr(scenario, "near_mission", False) for _, scenario, _, _ in work}
    if len(near) > 1:
        raise TestbedError("nearmission needs a mission of its own: run it alone")
    with Ground(near.pop()):
        threads = [threading.Thread(target=worker) for _ in range(count)]
        for thread in threads:
            thread.start()
        try:
            while any(thread.is_alive() for thread in threads):
                time.sleep(0.3)
        except KeyboardInterrupt:
            say("stopping")
            raise
        finally:
            stopping.set()
            for thread in threads:
                thread.join()

    code = 0
    show("")
    for name, group in itertools.groupby(sorted(zip([w[0] for w in work], results), key=lambda x: x[0]), key=lambda x: x[0]):
        got = [r for _, r in group]
        words = [v for v, _ in got]
        good = "PASS" in words and not {"FAIL", "BROKEN"} & set(words)
        if not good:
            code = 1
        slow = sum(low for _, low in got)
        note = f"  (frame rate too low in {slow})" if slow else ""
        show(f"{name:16} {', '.join(f'{words.count(w)} {w}' for w in ('PASS', 'UNCLEAR', 'FAIL', 'BROKEN') if w in words)}{note}")
    return code


def main():
    sys.stdout.reconfigure(errors="replace")  # Cyrillic into a file or an old console
    from scenarios import SCENARIOS

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="what", required=True)
    sub.add_parser("list")
    p = sub.add_parser("run")
    p.add_argument("names", nargs="+", help='scenarios, "name:stream" for navmesh streaming, or "all"')
    p.add_argument("--jobs", type=int, default=JOBS, help=f"servers at once (default {JOBS})")
    p.add_argument("--times", type=int, default=1, help="play each scenario this often")
    q = sub.add_parser("free")
    q.add_argument("--minutes", type=float, default=15)
    for it in (p, q):
        it.add_argument("--stream", action="store_true", help="navmesh streaming on for all (Workbench, most servers)")
        it.add_argument("--set", action="append", default=[], type=parse_setting, metavar="KEY=VALUE", help="TS AI setting, or opfor.KEY=VALUE for one of Opfor PL")
    r = sub.add_parser("report")
    r.add_argument("folder", nargs="?")
    c = sub.add_parser("cmd")
    c.add_argument("words", nargs="+")
    a = parser.parse_args()

    if a.what == "list":
        for s in SCENARIOS.values():
            print(f"{s.name:10} ~{s.minutes} min  {s.about}")
        return 0
    if a.what == "cmd":
        with open(profile_of(1) / "cmds.txt", "a", encoding="utf-8", newline="\n") as f:
            f.write(" ".join(a.words) + "\n")
        return 0
    if a.what == "report":
        folder = Path(a.folder) if a.folder else max(RUNS.glob("*"), key=lambda f: f.stat().st_mtime, default=None)
        if not folder:
            raise TestbedError("no runs yet")
        tb, name = load_run(folder)
        write_report(tb, SCENARIOS[name], folder)
        print((folder / "report.txt").read_text(encoding="utf-8"))
        return 0
    if a.what == "free":
        with Ground(), Rig(a.stream, dict(a.set)) as rig:
            tb = rig.ready()
            link = f"{SITE}/opfor/{tb.code}"
            say(f"running for {a.minutes:g} minutes. PL page: {link}")
            say(f"squads: { {g: (round(s['x']), round(s['z']), s['n']) for g, s in tb.squads().items()} }")
            say(f"log: {tb.log.path}")
            time.sleep(a.minutes * 60)
        return 0

    everything = [*(n for n, s in SCENARIOS.items() if not getattr(s, "extra", False)), "orders:stream"]
    names = [n for name in a.names for n in (everything if name == "all" else [name])]
    work = []
    for name in names:
        base, _, mode = name.partition(":")
        if base not in SCENARIOS or mode not in ("", "stream"):
            raise TestbedError(f"no such scenario: {name}. See: python testbed.py list")
        work.append((name, SCENARIOS[base], a.stream or mode == "stream", dict(a.set)))
    return batch(work * max(1, a.times), max(1, a.jobs))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except TestbedError as e:
        say(str(e))
        sys.exit(2)
    except KeyboardInterrupt:
        sys.exit(130)

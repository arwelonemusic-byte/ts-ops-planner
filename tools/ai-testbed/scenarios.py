"""The scenarios. Each is a class with

  name, about, minutes   for `testbed.py list`
  zero                   the mark the report counts its seconds from
  play(tb)               what happens; tb = Testbed in testbed.py
  tb.data                a dict for what check() has to know from play()
  check(tb)              [(what is expected, True/False/None, measured), ...]
                         None = this run never put it to the test (UNCLEAR, play it again)

Fights are never the same twice: check limits with some room, and run a
scenario again before believing a single surprising result.
"""

import random
import re


def distance(x, z, x2, z2):
    return ((x - x2) ** 2 + (z - z2) ** 2) ** 0.5


def seconds_of(line):
    """The time a line of console.log starts with, in seconds since midnight; 0 = it has none."""
    h, _, rest = line.strip().split(" ")[0].partition(":")
    m, _, s = rest.partition(":")
    try:
        return int(h) * 3600 + int(m) * 60 + float(s)
    except ValueError:
        return 0


def area_fire(tb, since, until=None, gid=None, side="red"):
    """Samples of soldiers who really fire at a place, normally the PL's."""
    return [m for m in tb.men(gid, since, until, side) if m.get("area") and not m.get("held")]


def last_fire(tb, mark, side="red"):
    """Seconds from the mark until the last of them stopped, 0 = nobody fired."""
    t = tb.marks[mark]
    return max((m["t"] - t for m in area_fire(tb, t, side=side)), default=0)


def pushing(tb):
    """Has a squad split into a covering and a bounding half?"""
    roles = {}
    for m in tb.men(side="red")[-200:]:
        roles.setdefault(m["g"], set()).add(m.get("role"))
    return any({1, 2} <= r for r in roles.values())


def lose_enemy_in_push(tb, mark):
    """A US squad 190 m away, one squad attacks it, and in the middle of the push the US squad is taken
    5 km away alive. Closer than that it often ends in close combat, without suppressive fire."""
    (gid,) = tb.nearest(men=5)
    x, z = tb.place(gid)
    x, z = x - 120, z + 150
    tb.cmd("us", round(x), round(z), round(x), round(z))
    tb.wait(6)
    tb.order(gid, "sd", x=x, z=z)
    tb.wait_for("a group that bounds and covers", lambda: pushing(tb), 60)
    tb.wait(6)
    tb.mark(mark)
    tb.cmd("hideus")
    tb.wait(130)


def meet_enemy(tb):
    """A US squad about 145 m from a squad near Provins, two attack it, somebody fires at that place.
    Close enough for suppressBlindRadius (220 m): further off a man only fires at what he sees himself.
    The place has to follow the squad, patrols walk somewhere else in every run. And they need the order
    to go there: 145 m apart in a town they may never see each other."""
    (gid,) = tb.nearest(men=5)
    x, z = tb.place(gid)
    x, z = round(x - 90), round(z + 112)
    tb.cmd("us", x, z, x, z)
    tb.wait(6)
    for gid in tb.nearest(x, z, count=2, men=4):
        tb.order(gid, "sd", x=x, z=z)
    tb.wait_for("somebody fires at a place", lambda: tb.log.men and area_fire(tb, tb.log.men[-1]["t"] - 4), 150)


class Orders:
    name = "orders"
    about = "far orders are accepted and end at the right place (try it with --stream too)"
    minutes = 7
    zero = "orders given"
    # The defend point is the one that was refused in the first playtest.
    DEFEND = (5355, 6298, 40)

    def play(self, tb):
        a, b, c = tb.nearest(count=3)
        bx, bz = tb.place(b)
        cx, cz = tb.place(c)
        tb.mark(self.zero)
        x, z, r = self.DEFEND
        tb.data["targets"] = [[a, x, z, r], [b, bx - 420, bz + 60, 30], [c, cx - 80, cz + 270, 60]]
        self._wait(tb, tb.order(a, "defend", x=x, z=z, r=r))
        self._wait(tb, tb.order(b, "move", x=bx - 420, z=bz + 60))
        self._wait(tb, tb.order(c, "sd", x=cx - 80, z=cz + 270))
        tb.wait(260)

    def _wait(self, tb, seq):
        tb.wait_answer(seq, ("ack", "refuse", "arrived"), 60)

    def check(self, tb):
        out = []
        for gid, x, z, limit in tb.data["targets"]:
            said = [r for r in tb.log.reports if r["g"] == gid and r["kind"] in ("arrived", "clear", "refuse", "stuck")]
            end = next((r for r in said if r["t"] > tb.marks[self.zero]), None)
            good = end is not None and end["kind"] in ("arrived", "clear")
            off = distance(end["data"]["px"], end["data"]["pz"], x, z) if good else 0
            detail = f"{end['kind']} after {end['t'] - tb.marks[self.zero]:.0f} s, {off:.0f} m off" if good else (end or {}).get("kind", "no answer")
            out.append((f"#{gid} gets to {x:.0f} {z:.0f}", good and off <= limit, detail))
        return out


class Push:
    name = "push"
    about = "covering fire lasts until the bounding half is on the position, even when the enemy is out of sight"
    minutes = 6
    zero = "enemy out of sight"

    def play(self, tb):
        lose_enemy_in_push(tb, self.zero)

    def check(self, tb):
        """For every group: samples with a covering half, from the moment the enemy is gone until the
        bounding half is there. Firing starts and stops for a moment when the halves swap. It may also
        end early because men of another squad are next to the enemy: that is wanted, not a failure."""
        t0 = tb.marks[self.zero]
        out = []
        for gid in sorted({m["g"] for m in tb.men(since=t0, side="red") if m.get("role") == 2}):
            times = {}
            for m in tb.men(gid, t0 + 6):
                times.setdefault(round(m["t"]), []).append(m)
            silent = longest = samples = 0
            there = friends = None
            for t, men in sorted(times.items()):
                cover = [m for m in men if m.get("role") == 2]
                bound = [m for m in men if m.get("role") == 1]
                if not cover or not bound:
                    continue
                if min(m["toenemy"] for m in bound) <= 25 or cover[0].get("ceased"):
                    there = t
                    break
                if any(m.get("held") for m in cover) and tb.stop_reason(gid, t + 1).startswith("friends"):
                    friends = t
                    break
                if all("Heal" in str(m.get("act")) for m in cover):
                    continue  # patching somebody up comes first, that is no fault
                samples += 1
                silent = 0 if any(m.get("area") and not m.get("held") for m in cover) else silent + 1
                longest = max(longest, silent)
            if samples < 4:
                continue  # hardly any push to judge
            when = "never got there"
            if there:
                when = f"on the position after {there - t0:.0f} s"
            elif friends:
                when = f"another squad was at the enemy after {friends - t0:.0f} s"
            out.append((f"#{gid} is covered all the way", longest <= 4, f"{when}, longest pause {longest * 3} s"))
        return out or [("a push long enough to judge", None, "")]


class Dead:
    name = "dead"
    about = "suppressive fire ends about 30 s after everybody there is dead"
    minutes = 6
    zero = "enemy dead"

    def play(self, tb):
        tb.cmd("us", 5230, 6360, 5400, 6200)
        tb.wait(75)
        for gid in tb.nearest(count=2):
            tb.order(gid, "sd", x=5300, z=6300)
        tb.wait_for("somebody fires at a place", lambda: area_fire(tb, tb.log.men[-1]["t"] - 4), 90)
        tb.mark(self.zero)
        tb.cmd("killus")
        tb.wait(125)

    def check(self, tb):
        last = last_fire(tb, self.zero)
        # Without the rule fire ends too, once the bounding half gets close: 45 s when tried on 2026-12-27
        gids = {m["g"] for m in area_fire(tb, tb.marks[self.zero])}
        right = [g for g in sorted(gids) if tb.stop_reason(g, float("inf")).startswith("everybody")]
        return [
            ("fire ends within 40 s", last <= 40, f"last shots after {last:.0f} s"),
            ("because everybody is dead", bool(right) or None, ", ".join(f"#{g}" for g in right) or "another reason"),
        ]


class Gone:
    name = "gone"
    about = "suppressive fire ends about 90 s after the last sign of an enemy who is still alive"
    minutes = 6
    zero = "enemy gone"
    # The same fight as `push`, but the squad to watch is the US one. Taken 5 km away it goes on firing at
    # the last known place, and nothing but the time limit can stop it. The PL's squads are on that place after
    # about a minute and stop for that reason; without fire and maneuver they go and look after 12 s.

    def play(self, tb):
        lose_enemy_in_push(tb, self.zero)

    def check(self, tb):
        us, ours = last_fire(tb, self.zero, "blue"), last_fire(tb, self.zero)
        return [
            ("the time limit was put to the test", us >= 75 or None, f"the US squad fired for {us:.0f} s"),
            ("its fire ends within 100 s", us <= 100, f"last shots after {us:.0f} s"),
            # Covering fire for a push may outlast the 90 s, the contact itself is forgotten after 120 s
            ("the PL's squads stop within 125 s", ours <= 125, f"last shots after {ours:.0f} s"),
        ]


class HoldFire:
    name = "holdfire"
    about = "a squad told to hold fire stops shooting as soon as it has confirmed"
    minutes = 5
    zero = "hold fire ordered"

    def play(self, tb):
        meet_enemy(tb)
        tb.mark(self.zero)
        for gid in tb.nearest(count=3):
            tb.order(gid, "roe", roe="red")
        tb.wait(80)

    def check(self, tb):
        out = []
        fired = False
        t0 = tb.marks[self.zero]
        for r in tb.log.reports:
            if r["kind"] != "ack" or r["data"].get("roe") != "red":
                continue
            before = len(area_fire(tb, t0 - 30, r["t"], r["g"]))
            fired = fired or before > 0
            after = [m["t"] - r["t"] for m in area_fire(tb, r["t"] + 4, None, r["g"])]
            out.append((f"#{r['g']} is quiet after confirming", not after, f"{before} samples of fire before, {len(after)} after"))
        # A squad that never fired proves nothing by being quiet
        return out + [("a squad that was firing confirmed", fired or None, "")]


class Withdraw:
    name = "withdraw"
    about = "a withdrawing squad sprints, a moving one does not"
    minutes = 5
    zero = "orders given"

    def play(self, tb):
        a, b = tb.nearest(count=2)
        tb.mark(self.zero)
        tb.order(a, "withdraw", x=5300, z=5780)
        tb.order(b, "move", x=5300, z=5700)
        tb.wait(110)

    def check(self, tb):
        speeds = {}
        for kind in ("withdraw", "move"):
            # Under way for 9 to 50 s, the two fastest men: the others may be stuck behind them
            start = next((g["t"] for g in tb.log.groups if g["task"] == kind and g["phase"] == 1), None)
            rows = [
                m["speed"]
                for g in tb.log.groups
                if start and g["task"] == kind and g["phase"] == 1 and start + 9 <= g["t"] <= start + 50
                for m in sorted(tb.men(g["g"], g["t"] - 0.6, g["t"] + 0.1), key=lambda m: -m["speed"])[:2]
            ]
            speeds[kind] = sum(rows) / len(rows) if rows else 0
        w, m = speeds["withdraw"], speeds["move"]
        return [
            ("the withdrawal is a sprint (4.8 m/s or more)", w >= 4.8, f"{w:.1f} m/s"),
            ("a move is slower", 0 < m < w - 0.7, f"{m:.1f} m/s"),
        ]


class Defend:
    name = "defend"
    about = "a squad told to defend really does: posts, cover and a man on the machine gun"
    minutes = 8
    zero = "both in place"
    FIELD = (5150, 6330)  # open ground: in the middle of Provins men get stuck and never reach a gun
    DEFENDS = ("SCR_AIDefendBehavior", "SCR_AIPerformActionBehavior")

    def play(self, tb):
        a, b = tb.nearest(count=2)
        tb.data["squads"] = [a, b]
        first = tb.order(a, "defend", x=5355, z=6298, r=40)
        x, z = self.FIELD
        tb.wait_answer(tb.order(b, "move", x=x, z=z), ("arrived",), 300)
        tb.cmd("tripod", b)
        tb.wait(3)
        x, z = tb.place(b)
        second = tb.order(b, "defend", x=x, z=z, r=40)
        for seq in (first, second):
            tb.wait_answer(seq, ("arrived",), 240)
        tb.mark(self.zero)
        tb.wait(120)

    def check(self, tb):
        """The group's own activity proves nothing: until 2026-12-27 it said "defend" while the men stood idle."""
        out = []
        t0 = tb.marks[self.zero]
        a, b = tb.data["squads"]
        for gid in (a, b):
            men = tb.men(gid, t0 + 20)
            busy = [m for m in men if m.get("act") in self.DEFENDS or m.get("gun")]
            share = 100 * len(busy) / len(men) if men else 0
            out.append((f"#{gid} defends", share >= 80, f"{share:.0f} % of the samples"))
        manned = {round(m["t"]) for m in tb.men(b, t0 + 20) if m.get("gun")}
        times = {round(m["t"]) for m in tb.men(b, t0 + 20)}
        share = 100 * len(manned) / len(times) if times else 0
        out.append((f"#{b} has a man on the gun", share >= 80, f"{share:.0f} % of the time"))
        return out


class Straggler(Defend):
    name = "straggler"
    about = "one man of a squad is stuck far behind: the others defend all the same, all round with a gun and along a line"
    minutes = 7
    START = [(5264, 6257), (5230, 6290)]  # both walk about 130 m over open ground
    AREA = (5150, 6330)
    LINE = [5090, 6400, 5130, 6430]

    def play(self, tb):
        tb.cmd("fiafriends")
        a, b = (Roads._squad(tb, *p) for p in self.START)
        tb.data["squads"] = [a, b]
        tb.wait(5)
        for gid in (a, b):
            tb.cmd("pinone", gid)
        tb.wait(3)
        tb.cmd("tripod", a)
        tb.wait(3)
        first = tb.order(a, "move", x=self.AREA[0], z=self.AREA[1])
        second = tb.order(b, "defend", pts=self.LINE, dir=315)
        tb.wait_answer(first, ("arrived",), 240)
        tb.cmd("tripod", a)
        tb.wait(3)
        first = tb.order(a, "defend", x=self.AREA[0], z=self.AREA[1], r=40)
        for seq in (first, second):
            tb.wait_answer(seq, ("arrived",), 240)
        tb.mark(self.zero)
        tb.wait(120)

    def check(self, tb):
        pinned = {}
        for line in tb.log.raw:
            if "[TB] PINNED " in line:
                g, i = (int(p.split("=")[1]) for p in line.split("[TB] PINNED ")[1].split())
                pinned[g] = i
        t0, out = tb.marks[self.zero], []
        a, b = tb.data["squads"]
        for gid, what, (x, z) in ((a, "all round", self.AREA), (b, "along a line", (5110, 6415))):
            stuck = [m for m in tb.men(gid, t0 + 20) if m["id"] == pinned.get(gid)]
            far = min((distance(m["x"], m["z"], x, z) for m in stuck), default=0)
            out.append((f"#{gid} has a man stuck outside", far > 60 or None, f"{far:.0f} m away"))
            men = [m for m in tb.men(gid, t0 + 20) if m["id"] != pinned.get(gid)]
            busy = [m for m in men if m.get("act") in self.DEFENDS or m.get("gun")]
            share = 100 * len(busy) / len(men) if men else 0
            out.append((f"#{gid}, {what}: the others defend", share >= 80, f"{share:.0f} % of the samples"))
        manned = {round(m["t"]) for m in tb.men(a, t0 + 20) if m.get("gun")}
        times = {round(m["t"]) for m in tb.men(a, t0 + 20)}
        share = 100 * len(manned) / len(times) if times else 0
        out.append((f"#{a} has a man on the gun", share >= 80, f"{share:.0f} % of the time"))
        return out


class RunIn:
    name = "runin"
    about = "at the end of a move every man runs to his first place, also the last ones; later, after a relaxed move and when they are in place already, they walk"
    minutes = 9
    zero = "orders given"
    DEFENDS = Defend.DEFENDS
    AREA = (5150, 6330)

    def play(self, tb):
        tb.cmd("fiafriends")
        a, b, c, d = (Roads._squad(tb, *p) for p in ((5264, 6257), (5230, 6290), (5250, 6225), (5290, 6300)))
        tb.data["squads"] = [a, b, c, d]
        tb.wait(5)
        tb.mark(self.zero)
        x, z = self.AREA
        seqs = [
            tb.order(a, "defend", x=x, z=z, r=40),
            tb.order(b, "defend", pts=[5090, 6400, 5130, 6430], dir=315),
            tb.order(c, "move", x=5120, z=6260, slow=1),
            tb.order(d, "move", x=5200, z=6390),
        ]
        for seq in seqs:
            tb.wait_answer(seq, ("arrived", "stuck", "refuse"), 240)
        tb.wait(190)  # they have changed their places by then
        tb.mark("again")
        tb.wait_answer(tb.order(a, "defend", x=x, z=z, r=40), ("arrived",), 60)
        tb.wait(60)

    def _paces(self, tb, gid, since, until=None):
        """Speeds on the way to the first place, and those from 25 s after a man got there."""
        held = next((g["t"] for g in tb.log.groups if g["g"] == gid and g["t"] > since and g["phase"] == 3), None)
        first, later, longest = [], [], 0
        if held is None:
            return first, later, longest
        rows = {}
        for m in tb.men(gid, held, until):
            if m.get("act") in self.DEFENDS:
                rows.setdefault(m["id"], []).append(m)
        for ms in rows.values():
            # In place = has moved and then stood still for two samples, or never moved at all
            there = next((i for i in range(1, len(ms)) if ms[i]["speed"] < 0.3 and ms[i - 1]["speed"] < 0.3 and ms[i]["t"] - held > 6), len(ms))
            first += [m["speed"] for m in ms[:there] if m["speed"] > 0.5]
            if there < len(ms):
                longest = max(longest, ms[there]["t"] - held)
                later += [m["speed"] for m in ms[there:] if m["speed"] > 0.5 and m["t"] > ms[there]["t"] + 25]
        return first, later, longest

    def check(self, tb):
        t0, t1 = tb.marks[self.zero], tb.marks["again"]
        a, b, c, d = tb.data["squads"]
        out = []
        for gid, what, runs in ((a, "area", True), (b, "line", True), (d, "end of a move", True), (c, "end of a relaxed move", False)):
            first, later, longest = self._paces(tb, gid, t0, t1)
            pace = middle(first)
            good = pace >= 2.2 if runs else pace <= 1.9
            out.append((f"#{gid}, {what}: they {'run' if runs else 'walk'} to their places", good if len(first) >= 5 else None, f"{pace:.1f} m/s in {len(first)} samples, the last one there after {longest:.0f} s"))
            if runs and gid != b:  # on a line they keep their spots
                out.append((f"#{gid}, {what}: later they walk", middle(later) <= 1.9 if len(later) >= 5 else None, f"{middle(later):.1f} m/s in {len(later)} samples"))
        moved = [m["speed"] for m in tb.men(a, t1 + 8) if m["speed"] > 0.5 and m.get("act") in self.DEFENDS]
        out.append((f"#{a}, ordered to defend where it is: walks", middle(moved) <= 1.9 if len(moved) >= 5 else None, f"{middle(moved):.1f} m/s in {len(moved)} samples"))
        return out


class GunsByGame(Defend):
    name = "guns"
    about = "like defend, but only the game itself may man the gun: PASS = our own code for that is not needed"
    extra = True  # not in "all"

    def play(self, tb):
        tb.cmd("noguns")
        super().play(tb)


def off_line(m, line):
    """Metres from a soldier to a line from end to end."""
    x0, z0, x1, z1 = line
    dx, dz = x1 - x0, z1 - z0
    share = max(0, min(1, ((m["x"] - x0) * dx + (m["z"] - z0) * dz) / (dx * dx + dz * dz)))
    return distance(m["x"], m["z"], x0 + share * dx, z0 + share * dz)


def middle(values):
    return sorted(values)[len(values) // 2] if values else 0


class Watch:
    name = "watch"
    about = "a defence that watches one side: along a treeline, and in an area; then the line is attacked from the front"
    minutes = 11
    zero = "both in place"
    LINE = (5078, 6212, 5138, 6236)  # wood edge west of Provins
    FACING = 340
    AREA = (5355, 6298, 40)
    SIDE = 315
    FROM = (5035, 6425)  # where the enemy comes from
    BOTH = True
    ROUND = False  # for comparison: the game's own defence, all round

    def play(self, tb):
        a, b = tb.nearest(count=2, men=4)
        tb.data["squads"] = [a, b]
        x, z, r = self.AREA
        how = {"x": 5108, "z": 6224, "r": 45} if self.ROUND else {"pts": list(self.LINE), "dir": self.FACING}
        seqs = [tb.order(a, "defend", **how)]
        if self.BOTH:
            seqs.append(tb.order(b, "defend", x=x, z=z, r=r, dir=self.SIDE))
        for seq in seqs:
            tb.wait_answer(seq, ("arrived",), 300)
        tb.wait(45)
        tb.mark(self.zero)
        tb.wait(150)
        tb.mark("attack")
        tb.cmd("us", *self.FROM, 5108, 6224)
        tb.wait(170)

    def check(self, tb):
        t0, t1 = tb.marks[self.zero], tb.marks["attack"]
        a, b = tb.data["squads"]
        men = tb.men(a, t0, t1)
        off = middle([off_line(m, self.LINE) for m in men])
        x0, z0, x1, z1 = self.LINE
        spread = [((m["x"] - x0) * (x1 - x0) + (m["z"] - z0) * (z1 - z0)) / distance(*self.LINE) for m in men]
        # The two men at the ends look 45 degrees outwards, the others straight ahead
        left = [m for m, at in zip(men, spread) if at < 8]
        right = [m for m, at in zip(men, spread) if at > distance(*self.LINE) - 8]
        between = [m for m in men if m not in left and m not in right]
        looks = [
            (f"#{a}, men between the ends, watch the ordered side", between, self.FACING, 60, 85),
            (f"#{a}, man at the left end, looks outwards", left, self.FACING - 45, 40, 70),
            (f"#{a}, man at the right end, looks outwards", right, self.FACING + 45, 40, 70),
        ]
        if self.BOTH:
            looks.append((f"#{b} watches the ordered side", tb.men(b, t0, t1), self.SIDE, 60, 70))
        out = []
        for what, seen, facing, within, limit in looks:
            good = [m for m in seen if abs((m["look"] - facing + 180) % 360 - 180) <= within]
            share = 100 * len(good) / len(seen) if seen else 0
            out.append((what, share >= limit, f"{share:.0f} % of {len(seen)} samples"))
        cover = 100 * sum(1 for m in men if m.get("cover")) / len(men) if men else 0
        out.append((f"#{a} is on the line", off <= 6, f"{off:.0f} m off, {cover:.0f} % in cover"))
        out.append((f"#{a} uses all of it", bool(men) and max(spread) - min(spread) >= 45, f"{max(spread) - min(spread):.0f} m from first to last man" if men else ""))
        fight = [off_line(m, self.LINE) for m in tb.men(a, t1 + 30) if m.get("fit")]
        out.append((f"#{a} stays there under attack", middle(fight) <= 15 if fight else None, f"{middle(fight):.0f} m off, furthest {max(fight, default=0):.0f} m"))
        return out


class Flank(Watch):
    name = "flank"
    about = "the treeline of watch, attacked from its open end"
    extra = True  # not in "all"
    FROM = (5235, 6276)  # 100 m from it: further off they find somebody else to shoot at
    BOTH = False

    def check(self, tb):
        out = [] if self.ROUND else super().check(tb)
        a, t1 = tb.data["squads"][0], tb.marks["attack"]
        shoots = [m for m in tb.men(a, t1) if "Attack" in str(m.get("act")) or "Suppress" in str(m.get("act")) or m.get("area")]
        told = [r["kind"] for r in tb.log.reports if r["g"] == a and r["t"] > t1 and r["kind"] in ("contact", "fire", "casualty")]
        out.append((f"#{a} fights back", bool(shoots) if told else None, f"{len(shoots)} samples, reports: {', '.join(told) or 'none, nobody attacked them'}"))
        end = max(m["t"] for m in tb.log.men)
        left, us = (len({m["i"] for m in tb.men(g, end - 4) if m.get("fit")}) for g in (a, -1))
        out.append(("men on their feet at the end", True, f"line {left}, enemy {us}"))
        return out


class FlankRound(Flank):
    name = "flankround"
    about = "the same attack on the game's own defence, all round: what flank has to be measured against"
    ROUND = True


class Route:
    name = "route"
    about = "a move over several points, and a patrol that goes round at a walk and ends its round after /opforpl off"
    minutes = 13
    zero = "orders given"

    def play(self, tb):
        a, b = tb.nearest(count=2, men=4)
        x, z = tb.place(a)
        route = [(x - 150, z + 30), (x - 280, z + 100), (x - 420, z + 60)]
        x, z = tb.place(b)
        patrol = [(x + 45, z + 45), (x - 45, z + 45), (x, z - 45)]
        tb.mark(self.zero)
        tb.data["orders"] = [
            [a, tb.order(a, "move", pts=[round(v) for p in route for v in p]), route],
            [b, tb.order(b, "move", pts=[round(v) for p in patrol for v in p], cycle=1, slow=1), patrol],
        ]
        tb.wait_answer(tb.data["orders"][0][1], ("arrived", "stuck", "refuse"), 420)
        tb.wait_for("a whole round", lambda: any(g["g"] == b and g["lap"] >= 2 for g in tb.log.groups), 600)
        x, z = tb.place(b)
        tb.cmd("player", round(x), round(z))  # with nobody near the game takes the squad away with its zone
        tb.wait(3)
        tb.mark("off")
        tb.cmd("close")
        tb.wait(170)

    def check(self, tb):
        (a, move, route), (b, walk, patrol) = tb.data["orders"]
        said = [(r["kind"], r["data"].get("leg")) for r in tb.answers(move)]
        out = [(f"#{a} reports every point", said == [("ack", None), ("leg", 1), ("leg", 2), ("arrived", None)], str(said))]
        end = next((r["data"] for r in tb.answers(move) if r["kind"] == "arrived"), None)
        off = distance(end["px"], end["pz"], *route[-1]) if end else 999
        out.append((f"#{a} ends at the last point", off <= 30, f"{off:.0f} m off"))
        for i, p in enumerate(route[:-1]):
            near = min(distance(m["x"], m["z"], *p) for m in tb.men(a))
            out.append((f"#{a} comes by point {i + 1}", near <= 25, f"{near:.0f} m"))
        said = [(r["kind"], r["data"].get("leg"), r["data"].get("lap")) for r in tb.answers(walk)]
        out.append((f"#{b} says when the patrol starts", said[:2] == [("ack", None, None), ("leg", 1, None)] or said[1:2] == [("skip", 1, None)], str(said)))
        skipped = {r["data"]["leg"] for r in tb.answers(walk) if r["kind"] == "skip"}  # the place is random, it can be a house
        for i, p in enumerate(patrol):
            near = min(distance(m["x"], m["z"], *p) for m in tb.men(b))
            out.append((f"#{b} comes by point {i + 1}", near <= 25 or i + 1 in skipped, f"{near:.0f} m{', left out' if i + 1 in skipped else ''}"))
        on = [m["speed"] for m in tb.men(b, tb.marks[self.zero] + 30, tb.marks["off"]) if m["speed"] > 0.5]
        out.append((f"#{b} walks", bool(on) and middle(on) <= 1.9, f"{middle(on):.1f} m/s"))
        last = [g for g in tb.log.groups if g["g"] == b][-1]
        said = [r["kind"] for r in tb.answers(walk) if r["t"] > tb.marks["off"] + 10]
        out.append((f"#{b} finishes its round after /opforpl off and holds", last["phase"] == 3 and last["leg"] in (3, 2 if 3 in skipped else 3), f"phase {last['phase']}, leg {last['leg']}"))
        out.append((f"#{b} is silent then", not said, str(said)))
        return out


class Stuck:
    name = "stuck"
    about = "patrols through a narrow gap keep going"
    minutes = 9
    zero = "orders given"
    # The first point lies behind a gap in Provins. On 2026-12-28 squads turned round in it, met their
    # own men and stood there for good, in 3 of 4 runs.
    GAP = [5541, 6124, 5451, 6124, 5496, 6034]

    def play(self, tb):
        a, b = tb.nearest(count=2, men=4)
        tb.mark(self.zero)
        tb.data["squads"] = {gid: tb.order(gid, "move", pts=self.GAP, cycle=1, slow=1) for gid in (a, b)}
        tb.wait(460)

    def check(self, tb):
        halts = sum("is stuck, short halt" in line for line in tb.log.raw)
        out = []
        for gid, seq in tb.data["squads"].items():
            said = [(r["kind"], r["data"].get("leg")) for r in tb.answers(seq)]
            last = [g for g in tb.log.groups if g["g"] == int(gid)][-1]
            out.append((f"#{gid} has walked a whole round and goes on", last["phase"] in (1, 4) and last["lap"] >= 2, f"phase {last['phase']}, round {last['lap']}, {halts} halts"))
            out.append((f"#{gid} leaves no point out", not any(kind == "skip" for kind, _ in said), str(said)))
        return out


class Detour:
    name = "detour"
    about = "the way round a lake leads away from the target for minutes: they are not stuck"
    minutes = 25
    zero = "orders given"
    # Pinewood Lake west of Provins, 500 m from shore to shore, about 1000 m round its east end
    NORTH, SOUTH = (4700, 6205), (4660, 5695)

    def play(self, tb):
        a, b = tb.nearest(count=2, men=4)
        there = [tb.order(gid, "move", x=self.NORTH[0], z=self.NORTH[1]) for gid in (a, b)]
        for seq in there:
            tb.wait_answer(seq, ("arrived", "stuck", "refuse"), 480)
        tb.mark(self.zero)
        x, z = self.SOUTH
        tb.data["squads"] = {a: tb.order(a, "move", x=x, z=z), b: tb.order(b, "move", x=x, z=z, slow=1)}
        ends = ("arrived", "stuck", "refuse")
        for _ in range(96):
            tb.wait(10)
            if all(any(r["kind"] in ends for r in tb.answers(seq)) for seq in tb.data["squads"].values()):
                break

    def check(self, tb):
        t0 = tb.marks[self.zero]
        out = []
        for (gid, seq), pace in zip(tb.data["squads"].items(), ("at a run", "at a walk")):
            end = next((r for r in tb.answers(seq) if r["kind"] in ("arrived", "stuck", "refuse")), None)
            said = f"{end['kind']} after {end['t'] - t0:.0f} s" if end else "no end"
            out.append((f"#{gid} gets round the lake {pace}", end is not None and end["kind"] == "arrived", said))
        halts = [line.split("[TS_Opfor] ")[-1].strip() for line in tb.log.raw if "is stuck, short halt" in line and seconds_of(line) > t0]
        out.append(("nobody is taken for stuck", not halts, str(halts)))
        return out


class Roads:
    name = "roads"
    about = "squads on foot take the short way instead of the road: one with TS AI's roadCost, one with the game's own costs, side by side"
    minutes = 22
    zero = "first order"
    # The game's own costs for soldiers (ArmaReforger.gproj, NavmeshManager, Soldiers)
    GAME = {"Fence": 25, "Avoid": 50, "Roof": 20, "Water": 50, "Asphalt": 1, "OffRoad": 3, "DirtRoad": 2.5, "Ladder": 20, "Door": 10}
    START = (5500, 6050)
    LEGS = [(5900, 5700), (5150, 5750), (5200, 6550), (5900, 6450)]
    FAR = [(7090, 6030), (7400, 4750), (2900, 5450)]
    ENDS = ("arrived", "stuck", "refuse", "cannot")

    def play(self, tb):
        # Two fresh squads next to each other, the mission's own start somewhere else in every run
        tb.cmd("fiafriends")
        ours, games = self._squad(tb, *self.START), self._squad(tb, self.START[0] + 25, self.START[1])
        tb.data.update(ours=ours, games=games, legs=[], plans=[])
        self._game_costs(tb, games)
        tb.mark(self.zero)
        for n, (x, z) in enumerate([(self.START[0], self.START[1] + 60), *self.LEGS]):
            t = tb.log.update().men[-1]["t"]
            seqs = {gid: tb.order(gid, "move", x=x, z=z) for gid in (ours, games)}
            tb.wait(20)
            for gid in seqs:
                self._plan(tb, gid, x, z, f"leg {n}")
            for seq in seqs.values():
                tb.wait_answer(seq, self.ENDS, 420)
            tb.wait(8)
            tb.data["legs"].append([n, x, z, t, seqs])
            if n == 0:  # both are at the start: the first part of ways to far places
                for far in self.FAR:
                    for gid in seqs:
                        tb.order(gid, "move", x=far[0], z=far[1], slow=1)
                    tb.wait(20)
                    for gid in seqs:
                        self._plan(tb, gid, *far, "far")
        # From here on over the same ground as leg 3, where the game's costs make the longest detour
        x, z = self.LEGS[1]
        late = self._squad(tb, x, z)
        x, z = self.LEGS[2]
        for cost, what in ((None, "late squad"), (1, "late squad, set to 1"), (3, "late squad, set to 3 again")):
            if cost:
                tb.cmd("setting", "roadCost", cost)
                tb.wait(2)
            tb.order(late, "move", x=x, z=z, slow=1)
            tb.wait(14)
            self._plan(tb, late, x, z, what)

    def _game_costs(self, tb, gid):
        """The game's own costs for one squad, TS AI has set its own when they appeared."""
        rows = "".join(f"  NavmeshAreaCost {area} {{\n   AreaCost {cost}\n  }}\n" for area, cost in self.GAME.items())
        text = f'NavmeshAreaCostConfig {{\n NavmeshName "Soldiers"\n AreaCosts {{\n{rows} }}\n}}\n'
        (tb.cmds.parent / "costs_game.conf").write_text(text, encoding="utf-8", newline="\n")
        tb.cmd("costs", gid, "costs_game.conf")

    @staticmethod
    def _squad(tb, x, z):
        """The number of a new squad of friends at that place."""
        known = {r["g"] for r in tb.log.update().reports if r["kind"] == "join"}
        tb.cmd("fia", x, z)

        def joined():
            return next((r["g"] for r in tb.log.reports if r["kind"] == "join" and r["g"] not in known and distance(r["data"]["px"], r["data"]["pz"], x, z) < 60), None)

        gid = tb.wait_for("a new squad", joined, 120)
        tb.wait_for("its first sample", lambda: any(m["g"] == gid for m in tb.log.men), 30)
        return gid

    def _plan(self, tb, gid, x, z, what):
        for _ in range(5):  # now and then nobody has a way for a moment, with the game's costs as well
            done = len(self._ways(tb))
            tb.cmd("path", gid)
            tb.wait_for("the way", lambda: len(self._ways(tb)) > done, 20)
            way = self._ways(tb)[-1]
            if way["end"] != "-":
                break
            tb.wait(3)
        tb.data["plans"].append([gid, x, z, what, way])

    @staticmethod
    def _ways(tb):
        return [dict(p.split("=", 1) for p in line.split("[TB] PATH ")[1].split()) for line in tb.log.raw if "[TB] PATH " in line]

    def check(self, tb):
        ours, games = tb.data["ours"], tb.data["games"]
        out = []
        sums = {ours: [0, 0, 0, 0], games: [0, 0, 0, 0]}  # straight, walked, samples on a road, samples
        for n, x, z, t, seqs in tb.data["legs"]:
            for gid, seq in seqs.items():
                gid = int(gid)
                end = next((r for r in tb.answers(seq) if r["kind"] in self.ENDS), None)
                until = end["t"] if end else t + 450
                way = [(m["x"], m["z"]) for m in tb.men(gid, t, until) if m["i"] == 0]
                walked = sum(distance(*a, *b) for a, b in zip(way, way[1:]))
                straight = distance(*way[0], *way[-1]) if way else 0
                on = [g["on"] for g in tb.log.groups if g["g"] == gid and t <= g["t"] <= until]
                road = sum(k in ("asphalt", "dirt_road") for k in on)
                who = "roadCost" if gid == ours else "game's costs"
                out.append((f"leg {n}, {who}", bool(end) and end["kind"] == "arrived", f"{end['kind'] if end else 'no end'} after {until - t:.0f} s, {walked:.0f} m for {straight:.0f} m, {road / max(1, len(on)):.0%} on roads"))
                if n:  # the way to the start differs
                    for k, v in enumerate((straight, walked, road, len(on))):
                        sums[gid][k] += v
        (s1, w1, r1, n1), (s2, w2, r2, n2) = sums[ours], sums[games]
        text = f"{w1 / max(1, s1):.2f} against {w2 / max(1, s2):.2f} times the straight line"
        out.append(("with roadCost they walk less far", w1 / max(1, s1) < w2 / max(1, s2) - 0.03, text))
        out.append(("and less on roads", r1 / max(1, n1) < r2 / max(1, n2) - 0.1, f"{r1 / max(1, n1):.0%} against {r2 / max(1, n2):.0%}"))
        factor, closer = {}, {}
        for gid, x, z, what, way in tb.data["plans"]:
            on = dict(p.split(":") for p in way["on"].split(";") if p)
            total = sum(int(v) for v in on.values()) or 1
            road = sum(int(v) for k, v in on.items() if k in ("asphalt", "dirt_road"))
            factor[what] = int(way["len"]) / max(1, int(way["straight"]))
            off = distance(*(float(v) for v in way["end"].split(",")), x, z) if way["end"] != "-" else 9999
            who = "" if gid not in (ours, games) else ", roadCost" if gid == ours else ", game's costs"
            # The engine's search ends somewhere on far ways, the rest is planned when they get there
            if what == "far":
                got = (distance(x, z, *self.START) - off)
                closer.setdefault(gid, []).append(got)
                who += f", {got:.0f} m closer"
            good = None if way["end"] == "-" else True
            out.append((f"plan to {x} {z}, {what}{who}", good, f"{way['len']} m for {way['straight']} m, {road / total:.0%} on roads, ends {off:.0f} m from the target"))
        out.append(("far ways are planned about as far as with the game's costs", all(a >= b - 250 for a, b in zip(closer[ours], closer[games])), f"{[round(v) for v in closer[ours]]} against {[round(v) for v in closer[games]]} m closer"))
        short, long, again = (factor.get(k, 0) for k in ("late squad", "late squad, set to 1", "late squad, set to 3 again"))
        out.append(("a squad that comes later has it, too", 0 < short <= 1.1, f"{short:.2f}"))
        out.append(("changed in the running mission it works at once", long > short + 0.08 and 0 < again <= 1.1, f"1: {long:.2f}, 3 again: {again:.2f}"))
        return out


class RoadsFar(Roads):
    name = "roadsfar"
    about = "the same two squads on a march of 2.6 km round a lake, further than the engine plans at once: both arrive"
    minutes = 24
    extra = True
    TARGET = (2900, 5450)

    def play(self, tb):
        tb.cmd("fiafriends")
        ours, games = self._squad(tb, *self.START), self._squad(tb, self.START[0] + 25, self.START[1])
        self._game_costs(tb, games)
        tb.mark(self.zero)
        x, z = self.TARGET
        t = tb.log.update().men[-1]["t"]
        tb.data.update(ours=ours, games=games, start=t, seqs={gid: tb.order(gid, "move", x=x, z=z) for gid in (ours, games)})
        for _ in range(130):
            tb.wait(10)
            if all(any(r["kind"] in self.ENDS for r in tb.answers(seq)) for seq in tb.data["seqs"].values()):
                break

    def check(self, tb):
        t, out = tb.data["start"], []
        for gid, seq in tb.data["seqs"].items():
            gid = int(gid)
            end = next((r for r in tb.answers(seq) if r["kind"] in self.ENDS), None)
            until = end["t"] if end else t + 1300
            way = [(m["x"], m["z"]) for m in tb.men(gid, t, until) if m["i"] == 0]
            walked = sum(distance(*a, *b) for a, b in zip(way, way[1:]))
            on = [g["on"] for g in tb.log.groups if g["g"] == gid and t <= g["t"] <= until]
            road = sum(k in ("asphalt", "dirt_road") for k in on)
            who = "roadCost" if gid == tb.data["ours"] else "game's costs"
            out.append((f"{who}: arrives", bool(end) and end["kind"] == "arrived", f"{end['kind'] if end else 'no end'} after {until - t:.0f} s, {walked:.0f} m for {distance(*way[0], *way[-1]):.0f} m, {road / max(1, len(on)):.0%} on roads"))
        halts = [line.split("[TS_Opfor] ")[-1].strip() for line in tb.log.raw if "is stuck, short halt" in line and seconds_of(line) > t]
        out.append(("nobody is taken for stuck", not halts, str(halts)))
        return out


class Town(Roads):
    name = "town"
    about = "eight squads walk through Provins and back, half with TS AI's roadCost, half with the game's own costs: is anybody left behind?"
    minutes = 14
    extra = True
    PLACES = [(5566, 6058), (5540, 6100), (5500, 6050), (5460, 6120)]
    ENDS_AT = [(5150, 6330), (5750, 5950), (5300, 5900)]

    def play(self, tb):
        tb.cmd("fiafriends")
        tb.data["squads"] = {}
        for x, z in self.PLACES:
            for who in ("roadCost", "game"):
                gid = self._squad(tb, x, z)
                tb.data["squads"][gid] = who
                if who == "game":
                    self._game_costs(tb, gid)
        tb.mark(self.zero)
        tb.data["legs"] = []
        for x, z in self.ENDS_AT:
            t = tb.log.update().men[-1]["t"]
            for gid in tb.data["squads"]:
                tb.order(gid, "move", x=x, z=z)
            tb.wait(230)
            tb.data["legs"].append([x, z, t, tb.log.update().men[-1]["t"]])

    def check(self, tb):
        out, sums = [], {"roadCost": [0, 0], "game": [0, 0]}
        for x, z, t0, t1 in tb.data["legs"]:
            for gid, who in tb.data["squads"].items():
                men = {}
                for m in tb.men(int(gid), t1 - 30, t1):
                    men.setdefault(m["id"], []).append(m)
                # Not there yet and not getting anywhere for half a minute
                lost = [v[-1] for v in men.values() if distance(v[-1]["x"], v[-1]["z"], x, z) > 80 and distance(v[-1]["x"], v[-1]["z"], v[0]["x"], v[0]["z"]) < 5]
                sums[who][0] += len(lost)
                sums[who][1] += len(men)
                if lost:
                    out.append((f"#{gid} to {x} {z}, {who}", None, f"{len(lost)} of {len(men)} left behind at {[(m['x'], m['z'], m['act']) for m in lost]}"))
        (a, n), (b, k) = sums["roadCost"], sums["game"]
        out.append(("no more left behind than with the game's costs", a / max(1, n) <= b / max(1, k) + 0.02, f"{a} of {n} against {b} of {k}"))
        return out


class Nowhere:
    name = "nowhere"
    about = "from an island there is no way to the target: they say so instead of trying for good"
    minutes = 14
    zero = "order given"
    ISLAND = (2890, 1900)  # in the sea south-west of the coast
    COAST = (4715, 4150)

    def play(self, tb):
        (gid,) = tb.nearest(men=4)
        tb.cmd("take", gid, *self.ISLAND)
        tb.wait(20)
        tb.mark(self.zero)
        x, z = self.COAST
        tb.data["order"] = tb.order(gid, "move", x=x, z=z)
        tb.data["gid"] = gid
        for _ in range(60):
            tb.wait(10)
            if any(r["kind"] in ("arrived", "stuck", "refuse") for r in tb.answers(tb.data["order"])):
                break

    def check(self, tb):
        end = next((r for r in tb.answers(tb.data["order"]) if r["kind"] in ("arrived", "stuck", "refuse")), None)
        said = f"{end['kind']} after {end['t'] - tb.marks[self.zero]:.0f} s" if end else "no end"
        x, z = tb.place(tb.data["gid"])
        off = distance(x, z, *self.ISLAND)
        return [("they are still on the island", off <= 700 or None, f"{off:.0f} m from its middle"), ("they give up", end is not None and end["kind"] == "stuck", said)]


class Removed:
    name = "removed"
    about = "a Game Master deletes men of a squad that only returns fire: no script error, the others go on"
    minutes = 4
    zero = "men deleted"

    def play(self, tb):
        a, b = tb.nearest(count=2, men=4)
        tb.wait_answer(tb.order(a, "roe", roe="yellow"), ("ack",), 60)
        tb.wait(3)
        tb.mark(self.zero)
        tb.cmd("remove", a, 2)
        tb.wait(5)
        tb.data["asked"] = [tb.order(a, "sitrep"), tb.order(b, "sitrep")]
        tb.wait(35)
        tb.cmd("remove", a, 99)
        tb.wait(5)
        tb.data["asked"].append(tb.order(b, "sitrep"))
        tb.wait(35)

    def check(self, tb):
        whom = ("the squad itself", "another squad", "another squad, once the first is gone")
        return [(f"{who} answers a SITREP", bool(tb.answers(seq)), "") for who, seq in zip(whom, tb.data["asked"])]


class Patrol:
    name = "patrol"
    about = "a patrol that meets the enemy stops to fight and goes on afterwards"
    minutes = 9
    zero = "enemy there"

    def play(self, tb):
        (gid,) = tb.nearest(men=5)
        x, z = tb.place(gid)
        pts = [(x - 60, z + 75), (x - 130, z + 160), (x - 60, z + 160)]
        tb.data["gid"] = gid
        tb.order(gid, "move", pts=[round(v) for p in pts for v in p], cycle=1, slow=1)
        tb.wait(40)
        tb.mark(self.zero)
        tb.cmd("us", round(x - 150), round(z + 190), round(x - 60), round(z + 75))
        tb.wait(75)
        tb.mark("enemy dead")
        tb.cmd("killus")
        tb.wait(200)

    def check(self, tb):
        gid, t0, t1 = tb.data["gid"], tb.marks[self.zero], tb.marks["enemy dead"]
        acts = {}
        for g in tb.log.groups:
            if g["g"] == gid and t0 + 15 <= g["t"] <= t1:
                acts[g["act"]] = acts.get(g["act"], 0) + 1
        fights = sum(n for a, n in acts.items() if "Move" not in a and a != "-")
        out = [("they stop to fight", fights >= 3 or None, str(acts))]
        after = [g for g in tb.log.groups if g["g"] == gid and g["t"] > t1]
        alive = after and after[-1]["men"] > 0
        moved = [m["speed"] for m in tb.men(gid, t1 + 120) if m["speed"] > 0.5]
        going = after[-1]["phase"] == 1 and len(moved) >= 10 if alive else None
        out.append(("they walk on once it is over", going, f"{after[-1]['men'] if after else 0} men, {len(moved)} samples on the move, leg {after[-1]['leg'] if after else '-'}"))
        return out



class Posts:
    name = "posts"
    about = "crews of fortifications are recognised, placed by the mission maker or by the plugin, and take no orders"
    minutes = 4
    zero = "all have reported in"
    PROPS = {"machine gun nest": (6436, 6110), "checkpoint": (7304, 4799), "US nest": (6136, 5990)}  # build-mission.mjs
    PLUGIN = (5251, 5338, 200)  # Figari: the plugin builds two on the edge of the zone

    def play(self, tb):
        def fixed():
            return {r["g"]: r["data"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("fix")}

        tb.wait_for("eight crews", lambda: len(fixed()) >= 8, 180)  # three of them are those of `crews`
        tb.wait(40)  # everybody else, too
        tb.log.update()
        tb.data["fixed"] = fixed()
        tb.mark(self.zero)
        tb.data["site"] = [tb.post("order", {"gid": g, "kind": "move", "x": 5486, "z": 6087}) for g in tb.data["fixed"]]
        tb.data["sitrep"] = [tb.order(g, "sitrep") for g in tb.data["fixed"]]
        for g in tb.data["fixed"]:
            tb.cmd("order", g, "move", 5486, 6087)
        towns = [r["g"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("gk") == "garrison"][:2]
        towns = [tb.order(g, "sitrep") for g in towns]
        free = tb.nearest(x=7464, z=4739, count=1)[0]
        x, z = tb.place(free)
        tb.data["free"] = tb.order(free, "move", x=x + 60, z=z)
        tb.wait(75)
        tb.data["towns"] = [next((r["data"].get("task") for r in tb.answers(s)), None) for s in towns]

    def check(self, tb):
        fixed = tb.data["fixed"]
        out = []
        for what, (x, z) in self.PROPS.items():
            near = [distance(d["px"], d["pz"], x, z) for d in fixed.values()]
            out.append((f"placed {what}: crew recognised", min(near, default=999) <= 45, f"{min(near, default=999):.0f} m from it"))
        x, z, r = self.PLUGIN
        edge = [g for g, d in fixed.items() if abs(distance(d["px"], d["pz"], x, z) - r) <= 50]
        out.append(("both crews of the plugin recognised", len(edge) == 2, f"{len(edge)} of 2"))
        # The second team at the nest of `crews` stands 8 m from it and sometimes walks right into it
        nest = sum(d["n"] == 2 and distance(d["px"], d["pz"], *Crews.NEST) <= 5 for d in fixed.values())
        out.append(("nobody else is taken for one", len(fixed) == 7 + max(1, nest), f"{len(fixed)} fixed, {nest} of them in the nest of `crews`, {len(tb.squads())} free on foot"))
        out.append(("the website takes no order for them", all("static" in str(s.get("error")) for s in tb.data["site"]), str(tb.data["site"][:1])))
        refused = [r["g"] for r in tb.log.reports if r["kind"] == "refuse" and r["re"] == 900000 + r["g"]]
        out.append(("the mod refuses one, too", sorted(refused) == sorted(fixed), f"{len(refused)} of {len(fixed)}"))
        said = [next((r["data"].get("task") for r in tb.answers(s)), None) for s in tb.data["sitrep"]]
        out.append(("they answer a SITREP", None not in said, str(said)))
        gone = {g: distance(*tb.place(g), d["px"], d["pz"]) for g, d in fixed.items()}
        out.append(("they stay", max(gone.values()) <= 45, f"furthest {max(gone.values()):.0f} m"))
        manned = {m["g"] for m in tb.men(since=tb.marks[self.zero]) if m.get("gun") and m["g"] in fixed}
        out.append(("some have a man on the gun (depends on what the plugin built)", bool(manned) or None, f"{len(manned)} of {len(fixed)}"))
        # A garrison says where its men are, in squares of 20 m, for the red area on the map
        towns = [r["data"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("gk") == "garrison"]
        good = [d for d in towns if d.get("area") and sum(d["area"][2::3]) == d["n"] and all(v % 20 == 10 for i, v in enumerate(d["area"]) if i % 3 < 2)]
        far = max((distance(d["area"][i], d["area"][i + 1], d["px"], d["pz"]) for d in good for i in range(0, len(d["area"]), 3)), default=0)
        out.append(("every garrison says where all its men are", bool(towns) and len(good) == len(towns), f"{len(good)} of {len(towns)}, furthest {far:.0f} m from the speaker"))
        others = [r["kind"] for r in tb.log.reports if r["data"].get("area") and r["data"].get("gk") != "garrison"]
        out.append(("only in its first report", not others and None not in tb.data["towns"], f"{len(others)} others, SITREPs answered {tb.data['towns']}"))
        out.append(("a free group still takes orders", any(r["kind"] in ("ack", "arrived") for r in tb.answers(tb.data["free"])), str([r["kind"] for r in tb.answers(tb.data["free"])])))
        return out


class Crews:
    name = "crews"
    about = "of the groups at a nest or gun the closest is its crew, also a gunner who hasn't sat down yet; squads that only stand or start there are free; garrisons are small and have names of their own"
    minutes = 4
    zero = "all have reported in"
    NEST = (3700, 6700)  # build-mission.mjs
    GUN = (3760, 6700)
    LATE = (3760, 6640)  # sits down only after 90 s
    LONE = ((3700, 6400), (3700, 6240))
    RADIUS = 100  # garrisonRadius

    def play(self, tb):
        def joined(place):
            return [r for r in tb.log.reports if r["kind"] == "join" and distance(r["data"].get("px", 0), r["data"].get("pz", 0), *place) <= 150]

        tb.wait_for("six groups at the nest", lambda: len(joined(self.NEST)) >= 6, 180)
        tb.wait(75)  # everybody else, and the late gunner has to sit down
        tb.log.update()
        tb.data["here"] = joined(self.NEST)
        tb.mark(self.zero)
        tb.cmd("costvars")
        tb.wait(3)

    def check(self, tb):
        here = [r["data"] for r in tb.data["here"]]
        out = []
        fixed = [d for d in here if d.get("fix")]
        nest = [d for d in fixed if d["n"] == 2 and distance(d["px"], d["pz"], *self.NEST) <= 15]
        gunner = [d for d in fixed if d["n"] == 1 and distance(d["px"], d["pz"], *self.GUN) <= 6]
        # The second team sometimes walks right into the nest before it is looked at: then both hold it
        both = len(nest) == 2
        out.append(("the team in the nest is a fixed position", None if both else len(nest) == 1, f"{len(nest)} of 1"))
        out.append(("so is the lone gunner, with the symbol of a machine gun", [d.get("gt") for d in gunner] == ["mg"], str([d.get("gt") for d in gunner])))
        late = [(r["t"], r["g"], r["data"]) for r in tb.data["here"] if r["data"].get("fix") and r["data"]["n"] == 1 and distance(r["data"]["px"], r["data"]["pz"], *self.LATE) <= 10]
        out.append(("so is the one who hasn't sat down yet", [d.get("gt") for _, _, d in late] == ["mg"], str([d.get("gt") for _, _, d in late])))
        # The mod wakes whoever it takes over, and then he sits down within seconds
        found = [dict(p.split("=") for p in line.split("[TB] FOUND ")[1].split()) for line in tb.log.raw if "[TB] FOUND " in line]
        sat = [f["seat"] for f in found if f["men"] == "1" and distance(float(f["x"]), float(f["z"]), *self.LATE) <= 4]
        out.append(("he did not sit when he was found", sat == ["0"] or None, str(sat)))
        out.append(("he does now that they are awake", any(m["gun"] for m in tb.men(late[0][1])) if late else None, ""))
        free = sorted(d["n"] for d in here if d.get("gk") == "group" and not d.get("fix"))
        out.append(("the second team, the squad next to it and the patrol are free", None if both else len(free) == 3 and free[:2] == [2, 2] and free[2] >= 5, f"men per free group: {free}"))
        idle = [d for d in here if d.get("gk") == "garrison"]
        out.append(("only the bystander there is a garrison", [d["n"] for d in idle] == [1], f"{len(idle)} of {len(here)} groups"))

        loud = [r["g"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("start") != 1]
        out.append(("nobody who is there from the start checks in", not loud, f"{len(loud)} do"))
        towns = [{**r["data"], "gid": r["g"]} for r in tb.log.reports if r["kind"] == "join" and r["data"].get("gk") == "garrison"]
        names = [(d.get("place"), d.get("side", 0), d.get("no", 0)) for d in towns]
        out.append(("every garrison has a name of its own", bool(names) and len(set(names)) == len(names), str(names)))
        nameless = [d for d in towns if not d.get("place") and not d.get("no")]
        out.append(("those without a place have a number", not nameless, f"{len(nameless)} without"))
        # Without a waypoint they stroll about, 26 m seen
        lone = [[d["gid"] for d in towns if distance(d["px"], d["pz"], *place) <= 60 and d["n"] == 1] for place in self.LONE]
        out.append(("two soldiers 160 m apart are two garrisons", [len(x) for x in lone] == [1, 1], str(lone)))
        spread = []
        for d in towns:
            cells = [d["area"][i : i + 3] for i in range(0, len(d["area"]), 3)]
            men = sum(c[2] for c in cells)
            x, z = (sum(c[k] * c[2] for c in cells) / men for k in (0, 1))
            spread.append(max(distance(c[0], c[1], x, z) for c in cells))
        # The report gives squares of 20 m: up to 14 m off for a man, and as much for the centre
        out.append(("no garrison reaches further than it may", max(spread, default=999) <= self.RADIUS + 28, f"furthest {max(spread, default=0):.0f} m from the centre"))
        return out


class Leave(Crews):
    name = "leave"
    about = "a crew the PL unlocks says nothing and stays, then walks away like any squad, and mans the gun again when told to defend there; it is free for good"
    minutes = 9
    zero = "unlocked"

    def play(self, tb):
        def crews():
            return {r["g"]: r["data"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("fix") and distance(r["data"]["px"], r["data"]["pz"], *self.NEST) <= 150}

        tb.wait_for("three crews", lambda: len(crews()) >= 3, 180)
        tb.wait(75)  # all of them at their guns
        tb.log.update()
        tb.data["crews"] = {g: tb.place(g) for g in crews()}
        town = next(r["g"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("gk") == "garrison")
        tb.data["garrison"] = tb.post("order", {"gid": town, "kind": "unlock"})
        tb.data["locked"] = [tb.post("order", {"gid": g, "kind": "move", "x": 3700, "z": 6600}) for g in tb.data["crews"]]
        tb.wait(5)
        tb.mark(self.zero)
        for g in tb.data["crews"]:
            tb.order(g, "unlock")
        tb.wait(25)
        tb.mark("sent away")
        tb.data["move"] = {g: tb.order(g, "move", x=x - 70, z=z - 40) for g, (x, z) in tb.data["crews"].items()}
        for seq in tb.data["move"].values():
            tb.wait_answer(seq, ("arrived", "stuck", "refuse"), 180)
        tb.wait(20)
        tb.data["away"] = {g: tb.place(g) for g in tb.data["crews"]}
        tb.mark("sent back")
        tb.data["back"] = {g: tb.order(g, "defend", x=x, z=z, r=15) for g, (x, z) in tb.data["crews"].items()}
        for seq in tb.data["back"].values():
            tb.wait_answer(seq, ("arrived", "stuck", "refuse"), 180)
        tb.wait(75)
        # A new /opforpl: the same groups under new numbers
        tb.mark("opened again")
        tb.cmd("close")
        tb.wait(20)
        tb.data["known"] = len(tb.log.update().reports)
        tb.cmd("open")
        tb.wait(75)

    def check(self, tb):
        marks, crews = tb.marks, {int(g): p for g, p in tb.data["crews"].items()}
        out = [("nest crew and both gunners were found", len(crews) == 3, str({g: [round(v) for v in p] for g, p in crews.items()}))]
        out.append(("locked, the website takes no order for them", all("static" in str(s.get("error")) for s in tb.data["locked"]), str(tb.data["locked"])))
        out.append(("a garrison can't be unlocked", "static" in str(tb.data["garrison"].get("error")), str(tb.data["garrison"])))
        said = [(r["g"], r["kind"]) for r in tb.log.reports if r["g"] in crews and marks[self.zero] <= r["t"] < marks["sent away"]]
        out.append(("nobody says a word when unlocked", not said, str(said)))
        for g, (x, z) in crews.items():
            before = tb.men(g, marks[self.zero] - 10, marks[self.zero])
            after = tb.men(g, marks["sent away"] - 6, marks["sent away"])
            moved = max(distance(m["x"], m["z"], x, z) for m in after)
            out.append((f"#{g} stays at its gun until it gets an order", moved <= 15 and sum(m["gun"] for m in before) > 0 and any(m["gun"] for m in after), f"{moved:.0f} m, at the gun before {any(m['gun'] for m in before)}, after {any(m['gun'] for m in after)}"))
            kinds = [r["kind"] for r in tb.answers(tb.data["move"][str(g)] if str(g) in tb.data["move"] else tb.data["move"][g])]
            ax, az = (tb.data["away"].get(str(g)) or tb.data["away"].get(g))
            left = tb.men(g, marks["sent back"] - 6, marks["sent back"])
            out.append((f"#{g} walks away like a squad", kinds[:2] == ["ack", "arrived"] and distance(ax, az, x - 70, z - 40) <= 35 and not any(m["gun"] for m in left), f"{kinds}, {distance(ax, az, x - 70, z - 40):.0f} m from the point"))
            back = tb.men(g, marks["opened again"] - 10, marks["opened again"])
            near = max(distance(m["x"], m["z"], x, z) for m in back)
            # An empty gun doesn't wait: the squad next to the nest often takes it
            others = {m["g"] for m in tb.men(None, marks["opened again"] - 10, marks["opened again"], "red") if m["gun"] and m["g"] != g and distance(m["x"], m["z"], x, z) <= 6}
            out.append((f"#{g} goes back and mans the gun, unless somebody else sits there", near <= 30 and (any(m["gun"] for m in back) or bool(others)), f"furthest man {near:.0f} m, at the gun {any(m['gun'] for m in back)}, others at it {sorted(others)}"))
        again = [r["data"] for r in tb.log.reports[tb.data["known"] :] if r["kind"] == "join" and r["data"].get("gk") == "group"]
        here = [min((d for d in again if distance(d["px"], d["pz"], *p) <= 12), key=lambda d: distance(d["px"], d["pz"], *p), default=None) for p in crews.values()]
        out.append(("they are still free after a new /opforpl", None not in here and not any(d.get("fix") for d in here), str([d and d.get("fix", 0) for d in here])))
        out.append(("the other crews are still locked then", any(d.get("fix") for d in again), f"{sum(bool(d.get('fix')) for d in again)} of {len(again)} groups"))
        return out


class Btr:
    name = "btr"
    about = "an experiment, no rule: does a parked BTR's crew get out for good when a squad stands where it has to back up? (Spray_and_Pray, 2026-12-29)"
    extra = True
    minutes = 5
    zero = "BTRs placed"
    PLACES = ((3700, 6700, 0, 1), (4800, 7300, 1, 1), (4500, 5000, 2, 1), (6500, 5300, 0, 1), (3700, 6850, 1, 1), (4500, 5150, 2, 1))

    def play(self, tb):
        tb.wait(20)
        tb.mark(self.zero)
        for place in self.PLACES:
            tb.cmd("btr", *place)
        tb.wait(150)

    def check(self, tb):
        t0 = tb.marks[self.zero]
        rows = {}
        for line in tb.log.raw:
            if "[TB] BTR " not in line or "aboard=" not in line:
                continue
            i, *pairs = line.split("[TB] BTR ")[1].split()
            rows.setdefault(int(i), []).append((seconds_of(line) - t0, {k: float(v) for k, v in (p.split("=") for p in pairs)}))
        out = []
        for i, (_, _, crowd, _) in enumerate(self.PLACES):
            r = rows.get(i, [])
            if not r:
                continue
            x, z = r[0][1]["x"], r[0][1]["z"]
            left = next((round(t) for t, d in r if d["aboard"] == 0), None)
            moved = next((round(t) for t, d in r if distance(d["x"], d["z"], x, z) > 2), None)
            far = max(distance(d["x"], d["z"], x, z) for _, d in r)
            out.append((f"BTR {i}, {('nobody around', 'a squad stays around it', 'a squad walks away')[crowd]}", None, f"drives after {moved} s, up to {far:.0f} m; all out after {left} s; closest man in the first 40 s {[d['closest'] for t, d in r if t < 40][::2]} m; aboard {[int(d['aboard']) for _, d in r[::5]]}"))
        return out


class ThirdSide:
    name = "thirdside"
    about = "squads of a side that fights the PL's are never his, wherever and whenever a Game Master places them, and his own report them as contacts; once they are friends he gets them"
    minutes = 7
    zero = "FIA next to a squad of his"
    # Two squads are there before the zones are populated: as many men as all of the first zones
    early = ["fia 4500 5000", "fia 4540 5000"]

    def play(self, tb):
        tb.wait_for("the side", lambda: any("the PL's side:" in line for line in tb.log.raw), 180)
        tb.wait_for("ten groups", lambda: len([r for r in tb.log.reports if r["kind"] == "join"]) >= 10, 180)
        tb.wait(40)
        tb.data["before"] = self._sides(tb)
        gid = tb.nearest(count=1, men=4)[0]
        x, z = tb.place(gid)
        tb.mark(self.zero)
        tb.cmd("fia", round(x + 110), round(z + 110), round(x), round(z))
        tb.data["seen"] = []
        known = len(tb.log.reports)
        for _ in range(24):  # where they are, about every 5 s
            now = self._sides(tb)
            fresh = [r for r in tb.log.reports[known:] if r["kind"] == "contact"]
            known = len(tb.log.reports)
            tb.data["seen"].append([now, [[r["g"], r["data"]["x"], r["data"]["z"], r["data"]["err"]] for r in fresh]])
            tb.wait(4)
        tb.data["after"] = self._sides(tb)
        tb.mark("friends")
        tb.cmd("fiafriends")
        tb.cmd("fia", 4500, 5200)
        tb.wait(70)
        tb.data["friends"] = self._sides(tb)

    def _sides(self, tb):
        """[{group: faction}, [places of all FIA men]]"""
        done = sum("[TB] FIA" in line for line in tb.log.raw)
        tb.cmd("sides")
        tb.wait_for("the sides", lambda: sum("[TB] FIA" in line for line in tb.log.raw) > done, 20)
        groups = [line for line in tb.log.raw if "[TB] SIDES" in line][-1].split("SIDES", 1)[1].split()
        men = [line for line in tb.log.raw if "[TB] FIA" in line][-1].split("[TB] FIA", 1)[1].split()
        return [dict(pair.split("=") for pair in groups), [[int(v) for v in man.split(",")] for man in men]]

    def check(self, tb):
        out = []
        side = [line.split("[TS_Opfor] ")[1].strip() for line in tb.log.raw if "the PL's side:" in line or "not under the PL:" in line]
        out.append(("his side is the mission's own", bool(side) and "USSR" in side[0], str(side)))
        for when, key in (("placed before the zones were populated", "before"), ("placed later", "after")):
            groups, men = tb.data[key]
            wrong = [g for g, f in groups.items() if f != "USSR"]
            out.append((f"{when}: not his", not wrong and len(groups) >= 10 and len(men) >= 5, f"{len(groups)} groups of his, of another side: {wrong}, {len(men)} FIA men"))
        off = []
        men = []
        for (_, places), contacts in tb.data["seen"]:
            men = places or men  # the last ones known when all are down
            for gid, x, z, err in contacts:
                off.append((round(min((distance(x, z, *m) for m in men), default=999)), err, gid))
        # They move and fall between two looks
        out.append(("his squads report them where they are", all(d <= err + 40 for d, err, _ in off) if off else None, f"(m off, allowed, group): {off}"))
        groups, _ = tb.data["friends"]
        out.append(("friends of his side are his", "FIA" in groups.values(), f"{sum(f == 'FIA' for f in groups.values())} FIA groups"))
        joined = {str(r["g"]): r["data"].get("start", 0) for r in tb.log.reports if r["kind"] == "join"}
        late = [joined.get(g) for g, f in groups.items() if f == "FIA"]
        out.append(("groups that come later check in", bool(late) and not any(late), f"{late.count(0)} of {len(late)}"))
        return out


class Defences:
    name = "defences"
    about = "the PL's map gets the fortifications and guns of his side once, nothing of the players', and nothing changes when a gun is lost"
    minutes = 6
    zero = "list sent"
    # Kind (fortification * 100 + weapon), place and bearing. Props: build-mission.mjs
    PROPS = {
        "Soviet nest, PKM": (111, 6436, 6110, 90),
        "checkpoint without a gun": (400, 7304, 4799, -1),
        "US nest with a Soviet crew": (112, 6136, 5990, 200),
        "nest placed by hand in Workbench": (112, 6270, 6085, 320),
        "nest in a slot": (111, 3700, 6700, 0),
        "NSV in a slot": (21, 3760, 6700, 0),
        "NSV of the late gunner": (21, 3760, 6640, 0),
    }
    # Put next to a lone Soviet soldier at (6306, 6050)
    PLACED = {
        "NSV in the open": (21, 6326, 6065, 45),
        "mortar": (61, 6300, 6080, -1),
        "four sandbag walls": (600, 6276, 6030, -1),
    }
    NOT_HIS = {
        "US nest far from everybody": (6986, 6050),
        "US gun far from everybody": (6980, 6100),
        "gun with a player next to it": (6345, 6035),
        "two sandbag walls": (6332, 6012),
    }
    early = [
        "put nsv 6326 6065 45",
        "put mortar 6300 6080 120",
        *(f"put sandbag {x} 6030 0" for x in (6270, 6274, 6278, 6282)),
        *(f"put sandbag {x} 6012 0" for x in (6330, 6334)),
        "put m2 6980 6100 270",
        "put m2 6345 6035 270",
        "player 6348 6035",
    ]
    PLUGIN = (5251, 5338, 200)  # Figari: two on the edge of the zone, what they are is up to the plugin

    def play(self, tb):
        tb.wait_for("the whole list", lambda: any("prepared positions complete" in line for line in tb.log.raw), 240)
        tb.mark(self.zero)
        tb.data["first"] = self._posts(tb)
        tb.wait(5)
        tb.cmd("wreck", 6326, 6065)
        tb.cmd("wreck", 6436, 6110)
        tb.wait(40)  # several scans
        tb.data["later"] = self._posts(tb)
        tb.cmd("close")
        tb.wait(25)
        tb.data["before"] = len(self._lists(tb))
        tb.cmd("open")
        tb.wait_for("the list again", lambda: len(self._lists(tb)) > tb.data["before"], 150)
        tb.wait(75)  # long enough for a second look around, if there were one
        tb.data["second"] = self._posts(tb, tb.data["before"])

    def _lists(self, tb):
        tb.log.update()
        return [r["data"]["posts"] for r in tb.log.reports if r["kind"] == "posts"]

    def _posts(self, tb, skip=0):
        flat = [n for part in self._lists(tb)[skip:] for n in part]
        return [tuple(flat[i : i + 4]) for i in range(0, len(flat), 4)]

    def check(self, tb):
        first = [tuple(p) for p in tb.data["first"]]
        out = []
        left = list(first)
        for what, (kind, x, z, turn) in {**self.PROPS, **self.PLACED}.items():
            here = [p for p in first if distance(p[1], p[2], x, z) <= 6]
            good = len(here) == 1 and here[0][0] == kind and (here[0][3] == turn if turn < 0 else abs((here[0][3] - turn + 180) % 360 - 180) <= 4)
            out.append((f"{what}: once, right place and bearing", good, str(here)))
            left = [p for p in left if p not in here]
        for what, (x, z) in self.NOT_HIS.items():
            here = [p for p in first if distance(p[1], p[2], x, z) <= 15]
            out.append((f"{what}: left out", not here, str(here)))
            left = [p for p in left if p not in here]
        x, z, r = self.PLUGIN
        edge = [p for p in left if abs(distance(p[1], p[2], x, z) - r) <= 60 and p[0] >= 100]
        out.append(("both of the Fortification plugin", len(edge) == 2, str(edge)))
        rest = [p for p in left if p not in edge]
        out.append(("nothing else", not rest, str(rest)))
        out.append(("a lost gun changes nothing", [tuple(p) for p in tb.data["later"]] == first, f"{len(first)} positions before, {len(tb.data['later'])} after both guns were gone"))
        second = [tuple(p) for p in tb.data["second"]]
        out.append(("the second /opforpl sends the same list", second == first, f"{len(first)} and {len(second)} positions"))
        return out


class Vehicles:
    name = "vehicles"
    about = "leaders say what vehicle they are in and what vehicle they see, and report by themselves when they got out"
    minutes = 6
    zero = "crew told to get out"

    def play(self, tb):
        def riding():
            last = {}
            for r in tb.log.reports:
                if "veh" in r["data"]:
                    last[r["g"]] = r["data"]
            return {g: d.get("vn", "") for g, d in last.items() if d["veh"]}

        tb.wait_for("two groups in vehicles", lambda: len(riding()) >= 2, 120)
        tb.data["riding"] = riding()
        gid = next((g for g, name in riding().items() if "BRDM2" in name), None) or next(iter(riding()))
        tb.data["gid"] = gid
        tb.wait_for("its first sample", lambda: any(m["g"] == gid for m in tb.log.men), 30)
        # What an order gets for an answer says it, too
        x, z = tb.place(gid)
        seq = tb.order(gid, "move", x=x + 60, z=z)
        tb.data["ack"] = tb.wait_answer(seq, ("ack", "refuse"), 60)["data"]
        (foot,) = tb.nearest(men=4)
        fx, fz = tb.place(foot)
        tb.cmd("car", round(fx - 50), round(fz + 60))
        tb.mark(self.zero)
        tb.cmd("bail", gid)
        tb.wait(80)
        tb.data["said"] = [r["data"] for r in self._rides(tb, gid)]
        x, z = tb.place(gid)
        seq = tb.order(gid, "defend", x=x + 30, z=z, r=20)
        tb.data["defend"] = tb.wait_answer(seq, ("ack", "arrived", "refuse"), 60)["kind"]
        tb.mark("told to get in again")
        tb.cmd("board", gid)
        tb.wait(100)

    def _rides(self, tb, gid=None, since=0):
        return [r for r in tb.log.reports if r["kind"] == "ride" and (gid is None or r["g"] == gid) and r["t"] >= since]

    def check(self, tb):
        gid, t0 = tb.data["gid"], tb.marks[self.zero]
        names = list(tb.data["riding"].values())
        out = [("crews name their vehicle", all(names) and any("BRDM2" in n for n in names) and any("UAZ469" in n for n in names), str(names))]
        ack = tb.data["ack"]
        out.append(("so does the answer to an order", ack.get("veh") == 1 and bool(ack.get("vn")), f"veh {ack.get('veh')} {ack.get('vn')}"))
        first = next(iter(self._rides(tb, gid, t0)), None)
        after = first["t"] - t0 if first else 0
        good = first is not None and first["data"]["veh"] == 0 and "BRDM2" in first["data"].get("vn", "") and 20 <= after <= 60
        out.append(("they report by themselves that they got out", good, f"after {after:.0f} s, {first['data'].get('vn')}" if first else "no report"))
        out.append(("and only once", len(tb.data["said"]) == 1, f"{len(tb.data['said'])} reports"))
        out.append(("on foot they take a defend order", tb.data["defend"] in ("ack", "arrived"), tb.data["defend"]))
        again = next(iter(self._rides(tb, gid, tb.marks["told to get in again"])), None)
        out.append(("back in the vehicle they say that, too", (again["data"]["veh"] == 1 and "BRDM2" in again["data"].get("vn", "")) if again else None, str(again and again["data"])))
        others = [r["g"] for r in self._rides(tb) if r["g"] != gid]
        out.append(("nobody else reports a vehicle", not others, str(others)))
        cars = [r["data"] for r in tb.log.reports if r["kind"] == "contact" and r["data"].get("ct") != "inf"]
        out.append(("a vehicle they see has a name", all("M1025" in c.get("cv", "") for c in cars) if cars else None, str([c.get("cv") for c in cars][:2])))
        walls = [r for r in tb.log.reports if "veh" in r["data"] and tb.data and r["data"].get("gk") == "garrison"]
        out.append(("garrisons say nothing about vehicles", not walls, str(len(walls))))
        return out


class Near:
    name = "near"
    about = "with the mission's setting off an area only spawns when players come near it, and then stays; its groups check in, like reinforcements"
    minutes = 14
    zero = "opened with the setting off"
    # Despawn range 800 m: from each of these places exactly one area is within it
    PROVINS, BY_PROVINS = (5486, 6087), (5400, 6800)
    WILD, BY_WILD = (6286, 6050), (6980, 6100)
    NEST = (6436, 6110)
    RANGE = 800

    def play(self, tb):
        tb.wait(60)  # garrisons and the areas spawned last
        tb.data["all"] = len(self._joins(tb))
        tb.cmd("close")
        tb.wait(40)  # nobody near: all areas are emptied
        tb.data["empty"] = self._count(tb)
        tb.cmd("near", 1)
        link = tb.log.link
        tb.mark(self.zero)
        tb.cmd("open")
        tb.wait_for("the mode is open again", lambda: tb.log.link != link, 20)
        tb.new_link(tb.log.link)
        tb.wait(110)  # the forces of the start are all found
        tb.data["alone"] = self._count(tb)

        tb.mark("players near Provins")
        tb.cmd("player", *self.BY_PROVINS)
        tb.wait(110)
        tb.data["first"] = self._count(tb)
        tb.mark("players gone")
        tb.cmd("noplayer")
        tb.cmd("player", 1000, 12000)  # somewhere, or the game doesn't look at all
        tb.wait(60)
        tb.data["left"] = self._count(tb)
        squad = next(r["g"] for r in self._joins(tb, "players near Provins") if r["data"].get("gk") == "group" and not r["data"].get("fix"))
        x, z = tb.place(squad)
        tb.data["order"] = tb.order(squad, "move", x=x + 60, z=z)
        tb.wait_answer(tb.data["order"], ("ack", "refuse"), 60)

        tb.mark("reinforcements")
        tb.cmd("fiafriends")
        tb.cmd("fia", 4500, 8000)
        tb.wait(60)
        tb.mark("players near the wood")
        tb.cmd("noplayer")
        tb.cmd("player", *self.BY_WILD)
        tb.wait(130)
        tb.mark("closed")
        tb.cmd("noplayer")
        tb.cmd("close")
        tb.wait(45)
        tb.data["closed"] = self._count(tb)

    def _count(self, tb):
        done = len(tb.log.update().counts)
        tb.cmd("count")
        tb.wait_for("the count", lambda: len(tb.log.counts) > done, 20)
        return tb.log.counts[-1][1]

    def _joins(self, tb, since=None, until=None):
        """Without those of `crews`: their area has no dynamic despawn, they are always there."""
        t0, t1 = tb.marks.get(since, 0), tb.marks.get(until, 10**9)
        return [r for r in tb.log.update().reports if r["kind"] == "join" and t0 <= r["t"] < t1 and distance(r["data"]["px"], r["data"]["pz"], *Crews.NEST) > 600]

    def check(self, tb):
        d, zero = tb.data, tb.marks[self.zero]
        out = [("at first the PL has every area", d["all"] >= 15, f"{d['all']} groups and garrisons")]
        told = [r["data"].get("near") for r in tb.log.reports if r["kind"] == "areas" and r["t"] >= zero]
        out.append(("the page is told that areas come later", told == [1], str(told)))
        # The game leaves crews of vehicles where they are when it empties an area
        early = [r for r in self._joins(tb, self.zero, "players near Provins") if not r["data"].get("veh")]
        out.append(("nobody spawns while no player is near", d["alone"] <= d["empty"] and not early, f"{d['alone']} men, {d['empty']} with the mode off, {len(early)} groups"))
        for what, until, place in (("players near Provins", "reinforcements", self.PROVINS), ("players near the wood", "closed", self.WILD)):
            got = self._joins(tb, what, until)
            far = [round(distance(r["data"]["px"], r["data"]["pz"], *place)) for r in got]
            out.append((f"{what}: the PL gets that area only", len(got) >= 2 and max(far) <= 450, f"{len(got)} groups, {far} m from its centre"))
            silent = [r["g"] for r in got if r["data"].get("start")]
            out.append((f"{what}: all of them check in", not silent, f"{len(got) - len(silent)} of {len(got)}"))
        out.append(("they stay once the players have left", d["first"] > d["alone"] and d["left"] >= d["first"] - 1, f"{d['first']} men, later {d['left']}"))
        said = [r["kind"] for r in tb.answers(d["order"])]
        out.append(("and still take orders", "ack" in said, str(said)))
        more = self._joins(tb, "reinforcements", "players near the wood")
        out.append(("reinforcements check in", len(more) == 1 and not more[0]["data"].get("start"), str([(r["g"], r["data"].get("start", 0)) for r in more])))
        flat = [(r["t"], n) for r in tb.log.reports if r["kind"] == "posts" and r["t"] >= zero for n in [r["data"]["posts"]]]
        nest = [t for t, p in flat for i in range(0, len(p), 4) if distance(p[i + 1], p[i + 2], *self.NEST) <= 8]
        # The list survives /opforpl off: the first one had it already
        out.append(("the nest in the wood is on his map", bool(nest), f"{len(nest)} times"))
        out.append(("after /opforpl off they are gone again", d["closed"] <= d["empty"] + 9, f"{d['closed']} men"))
        return out


class NearMission(Near):
    name = "nearmission"
    about = "the same with the checkbox switched off in the mission itself: only the areas near the player are there from the start (runs alone, the mission is built for it)"
    minutes = 8
    extra = True
    near_mission = True
    zero = "all near have reported in"
    PLAYER = (5486, 6087)
    early = ["player 5486 6087"]

    def play(self, tb):
        tb.wait(60)
        tb.mark(self.zero)
        tb.wait(60)
        tb.mark("players near the wood")
        tb.cmd("noplayer")
        tb.cmd("player", *self.BY_WILD)
        tb.wait(170)

    def check(self, tb):
        got = self._joins(tb, None, "players near the wood")
        far = sorted(round(distance(r["data"]["px"], r["data"]["pz"], *self.PLAYER)) for r in got)
        out = [("the page is told that areas come later", [r["data"].get("near") for r in tb.log.reports if r["kind"] == "areas"] == [1], "")]
        out.append(("only areas within 800 m of the player spawn", len(got) >= 4 and max(far) <= self.RANGE + 450, f"{len(got)} groups, {far} m away"))
        later = self._joins(tb, "players near the wood")
        out.append(("the wood follows when the players get there, and its groups check in", len(later) >= 2 and not any(r["data"].get("start") for r in later), f"{len(later)} groups"))
        t0 = tb.marks["players near the wood"]
        off = {False: [], True: []}
        for r in tb.log.reports:
            if r["kind"] == "posts":
                p = r["data"]["posts"]
                off[r["t"] >= t0] += [round(distance(p[i + 1], p[i + 2], *self.NEST)) for i in range(0, len(p), 4)]
        out.append(("its nest is not on his map before that", min(off[False], default=999) > 60, f"{len(off[False])} positions known by then"))
        out.append(("and is afterwards", min(off[True], default=999) <= 8, f"{len(off[True])} more, {off[True]} m from the nest"))
        return out


class Messages:
    name = "messages"
    about = "messages between the PL and the admins arrive letter by letter, only admins get them, and players learn once that there is a PL"
    minutes = 4
    zero = "the page opens"
    # Player numbers: even = admin, see AiTestbed.c. 4 joins later.
    ADMIN, PLAYER, LATE = 2, 3, 4
    DOWN = 'Тест "кавычки", C:\\папка\\new, {скобки}, [1,2], 100% %1 %s <b>ё</b> — «ёлочки» 👍 конец\\'
    LONG = "Щ" * 299 + "!"

    def play(self, tb):
        def told(player, what):
            tb.log.update()
            return [line for line in self._told(tb, player) if line.startswith(what)]

        tb.cmd("join", self.ADMIN)
        tb.cmd("join", self.PLAYER)
        tb.wait_for("the admin learns that the mode is on", lambda: told(self.ADMIN, "mode"), 20)
        tb.data["before"] = told(self.ADMIN, "mode") + told(self.PLAYER, "")
        tb.mark(self.zero)
        with tb.page():
            tb.wait(8)
            tb.data["sent"] = [self.DOWN, self.LONG, "раз", "два"]
            for text in tb.data["sent"]:
                tb.post("order", {"kind": "msg", "text": text})
            tb.data["bad"] = [tb.post("order", {"kind": "msg", "text": t}) for t in ("", " \n ", 5)]
            tb.wait(8)
            tb.cmd("msg", self.ADMIN, self.DOWN)
            tb.cmd("msg", self.ADMIN, "  первая^nвторая^tтретья\x07  ")
            tb.cmd("msg", self.ADMIN, "Щ" * 299 + "!лишнее")
            tb.cmd("msg", self.PLAYER, "я не админ")
            tb.wait(6)
            tb.cmd("join", self.LATE)
            tb.wait(6)
            tb.cmd("msg", self.LATE, "второй админ")
            tb.wait(5)
        tb.mark("the page is closed")
        tb.wait(6)
        with tb.page() as page:
            tb.mark("the page is open again")
            tb.data["log"] = [e for e in page.start["log"] if e["kind"] == "msg"]
            tb.data["game"] = page.start["game"]
            tb.wait(8)
        link = tb.log.link
        tb.cmd("open")
        tb.wait_for("a second link", lambda: tb.log.link != link, 20)
        tb.new_link(tb.log.link)
        with tb.page():
            tb.mark("a second link is used")
            tb.wait(8)
        tb.data["announced"] = {p: len(told(p, "announce")) for p in (self.ADMIN, self.PLAYER, self.LATE)}
        tb.cmd("close")
        tb.wait(3)
        tb.cmd("msg", self.ADMIN, "после off")
        tb.wait(6)
        link = tb.log.link
        tb.cmd("open")
        tb.wait_for("the mode is open again", lambda: tb.log.link != link, 20)
        tb.new_link(tb.log.link)
        with tb.page() as page:
            tb.mark("the mode is opened anew")
            tb.wait(8)
            tb.data["late"] = [e["data"]["text"] for e in page.start["log"] if e["kind"] == "msg"][-1]
        tb.log.update()

    @staticmethod
    def _told(tb, player):
        mark = f"[TB] TOLD {player} "
        return [line.split(mark, 1)[1].rstrip("\r") for line in tb.log.raw if mark in line]

    def check(self, tb):
        d = tb.data
        heard = [line.split("[TB] HEARD ", 1)[1].rstrip("\r") for line in tb.log.raw if "[TB] HEARD " in line]
        up = [e["data"] for e in d["log"] if e["dir"] == "net"]
        admin, player, late = (self._told(tb, p) for p in (self.ADMIN, self.PLAYER, self.LATE))
        messages = [m for m in admin if m.startswith("message")]
        expected = [self.DOWN, "первая вторая третья", self.LONG, "второй админ"]
        ended = [m for m in late if m.startswith("mode")]
        history = [m for m in late[: late.index(next(m for m in late if "второй админ" in m))] if m.startswith("message")]
        off = [i for i, m in enumerate(admin) if m.startswith("mode on=0") or m.startswith("mode on=false")]
        return [
            ("the PL's messages reach the game unchanged, in order", heard == d["sent"], str(heard[0] if heard else heard)[:120]),
            ("an empty one is not taken", all("text" in str(b.get("error")) for b in d["bad"]), str(d["bad"][:1])),
            ("the admin's messages reach the website unchanged, one line, 300 characters", [m["text"] for m in up] == expected, str([m["text"][:60] for m in up])),
            ("the game has all of them, and says how many admins there are", d["game"]["ack"] >= d["log"][len(d["sent"]) - 1]["seq"] and d["game"]["admins"] == 2, str(d["game"])),
            ("the admin gets the PL's messages with a hint, his own without", [("hint=1" in m or "hint=true" in m) for m in messages[:5]] == [True] * 4 + [False], str([m[:26] for m in messages[:5]])),
            ("and the other admin's with one", any("второй админ" in m and ("hint=1" in m or "hint=true" in m) for m in messages), ""),
            ("a later admin gets the history without hints", len(history) == 7 and not any("hint=1" in m or "hint=true" in m for m in history), f"{len(history)} messages"),
            ("a player who is no admin is refused and gets nothing but the announcement", [m.split(" ")[0] for m in player] == ["announce", "feedback", "announce"] and "администратор" in player[1], str(player)),
            ("nobody is told before the page opens", len(d["before"]) == 1 and "online=0" in d["before"][0].replace("false", "0"), str(d["before"])),
            ("one announcement in spite of a reload and a second link, none for who joined later", d["announced"] == {self.ADMIN: 1, self.PLAYER: 1, self.LATE: 0}, str(d["announced"])),
            ("a new one when the mode is opened anew", sum(m == "announce" for m in player) == 2, ""),
            ("after off the admin's machine forgets the mode, and a message goes nowhere", bool(off) and bool(ended) and d["late"] == "второй админ" and any("выключен" in m for m in admin), str(admin[off[0] :][:3] if off else admin[-3:])),
        ]


def strongest(tb, count):
    """The squads on foot with the most men, of equals the one closest to Provins. Their size differs from run to run."""
    squads = tb.squads()
    ranked = sorted(squads, key=lambda g: (-squads[g]["n"], distance(squads[g]["x"], squads[g]["z"], 5486, 6087)))
    if len(ranked) < count:
        raise RuntimeError(f"only {len(ranked)} squads on foot")
    return ranked[:count]


class Lone:
    name = "lone"
    about = "the last man of a squad takes orders like any squad; told to flee and regroup he runs to the closest one and joins it"
    minutes = 11
    zero = "one man left"
    FIELD = (5150, 6330)  # open ground north-west of Provins

    def play(self, tb):
        b = strongest(tb, 1)[0]  # it still has to lose a man later
        a = next(g for g in tb.nearest(count=3) if g != b)
        x, z = self.FIELD
        post = tb.order(b, "defend", x=5355, z=6298, r=40)
        tb.cmd("take", a, x - 60, z - 60)
        tb.wait_answer(post, ("arrived",), 240)
        tb.wait(15)
        tb.data["squads"] = [a, b]
        tb.data["before"] = self._now(tb, b)
        tb.data["closest"] = self._closest(tb, a)

        # On his own he fights on, and takes orders
        tb.mark("still a squad")
        tb.cmd("thin", a, 1)
        tb.wait(25)
        tb.data["alone"] = tb.order(a, "move", x=x - 60, z=z - 20)
        tb.wait_answer(tb.data["alone"], ("ack",), 60)
        tb.wait(15)

        # Told to regroup, called back on the way, and told again
        tb.mark("called back")
        tb.data["calls"] = [tb.order(a, "regroup")]
        tb.wait_answer(tb.data["calls"][0], ("ack",), 60)
        tb.wait(4)
        tb.data["calls"].append(tb.order(a, "move", x=x - 60, z=z - 60))
        tb.wait_answer(tb.data["calls"][1], ("ack",), 60)
        tb.wait(20)
        tb.data["closest"] = self._closest(tb, a)
        tb.data["regroup"] = tb.order(a, "regroup")
        tb.wait_answer(tb.data["regroup"], ("ack",), 60)
        tb.mark(self.zero)
        first = tb.wait_for("a squad that reports him", lambda: self._joined(tb, a), 300)
        host = tb.data["host"] = first["g"]
        tb.wait(20)
        tb.data["after"] = self._now(tb, host)

        # The squad he is in now takes orders and counts its losses like any other
        hx, hz = tb.place(host)
        tb.data["move"] = tb.order(host, "move", x=hx - 90, z=hz + 40)
        tb.wait_answer(tb.data["move"], ("ack",), 60)
        tb.mark("one of them falls")
        tb.cmd("thin", host, first["data"]["n"] - 1)
        tb.wait_answer(tb.data["move"], ("arrived", "stuck"), 200)
        tb.wait(15)

        # Another last man, who dies on the way
        c = tb.data["dies"] = next(g for g in tb.nearest(x=7464, z=4739, count=2) if g != host)
        tb.cmd("take", c, x - 160, z - 60)
        tb.wait(8)
        tb.cmd("thin", c, 1)
        tb.wait(5)
        tb.wait_answer(tb.order(c, "regroup"), ("ack",), 60)
        tb.mark("another man left")
        tb.wait(9)
        tb.data["ran"] = max((m["speed"] for m in tb.men(c, tb.marks["another man left"] + 3)), default=0)
        tb.mark("he is dead")
        tb.cmd("kill", c, "all")
        tb.wait(45)

        # Nobody on foot left to join: he can't, and stays under command
        for g in tb.squads():
            if g != host:
                tb.cmd("kill", g, "all")
        tb.wait(5)
        tb.mark("nobody to join")
        tb.cmd("thin", host, 1)
        tb.wait(20)
        tb.data["nobody"] = tb.order(host, "regroup")
        tb.wait(30)
        tb.data["last"] = tb.order(host, "sitrep")
        tb.wait(60)

    def _joined(self, tb, gid):
        return next((r for r in tb.log.reports if r["kind"] == "joined" and r["data"]["who"] == gid), None)

    def _now(self, tb, gid):
        g = [g for g in tb.log.groups if g["g"] == gid][-1]
        return {k: g[k] for k in ("men", "task", "phase", "wp")}

    def _closest(self, tb, gid):
        """The squad whose nearest man is closest to this one, by the last samples."""
        x, z = tb.place(gid)
        t = tb.log.men[-1]["t"]
        free = [g for g in tb.squads() if g != gid]
        near = {g: min((distance(m["x"], m["z"], x, z) for m in tb.men(g, t - 3.5)), default=9999) for g in free if len({m["i"] for m in tb.men(g, t - 3.5) if m["fit"]}) >= 2}
        return sorted((round(d), g) for g, d in near.items())[:3]

    def check(self, tb):
        d, marks = tb.data, tb.marks
        t0 = marks[self.zero]
        a, host = d["squads"][0], d["host"]
        ends = [r["kind"] for r in tb.answers(d["alone"])]
        early = [r for r in tb.log.reports if r["kind"] == "joined" and r["t"] < t0]
        out = [("without the order he stays and takes others", "ack" in ends and not early, f"{ends}, joined {len(early)}")]
        ends = [[r["kind"] for r in tb.answers(s)] for s in d["calls"]]
        out.append(("another order calls him back", ends[0] == ["ack"] and "ack" in ends[1] and not early, str(ends)))
        joins = [r for r in tb.log.reports if r["kind"] == "joined" and r["data"]["who"] == a]
        first = joins[0]
        off, closest = d["closest"][0]
        # Squads walk about: a second one that is hardly further off is as good
        good = [g for m, g in d["closest"] if m <= off * 1.3 + 30]
        out.append(("he joins the closest squad", host in good, f"#{host}, closest was #{closest} at {off} m"))
        out.append(("it is reported once", len(joins) == 1, f"{len(joins)} reports, {first['t'] - t0:.0f} s after he set out"))
        man = next((m for m in tb.men(a, t0 + 3)), None)
        # Rough ground brings a sprint down to 3 m/s and less, so the pace alone says little; a normal move never sprints
        way = [m for m in tb.men(a, t0 + 6) if m["id"] == man["id"]]
        sprints = sum(m["sprint"] for m in way)
        pace = middle([m["speed"] for m in way]) if way else 0
        out.append(("he sprints all the way", bool(way) and sprints >= 0.9 * len(way) and pace >= 2.5, f"{sprints} of {len(way)} samples, {pace:.1f} m/s"))
        there = next((m["t"] for m in tb.men(host, t0) if m["id"] == man["id"]), None)
        out.append(("he is in the squad before it reports him", there is not None and there <= first["t"] + 3, f"{first['t'] - (there or 0):.0f} s before"))
        men = {m["id"] for m in tb.men(host, first["t"] - 3.5, first["t"] + 0.5) if m["fit"]}
        out.append(("the report counts him", first["data"]["n"] == len(men) and man["id"] in men and bool(first["data"].get("role")), f"n {first['data']['n']}, {len(men)} men, {first['data'].get('role')}"))
        if host == d["squads"][1]:
            b, n = d["before"], d["after"]
            out.append(("that squad keeps its order", (n["task"], n["phase"], n["wp"]) == (b["task"], b["phase"], b["wp"]), f"{b} -> {n}"))
        ends = [r["kind"] for r in tb.answers(d["move"])]
        out.append(("it takes the next one", ends[:1] == ["ack"] and "arrived" in ends, str(ends)))
        t1 = marks["one of them falls"]
        loss = next((r["data"] for r in tb.log.reports if r["g"] == host and r["kind"] == "casualty" and r["t"] > t1), None)
        fell = [m["role"] for m in tb.log.down if m["g"] == host and t1 - 1 < m["t"] < t1 + 5]
        out.append(("its next loss is counted right", loss is not None and loss["lost"] == 1 and loss["n"] == first["data"]["n"] - 1 and loss["down"][-1:] == fell, f"{loss}, fell {fell}"))
        c, t2 = d["dies"], marks["another man left"]
        said = [r["kind"] for r in tb.log.reports if (r["g"] == c and r["t"] > t2) or (r["kind"] == "joined" and r["data"]["who"] == c)]
        out.append(("nobody hears of one who dies on the way", (not said) if d["ran"] >= 3 else None, f"{said}, was running at {d['ran']} m/s"))
        end = next((r["data"] for r in tb.answers(d["last"])), None)
        no = [(r["kind"], r["data"].get("reason")) for r in tb.answers(d["nobody"])]
        out.append(("with nobody to join he says that he can't", no == [("refuse", "cannot")], str(no)))
        out.append(("and stays under command", end is not None and end["n"] == 1, str(end)))
        lost = next((r["data"] for r in tb.log.reports if r["g"] == host and r["kind"] in ("casualty", "leader", "sitrep") and r["t"] > marks["nobody to join"]), None)
        out.append(("and reports who fell", lost is not None and len(lost["down"]) == first["data"]["n"] - 1, str(lost and lost["down"])))
        return out


class LoneHunt:
    name = "lonehunt"
    about = "a last man told to regroup follows a squad that is on the move, and picks another when his is wiped out"
    minutes = 8
    zero = "one man left"

    def play(self, tb):
        a, b, c = tb.nearest(count=3)
        far = [g for g in tb.squads() if g not in (a, b, c)]
        for i, g in enumerate(far[1:]):
            tb.cmd("take", g, 7300 + i * 60, 4700)  # out of the way
        bx, bz = tb.place(b)
        tb.cmd("take", a, bx + 130, bz - 30)
        # The others near Provins must not be closer
        tb.cmd("take", c, bx + 60, bz + 420)
        tb.wait(5)
        tb.data["move"] = tb.order(b, "move", x=bx - 420, z=bz + 60)
        tb.wait_answer(tb.data["move"], ("ack",), 60)
        tb.wait(20)
        tb.data["squads"] = [a, b, c]
        tb.cmd("thin", a, 1)
        tb.wait(3)
        tb.wait_answer(tb.order(a, "regroup"), ("ack",), 60)
        tb.mark(self.zero)
        self._until(tb, a, 420)

        # His squad is wiped out while he runs to it
        d = tb.data["far"] = far[0]
        x, z = tb.place(b)
        tb.cmd("take", c, x + 380, z + 150)
        tb.cmd("take", d, x + 300, z - 60)
        tb.wait(12)
        tb.cmd("thin", d, 1)
        tb.wait(3)
        tb.wait_answer(tb.order(d, "regroup"), ("ack",), 60)
        tb.mark("another man left")
        tb.wait(5)
        first = tb.data["first"] = self._targets(tb, d)
        tb.cmd("kill", first[-1], "all")
        self._until(tb, d, 420)
        tb.data["then"] = self._targets(tb, d)

    def _until(self, tb, gid, limit):
        for _ in range(limit // 5):
            tb.wait(5)
            if self._joined(tb, gid):
                break

    def _joined(self, tb, gid):
        return next((r for r in tb.log.reports if r["kind"] == "joined" and r["data"]["who"] == gid), None)

    def _targets(self, tb, gid):
        """Whom he ran to, one after the other."""
        lines = [line for line in tb.log.raw if f"#{gid} " in line and ": runs to #" in line]
        return [int(line.split("runs to #")[1].split(" ")[0]) for line in lines]

    def check(self, tb):
        d = tb.data
        a, b, _ = d["squads"]
        t0 = tb.marks[self.zero]
        got = self._joined(tb, a)
        out = [("he catches up with a squad on the move", got is not None, f"#{got['g']} after {got['t'] - t0:.0f} s, he ran to {self._targets(tb, a)}" if got else f"never, ran to {self._targets(tb, a)}")]
        ends = [r["kind"] for r in tb.answers(d["move"])]
        out.append(("that squad gets where it was sent", "arrived" in ends, str(ends)))
        got = self._joined(tb, d["far"])
        out.append(("he picks another when his is wiped out", got is not None and got["g"] != d["first"][-1], f"first {d['first']}, all {d['then']}, joined #{got['g'] if got else '-'}"))
        return out


class LoneCut:
    name = "lonecut"
    about = "a last man told to regroup who finds no way to two squads says so and stays under command"
    minutes = 17
    zero = "one man left"

    def play(self, tb):
        a, b = tb.nearest(count=2)
        x, z = tb.place(b)
        tb.cmd("take", a, x - 260, z + 160)
        tb.wait(8)
        tb.data["gid"] = a
        tb.cmd("thin", a, 1)
        tb.wait(3)
        tb.cmd("pin", a)  # stands for every reason why he can't get there
        tb.data["regroup"] = tb.order(a, "regroup")
        tb.mark(self.zero)
        for _ in range(90):
            tb.wait(10)
            if self._back(tb, a):
                break
        tb.mark("he gave up")
        tb.wait(5)
        tb.data["sitrep"] = tb.order(a, "sitrep")
        tb.wait(150)

    def _back(self, tb, gid):
        return next((seconds_of(line) for line in tb.log.raw if f"#{gid} " in line and "did not get to another squad" in line), None)

    def check(self, tb):
        a, t0 = tb.data["gid"], tb.marks[self.zero]
        back = self._back(tb, a)
        out = [("he gives up", back is not None, f"after {back - t0:.0f} s" if back else "never")]
        runs = [seconds_of(line) for line in tb.log.raw if f"#{a} " in line and ": runs to #" in line]
        out.append(("he tried two squads, and no third later", len(runs) == 2 and (back or 0) > runs[-1], f"{len(runs)}"))
        said = [(r["kind"], r["data"].get("n")) for r in tb.log.reports if r["g"] == a and r["t"] > t0]
        ends = [r["kind"] for r in tb.answers(tb.data["regroup"])]
        out.append(("he says that he can't get there, once", ends == ["ack", "stuck"], str(ends)))
        out.append(("he still answers", bool(tb.answers(tb.data["sitrep"])), str(said)))
        return out


class LoneOff:
    name = "loneoff"
    about = "after /opforpl off no last man runs any more, and one who has joined a squad goes away with its zone"
    minutes = 6
    zero = "off"

    def play(self, tb):
        a, b, c = tb.nearest(count=3)
        x, z = tb.place(b)
        tb.cmd("take", a, x - 50, z - 50)
        tb.wait(10)
        tb.cmd("thin", a, 1)
        tb.wait(3)
        tb.order(a, "regroup")
        host = tb.wait_for("a squad that reports him", lambda: [r for r in tb.log.reports if r["kind"] == "joined"], 120)[0]["g"]
        c = c if host == b else b
        tb.data["squads"] = [host, c]
        tb.data["joiner"] = next(m["id"] for m in tb.men(a) if m["fit"] and m["t"] > tb.log.down[-1]["t"])
        tb.cmd("take", c, x - 420, z + 100)
        tb.wait(5)
        tb.cmd("thin", c, 1)
        tb.wait(3)
        tb.wait_answer(tb.order(c, "regroup"), ("ack",), 60)
        tb.wait(7)
        x, z = tb.place(c)
        tb.cmd("player", round(x), round(z))  # keeps the zone of all three
        tb.wait(1)
        tb.mark(self.zero)
        tb.cmd("close")
        tb.wait(6)
        tb.data["stop"] = tb.place(c)
        tb.cmd("thin", host, 1, "leader")  # the newcomer is the last to go
        tb.wait(56)
        tb.cmd("count")
        tb.wait(3)
        tb.mark("nobody near")
        tb.cmd("noplayer")
        tb.wait(60)
        tb.cmd("count")
        tb.wait(3)

    def check(self, tb):
        d, off = tb.data, tb.marks[self.zero]
        host, c = d["squads"]
        fast = max((m["speed"] for m in tb.men(c, off - 6, off)), default=0)
        far = max((distance(m["x"], m["z"], *d["stop"]) for m in tb.men(c, off + 6, tb.marks["nobody near"])), default=999)
        out = [("a man on his way stops and holds", (far <= 45) if fast >= 3 else None, f"was running at {fast} m/s, then within {far:.0f} m")]
        # Without an order from the PL he goes on with the mission's own patrol, at a walk
        pace = max((m["speed"] for m in tb.men(host, off + 13, tb.marks["nobody near"])), default=99)
        tasks = {g["task"] for g in tb.log.groups if g["g"] == host and g["t"] > off + 13}
        out.append(("the last man of the squad he joined runs to nobody", pace <= 3 and "regroup" not in tasks, f"{pace} m/s at most, task {tasks}"))
        ids = {m["id"] for m in tb.men(host, off + 13)}
        out.append(("that is the one who had joined it", ids == {d["joiner"]} or None, f"{ids}, he is {d['joiner']}"))
        late = [r["kind"] for r in tb.log.reports if r["t"] > off + 1 and r["kind"] != "closed"]
        out.append(("nobody reports anything", not late, str(late)))
        out.append(("everybody goes away with the zones, he too", tb.log.counts[-1][1] == 15 < tb.log.counts[0][1], "15 of `crews` always stay: " + str([n for _, n in tb.log.counts])))
        return out


class Losses:
    name = "losses"
    about = "leaders say who is down, by role, and only what they have reported"
    minutes = 8
    zero = "first man falls"

    def play(self, tb):
        a, b = strongest(tb, 2)
        tb.data["squads"] = [a, b]
        tb.data["kit"] = next(r["data"]["kit"] for r in tb.log.reports if r["kind"] == "join" and r["g"] == a)
        n = len(tb.data["kit"])
        tb.mark(self.zero)
        tb.cmd("thin", a, n - 1)
        tb.wait(20)
        tb.mark("one is knocked out")
        tb.cmd("knock", a)
        tb.wait(20)
        tb.mark("he comes round")
        tb.cmd("revive", a)
        tb.wait(6)
        tb.data["fit"] = len({m["id"] for m in tb.men(a, tb.log.men[-1]["t"] - 3.5) if m["fit"]})
        tb.data["sitrep"] = tb.order(a, "sitrep")
        tb.wait(20)
        tb.mark("one leaves alive")
        tb.cmd("split", a)
        tb.wait(20)
        tb.data["sitrep2"] = tb.order(a, "sitrep")
        tb.wait(20)
        tb.mark("the leader falls")
        tb.cmd("thin", a, n - 3, "leader")
        tb.wait(150)
        # Both at once: nobody is left to say it
        tb.mark("both squads wiped out")
        tb.cmd("kill", a, "all")
        tb.cmd("kill", b, "all")
        tb.wait(5)
        tb.data["asked"] = [tb.order(a, "sitrep"), tb.order(b, "sitrep")]
        tb.wait(60)

    def check(self, tb):
        d, marks = tb.data, tb.marks
        a, b = d["squads"]
        n = len(d["kit"])

        def said(kind, since):
            return next((r["data"] for r in tb.log.reports if r["g"] == a and r["kind"] == kind and r["t"] > marks[since]), None)

        def fell(since):
            return [m["role"] for m in tb.log.down if m["g"] == a and marks[since] - 1 < m["t"] < marks[since] + 5]

        dead = fell(self.zero)
        first = said("casualty", self.zero)
        out = [("the first loss has his role", bool(first) and first["down"] == dead and (first["lost"], first["n"]) == (1, n - 1), f"{first and first['down']}, fell {dead}")]
        out.append(("his first report names nobody", all(not r["data"].get("down") for r in tb.log.reports if r["kind"] == "join"), ""))
        out.append(("never before the leader says it", not any(r["data"].get("down") for r in tb.log.reports if r["g"] == a and r["t"] < marks[self.zero]), ""))
        out_cold = fell("one is knocked out")
        second = said("casualty", "one is knocked out")
        out.append(("a man knocked out counts as down", (sorted(second["down"]) == sorted(dead + out_cold)) if second else None, f"{second and second['down']}, fell {dead + out_cold}"))
        up = next((r["data"] for r in tb.answers(d["sitrep"])), None)
        woke = d["fit"] == n - 1
        out.append(("up again he is not down any more", (bool(up) and up["down"] == dead and up["n"] == n - 1) if woke else None, f"{up and up['down']}, {up and up['n']} men, {d['fit']} on their feet"))
        left = next((r["data"] for r in tb.answers(d["sitrep2"])), None)
        false = [r["data"] for r in tb.log.reports if r["g"] == a and r["kind"] == "casualty" and marks["one leaves alive"] < r["t"] < marks["the leader falls"]]
        good = bool(left) and not false and left["down"] == dead and left["n"] == n - 2 and len(left.get("kit", [])) == n - 1
        out.append(("one who went to another group is no loss", good if woke else None, f"{left}, casualty reports {false}"))
        chief = said("leader", "the leader falls")
        now = dead + fell("the leader falls")
        out.append(("the next leader names them, too", bool(chief) and sorted(chief["down"]) == sorted(now), f"{chief and chief['down']}, fell {now}"))
        late = [(r["g"], r["kind"]) for r in tb.log.reports if r["g"] in (a, b) and r["t"] > marks["both squads wiped out"]]
        out.append(("wiped out, nobody says anything", not late, str(late)))
        other = [r for r in tb.log.reports if r["g"] == b and r["data"].get("down")]
        out.append(("a squad that never reported a loss has none", not other, str(len(other))))
        towns = [r for r in tb.log.reports if "down" in r["data"] and r["data"].get("gk") == "garrison"]
        out.append(("garrisons name nobody", not towns, str(len(towns))))
        return out


class Artillery:
    name = "artillery"
    about = "Opfor PL takes over TS_AiArtilleryComponent: circle + line strikes, radio stages, real HE impacts, cooldown, pause/resume and silent loss"
    minutes = 7
    zero = "battery enabled"

    def play(self, tb):
        # 1. Mission has TS_AiArtilleryComponent disabled at start: no battery report
        tb.wait(10)
        tb.data["before"] = [r for r in tb.log.reports if r["kind"] == "battery"]

        # 2. Enable TS_AiArtilleryComponent (10 rounds, 70 s cooldown, 20 s smoke) and reopen Opfor PL
        tb.cmd("close")
        tb.wait(3)
        tb.cmd("artysetup", 10, 70, 20)
        tb.wait(2)
        old_link = tb.log.link
        tb.mark(self.zero)
        tb.cmd("open")
        link = tb.wait_for("reopened link", lambda: tb.log.link if tb.log.link != old_link else None, 30)
        tb.new_link(link)

        with tb.page():
            tb.wait_for("battery snapshot", lambda: any(r["kind"] == "battery" and r["t"] > tb.marks[self.zero] for r in tb.log.reports), 20)
            tb.wait(4)
            tb.cmd("artyheld")
            tb.wait(3)

            # 3. Request a circle HE strike (3 rounds, 40 m radius) at an open field near Provins
            tx, tz = 5620, 6180
            tb.data["target"] = (tx, tz)
            tb.data["circle"] = tb.order(0, "strike", x=tx, z=tz, r=40, n=3)
            # Wait for ack (~3 s), shot (~20 s), splash (30-60 s), and ready (70 s from shot)
            tb.wait_for("strike_ack", lambda: any(r["kind"] == "strike_ack" and r["re"] == tb.data["circle"] for r in tb.log.reports), 25)
            tb.wait_for("strike_shot", lambda: any(r["kind"] == "strike_shot" and r["re"] == tb.data["circle"] for r in tb.log.reports), 40)
            tb.wait_for("strike_splash", lambda: any(r["kind"] == "strike_splash" and r["re"] == tb.data["circle"] for r in tb.log.reports), 80)
            tb.wait(6)  # let all 3 shells finish landing
            tb.wait_for("strike_ready", lambda: any(r["kind"] == "strike_ready" and r["t"] > tb.marks[self.zero] for r in tb.log.reports), 85)

            # 4. Line strike (2 rounds, 120 m line)
            tb.data["line"] = tb.order(0, "strike", pts=[5550, 6220, 5670, 6220], n=2)
            tb.wait_for("line strike_shot", lambda: any(r["kind"] == "strike_shot" and r["re"] == tb.data["line"] for r in tb.log.reports), 45)
            tb.wait_for("line strike_splash", lambda: any(r["kind"] == "strike_splash" and r["re"] == tb.data["line"] for r in tb.log.reports), 80)
            tb.wait_for("line ready", lambda: sum(1 for r in tb.log.reports if r["kind"] == "strike_ready" and r["t"] > tb.marks[self.zero]) >= 2, 85)

            # 5. Simulate players destroying the mortar (SetActive(false)): no report leaked, next strike is silent
            tb.mark("mortar destroyed")
            tb.cmd("artyactive", 0)
            tb.wait(3)
            tb.data["dead"] = tb.order(0, "strike", x=tx, z=tz, r=40, n=2)
            tb.wait(15)

        # 6. /opforpl off: automated artillery hold released
        tb.cmd("close")
        tb.wait(3)
        tb.cmd("artyheld")
        tb.wait(3)

    def check(self, tb):
        d = tb.data
        t0 = tb.marks[self.zero]
        t_dead = tb.marks["mortar destroyed"]
        reps = [r for r in tb.log.reports if r["t"] > t0]
        bat = next((r["data"] for r in reps if r["kind"] == "battery"), None)
        c_ack = next((r for r in reps if r["kind"] == "strike_ack" and r["re"] == d["circle"]), None)
        c_shot = next((r for r in reps if r["kind"] == "strike_shot" and r["re"] == d["circle"]), None)
        c_splash = next((r for r in reps if r["kind"] == "strike_splash" and r["re"] == d["circle"]), None)
        l_shot = next((r for r in reps if r["kind"] == "strike_shot" and r["re"] == d["line"]), None)
        l_splash = next((r for r in reps if r["kind"] == "strike_splash" and r["re"] == d["line"]), None)
        ready = [r for r in reps if r["kind"] == "strike_ready"]
        dead_reps = [r for r in reps if r["t"] > t_dead and r["kind"].startswith("strike")]
        held = []
        explosions = []
        for line in tb.log.raw:
            m = tb.log.LINE.match(line)
            if not m:
                continue
            body = m[2]
            if body.startswith("ARTY_HELD "):
                held.append(int(body.split()[1]))
            elif body.startswith("EXPLOSION "):
                h, mn, sc = m[1].split(":")
                t = int(h) * 3600 + int(mn) * 60 + float(sc)
                if t > t0:
                    _, ex, ez = body.split()
                    explosions.append((t, float(ex), float(ez)))
        tx, tz = d["target"]
        near_circle = [e for e in explosions if distance(e[1], e[2], tx, tz) <= 90]
        near_line = [e for e in explosions if abs(e[2] - 6220) <= 60 and 5510 <= e[1] <= 5710]

        out = [
            ("disabled at start: no battery report", not d["before"], str(len(d["before"]))),
            ("enabled on open: battery snapshot sent with 10 rounds", bool(bat) and bat.get("rem") == 10, str(bat)),
            ("automated artillery paused while PL online, released on off", len(held) >= 2 and held[0] == 1 and held[-1] == 0, str(held)),
            ("circle strike: ack -> shot (ETA 30-60, rem 7) -> splash", bool(c_ack and c_shot and c_splash) and 30 <= c_shot["data"].get("eta", 0) <= 60 and c_shot["data"].get("rem") == 7, f"shot={c_shot and c_shot['data']}"),
            ("circle HE shells physically impacted near target", len(near_circle) >= 2, f"{len(near_circle)} explosions near ({tx},{tz}), total {len(explosions)}"),
            ("line strike: shot (rem 5) -> splash and shells impacted along line", bool(l_shot and l_splash) and l_shot["data"].get("rem") == 5 and len(near_line) >= 1, f"shot={l_shot and l_shot['data']}, {len(near_line)} line explosions"),
            ("Hammer reported ready after both cooldowns", len(ready) >= 2, f"{len(ready)} ready reports"),
            ("mortar destroyed: no leak and complete radio silence on next request", not dead_reps, str([r["kind"] for r in dead_reps])),
        ]
        return out


class Morale:
    name = "morale"
    about = "comms-only morale: Strong -> Shaken -> Broken (slow replies, busy SITREP, always answers) and recovery; garrisons included"
    minutes = 7
    zero = "first shells"

    def play(self, tb):
        a = strongest(tb, 1)[0]
        tb.data["squad"] = a
        join = next(r["data"] for r in tb.log.reports if r["kind"] == "join" and r["g"] == a)
        n = join["n"]
        tb.data["n"] = n
        garrison = next((r["g"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("gk") == "garrison"), None)
        tb.data["garrison"] = garrison

        # 1. Baseline Strong SITREP
        tb.data["s_strong"] = tb.order(a, "sitrep")
        tb.wait_for("strong sitrep", lambda: tb.answers(tb.data["s_strong"]), 25)

        # 2. Casualties + shells 55 m away -> Shaken (25..54)
        tb.mark(self.zero)
        pos = tb.place(a)
        tb.cmd("thin", a, max(3, n - 2))
        for i in range(4):
            tb.cmd("shell", round(pos[0] + 55), round(pos[1] + i * 5))
            tb.wait(1.5)
        tb.wait(12)
        tb.data["s_shaken"] = tb.order(a, "sitrep")
        tb.wait_for("shaken sitrep", lambda: tb.answers(tb.data["s_shaken"]), 90)

        # 3. Heavy shelling 55 m away -> Broken (< 25) and under fire -> busy SITREP + checkin + move still answered
        tb.mark("broken barrage")
        pos = tb.place(a)
        for i in range(6):
            tb.cmd("shell", round(pos[0] - 55), round(pos[1] + i * 5))
            tb.wait(1.5)
        tb.wait(6)  # shells just landed: unit is Broken and IsUnderFire
        tb.data["s_broken_busy"] = tb.order(a, "sitrep")
        tb.data["c_broken"] = tb.order(a, "checkin")
        tb.wait_for("broken checkin", lambda: tb.answers(tb.data["c_broken"]), 30)
        tb.wait_for("broken busy sitrep", lambda: tb.answers(tb.data["s_broken_busy"]), 60)

        # Wait for automatic follow-up SITREP (no second PL request!) once shell fire eases up
        tb.wait_for(
            "auto follow-up sitrep",
            lambda: any("px" in r["data"] and not r["data"].get("busy") for r in tb.answers(tb.data["s_broken_busy"])),
            60,
        )

        # Also shell a garrison if one exists to verify garrison morale
        if garrison is not None:
            gjoin = next(r["data"] for r in tb.log.reports if r["kind"] == "join" and r["g"] == garrison)
            gx, gz = gjoin["px"], gjoin["pz"]
            for i in range(6):
                tb.cmd("shell", round(gx + 55), round(gz + i * 5))
                tb.wait(1.5)
            tb.wait(8)
            tb.data["g_check"] = tb.order(garrison, "checkin")
            tb.wait_for("garrison checkin", lambda: tb.answers(tb.data["g_check"]), 30)

        # 4. Move order while rattled -> still confirmed (never ignored/fleeing)
        pos = tb.place(a)
        tb.data["m_broken"] = tb.order(a, "move", x=round(pos[0] + 60), z=round(pos[1]))
        tb.wait_for("broken move ack", lambda: tb.answers(tb.data["m_broken"]), 100)

        # 5. Quiet period -> Broken recovers or is no longer busy, full SITREP returns
        tb.wait(65)
        tb.data["s_after"] = tb.order(a, "sitrep")
        tb.wait_for("post-quiet sitrep", lambda: tb.answers(tb.data["s_after"]), 60)

    def check(self, tb):
        d = tb.data
        s0 = next((r["data"] for r in tb.answers(d["s_strong"])), None)
        s1 = next((r["data"] for r in tb.answers(d["s_shaken"])), None)
        s2_all = tb.answers(d["s_broken_busy"])
        s2 = next((r["data"] for r in s2_all if r["data"].get("busy") == 1), None)
        s2_follow = next((r["data"] for r in s2_all if not r["data"].get("busy") and "px" in r["data"]), None)
        c2 = next((r["data"] for r in tb.answers(d["c_broken"])), None)
        m2 = next((r["kind"] for r in tb.answers(d["m_broken"])), None)
        s3 = next((r["data"] for r in tb.answers(d["s_after"])), None)

        out = [
            ("Strong baseline: tone 0, mood 0, full SITREP", bool(s0) and s0.get("tone") == 0 and s0.get("mood") == 0 and "px" in s0 and "n" in s0, str(s0)),
            ("After losses + shells: Shaken (tone 1, mood 1, full SITREP)", bool(s1) and s1.get("tone") == 1 and s1.get("mood") == 1 and "px" in s1, str(s1)),
            ("Broken + under fire: busy SITREP omits grid & strength", bool(s2) and s2.get("tone") == 2 and s2.get("busy") == 1 and "px" not in s2 and "n" not in s2, str(s2)),
            ("After brush-off: sends real follow-up SITREP automatically", bool(s2_follow) and "px" in s2_follow and "n" in s2_follow, str(s2_follow)),
            ("Broken still answers check-in (tone 2)", bool(c2) and c2.get("tone") == 2, str(c2)),
            ("Broken still accepts & confirms move order", m2 == "ack", str(m2)),
            ("After quiet: full SITREP returns (not busy)", bool(s3) and not s3.get("busy") and "px" in s3 and "n" in s3, str(s3)),
        ]
        if d.get("garrison") is not None and d.get("g_check") is not None:
            gc = next((r["data"] for r in tb.answers(d["g_check"])), None)
            out.append(("Garrison also drops morale under shelling (tone >= 1)", bool(gc) and (gc.get("tone") or 0) >= 1, str(gc)))
        return out


class SameContact:
    name = "samecontact"
    about = "squads that see the same enemy share one contact: one calls it out, the others confirm or correct it; a second enemy squad somewhere else is a contact of its own"
    minutes = 8
    zero = "first US squad"
    PLACES = [(5250, 6262), (5262, 6275), (5240, 6288)]

    def play(self, tb):
        squads = tb.nearest(count=3, men=4)
        tb.data["squads"] = squads
        # Side by side in the open west of Provins. A move, not a defence: in cover they see nobody
        for gid, (x, z) in zip(squads, self.PLACES):
            tb.cmd("take", gid, x, z)
            tb.order(gid, "move", x=x, z=z)
        tb.wait(20)
        tb.mark(self.zero)
        tb.cmd("us", 5150, 6345, 5165, 6335)
        tb.wait(80)
        tb.mark("second US squad")
        tb.cmd("us", 5370, 6300, 5310, 6285)  # 200 m from the first, and towards his squads
        tb.wait(170)

    def _contacts(self, tb, since=None):
        since = tb.marks[since or self.zero]
        return [r for r in tb.log.reports if r["kind"] == "contact" and r["t"] >= since and r["data"].get("ct") == "inf"]

    def check(self, tb):
        said = self._contacts(tb)
        nids = {}
        for r in said:
            nids.setdefault(r["data"].get("nid", 0), []).append(r)
        show = {n: [(r["g"], r["data"].get("rep", 0), round(r["t"] - tb.marks[self.zero])) for r in rs] for n, rs in nids.items()}
        seen = len({r["g"] for r in said})
        out = [("every contact has a number on the net", 0 not in nids if said else None, f"{len(said)} reports, {{number: [(group, what, s)]}} {show}")]
        kept = sum("on the net, NOTHING" in line for line in tb.log.raw)
        shared = [n for n, rs in nids.items() if n and len({r["g"] for r in rs}) > 1]
        out.append(("squads share a contact", bool(shared) if seen > 1 else None, f"{len(shared)} of {len(nids)} numbers, {seen} squads saw somebody, {kept} lines left out"))
        twice = [n for n, rs in nids.items() if sum(not r["data"].get("rep") for r in rs) != 1]
        out.append(("each is called out as new once, first", not twice and all(not rs[0]["data"].get("rep") for rs in nids.values()) if said else None, str(twice)))
        again = [(n, g) for n, rs in nids.items() for g in {r["g"] for r in rs} if sum(r["g"] == g and r["data"].get("rep") == 1 for r in rs) > 1]
        out.append(("nobody confirms twice", not again, str(again)))
        off = []
        for r in said:
            d = r["data"]
            places = [m for m in tb.men(side="blue", since=r["t"] - 60, until=r["t"] + 3)]
            off.append((round(min((distance(d["x"], d["z"], m["x"], m["z"]) for m in places), default=999)), d["err"], r["g"]))
        out.append(("the place is right", all(m <= err + 40 for m, err, _ in off) if off else None, f"(m off, allowed, group): {off}"))
        first = {r["data"].get("nid") for r in said if r["t"] < tb.marks["second US squad"]}
        late = [r for r in said if r["t"] >= tb.marks["second US squad"] and r["data"].get("nid") not in first]
        out.append(("the second squad is a contact of its own", bool(late) or None, f"{len(first)} numbers before, new afterwards: {sorted({r['data'].get('nid') for r in late})}"))
        out.append(("few contacts for two squads", 1 <= len(nids) <= 5 if said else None, f"{len(nids)} numbers"))
        return out


class ContactRules:
    name = "contactrules"
    about = "every rule by which squads share a contact, with made-up squads and fixed numbers (addon/Scripts/Game/AiTestbedContacts.c)"
    minutes = 3
    zero = "rules"

    def play(self, tb):
        # Their men stand in for the enemies, 40 of them
        tb.wait_for("50 men", lambda: sum(r["data"].get("n", 0) for r in tb.log.reports if r["kind"] == "join") >= 50, 180)
        tb.mark(self.zero)
        tb.cmd("contactrules")
        tb.wait_for("the rules", lambda: any("[TB] RULES done" in line or "not enough entities" in line for line in tb.log.raw), 30)

    def check(self, tb):
        lines = [line.split("[TB] RULE ", 1)[1].strip() for line in tb.log.raw if "[TB] RULE " in line]
        out = [("all rules were tried", len(lines) >= 24, f"{len(lines)}")]
        for line in lines:
            word, _, rest = line.partition(" ")
            what, _, got = rest.partition(" | ")
            out.append((what, word == "ok", got))
        return out


def fields(text):
    """k=v pairs of a log line, numbers as numbers."""
    row = {}
    for pair in text.split():
        key, eq, value = pair.partition("=")
        if eq:
            try:
                row[key] = float(value)
            except ValueError:
                row[key] = value
    return row


class Guard:
    name = "guard"
    about = "TS AI alone, no Opfor PL: a squad on the game's own defend waypoint (30 m, all round), an enemy appears 10 to 30 m away. Who sees him fights, and the others leave their sectors and fight, too"
    extra = True  # not in "all"
    minutes = 12
    zero = "Opfor PL closed"
    PLACE = (5150, 6330)  # open ground west of Provins
    RADIUS = 30
    MORTAL = ""
    SETTLE, WATCH = 50, 45
    TRIALS = [("one", 10), ("one", 20), ("one", 30), ("squad", 10), ("squad", 20), ("squad", 30), ("one", 0)]  # 0 = in their middle

    def play(self, tb):
        tb.cmd("close")
        tb.wait(5)
        tb.mark(self.zero)
        tb.data["trials"] = [[what, metres, random.randrange(0, 360, 15)] for what, metres in self.TRIALS]
        for what, metres, bearing in tb.data["trials"]:
            tb.cmd("guard", *self.PLACE, self.RADIUS, self.MORTAL)
            tb.wait(self.SETTLE)
            tb.cmd("intrude", what, metres, bearing, self.MORTAL)
            tb.wait(self.WATCH)
            tb.cmd("guardclear")
            tb.wait(4)

    ROW = re.compile(r"^\s*(\d\d:\d\d:\d\d\.\d+)\s+SCRIPT\s+: \[TB\] (GUARD|INTRUDER|GUARDGROUP|INTRUDE|FIRST) (.*)$")

    def rows(self, tb):
        """{trial: {kind: [rows]}}, t = seconds since the enemy appeared, negative before."""
        trials = {}
        for line in tb.log.raw:
            m = self.ROW.match(line)
            if m:
                h, mi, s = m[1].split(":")
                row = {"t": int(h) * 3600 + int(mi) * 60 + float(s), **fields(m[3])}
                trials.setdefault(int(row["trial"]), {}).setdefault(m[2], []).append(row)
        for kinds in trials.values():
            zero = kinds["INTRUDE"][0]["t"] if "INTRUDE" in kinds else None
            for rows in kinds.values():
                for row in rows:
                    row["t"] = row["t"] - zero if zero else None
        return trials

    def men(self, kinds):
        """One line of numbers for every guard."""
        out = []
        first = {r["id"]: r["t"] for r in kinds.get("FIRST", []) if r["side"] == "guard"}
        fight = min(first.values(), default=0) + 10
        for i in sorted({r["id"] for r in kinds.get("GUARD", [])}):
            before = [r for r in kinds["GUARD"] if r["id"] == i and r["t"] < 0]
            after = [r for r in kinds["GUARD"] if r["id"] == i and r["t"] >= 0 and "off" in r]
            if not after:
                continue

            late = [r for r in after if r["t"] > fight and r["fit"]]

            def when(test):
                return next((r["t"] for r in after if test(r)), None)

            out.append({
                "id": int(i),
                "start_off": after[0]["off"], "near": after[0]["near"], "act0": before[-1].get("act") if before else None,
                "known": when(lambda r: r["known"]), "turned": when(lambda r: r["off"] <= 30), "target": when(lambda r: r.get("tgt")),
                "left": when(lambda r: r.get("act") != "SCR_AIDefendBehavior"), "shot": first.get(i), "shots": int(after[-1]["shots"]),
                "post": sum(r.get("act") == "SCR_AIDefendBehavior" for r in late) / len(late) if late else 0,
                "watching": sum(r.get("act") == "SCR_AIDefendBehavior" for r in after) / len(after),
                "facing": sum(r["off"] <= 45 for r in after if r["t"] > 10) / max(1, sum(r["t"] > 10 for r in after)),
                "los": sum(r["los"] for r in after) / len(after),
                "acts": sorted({str(r.get("act")).replace("SCR_AI", "").replace("Behavior", "") for r in after}),
            })
        return out

    def check(self, tb):
        out = []
        for (what, metres, bearing), (n, kinds) in zip(tb.data["trials"], sorted(self.rows(tb).items())):
            men = self.men(kinds)
            name = f"{what} at {metres} m, {bearing} deg ({kinds['INTRUDE'][0]['centre']:.0f} m from the middle)" if "INTRUDE" in kinds else what
            if not men:
                out.append((name, None, "nothing measured"))
                continue
            shot = sorted(m["shot"] for m in men if m["shot"] is not None)
            # Still or again at his post: from 10 s after the squad's first shot on he mostly watched his sector
            idle = [m["id"] for m in men if m["post"] > 0.5]
            quiet = [m["id"] for m in men if not m["shots"] and m["id"] not in idle]
            detail = f"{len(shot)} of {len(men)} fired, after {[round(s) for s in shot]} s"
            if idle:
                fired = [m["id"] for m in men if m["id"] in idle and m["shots"]]
                detail += f"; {len(idle)} watched their sectors during the fight {idle}" + (f", {fired} after a few shots" if fired else "")
            if quiet:
                detail += f"; {len(quiet)} left them without firing {quiet}"
            out.append((name, None if not shot else not idle, detail))
        return out


class GuardMortal(Guard):
    name = "guardmortal"
    about = "the same with normal damage"
    MORTAL = "mortal"


class Lobby(Near):
    name = "lobby"
    about = "with the mission's setting off, all players wait in the pre-game lobby: the PL gets the areas near the place where they will deploy, silently, and no others; areas they come to later check in"
    minutes = 8
    zero = "opened in the lobby"

    def play(self, tb):
        tb.wait(60)
        tb.cmd("close")
        tb.wait(40)
        tb.cmd("near", 1)
        tb.cmd("lobby", 1)
        tb.cmd("base", *self.BY_PROVINS)
        link = tb.log.link
        tb.mark(self.zero)
        tb.cmd("open")
        tb.wait_for("the mode is open again", lambda: tb.log.link != link, 20)
        tb.new_link(tb.log.link)
        tb.wait(150)
        tb.mark("players deploy")
        tb.cmd("lobby", 0)
        tb.cmd("player", *self.BY_PROVINS)
        tb.wait(50)
        tb.mark("players near the wood")
        tb.cmd("noplayer")
        tb.cmd("player", *self.BY_WILD)
        tb.wait(110)

    def check(self, tb):
        out = []
        for what, until, place in ((self.zero, "players deploy", self.PROVINS), ("players near the wood", None, self.WILD)):
            got = [r for r in self._joins(tb, what, until) if not r["data"].get("veh")]
            far = [round(distance(r["data"]["px"], r["data"]["pz"], *place)) for r in got]
            out.append((f"{what}: the PL gets that area only", len(got) >= 2 and max(far) <= 450, f"{len(got)} groups, {far} m from its centre"))
            silent = [r["g"] for r in got if r["data"].get("start")]
            out.append((f"{what}: " + ("without a radio line" if until else "all of them check in"), len(silent) == (len(got) if until else 0), f"{len(got) - len(silent)} of {len(got)} check in"))
        again = self._joins(tb, "players deploy", "players near the wood")
        out.append(("nobody new when they deploy", not again, f"{len(again)} groups"))
        return out


class UnderFire(Guard):
    name = "underfire"
    about = "a US squad opens fire from the side on a squad that is on its way: to a place it has to defend, on a plain move, and on a relaxed one. They have to shoot back, and go on once it is over. Past an enemy who doesn't shoot they just walk on. Nobody can be hurt"
    minutes = 18
    zero = "first squad"
    START, TARGET = (5050, 6330), (5050, 6630)
    SIDE, AHEAD = 60, 25  # where the enemy appears, metres from the squad's middle
    WATCH = 50
    QUIET = "past a quiet enemy"
    TRIALS = [("defend", {"r": 30}), ("move", {}), (QUIET, {}), ("relaxed move", {"slow": 1})]

    def play(self, tb):
        tb.mark(self.zero)
        tb.data["trials"] = []
        for what, extra in self.TRIALS:
            known = set(tb.squads())
            tb.cmd("march", *self.START, self.MORTAL)
            tb.wait_for("the squad checks in", lambda: [g for g in set(tb.squads()) - known if distance(*tb.place(g), *self.START) < 60], 60)
            gid = next(g for g in set(tb.squads()) - known if distance(*tb.place(g), *self.START) < 60)
            tb.wait(5)
            x0, z0 = tb.place(gid)
            x1, z1 = self.TARGET
            seq = tb.order(gid, "defend" if what == "defend" else "move", x=x1, z=z1, **extra)
            tb.wait_for("they are on their way", lambda: distance(*tb.place(gid), x0, z0) > 40, 90)
            x, z = tb.place(gid)
            far = distance(x, z, x1, z1)
            ux, uz = (x1 - x) / far, (z1 - z) / far
            tb.cmd("ambush", round(x + ux * self.AHEAD + uz * self.SIDE), round(z + uz * self.AHEAD - ux * self.SIDE), self.MORTAL or 0, "quiet" if what == self.QUIET else "")
            tb.data["trials"].append([what, gid, seq])
            tb.wait(self.WATCH)
            tb.cmd("ambushgone")
            tb.mark(f"{what}: enemy gone")
            if what != self.QUIET:
                for _ in range(32 if extra.get("slow") else 15):  # normally 20 s without a shot, and then the rest of the way
                    if any(r["kind"] == "arrived" for r in tb.log.update().reports if r["re"] == seq):
                        break
                    tb.wait(10)
            tb.cmd("guardclear")
            tb.wait(5)

    def check(self, tb):
        out = []
        for (what, gid, seq), (n, kinds) in zip(tb.data["trials"], sorted(self.rows(tb).items())):
            arrived = [r["t"] for r in tb.answers(seq) if r["kind"] == "arrived"]
            if what == self.QUIET:
                after = [r for r in kinds["GUARD"] if 0 <= r["t"] <= 25]
                near = min((r["near"] for r in after if "near" in r), default=999)
                speeds = []
                for i in {r["id"] for r in after}:
                    mine = [r for r in after if r["id"] == i]
                    speeds.append(distance(mine[0]["x"], mine[0]["z"], mine[-1]["x"], mine[-1]["z"]) / max(1, mine[-1]["t"] - mine[0]["t"]))
                knew = sum(r.get("known", 0) for r in after)
                theirs = len([r for r in kinds.get("FIRST", []) if r["side"] == "intruder"])
                speed = sum(speeds) / max(1, len(speeds))
                out.append((f"{what}: they don't stop", speed > 2 if knew and not theirs else None, f"{speed:.1f} m/s, as close as {near:.0f} m, {knew:.0f} times somebody knew of him, {theirs} of them fired"))
                continue
            gone = tb.marks[f"{what}: enemy gone"]
            men_left = {r["id"] for r in kinds["GUARD"] if r["t"] > self.WATCH and r["fit"]}
            out.append((f"{what}: they go on once it is over", bool(arrived) if men_left else None, f"arrived {arrived[0] - gone:.0f} s after the enemy was gone" if arrived else f"not in time, {len(men_left)} men left"))
            shot_at = min((r["t"] for r in kinds.get("FIRST", []) if r["side"] == "intruder"), default=None)
            if shot_at is None:
                out.append((what, None, "the enemy never fired"))
                continue
            # Only while they are on their way: once there they defend
            there = [r["t"] for r in kinds["GUARD"] if r["t"] > shot_at and distance(r["x"], r["z"], *self.TARGET) < 35]
            end = min(shot_at + 25, min(there, default=999))
            rows = [r for r in kinds["GUARD"] if shot_at <= r["t"] <= end]
            men = sorted({r["id"] for r in rows})
            fired = {r["id"]: r["t"] - shot_at for r in kinds.get("FIRST", []) if r["side"] == "guard" and r["t"] <= end}
            shots = sum(max((r["shots"] for r in rows if r["id"] == i), default=0) for i in men)
            theirs = sum(max((r["shots"] for r in kinds["INTRUDER"] if r["id"] == i and r["t"] <= end), default=0) for i in {r["id"] for r in kinds["INTRUDER"]})
            went = []
            for i in men:
                mine = [r for r in rows if r["id"] == i]
                went.append(distance(mine[0]["x"], mine[0]["z"], mine[-1]["x"], mine[-1]["z"]) / max(1, mine[-1]["t"] - mine[0]["t"]))
            acts = {}
            for r in rows:
                name = str(r.get("act")).replace("SCR_AI", "").replace("Behavior", "")
                acts[name] = acts.get(name, 0) + 1
            clear = sum(r.get("los", 0) for r in rows) / max(1, len(rows))
            detail = f"{len(fired)} of {len(men)} fired {shots:.0f} rounds in {end - shot_at:.0f} s, first after {min(fired.values(), default=0):.0f} s; {theirs:.0f} rounds at them; on average {sum(went) / max(1, len(went)):.1f} m/s; clear view {clear:.0%}; {sorted(acts.items(), key=lambda a: -a[1])[:4]}"
            ok = len(fired) * 2 >= len(men)
            out.append((f"{what}: at least half of them shoot back", ok if theirs >= 10 and clear >= 0.2 else None, detail))
        return out


class UnderFireMortal(UnderFire):
    name = "underfiremortal"
    about = "the same with normal damage"
    MORTAL = "mortal"


SCENARIOS = {
    s.name: s()
    for s in (Orders, Push, Dead, Gone, HoldFire, Withdraw, Defend, Straggler, RunIn, GunsByGame, Watch, Flank, FlankRound, Route, Stuck, Detour, Roads, RoadsFar, Town, Nowhere, Removed, Patrol, Posts, Crews, Leave, Btr, ThirdSide, Defences, Vehicles, Near, NearMission, Messages, Lone, LoneHunt, LoneCut, LoneOff, Losses, Artillery, Morale, SameContact, ContactRules, Guard, GuardMortal, Lobby, UnderFire, UnderFireMortal)
}

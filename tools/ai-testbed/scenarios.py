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
    PROPS = {"machine gun nest": (6436, 6110), "checkpoint": (7304, 4799)}  # build-mission.mjs
    PLUGIN = (5251, 5338, 200)  # Figari: the plugin builds two on the edge of the zone

    def play(self, tb):
        def fixed():
            return {r["g"]: r["data"] for r in tb.log.reports if r["kind"] == "join" and r["data"].get("fix")}

        tb.wait_for("four crews", lambda: len(fixed()) >= 4, 180)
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
        out.append(("nobody else is taken for one", len(fixed) == 4, f"{len(fixed)} fixed, {len(tb.squads())} free on foot"))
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


SCENARIOS = {
    s.name: s()
    for s in (Orders, Push, Dead, Gone, HoldFire, Withdraw, Defend, GunsByGame, Watch, Flank, FlankRound, Route, Stuck, Detour, Nowhere, Removed, Patrol, Posts, Vehicles)
}

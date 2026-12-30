#!/usr/bin/env python3
"""Export pre-baked race replay data for the static RaceView frontend.

Telemetry comes from OpenF1 (no credentials, 2023+). Circuit markers and the
gear-shift reference metadata come from FastF1's MultiViewer source, which is
anonymous. FastF1 telemetry itself now requires an F1TV login, so it is not used
for the data feed.

Usage:
    python scripts/export_race_data.py --year 2024 --races "Bahrain,Monaco,Spa"
    python scripts/export_race_data.py --year 2025 --races all
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import time
from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

import fastf1
import numpy as np
import requests
from fastf1.mvapi.data import get_circuit_info

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache"
OUT_DIR = ROOT / "public" / "data"
OPENF1 = "https://api.openf1.org"
DEFAULT_RACES = "Bahrain,Monaco,Spa"
STEP = 1.0
COMPOUNDS = {
    "SOFT": 1,
    "MEDIUM": 2,
    "HARD": 3,
    "INTERMEDIATE": 4,
    "WET": 5,
}
COMPOUND_NAMES = {code: name for name, code in COMPOUNDS.items()}
STATUS_GREEN, STATUS_YELLOW, STATUS_SC, STATUS_RED, STATUS_VSC = 1, 2, 4, 5, 6
# OpenF1 files the 2026 race at Sepang under Bahrain, whose Grand Prix it was. By session key.
CORRECTIONS = {11731: {"name": "Bahrain Grand Prix in Malaysia", "country": "Malaysia"}}
# A position feed that ends before this many seconds covers only the first minutes of a race.
FIRST_MINUTES = 900


class SourceGap(RuntimeError):
    """The source has too little data for a replay. The reason is one the viewer can show."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason


def log(message: str) -> None:
    print(message, flush=True)


def parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def seconds_between(value: str, start: datetime) -> float:
    return (parse_iso(value) - start).total_seconds()


def read_gmt_offset(value: str | None) -> int:
    """The seconds a circuit's clock is ahead of UTC, from a session's gmt_offset such as "-08:00:00"."""
    match = re.fullmatch(r"(-?)(\d{2}):(\d{2}):(\d{2})", value or "")
    if not match:
        raise RuntimeError(f"No usable GMT offset: {value!r}")
    sign, hours, minutes, seconds = match.groups()
    offset = int(hours) * 3600 + int(minutes) * 60 + int(seconds)
    return -offset if sign else offset


class OpenF1Client:
    """Tiny disk-cached OpenF1 client. The API allows ~3 requests/second."""

    def __init__(self, fresh: bool = False) -> None:
        # A race is retried because its data was bad, so old answers must not be used again.
        self.fresh = fresh
        self.fetched: set[Path] = set()
        self.cache = CACHE_DIR / "openf1"
        self.cache.mkdir(parents=True, exist_ok=True)
        self.session = requests.Session()
        self.last_request = 0.0

    def get(self, path: str, params: dict[str, Any]) -> Any:
        key = hashlib.sha1(
            (path + json.dumps(params, sort_keys=True, default=str)).encode()
        ).hexdigest()[:16]
        cache_file = self.cache / f"{path.strip('/').replace('/', '_')}-{key}.json"
        if cache_file.exists() and (not self.fresh or cache_file in self.fetched):
            return json.loads(cache_file.read_text())

        url = f"{OPENF1}{path}"
        for attempt in range(5):
            wait = 0.34 - (time.monotonic() - self.last_request)
            if wait > 0:
                time.sleep(wait)
            self.last_request = time.monotonic()
            response = self.session.get(url, params=params, timeout=120)
            if response.status_code == 429:
                time.sleep(5 * (attempt + 1))
                continue
            if response.status_code >= 500:
                time.sleep(2 * (attempt + 1))
                continue
            # How OpenF1 says that it has no rows; any other 404 is a real error.
            if response.status_code == 404 and "No results found" in response.text:
                return []
            response.raise_for_status()
            data = response.json()
            cache_file.write_text(json.dumps(data, separators=(",", ":")))
            self.fetched.add(cache_file)
            return data
        raise RuntimeError(f"OpenF1 request failed after retries: {url} {params}")


@dataclass
class RaceInfo:
    session: dict[str, Any]
    meeting: dict[str, Any]
    round_number: int
    id: str
    name: str


def normalise(value: str) -> str:
    return " ".join(value.lower().replace("-", " ").split())


def race_id(query: str, year: int) -> str:
    return f"{normalise(query).replace(' ', '-')}-{year}"


def race_entry(info: RaceInfo) -> dict[str, Any]:
    """What the race list says about a race, with or without a replay."""
    corrected = CORRECTIONS.get(info.session["session_key"], {})
    return {
        "id": info.id,
        "year": info.session["year"],
        "round": info.round_number,
        "name": corrected.get("name", info.name),
        "circuitName": info.session.get("circuit_short_name") or "",
        "country": corrected.get("country", info.session.get("country_name") or ""),
    }


def pick_race(
    sessions: list[dict[str, Any]],
    meetings: dict[int, dict[str, Any]],
    query: str,
) -> RaceInfo:
    wanted = normalise(query)

    def match_score(session: dict[str, Any]) -> int:
        meeting = meetings.get(session["meeting_key"], {})
        values = [
            normalise(str(part or ""))
            for part in (
                session.get("circuit_short_name"),
                session.get("location"),
                session.get("country_name"),
                meeting.get("meeting_name"),
                meeting.get("meeting_official_name"),
            )
        ]
        score = 0
        for value in values:
            if not value:
                continue
            if value == wanted:
                score = max(score, 100)
            elif value.startswith(f"{wanted} "):
                score = max(score, 90)
            elif re.search(rf"\b{re.escape(wanted)}\b", value):
                score = max(score, 80)
            elif wanted in value:
                score = max(score, 30)
        return score

    ranked = sorted(
        ((match_score(session), session) for session in sessions),
        key=lambda item: (-item[0], item[1]["date_start"]),
    )
    matches = [session for score, session in ranked if score > 0]
    if not matches:
        available = ", ".join(s["circuit_short_name"] for s in sessions)
        raise SystemExit(f"No {sessions[0]['year']} race matched {query!r}. Available: {available}")

    session = matches[0]
    meeting = meetings.get(session["meeting_key"], {})
    ordered = sorted(sessions, key=lambda s: s["date_start"])
    round_number = next(
        i + 1 for i, s in enumerate(ordered) if s["session_key"] == session["session_key"]
    )
    name = meeting.get("meeting_name") or f"{session.get('country_name')} Grand Prix"
    return RaceInfo(
        session=session,
        meeting=meeting,
        round_number=round_number,
        id=race_id(query, session["year"]),
        name=name,
    )


def build_lap_arrays(
    lap_rows: list[dict[str, Any]], t0: datetime, duration: int, drivers: list[int]
) -> dict[int, list[int]]:
    result: dict[int, list[int]] = {}
    times = np.arange(duration + 1, dtype=float)
    for driver in drivers:
        rows = sorted(
            (lap for lap in lap_rows if lap["driver_number"] == driver and lap.get("date_start")),
            key=lambda lap: lap["date_start"],
        )
        starts = np.array([seconds_between(lap["date_start"], t0) for lap in rows])
        numbers = np.array([lap["lap_number"] for lap in rows])
        if len(starts) == 0:
            result[driver] = [1] * (duration + 1)
            continue
        idx = np.searchsorted(starts, times, side="right") - 1
        lap_values = np.where(idx >= 0, numbers[np.clip(idx, 0, None)], numbers[0])
        if starts[0] > 10 and numbers[0] > 1:
            # shortcut: OpenF1 can omit early lap rows (2025 Miami begins at lap
            # 26); ramp the lap counter across the gap. Upgrade if the feed
            # publishes the missing laps.
            before = times < starts[0]
            ramp = 1 + (times[before] / starts[0]) * (numbers[0] - 1)
            lap_values[before] = np.clip(np.floor(ramp), 1, numbers[0] - 1)
        result[driver] = lap_values.astype(int).tolist()
    return result


@dataclass
class FeedStint:
    """A row of the stints feed. One set of tyres can have several."""

    lap: int
    tyre: int
    age: int | None
    # The age of the set after this row's laps.
    end_age: int | None
    # Still on the set of the row before.
    same: bool
    visit: PitVisit | None = None


@dataclass
class PitVisit:
    """A visit to the pit lane, with the feed stints before and after it where known."""

    pit: dict[str, Any]
    entry: float
    exit: float
    lap: int
    before: FeedStint | None = None
    after: FeedStint | None = None


def pit_lane_times(pit: dict[str, Any], t0: datetime) -> tuple[float, float]:
    """The pit entry and exit. OpenF1 dates a pit stop at the exit."""
    pit_exit = seconds_between(pit["date"], t0)
    return pit_exit - float(pit.get("lane_duration") or pit.get("pit_duration") or 30), pit_exit


def match_visits(
    boundaries: list[tuple[int, bool]], visit_laps: list[int]
) -> dict[int, int]:
    """Which visit to the pit lane each boundary between two feed stints belongs to.

    A boundary is the first lap of the new feed stint, and whether the set stayed
    the same. The feed starts that stint on the lap after the stop, or often on the
    lap of the stop itself. When its laps are further off (2025 Miami), the changes and
    visits left over pair in order, if there are as many of each. Matches keep the order
    of both lists.
    """

    @lru_cache(maxsize=None)
    def best(b: int, v: int) -> tuple[tuple[int, ...], tuple[tuple[int, int], ...]]:
        """The score and the pairs of the best match from this boundary and visit on."""
        if b == len(boundaries) or v == len(visit_laps):
            return (0, 0, 0, 0), ()
        options = [best(b + 1, v), best(b, v + 1)]
        lap, same = boundaries[b]
        laps_after = lap - visit_laps[v]
        # Lap times that are off (2026 Melbourne) can put a visit one lap after its boundary.
        if laps_after in (-1, 0, 1):
            score, pairs = best(b + 1, v + 1)
            # Same-set boundaries take their visits first, but not one that is off from
            # a change. Ties go to the usual lap.
            sure = same and laps_after >= 0
            gain = (sure, not same, same and not sure, laps_after)
            options.append((tuple(x + y for x, y in zip(score, gain)), ((b, v), *pairs)))
        return max(options, key=lambda option: option[0])

    matches = dict(best(0, 0)[1])
    changes = [b for b, (_, same) in enumerate(boundaries) if not same and b not in matches]
    unused = [v for v in range(len(visit_laps)) if v not in matches.values()]
    if len(changes) == len(unused):
        paired = dict(sorted({**matches, **dict(zip(changes, unused))}.items()))
        if list(paired.values()) == sorted(paired.values()):
            return paired
    return matches


def read_feed_stints(rows: list[dict[str, Any]]) -> list[FeedStint]:
    """One driver's feed stints in order."""
    result: list[FeedStint] = []
    for row in sorted(rows, key=lambda row: row["stint_number"]):
        tyre = COMPOUNDS.get(str(row.get("compound") or "").upper(), 0)
        age = row.get("tyre_age_at_start")
        previous = result[-1] if result else None
        same = (
            previous is not None
            and previous.tyre == tyre
            and age is not None
            and previous.end_age is not None
            and abs(age - previous.end_age) <= 1
        )
        laps = row["lap_end"] - row["lap_start"] + 1
        if laps > 0:
            end_age = None if age is None else age + laps
        elif same:
            # It holds no laps, but still stands for a visit to the pit lane.
            end_age = previous.end_age
        else:
            continue
        result.append(FeedStint(row["lap_start"], tyre, age, end_age, same))
    return result


def match_tyres(
    rows: list[dict[str, Any]],
    pits: list[dict[str, Any]],
    t0: datetime,
    lap_arrays: dict[int, list[int]],
) -> dict[int, tuple[list[FeedStint], list[PitVisit]]]:
    """Every driver's feed stints and visits to the pit lane since the start, matched."""
    result: dict[int, tuple[list[FeedStint], list[PitVisit]]] = {}
    for driver, laps in lap_arrays.items():
        feed = read_feed_stints([row for row in rows if row["driver_number"] == driver])
        visits: list[PitVisit] = []
        for pit in pits:
            entry, pit_exit = pit_lane_times(pit, t0)
            if pit["driver_number"] == driver and pit_exit >= 0:
                entry = max(0.0, entry)
                lap = laps[min(len(laps) - 1, int(entry))]
                visits.append(PitVisit(pit, entry, pit_exit, lap))
        visits.sort(key=lambda visit: visit.exit)
        matches = match_visits(
            [(stint.lap, stint.same) for stint in feed[1:]], [visit.lap for visit in visits]
        )
        for boundary, index in matches.items():
            visit = visits[index]
            visit.before, visit.after = feed[boundary], feed[boundary + 1]
            visit.after.visit = visit
        result[driver] = feed, visits
    return result


def first_lap_after(visit: PitVisit, laps: list[int]) -> int:
    """The first lap of a set fitted at this visit: the lap it did most of the driving on.

    Time in the pit lane is left out, because a red flag can make it half an hour.
    """
    lap = laps[int(visit.exit)]
    before = visit.entry - bisect_left(laps, lap)
    after = bisect_right(laps, lap) - visit.exit
    return lap if after >= before else lap + 1


def build_stints(
    tyres: dict[int, tuple[list[FeedStint], list[PitVisit]]], lap_arrays: dict[int, list[int]]
) -> dict[int, list[dict[str, Any]]]:
    """The laps each driver did on each set of tyres.

    The feed's lap numbers are often a lap or more off, but its pit exit times are
    right, so a set is fitted at the pit stop that belongs to it. Without one, it is
    fitted at the start of the feed's lap.
    """
    result: dict[int, list[dict[str, Any]]] = {}
    for driver, (feed, _) in tyres.items():
        laps = lap_arrays[driver]
        stints: list[dict[str, Any]] = []
        for feed_stint in feed:
            if feed_stint.same:
                continue
            if not stints:
                first, fitted = 1, 0.0
            elif feed_stint.visit:
                if feed_stint.visit.exit > len(laps) - 1:
                    break
                first = first_lap_after(feed_stint.visit, laps)
                fitted = round(feed_stint.visit.exit, 2)
            else:
                first = feed_stint.lap
                fitted = float(bisect_left(laps, first))
            if first > laps[-1]:
                break
            while stints and stints[-1]["firstLap"] >= first:
                # That set did most of no lap, so it has no stint.
                stints.pop()
            stints.append(
                {
                    "tyre": feed_stint.tyre,
                    "firstLap": first,
                    "lastLap": laps[-1],
                    "fitted": fitted if stints else 0.0,
                    "tyreAge": feed_stint.age,
                }
            )
        for stint, following in zip(stints, stints[1:]):
            stint["lastLap"] = following["firstLap"] - 1
        result[driver] = stints
    return result


def build_tyre_arrays(
    stints: dict[int, list[dict[str, Any]]], duration: int
) -> dict[int, list[int]]:
    result: dict[int, list[int]] = {}
    for driver, driver_stints in stints.items():
        values = [0] * (duration + 1)
        for stint in driver_stints:
            start = math.ceil(stint["fitted"])
            values[start:] = [stint["tyre"]] * (duration + 1 - start)
        result[driver] = values
    return result


def initial_positions(
    position_rows: list[dict[str, Any]], t0: datetime
) -> dict[int, int]:
    """Use the last complete classification snapshot before the start.

    Partial timing updates during an aborted start can otherwise leave a driver
    on a nonsensical grid slot (Monaco 2024 is the motivating case).
    """
    before = [row for row in position_rows if seconds_between(row["date"], t0) < 0]
    by_time: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in before:
        by_time[row["date"]].append(row)
    if not by_time:
        return {}
    stamp = max(by_time, key=lambda value: (len(by_time[value]), value))
    initial = {row["driver_number"]: row["position"] for row in by_time[stamp]}
    for row in sorted(before, key=lambda item: item["date"]):
        initial.setdefault(row["driver_number"], row["position"])

    used: set[int] = set()
    duplicates: list[int] = []
    for driver, position in initial.items():
        if position in used:
            duplicates.append(driver)
        else:
            used.add(position)
    free = (position for position in range(1, len(initial) + 1) if position not in used)
    for driver in duplicates:
        initial[driver] = next(free, len(initial))
    return initial


def position_arrays(
    position_rows: list[dict[str, Any]],
    t0: datetime,
    duration: int,
    drivers: list[int],
) -> dict[int, list[int]]:
    events: list[tuple[float, int, int]] = []
    initial = initial_positions(position_rows, t0)
    for row in sorted(position_rows, key=lambda r: r["date"]):
        t = seconds_between(row["date"], t0)
        if t >= 0:
            events.append((t, row["driver_number"], row["position"]))

    if len(initial) < len(drivers):
        for driver in drivers:
            initial.setdefault(driver, len(initial) + 1)

    result: dict[int, list[int]] = {driver: [initial[driver]] * (duration + 1) for driver in drivers}
    current = dict(initial)
    cursor = 0
    for t, driver, position in events:
        index = min(duration, max(0, int(round(t / STEP))))
        for each in drivers:
            result[each][cursor:index] = [current[each]] * (index - cursor)
        current[driver] = position
        cursor = index
    for each in drivers:
        result[each][cursor:] = [current[each]] * (duration + 1 - cursor)
    return result


def interpolate_location(
    rows: list[dict[str, Any]], t0: datetime, times: np.ndarray
) -> tuple[list[int], list[int], list[int], float, float]:
    window_start = -10.0
    window_end = float(times[-1]) + 10.0
    all_samples = sorted(
        (
            (seconds_between(row["date"], t0), row["x"], row["y"], row["z"])
            for row in rows
            if not (row["x"] == 0 and row["y"] == 0 and row["z"] == 0)
        ),
        key=lambda sample: sample[0],
    )
    samples = [
        sample for sample in all_samples if window_start <= sample[0] <= window_end
    ]
    if not samples:
        # Drivers who retired before the start (DNS or a formation-lap crash)
        # have no in-window samples. Hold their last known position so the
        # driver still appears in the payload and disappears via `last`.
        before = [sample for sample in all_samples if sample[0] < window_start]
        after = [sample for sample in all_samples if sample[0] > window_end]
        anchor = (
            max(before, key=lambda sample: sample[0])
            if before
            else (min(after, key=lambda sample: sample[0]) if after else None)
        )
        if anchor is None:
            raise SourceGap("positions-early", "Driver has no valid location samples")
        samples = [anchor]
    ts = np.array([sample[0] for sample in samples])
    xs = np.array([sample[1] for sample in samples])
    ys = np.array([sample[2] for sample in samples])
    zs = np.array([sample[3] for sample in samples])
    x = np.interp(times, ts, xs)
    y = np.interp(times, ts, ys)
    z = np.interp(times, ts, zs)
    return (
        np.rint(x).astype(int).tolist(),
        np.rint(y).astype(int).tolist(),
        np.rint(z).astype(int).tolist(),
        float(ts[0]),
        float(ts[-1]),
    )


CAR_MAX_GAP = 2.0
CAR_FIELDS = {
    "speed": ("speed", 0, 400),
    "gear": ("n_gear", 0, 8),
    "throttle": ("throttle", 0, 100),
    "brake": ("brake", 0, 100),
    "drs": ("drs", 0, 14),
}
CAR_LINEAR = {"speed", "throttle", "brake"}


def resample_car_field(
    samples: list[tuple[float, int]], times: np.ndarray, linear: bool
) -> list[int | None]:
    if not samples:
        return [None] * len(times)
    ts = np.array([sample[0] for sample in samples])
    values = np.array([sample[1] for sample in samples])
    result: list[int | None] = []
    for t in times:
        if t < ts[0] or t > ts[-1]:
            result.append(None)
            continue
        index = int(np.searchsorted(ts, t, side="right") - 1)
        index = max(0, min(len(ts) - 1, index))
        if linear and index + 1 < len(ts):
            gap = float(ts[index + 1] - ts[index])
            if 0 < gap <= CAR_MAX_GAP:
                fraction = float((t - ts[index]) / gap)
                value = values[index] + (values[index + 1] - values[index]) * fraction
                result.append(int(round(float(value))))
                continue
        result.append(int(values[index]))
    return result


def build_car_arrays(
    rows: list[dict[str, Any]], t0: datetime, duration: int
) -> dict[str, list[int | None]] | None:
    """Resample the car feed onto the replay frames.

    OpenF1 uses 104 as a no-data sentinel for throttle/brake, and occasionally
    emits corrupt gear values. Those samples become null rather than fake data.
    A driver with no usable running telemetry gets no car arrays at all.
    """
    if not rows:
        return None
    prepared = sorted(
        ((seconds_between(row["date"], t0), row) for row in rows),
        key=lambda item: item[0],
    )
    times = np.arange(duration + 1, dtype=float)
    arrays: dict[str, list[int | None]] = {}
    for field, (source, low, high) in CAR_FIELDS.items():
        samples = [
            (t, int(row[source]))
            for t, row in prepared
            if row.get(source) is not None and low <= int(row[source]) <= high
        ]
        arrays[field] = resample_car_field(samples, times, field in CAR_LINEAR)
    if not any(value is not None for value in arrays["speed"]):
        return None
    if not any(value is not None for value in arrays["throttle"] + arrays["brake"]):
        return None
    return arrays


def track_from_lap(rows: list[dict[str, Any]], lap_start: str, lap_duration: float) -> list[list[int]]:
    start = parse_iso(lap_start)
    end = start + timedelta(seconds=lap_duration)
    points: list[list[int]] = []
    for row in rows:
        stamp = parse_iso(row["date"])
        if not (start <= stamp <= end):
            continue
        if row["x"] == 0 and row["y"] == 0 and row["z"] == 0:
            continue
        points.append([int(row["x"]), int(row["y"]), int(row["z"])])
    if len(points) < 20:
        raise RuntimeError("Reference lap has too few position samples")
    # Close the loop at start/finish.
    if points[0] != points[-1]:
        points.append(points[0])
    return points


def smooth_elevation(points: list[list[int]], window: int = 5) -> list[list[int]]:
    if len(points) < window:
        return points
    z = np.array([p[2] for p in points], dtype=float)
    pad = window // 2
    z = np.convolve(np.pad(z, pad, mode="wrap"), np.ones(window) / window, mode="valid")
    for index, value in enumerate(z):
        points[index][2] = int(round(value))
    points[-1][2] = points[0][2]
    return points


def cumulative_distances(points: list[list[int]]) -> np.ndarray:
    xy = np.array([[p[0], p[1]] for p in points], dtype=float)
    segment = np.linalg.norm(np.diff(xy, axis=0), axis=1)
    return np.concatenate([[0.0], np.cumsum(segment)])


def build_track(
    points: list[list[int]], circuit: Any
) -> tuple[dict[str, Any], np.ndarray]:
    points = smooth_elevation(points)
    distances = cumulative_distances(points)
    xy = np.array([[p[0], p[1]] for p in points], dtype=float)

    corners: list[dict[str, Any]] = []
    if circuit is not None:
        for _, corner in circuit.corners.iterrows():
            cx, cy = float(corner["X"]), float(corner["Y"])
            index = int(np.argmin((xy[:, 0] - cx) ** 2 + (xy[:, 1] - cy) ** 2))
            number = str(int(corner["Number"]))
            raw_letter = corner.get("Letter")
            letter = "" if raw_letter is None or (isinstance(raw_letter, float) and math.isnan(raw_letter)) else str(raw_letter).strip()
            corners.append(
                {
                    "n": f"{number}{letter}",
                    "x": points[index][0],
                    "y": points[index][1],
                    "z": points[index][2],
                    "at": round(float(distances[index] / distances[-1]), 5),
                }
            )

    track = {
        "points": points,
        "corners": corners,
        "start": points[0],
        "length": round(float(distances[-1]) / 10.0, 1),
    }
    return track, distances


def build_status_intervals(
    race_control: list[dict[str, Any]], t0: datetime, duration: int
) -> list[dict[str, Any]]:
    events = sorted(race_control, key=lambda row: row["date"])
    sc = False
    vsc = False
    red = False
    yellow_sectors: set[Any] = set()
    current = STATUS_GREEN
    intervals: list[dict[str, Any]] = [{"start": 0.0, "status": STATUS_GREEN}]

    def status_now() -> int:
        if red:
            return STATUS_RED
        if vsc:
            return STATUS_VSC
        if sc:
            return STATUS_SC
        if yellow_sectors:
            return STATUS_YELLOW
        return STATUS_GREEN

    for row in events:
        t = seconds_between(row["date"], t0)
        if t < 0 or t > duration:
            continue
        message = str(row.get("message") or "").upper()
        flag = str(row.get("flag") or "").upper()
        category = str(row.get("category") or "")
        scope = str(row.get("scope") or "")
        sector = row.get("sector")

        if re.search(r"\bRED FLAG\b", message) or flag == "RED":
            red = True
        if "SAFETY CAR DEPLOYED" in message:
            sc = True
        if "VIRTUAL SAFETY CAR DEPLOYED" in message or message.startswith("VSC DEPLOYED"):
            vsc = True
        if "VIRTUAL SAFETY CAR ENDING" in message or "VSC ENDING" in message:
            vsc = False
        if "SAFETY CAR IN THIS LAP" in message or "SAFETY CAR ENDING" in message:
            sc = False
        if category == "Flag":
            if flag in {"YELLOW", "DOUBLE YELLOW"}:
                yellow_sectors.add(sector if scope == "Sector" else "TRACK")
            elif flag == "CLEAR":
                if scope == "Track":
                    yellow_sectors.clear()
                else:
                    yellow_sectors.discard(sector)
            elif flag == "GREEN" and scope == "Track":
                yellow_sectors.clear()
                sc = False
                vsc = False
                red = False
        if "CLEAR" in message and scope == "Track":
            sc = False
            vsc = False
            red = False
        if category == "SessionStatus" and "STARTED" in message:
            red = False

        status = status_now()
        if status != current:
            intervals.append({"start": round(t, 2), "status": status})
            current = status

    # Close every interval and merge adjacent identical statuses.
    for index, interval in enumerate(intervals):
        end = intervals[index + 1]["start"] if index + 1 < len(intervals) else duration
        interval["end"] = round(float(end), 2)

    merged: list[dict[str, Any]] = []
    for interval in intervals:
        if merged and merged[-1]["status"] == interval["status"]:
            merged[-1]["end"] = interval["end"]
        else:
            merged.append(interval)
    return merged


# Rain from before the start leaves a wet track, and rain after the finish sends its clouds ahead.
WEATHER_BEFORE = 3600
WEATHER_AFTER = 900
WEATHER_FIELDS = {
    "rain": "rainfall",
    "air": "air_temperature",
    "track": "track_temperature",
    "wind": "wind_speed",
    "windFrom": "wind_direction",
}


def build_weather(rows: list[dict[str, Any]], t0: datetime, duration: int) -> list[dict[str, Any]]:
    """The weather station's samples, about one a minute, on the race clock."""
    samples: dict[int, dict[str, Any]] = {}
    for row in rows:
        time = round(seconds_between(row["date"], t0))
        if not -WEATHER_BEFORE <= time <= duration + WEATHER_AFTER:
            continue
        values = {name: row.get(field) for name, field in WEATHER_FIELDS.items()}
        if any(value is None for value in values.values()):
            continue
        # The track sensor sometimes drops to exactly zero for one sample.
        if values["track"] == 0 and values["air"] > 5:
            continue
        samples[time] = {
            "time": time,
            **values,
            "rain": bool(values["rain"]),
            "windFrom": values["windFrom"] % 360,
        }
    return [samples[time] for time in sorted(samples)]


def status_at(intervals: list[dict[str, Any]], t: float) -> int:
    for interval in intervals:
        if interval["start"] <= t < interval["end"]:
            return interval["status"]
    return STATUS_GREEN


# Seconds around a pit stop in which lost places still belong to it: the car
# brakes for the pit entry, and after the exit it rejoins slowly while the timing
# feed records the change late. Places lost return to the normal rate outside these.
PIT_ENTRY_MARGIN = 2.0
PIT_EXIT_MARGIN = 14.0


def pit_windows(
    pits: list[dict[str, Any]], t0: datetime
) -> list[tuple[int, float, float]]:
    """The pit window of each stop, with its driver."""
    windows: list[tuple[int, float, float]] = []
    for pit in pits:
        entry, pit_exit = pit_lane_times(pit, t0)
        windows.append((pit["driver_number"], entry - PIT_ENTRY_MARGIN, pit_exit + PIT_EXIT_MARGIN))
    return windows


def in_pit(windows: list[tuple[int, float, float]], driver: int, t: float) -> bool:
    return any(d == driver and start <= t <= end for d, start, end in windows)


def nearest_corner(
    track: dict[str, Any], x: int, y: int, distances: np.ndarray
) -> tuple[str, float]:
    corners = track["corners"]
    if corners:
        nearest = min(corners, key=lambda c: (c["x"] - x) ** 2 + (c["y"] - y) ** 2)
        distance = math.hypot(nearest["x"] - x, nearest["y"] - y) / 10.0
        if distance < 120:
            return f"Turn {nearest['n']}", distance

    points = np.array([[p[0], p[1]] for p in track["points"]], dtype=float)
    index = int(np.argmin((points[:, 0] - x) ** 2 + (points[:, 1] - y) ** 2))
    progress = float(distances[index] / distances[-1])
    sector = min(3, int(progress * 3) + 1)
    return f"Sector {sector} Straight", 999.0


def detect_overtakes(
    position_rows: list[dict[str, Any]],
    t0: datetime,
    duration: int,
    lap_arrays: dict[int, list[int]],
    location: dict[int, dict[str, list[int]]],
    pits: list[dict[str, Any]],
    status_intervals: list[dict[str, Any]],
    track: dict[str, Any],
    distances: np.ndarray,
    codes: dict[int, str],
) -> list[dict[str, Any]]:
    events = sorted(
        (
            (seconds_between(row["date"], t0), row["driver_number"], row["position"])
            for row in position_rows
            if 0 <= seconds_between(row["date"], t0) <= duration
        )
    )
    initial = initial_positions(position_rows, t0)

    next_changes: dict[int, list[tuple[float, int]]] = defaultdict(list)
    for t, driver, position in events:
        next_changes[driver].append((t, position))

    windows = pit_windows(pits, t0)
    current = dict(initial)
    overtakes: list[dict[str, Any]] = []
    recent: list[tuple[float, int, int]] = []

    for t, driver, new_position in events:
        old_position = current.get(driver)
        if (
            old_position is not None
            and new_position == old_position - 1
            and t > 8
            and status_at(status_intervals, t) == STATUS_GREEN
        ):
            candidates = [
                other
                for other, position in current.items()
                if position == new_position and other != driver
            ]
            if len(candidates) == 1:
                other = candidates[0]
                lost_place = any(
                    abs(time - t) <= 6 and position == old_position
                    for time, position in next_changes.get(other, [])
                    if time >= t - 1.5
                )
                lap = lap_arrays[driver][min(duration, int(t))]
                same_lap = lap_arrays[other][min(duration, int(t))] == lap
                clean = not in_pit(windows, driver, t) and not in_pit(windows, other, t)
                duplicate = any(
                    abs(time - t) < 12 and driver == d and other == o
                    for time, d, o in recent
                )
                if lost_place and same_lap and clean and not duplicate:
                    x = location[driver]["x"][min(duration, int(round(t)))]
                    y = location[driver]["y"][min(duration, int(round(t)))]
                    z = location[driver]["z"][min(duration, int(round(t)))]
                    label, _ = nearest_corner(track, x, y, distances)
                    overtakes.append(
                        {
                            "id": f"{codes.get(driver, driver)}-{int(t)}",
                            "raceTime": round(t, 2),
                            "lap": int(lap),
                            "overtakingDriver": codes.get(driver, str(driver)),
                            "overtakenDriver": codes.get(other, str(other)),
                            "newPosition": int(new_position),
                            "locationLabel": label,
                            "x": x,
                            "y": y,
                            "z": z,
                        }
                    )
                    recent.append((t, driver, other))
                    recent = [item for item in recent if t - item[0] < 60]
        current[driver] = new_position

    return overtakes


def build_pit_stops(
    tyres: dict[int, tuple[list[FeedStint], list[PitVisit]]],
    codes: dict[int, str],
    location: dict[int, dict[str, list[int]]],
    duration: int,
) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for driver, (_, visits) in tyres.items():
        for visit in visits:
            t = visit.exit
            if t > duration:
                continue
            index = min(duration, int(round(t)))
            stop = visit.pit.get("stop_duration")
            lane = visit.pit.get("lane_duration")
            if lane is None:
                lane = visit.pit.get("pit_duration")
            before, after = visit.before, visit.after
            result.append(
                {
                    "id": f"{driver}-{int(t)}",
                    "driver": codes.get(driver, str(driver)),
                    "lap": visit.lap,
                    "raceTime": round(t, 2),
                    # Either may be unknown; one never stands in for the other.
                    "stopDuration": round(float(stop), 1) if stop is not None else None,
                    "laneDuration": round(float(lane), 1) if lane is not None else None,
                    "compoundFrom": COMPOUND_NAMES.get(before.tyre) if before else None,
                    "compoundTo": COMPOUND_NAMES.get(after.tyre) if after else None,
                    # Unknown when no feed stint, on a new set or the same one, starts here.
                    "sameSet": after.same if after else None,
                    "x": location[driver]["x"][index],
                    "y": location[driver]["y"][index],
                    "z": location[driver]["z"][index],
                }
            )
    return sorted(result, key=lambda item: item["raceTime"])


PENALTY_RE = re.compile(
    r"(?:(\d+) SECOND )?(TIME|DRIVE THROUGH|STOP/GO|STOP-AND-GO) PENALTY"
    r" FOR CAR \d+ \(([A-Z]{3})\)(?:\s*-\s*(.+))?"
)
PENALTY_TYPES = {"TIME": "time", "DRIVE THROUGH": "drive-through", "STOP/GO": "stop-go", "STOP-AND-GO": "stop-go"}
INCIDENT_RE = re.compile(
    r"(?:.* )?INCIDENT INVOLVING CARS? ((?:\d+ \([A-Z]{3}\)(?:, | AND )?)+) "
    r"(UNDER INVESTIGATION|REVIEWED NO FURTHER INVESTIGATION|NO FURTHER ACTION|WILL BE INVESTIGATED AFTER THE RACE)"
    r"(?:\s*-\s*(.+))?"
)
# "No further action" closes an investigation exactly as "no further investigation" does.
INCIDENT_KINDS = {
    "UNDER INVESTIGATION": "investigation",
    "REVIEWED NO FURTHER INVESTIGATION": "no-further-investigation",
    "NO FURTHER ACTION": "no-further-investigation",
    "WILL BE INVESTIGATED AFTER THE RACE": "after-race",
}


def parse_steward_message(message: str) -> dict[str, Any] | None:
    """One steward decision from race control text, or None when it is noise or unknown.

    The stewards' wording is the only source (ADR 0007), so an unrecognised
    message is skipped rather than guessed at.
    """
    text = re.sub(r"\s*\(\d{2}:\d{2}:\d{2}\)\s*$", "", message.strip())
    # The stewards correct their own message with a bare "CORRECTION::".
    prefix = re.match(r"(FIA STEWARDS:|CORRECTION::)\s*(UPDATE:?\s+)?", text)
    if not prefix:
        return None
    text = text[prefix.end():]
    served = text.startswith("PENALTY SERVED")
    text = re.sub(r"^PENALTY SERVED\s*-\s*", "", text)
    incident = None if served else INCIDENT_RE.fullmatch(text)
    if incident:
        cars, outcome, reason = incident.groups()
        return {
            "kind": INCIDENT_KINDS[outcome],
            "drivers": re.findall(r"\(([A-Z]{3})\)", cars),
            "penalty": None,
            "seconds": None,
            "reason": reason.strip() if reason else None,
        }
    match = PENALTY_RE.fullmatch(text)
    if not match or (match[2] == "TIME" and not match[1]):
        return None
    seconds, kind, code, reason = match.groups()
    return {
        "kind": "served" if served else "penalty",
        "drivers": [code],
        "penalty": PENALTY_TYPES[kind],
        "seconds": int(seconds) if seconds else None,
        "reason": reason.strip() if reason else None,
    }


def build_stewards(
    race_control: list[dict[str, Any]],
    t0: datetime,
    duration: int,
    codes: dict[int, str],
    lap_arrays: dict[int, list[int]],
    location: dict[int, dict[str, list[int]]],
) -> list[dict[str, Any]]:
    numbers = {code: number for number, code in codes.items()}
    entries: list[dict[str, Any]] = []
    for row in sorted(race_control, key=lambda row: row["date"]):
        message = str(row.get("message") or "")
        entry = parse_steward_message(message)
        if entry is None or not all(code in numbers for code in entry["drivers"]):
            continue
        t = seconds_between(row["date"], t0)
        after_flag = t > duration
        # Pre-start decisions (grid, formation lap) belong to the start.
        t = min(float(duration), max(0.0, t))
        index = int(t)
        driver = numbers[entry["drivers"][0]]
        entry.update(
            raceTime=round(t, 2),
            lap=lap_arrays[driver][index],
            afterFlag=after_flag,
            x=location[driver]["x"][index],
            y=location[driver]["y"][index],
            z=location[driver]["z"][index],
        )
        if re.match(r"CORRECTION::|FIA STEWARDS:\s*UPDATE", message):
            # The amended message replaces the latest one it shares a kind and a car with.
            previous = next(
                (
                    i
                    for i in range(len(entries) - 1, -1, -1)
                    if entries[i]["kind"] == entry["kind"]
                    and set(entries[i]["drivers"]) & set(entry["drivers"])
                ),
                None,
            )
            if previous is not None:
                del entries[previous]
        entries.append(entry)
    for index, entry in enumerate(entries):
        entry["id"] = str(index)
    return entries


def build_fastest_laps(
    laps: list[dict[str, Any]],
    t0: datetime,
    duration: int,
    codes: dict[int, str],
    location: dict[int, dict[str, list[int]]],
) -> list[dict[str, Any]]:
    """Each moment the race's fastest lap changed hands, dated at the end of that lap."""
    timed = sorted(
        (
            (seconds_between(lap["date_start"], t0) + lap["lap_duration"], lap)
            for lap in laps
            if lap.get("date_start") and lap.get("lap_duration") and lap["driver_number"] in codes
        ),
        key=lambda item: item[0],
    )
    record = math.inf
    result: list[dict[str, Any]] = []
    for end, lap in timed:
        if lap["lap_duration"] >= record:
            continue
        record = lap["lap_duration"]
        driver = lap["driver_number"]
        # A back marker can finish its last lap after the winner's flag.
        t = min(float(duration), max(0.0, end))
        index = int(t)
        result.append(
            {
                "id": f"{codes[driver]}-{lap['lap_number']}",
                "driver": codes[driver],
                "lap": int(lap["lap_number"]),
                "lapTime": round(float(record), 3),
                "raceTime": round(t, 2),
                "x": location[driver]["x"][index],
                "y": location[driver]["y"][index],
                "z": location[driver]["z"][index],
            }
        )
    return result


def data_warnings(payload: dict[str, Any]) -> list[str]:
    """Faults in the source position feed that the viewer is told about."""
    warnings: list[str] = []
    points = payload["track"]["points"]
    stuck = sum(a[:2] == b[:2] for a, b in zip(points, points[1:]))
    # Hungaroring 2026 has 92% stuck steps; every healthy circuit has none.
    if stuck > 0.2 * (len(points) - 1):
        warnings.append("track-shape")
    for driver in payload["drivers"]:
        speed, x, y = driver.get("speed"), driver["x"], driver["y"]
        if not speed:
            continue
        # Only frames where the car reports moving count: a parked car is not a fault.
        moving = [
            i
            for i in range(int(driver["first"]) + 1, int(driver["last"]) + 1)
            if (speed[i] or 0) > 10
        ]
        frozen = sum(x[i] == x[i - 1] and y[i] == y[i - 1] for i in moving)
        # Frozen feeds measure 21-53%; healthy drivers stay under 2%.
        if moving and frozen > 0.1 * len(moving):
            warnings.append("car-positions")
            break
    return warnings


def export_race(
    client: OpenF1Client,
    sessions: list[dict[str, Any]],
    meetings: dict[int, dict[str, Any]],
    query: str,
    year: int,
) -> dict[str, Any]:
    info = pick_race(sessions, meetings, query)
    session = info.session
    session_key = session["session_key"]
    log(f"\n== {info.name} ({info.id}) ==")
    log(f"session_key={session_key} circuit={session.get('circuit_short_name')}")
    gmt_offset = read_gmt_offset(session.get("gmt_offset"))

    drivers_rows = client.get("/v1/drivers", {"session_key": session_key})
    laps = client.get("/v1/laps", {"session_key": session_key})
    positions = client.get("/v1/position", {"session_key": session_key})
    pits = client.get("/v1/pit", {"session_key": session_key})
    feed_stints = client.get("/v1/stints", {"session_key": session_key})
    race_control = client.get("/v1/race_control", {"session_key": session_key})
    weather = client.get("/v1/weather", {"session_key": session_key})
    results = client.get("/v1/session_result", {"session_key": session_key})
    result_info = {row["driver_number"]: row for row in results}
    dnf = {
        row["driver_number"]: bool(row.get("dnf") or row.get("dns"))
        for row in results
    }

    driver_numbers = sorted(
        {row["driver_number"] for row in drivers_rows},
    )
    for driver in driver_numbers:
        dnf.setdefault(driver, True)
    codes = {row["driver_number"]: row.get("name_acronym") or str(row["driver_number"]) for row in drivers_rows}
    teams = {
        row["driver_number"]: {
            "team": row.get("team_name") or "",
            "color": (row.get("team_colour") or "888888").lstrip("#").lower(),
            "name": row.get("full_name") or codes[row["driver_number"]],
        }
        for row in drivers_rows
    }

    start_times = [parse_iso(lap["date_start"]) for lap in laps if lap.get("date_start")]
    if not start_times:
        raise SourceGap("lap-times", f"No lap timings for {info.id}")
    lap_start = min(start_times)
    total_laps = max(
        (lap["lap_number"] for lap in laps if lap.get("lap_duration") is not None),
        default=0,
    )
    finishers = [
        parse_iso(lap["date_start"]) + timedelta(seconds=lap["lap_duration"])
        for lap in laps
        if lap.get("date_start")
        and lap.get("lap_duration") is not None
        and lap.get("lap_number") == total_laps
    ]
    if not finishers:
        raise SourceGap("lap-times", f"No finishing lap for {info.id}")
    t_end = min(finishers)
    winner = next((row for row in results if row.get("position") == 1), None)
    winner_duration = winner.get("duration") if winner else None
    t0 = lap_start
    if isinstance(winner_duration, (int, float)) and winner_duration > 0:
        # OpenF1 occasionally omits the early lap rows (2025 Miami starts at
        # lap 26), so the earliest lap start is not the race start. The winner's
        # official duration recovers the real start.
        candidate = t_end - timedelta(seconds=float(winner_duration))
        if candidate < t0 - timedelta(seconds=30):
            t0 = candidate
    duration = int(math.ceil((t_end - t0).total_seconds()))
    log(f"window {t0.isoformat()} + {duration}s, {len(driver_numbers)} drivers")

    lap_arrays = build_lap_arrays(
        [lap for lap in laps if (lap.get("lap_number") or 0) <= total_laps],
        t0,
        duration,
        driver_numbers,
    )
    tyres = match_tyres(feed_stints, pits, t0, lap_arrays)
    driver_stints = build_stints(tyres, lap_arrays)
    tyre_arrays = build_tyre_arrays(driver_stints, duration)
    pos_arrays = position_arrays(positions, t0, duration, driver_numbers)

    times = np.arange(duration + 1, dtype=float)
    location: dict[int, dict[str, Any]] = {}
    unreachable = False
    for index, driver in enumerate(driver_numbers, start=1):
        log(f"  location {index:02d}/{len(driver_numbers)}: {codes[driver]}")
        try:
            rows = client.get(
                "/v1/location",
                {
                    "session_key": session_key,
                    "driver_number": driver,
                },
            )
            x, y, z, first, last = interpolate_location(rows, t0, times)
        except (requests.HTTPError, RuntimeError) as reason:
            log(f"  no location for {codes[driver]}: {reason}")
            unreachable = unreachable or not isinstance(reason, SourceGap)
            dnf[driver] = True
            x = [0] * (duration + 1)
            y = [0] * (duration + 1)
            z = [0] * (duration + 1)
            first, last = 0.0, -1.0
        location[driver] = {"x": x, "y": y, "z": z, "first": first, "last": last}

    coverage = max((entry["last"] for entry in location.values()), default=-1.0)
    if coverage < duration - 180:
        # Republishing this would freeze every car before the flag.
        message = f"Position feed for {info.id} stops {duration - coverage:.0f}s before the flag"
        if unreachable:
            # OpenF1 did not answer, which says nothing about the data it has.
            raise RuntimeError(message)
        raise SourceGap(
            "positions-early" if coverage < FIRST_MINUTES else "positions-late", message
        )

    car_arrays: dict[int, dict[str, list[int | None]] | None] = {}
    for index, driver in enumerate(driver_numbers, start=1):
        log(f"  car data {index:02d}/{len(driver_numbers)}: {codes[driver]}")
        try:
            rows = client.get(
                "/v1/car_data",
                {"session_key": session_key, "driver_number": driver},
            )
            car_arrays[driver] = build_car_arrays(rows, t0, duration)
        except requests.HTTPError as reason:
            log(f"  car data unavailable for {codes[driver]}: {reason}")
            car_arrays[driver] = None

    circuit_key = session.get("circuit_key")
    circuit = get_circuit_info(year=year, circuit_key=circuit_key) if circuit_key else None
    # The fastest lap's position feed can be sparse (Monaco 2026), so try the
    # quick laps in order until one closes a usable circuit.
    laps_by_pace = sorted(
        (
            lap
            for lap in laps
            if lap.get("lap_duration")
            and lap.get("date_start")
            and lap["driver_number"] in location
        ),
        key=lambda lap: lap["lap_duration"],
    )
    track = None
    for lap in laps_by_pace[:10]:
        try:
            points = track_from_lap(
                client.get(
                    "/v1/location",
                    {"session_key": session_key, "driver_number": lap["driver_number"]},
                ),
                lap["date_start"],
                lap["lap_duration"],
            )
        except RuntimeError:
            continue
        log(
            f"reference lap: {codes[lap['driver_number']]} lap {lap['lap_number']} "
            f"{lap['lap_duration']}s"
        )
        track, distances = build_track(points, circuit)
        break
    if track is None:
        raise RuntimeError(f"No usable reference lap for {info.id}")

    status_intervals = build_status_intervals(race_control, t0, duration)
    overtakes = detect_overtakes(
        positions,
        t0,
        duration,
        lap_arrays,
        location,
        pits,
        status_intervals,
        track,
        distances,
        codes,
    )
    pit_stops = build_pit_stops(tyres, codes, location, duration)
    stewards = build_stewards(race_control, t0, duration, codes, lap_arrays, location)
    fastest_laps = build_fastest_laps(
        [lap for lap in laps if (lap.get("lap_number") or 0) <= total_laps],
        t0,
        duration,
        codes,
        location,
    )

    driver_payload = []
    last_lap_end: dict[int, datetime] = {}
    for lap in laps:
        if lap.get("date_start") and lap.get("lap_duration") is not None:
            end = parse_iso(lap["date_start"]) + timedelta(seconds=lap["lap_duration"])
            driver = lap["driver_number"]
            if driver not in last_lap_end or end > last_lap_end[driver]:
                last_lap_end[driver] = end
    for driver in driver_numbers:
        meta = teams[driver]
        first = max(0.0, location[driver]["first"])
        if dnf.get(driver):
            completed = int(result_info.get(driver, {}).get("number_of_laps") or 0)
            ending = last_lap_end.get(driver)
            if completed <= 0 or ending is None:
                last = 0.0
            else:
                last = min(float(duration), max(0.0, (ending - t0).total_seconds()))
        else:
            last = float(duration)
        payload = {
            "code": codes[driver],
            "number": driver,
            "name": meta["name"],
            "team": meta["team"],
            "color": meta["color"],
            "dnf": dnf.get(driver, False),
            "first": round(first, 2),
            "last": round(last, 2),
            "x": location[driver]["x"],
            "y": location[driver]["y"],
            "z": location[driver]["z"],
            "lap": lap_arrays[driver],
            "pos": pos_arrays[driver],
            "tyre": tyre_arrays[driver],
            "stints": driver_stints[driver],
        }
        car = car_arrays.get(driver)
        if car:
            payload.update(car)
        driver_payload.append(payload)

    meta = {
        **race_entry(info),
        "totalLaps": total_laps,
        "file": f"{info.id}.json",
    }

    payload = {
        "version": 7,
        "meta": meta,
        "time": {
            "start": t0.isoformat(),
            "gmtOffset": gmt_offset,
            "step": STEP,
            "duration": duration,
            "count": duration + 1,
        },
        "track": track,
        "drivers": driver_payload,
        "pits": pit_stops,
        "overtakes": overtakes,
        "stewards": stewards,
        "fastestLaps": fastest_laps,
        "status": status_intervals,
        "weather": build_weather(weather, t0, duration),
    }
    warnings = data_warnings(payload)
    if warnings:
        meta["warnings"] = warnings
    return payload


def completed_sessions(sessions: list[dict[str, Any]], now: datetime) -> list[dict[str, Any]]:
    """OpenF1 lists the whole calendar up front; only finished races have replay data."""
    return [session for session in sessions if parse_iso(session["date_end"]) < now]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--year", type=int, default=2024)
    parser.add_argument(
        "--races",
        default=DEFAULT_RACES,
        help="Comma-separated race names, or 'all' for every completed race session",
    )
    parser.add_argument(
        "--missing",
        action="store_true",
        help="Only export completed races that have no replay yet, with fresh data",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="List the races that would be exported"
    )
    parser.add_argument("--out", type=Path, default=OUT_DIR)
    args = parser.parse_args()

    CACHE_DIR.mkdir(exist_ok=True)
    (CACHE_DIR / "fastf1").mkdir(exist_ok=True)
    fastf1.Cache.configure(cache_dir=str(CACHE_DIR / "fastf1"))
    client = OpenF1Client(fresh=args.missing)

    sessions = [
        session
        for session in client.get("/v1/sessions", {"year": args.year, "session_name": "Race"})
        if not session.get("is_cancelled")
    ]
    # Rounds are numbered over the announced calendar, so a race exported later
    # keeps a stable position in the season list.
    completed = completed_sessions(sessions, datetime.now(timezone.utc))
    if not completed:
        log(f"No completed {args.year} races yet.")
        return
    meeting_rows = client.get("/v1/meetings", {"year": args.year})
    meetings = {row["meeting_key"]: row for row in meeting_rows}

    if args.races.strip().lower() == "all":
        queries = [
            session["circuit_short_name"]
            for session in sorted(completed, key=lambda row: row["date_start"])
            if session.get("circuit_short_name")
        ]
        queries = list(dict.fromkeys(queries))
    else:
        queries = [part.strip() for part in args.races.split(",") if part.strip()]

    races_path = args.out / "races.json"
    existing: list[dict[str, Any]] = []
    if races_path.exists():
        try:
            existing = json.loads(races_path.read_text())
        except json.JSONDecodeError:
            existing = []
    if args.missing:
        known = {
            race["id"]
            for race in existing
            if isinstance(race, dict)
            and "id" in race
            and (args.out / race.get("file", "missing")).exists()
        }
        queries = [query for query in queries if race_id(query, args.year) not in known]
        if not queries:
            log(f"No new {args.year} races.")
            return

    if args.dry_run:
        log(f"would export {len(queries)} race(s): {', '.join(queries)}")
        return

    args.out.mkdir(parents=True, exist_ok=True)
    races: list[dict[str, Any]] = []
    failures: list[str] = []
    for query in queries:
        try:
            payload = export_race(client, sessions, meetings, query, args.year)
        except SourceGap as gap:
            log(f"no replay for {query}: {gap}")
            entry = race_entry(pick_race(sessions, meetings, query))
            # A replay from an earlier export is better than none.
            if not (args.out / f"{entry['id']}.json").exists():
                races.append({**entry, "noReplay": gap.reason})
            continue
        except (Exception, SystemExit) as reason:
            # The other races are still written; the exit code tells that this one is missing.
            log(f"failed {query}: {reason}")
            failures.append(query)
            continue
        race_file = args.out / payload["meta"]["file"]
        temp_file = race_file.with_name(race_file.name + ".tmp")
        temp_file.write_text(json.dumps(payload, separators=(",", ":")))
        temp_file.replace(race_file)
        size_mb = race_file.stat().st_size / 1_000_000
        shown = race_file.relative_to(ROOT) if race_file.is_relative_to(ROOT) else race_file
        log(
            f"wrote {shown} ({size_mb:.2f} MB), "
            f"{len(payload['overtakes'])} overtakes, {len(payload['pits'])} pits, "
            f"{len(payload['stewards'])} steward decisions, {len(payload['fastestLaps'])} fastest laps"
        )
        races.append(payload["meta"])

    races.sort(key=lambda race: (-race["year"], race["round"]))
    merged = {race["id"]: race for race in existing if isinstance(race, dict) and "id" in race}
    for race in races:
        merged[race["id"]] = race
    races = sorted(
        (
            race
            for race in merged.values()
            if race.get("noReplay") or (args.out / race["file"]).exists()
        ),
        key=lambda race: (-race["year"], race["round"]),
    )
    races_path.write_text(json.dumps(races, indent=2) + "\n")
    log(f"\nwrote {races_path} with {len(races)} races")
    if failures:
        raise SystemExit(f"not in the race list, or not updated: {', '.join(failures)}")


if __name__ == "__main__":
    main()

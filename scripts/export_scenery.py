#!/usr/bin/env python3
"""Export the scenery around each circuit.

Grandstands, buildings, trees and gravel traps come from OpenStreetMap. The pit lane and its boxes come from
where the cars drive and stop in the exported races. Every place is a real one; the viewer moves
things outwards to make room for the track, which it draws wider than it is.

Run by hand when a circuit joins the calendar. Scenery belongs to the circuit, so one file
serves all of its races. Map data © OpenStreetMap contributors, under the ODbL.

Usage:
    python scripts/export_scenery.py --circuits "Monza"
    python scripts/export_scenery.py --circuits all
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import time
from typing import Any

import numpy as np
import requests
from scipy.spatial import cKDTree

from export_race_data import CACHE_DIR, OUT_DIR, ROOT, log

SCENERY_DIR = ROOT / "public" / "scenery"
OVERPASS = "https://overpass-api.de/api/interpreter"

# Roughly the middle of each circuit, by its circuitName: latitude and longitude. The fit below finds
# the exact place. The viewer uses it to place the sun.
CIRCUITS = {
    "Austin": (30.1328, -97.6411),
    "Baku": (40.3725, 49.8450),
    "Catalunya": (41.5700, 2.2611),
    "Hungaroring": (47.5789, 19.2486),
    "Imola": (44.3439, 11.7167),
    "Interlagos": (-23.7036, -46.6997),
    "Jeddah": (21.6319, 39.1044),
    "Kuala Lumpur": (2.7608, 101.7382),
    "Las Vegas": (36.1162, -115.1680),
    "Lusail": (25.4900, 51.4542),
    "Madring": (40.4650, -3.6150),
    "Melbourne": (-37.8497, 144.9680),
    "Mexico City": (19.4042, -99.0907),
    "Miami": (25.9581, -80.2389),
    "Monte Carlo": (43.7347, 7.4206),
    "Montreal": (45.5030, -73.5260),
    "Monza": (45.6190, 9.2811),
    "Sakhir": (26.0325, 50.5106),
    "Shanghai": (31.3389, 121.2197),
    "Silverstone": (52.0733, -1.0147),
    "Singapore": (1.2914, 103.8640),
    "Spa-Francorchamps": (50.4372, 5.9714),
    "Spielberg": (47.2197, 14.7647),
    "Suzuka": (34.8431, 136.5410),
    "Yas Marina Circuit": (24.4672, 54.6031),
    "Zandvoort": (52.3888, 4.5409),
}

# Distances are in feed units (0.1 m), like the race data.
REACH = 2000
GRAVEL_REACH = 350
TREE_CLEAR = 140
MAX_TREES = 2000
WOOD_SPACING = 110
ROW_SPACING = 120
MIN_STAND_AREA = 6000
MIN_GRAVEL_AREA = 15000
# Larger areas are open desert.
MAX_GRAVEL_AREA = 2_500_000
BUILDING_REACH = 3000
# High buildings belong to the skyline from further away. Height in metres.
SKYLINE_REACH = 7000
SKYLINE_HEIGHT = 60
MIN_BUILDING_AREA = 6000
MAX_BUILDINGS = 1000
# Metres. Many buildings have no height on the map; most of those are low.
STOREY = 3.3
DEFAULT_HEIGHT = 7
USUAL_HEIGHTS = {"stadium": 30, "hotel": 20, "apartments": 15, "office": 15}
# Half the width of a real track. A building closer than this is a bridge or a roof over the road.
REAL_HALF_WIDTH = 75
MAX_FIT_ERROR = 250
# Longer visits are red flags and repairs.
MAX_PIT_SECONDS = 45
# Seconds of driving before and after the pit lane, to find where it leaves and joins the track.
PIT_LEAD = 18
PIT_STEP = 100
# A car this close to the centre line is on the track, not on the way into or out of the pits.
ON_TRACK = 60
# No pit box is further from the track; a car that seems to stop there has a wrong position.
MAX_BOX_DISTANCE = 600

# The garages stand between the track and the pit lane.
INNER_GARAGES = {"Monte Carlo"}

# Walls right beside the road, so no runoff.
STREET = {"Baku", "Jeddah", "Las Vegas", "Miami", "Monte Carlo", "Singapore"}


def overpass(query: str) -> list[dict[str, Any]]:
    cache = CACHE_DIR / "osm"
    cache.mkdir(parents=True, exist_ok=True)
    file = cache / f"{hashlib.sha1(query.encode()).hexdigest()[:16]}.json"
    if file.exists():
        return json.loads(file.read_text())
    for attempt in range(7):
        # The free server is often busy for a moment (429, 502, 504).
        try:
            response = requests.post(
                OVERPASS,
                data={"data": query},
                headers={"User-Agent": "osm-scenery-export/1.0"},
                timeout=120,
            )
            response.raise_for_status()
            payload = response.json()
            # A query that ran out of time still answers 200, with a remark and partial data.
            if "remark" in payload:
                raise requests.RequestException(payload["remark"])
            file.write_text(json.dumps(payload["elements"]))
            # The server is free and shared, so leave it some room.
            time.sleep(4)
            return payload["elements"]
        except requests.RequestException as error:
            log(f"  map server: {error}")
            if attempt == 6:
                raise
            time.sleep(8 * 2**attempt)
    raise AssertionError("unreachable")


def densify(line: np.ndarray, step: float) -> np.ndarray:
    """Points at most `step` apart along a line, without its last point."""
    pieces = []
    for a, b in zip(line[:-1], line[1:]):
        count = max(1, math.ceil(np.hypot(*(b - a)) / step))
        pieces.append(a + (b - a) * (np.arange(count) / count)[:, None])
    return np.vstack(pieces) if pieces else np.empty((0, 2))


def nearest(points: np.ndarray, targets: np.ndarray | cKDTree) -> tuple[np.ndarray, np.ndarray]:
    """For each point, the index of the nearest target and the distance to it."""
    tree = targets if isinstance(targets, cKDTree) else cKDTree(targets)
    distance, index = tree.query(points)
    return index, distance


def lines(element: dict[str, Any], place) -> list[np.ndarray]:
    """The lines of a way, or of each member way of a relation, in local coordinates."""
    ways = [element] if "geometry" in element else element.get("members", [])
    return [place(way["geometry"]) for way in ways if len(way.get("geometry") or []) > 1]


def fit(
    track: np.ndarray, roads: np.ndarray, circuit: np.ndarray | None = None
) -> tuple[np.ndarray, float]:
    """The shift that lays the track on the mapped roads, and its 95th percentile error.

    The feed is in metres with y to the north, so only the shift is unknown. In a street grid many
    shifts look right, so there the mapped parts of the race circuit must lie on the track as well.
    """
    middle = (track.min(0) + track.max(0)) / 2
    tree, line = cKDTree(roads), cKDTree(densify(track, 100))

    def settle(points: np.ndarray, shift: np.ndarray) -> tuple[np.ndarray, float]:
        for _ in range(12):
            index, distance = nearest(points + shift, tree)
            keep = distance <= np.quantile(distance, 0.85)
            shift = shift + (roads[index] - points - shift)[keep].mean(0)
        error = float(np.quantile(nearest(points + shift, tree)[1], 0.95))
        if circuit is not None:
            error = max(error, float(np.median(nearest(circuit - shift, line)[1])))
        return shift, error

    # Try many starts on a coarse copy, then settle the best few on every point.
    points = densify(track, 1000)
    starts = [
        np.array([x, y]) - middle for x in range(-12000, 12001, 500) for y in range(-12000, 12001, 500)
    ]
    best = []
    for shift, _ in sorted((settle(points, start) for start in starts), key=lambda result: result[1]):
        if all(np.hypot(*(shift - other)) > 20 for other in best):
            best.append(shift)
        if len(best) == 25:
            break
    points = densify(track, 300)
    return min((settle(points, shift) for shift in best), key=lambda result: result[1])


def inside(points: np.ndarray, rings: list[np.ndarray]) -> np.ndarray:
    """Whether each point is inside an area. Even-odd, so holes work and rings may be in pieces."""
    odd = np.zeros(len(points), dtype=bool)
    for ring in rings:
        for (ax, ay), (bx, by) in zip(ring[:-1], ring[1:]):
            if ay == by:
                continue
            crosses = (ay > points[:, 1]) != (by > points[:, 1])
            odd ^= crosses & (points[:, 0] < ax + (points[:, 1] - ay) * (bx - ax) / (by - ay))
    return odd


def area(ring: np.ndarray) -> float:
    x, y = ring[:, 0], ring[:, 1]
    return abs(float((x[:-1] * y[1:] - x[1:] * y[:-1]).sum())) / 2


def seat_heights(ring: np.ndarray, line: np.ndarray) -> np.ndarray:
    """How high each corner of a grandstand is: 0 at the front, by the track, and 1 at the back."""
    distance = nearest(ring, line)[1]
    return (distance - distance.min()) / (np.ptp(distance) or 1)


def building_height(tags: dict[str, str]) -> float:
    """In metres: as mapped, or else from the number of floors, or else what is usual for its kind."""
    for tag, unit in (("height", 1), ("building:levels", STOREY)):
        number = re.match(r"\d+(\.\d+)?", tags.get(tag, "").strip())
        if number and float(number[0]) > 0:
            feet = tag == "height" and re.search(r"'|ft|feet", tags[tag])
            return float(number[0]) * (0.3048 if feet else unit)
    kind = "stadium" if tags.get("leisure") == "stadium" else tags.get("building", "")
    return USUAL_HEIGHTS.get(kind, DEFAULT_HEIGHT)


def simplify(ring: np.ndarray, tolerance: float) -> np.ndarray:
    """Leaves out the points of a line that are within the tolerance of a straight one."""
    if len(ring) < 3:
        return ring
    start, along = ring[0], ring[-1] - ring[0]
    length = np.hypot(*along)
    off = ring - start
    distance = np.abs(off[:, 0] * along[1] - off[:, 1] * along[0]) / length if length else np.hypot(*off.T)
    far = int(distance.argmax())
    if distance[far] <= tolerance:
        return ring[[0, -1]]
    return np.vstack([simplify(ring[: far + 1], tolerance)[:-1], simplify(ring[far:], tolerance)])


def build_buildings(
    found: list[dict[str, Any]], place, line: np.ndarray, stands: list[np.ndarray]
) -> list[dict[str, Any]]:
    """The buildings near the track, without what is over the road or is drawn as a grandstand."""
    buildings, weights = [], []
    for element in found:
        tags = element.get("tags", {})
        if tags.get("building") in {"grandstand", "roof", "bridge", "no"} or tags.get("location") == "underground":
            continue
        # shortcut: courtyards are filled in, draw the inner rings if that ever shows.
        for ring in lines(element, place):
            if len(ring) < 4 or not np.allclose(ring[0], ring[-1]) or area(ring) < MIN_BUILDING_AREA:
                continue
            distance = nearest(densify(ring, 50), line)[1].min()
            height = building_height(tags)
            reach = SKYLINE_REACH if height >= SKYLINE_HEIGHT else BUILDING_REACH
            if not REAL_HALF_WIDTH < distance < reach or inside(line, [ring]).any():
                continue
            if any(inside(ring[:-1].mean(0)[None], [stand])[0] for stand in stands):
                continue
            outline = simplify(ring, 10)[:-1].round().astype(int).tolist()
            if len(outline) < 3:
                continue
            buildings.append({"height": round(height), "outline": outline})
            weights.append(math.sqrt(area(ring)) * height * math.exp(-distance / 1500))
    # Keep the ones that show most: large, high, and by the track.
    order = np.argsort(weights)[::-1][:MAX_BUILDINGS]
    return [buildings[index] for index in sorted(order)]


def is_gravel(tags: dict[str, str]) -> bool:
    return tags.get("natural") in {"sand", "shingle", "scree"} or (
        tags.get("surface") in {"gravel", "sand"}
        and not {"highway", "amenity", "leisure", "golf", "building"} & tags.keys()
    )


def build_pit(races: list[dict[str, Any]], line: np.ndarray) -> dict[str, Any] | None:
    """The usual way through the pits, and the part of it where cars stop. None without pit stops."""
    visits, stops = [], []
    for race in races:
        drivers = {driver["code"]: driver for driver in race["drivers"]}
        for pit in race["pits"]:
            seconds = pit["laneDuration"]
            if not seconds or seconds > MAX_PIT_SECONDS:
                continue
            start = round(pit["raceTime"] - seconds) - PIT_LEAD
            end = round(pit["raceTime"]) + PIT_LEAD + 1
            driver = drivers[pit["driver"]]
            if start < 0 or end > len(driver["x"]):
                continue
            path = np.array([driver[axis][start:end] for axis in "xyz"], dtype=float).T
            steps = np.hypot(*np.diff(path[:, :2], axis=0).T)
            stopped = path[np.flatnonzero(steps < 10), :2]
            if len(stopped) == 0 or nearest(stopped, line)[1].max() > MAX_BOX_DISTANCE:
                continue
            along = np.append(0, steps.cumsum())
            at = np.arange(0, along[-1], PIT_STEP)
            visits.append(np.stack([np.interp(at, along, path[:, axis]) for axis in (0, 1, 2)], 1))
            stops.append(stopped)
    if len(visits) < 5:
        return None
    # Start from a visit of the usual length, and take the middle of all visits at each of its points.
    usual = np.median([len(visit) for visit in visits])
    way = min(visits, key=lambda visit: abs(len(visit) - usual))
    beside = []
    for visit in visits:
        index, distance = nearest(way[:, :2], visit[:, :2])
        beside.append(np.where(distance[:, None] < 300, visit[index], np.nan))
    lane = np.nanmedian(beside, axis=0)
    index, distance = nearest(np.vstack(stops), lane[:, :2])
    first, last = np.quantile(index[distance < 200], [0.03, 0.97]).round().astype(int)
    # Cut both ends where the way leaves and joins the track.
    on_track = np.flatnonzero(nearest(lane[:, :2], line)[1] < ON_TRACK)
    start = max(on_track[on_track < first], default=0)
    end = min(on_track[on_track > last], default=len(lane) - 1)
    return {
        "lane": lane[start : end + 1].round().astype(int).tolist(),
        "boxes": [int(first - start), int(last - start)],
    }


def build_scenery(name: str, track: np.ndarray, races: list[dict[str, Any]]) -> dict[str, Any]:
    latitude, longitude = CIRCUITS[name]
    metre = 111_320 * 10

    def project(nodes: list[dict[str, float]]) -> np.ndarray:
        return np.array(
            [
                [
                    (node["lon"] - longitude) * metre * math.cos(math.radians(latitude)),
                    (node["lat"] - latitude) * metre,
                ]
                for node in nodes
                if node
            ]
        )

    def box(low: np.ndarray, high: np.ndarray) -> str:
        """A rectangle for the map server, which finds what is in one far faster than in a circle."""
        west, east = (longitude + x / metre / math.cos(math.radians(latitude)) for x in (low[0], high[0]))
        south, north = (latitude + y / metre for y in (low[1], high[1]))
        return f"({south:.3f},{west:.3f},{north:.3f},{east:.3f})"

    track = np.vstack([track, track[:1]])
    shift, error, circuit = np.zeros(2), math.inf, None
    # A street circuit is often not mapped as a raceway, so fall back to every road.
    for kind in ("raceway", "raceway|motorway|trunk|primary|secondary|tertiary|residential|service|unclassified"):
        roads = overpass(f'[out:json][timeout:50];way[highway~"^({kind})$"]{box(np.full(2, -35000), np.full(2, 35000))};out geom;')
        pieces = [densify(line, 150) for road in roads for line in lines(road, project)]
        if pieces:
            shift, error = fit(track, np.vstack(pieces), circuit)
        if error <= MAX_FIT_ERROR:
            break
        circuit = np.vstack(pieces) if pieces else None
    log(f"  fit: 95% of the track within {error / 10:.0f} m of a mapped road")
    if error > MAX_FIT_ERROR:
        raise RuntimeError(f"{name} does not line up with the map")

    line = densify(track, 50)
    near, far = (
        box((line + shift).min(0) - reach, (line + shift).max(0) + reach)
        for reach in (BUILDING_REACH, SKYLINE_REACH)
    )
    found = overpass(
        "[out:json][timeout:50];("
        f"wr[building=grandstand]{near};wr[leisure=bleachers]{near};"
        f"wr[natural=wood]{near};wr[landuse=forest]{near};"
        f"wr[natural~'^(sand|shingle|scree)$']{near};wr[surface~'^(gravel|sand)$'][!highway]{near};"
        f"node[natural=tree]{near};way[natural=tree_row]{near};"
        ");out geom;"
    )
    place = lambda nodes: project(nodes) - shift  # noqa: E731
    pit = build_pit(races, line)
    if pit:
        pit["inner"] = name in INNER_GARAGES

    stands, gravel, occupied = [], [], []
    for element in found:
        tags = element.get("tags", {})
        stand = tags.get("building") == "grandstand" or tags.get("leisure") == "bleachers"
        if not stand and not is_gravel(tags):
            continue
        for ring in lines(element, place):
            if not np.allclose(ring[0], ring[-1]):
                continue
            distance = nearest(ring, line)[1].min()
            if stand and area(ring) >= MIN_STAND_AREA and distance < REACH:
                corners = ring[:-1]
                heights = seat_heights(corners, line)
                stands.append(
                    [[round(x), round(y), round(float(h), 2)] for (x, y), h in zip(corners, heights)]
                )
                occupied.append(ring)
            elif not stand and MIN_GRAVEL_AREA <= area(ring) <= MAX_GRAVEL_AREA and distance < GRAVEL_REACH:
                gravel.append(densify(ring, 150).round().astype(int).tolist())
                occupied.append(ring)

    # From further away, only those that can be high enough: over 59 m, or over 17 floors.
    mapped_buildings = overpass(
        f"[out:json][timeout:50];(wr[building]{near};"
        f"wr[building][height~'^([6-9][0-9]|[1-9][0-9][0-9])']{far};"
        f"wr[building]['building:levels'~'^(1[89]|[2-9][0-9]|[1-9][0-9][0-9])']{far};"
        ");out geom;"
    )
    buildings = build_buildings(
        mapped_buildings, place, line, [np.array(stand, dtype=float)[:, :2] for stand in stands]
    )
    occupied += [np.array([*b["outline"], b["outline"][0]], dtype=float) for b in buildings]

    random = np.random.default_rng(1)
    low, high = line.min(0) - REACH, line.max(0) + REACH
    axes = [np.arange(low[axis], high[axis], WOOD_SPACING) for axis in (0, 1)]
    grid = np.stack(np.meshgrid(*axes), -1).reshape(-1, 2)
    grid = grid + random.uniform(-0.45, 0.45, grid.shape) * WOOD_SPACING
    grid = grid[nearest(grid, line)[1] < REACH]
    wooded = np.zeros(len(grid), dtype=bool)
    mapped = []
    for element in found:
        tags = element.get("tags", {})
        if tags.get("natural") == "tree":
            mapped.append(place([element]))
        elif tags.get("natural") == "tree_row":
            mapped += [densify(row, ROW_SPACING) for row in lines(element, place)]
        elif tags.get("natural") == "wood" or tags.get("landuse") == "forest":
            wooded |= inside(grid, lines(element, place))
    trees = np.vstack([*mapped, grid[wooded]])
    distance = nearest(trees, line)[1]
    clear = (distance > TREE_CLEAR) & (distance < REACH)
    if pit:
        clear &= nearest(trees, np.array(pit["lane"], dtype=float)[:, :2])[1] > TREE_CLEAR * 2
    for ring in occupied:
        clear &= ~inside(trees, [ring])
    trees, distance = trees[clear], distance[clear]
    available = len(trees)
    if available > MAX_TREES:
        # Keep more of the trees by the track, where the viewer looks.
        weight = np.exp(-distance / 800)
        trees = trees[random.choice(available, MAX_TREES, replace=False, p=weight / weight.sum())]
    log(
        f"  {len(stands)} grandstands, {len(buildings)} buildings, {len(gravel)} gravel traps, "
        f"{len(trees)} of {available} trees, {'a' if pit else 'no'} pit lane"
    )
    return {
        "location": [latitude, longitude],
        "street": name in STREET,
        "pit": pit,
        "gravel": gravel,
        "stands": stands,
        "buildings": buildings,
        "trees": trees.round().astype(int).tolist(),
    }


def slug(name: str) -> str:
    return name.lower().replace(" ", "-")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--circuits", required=True, help="Comma-separated circuit names, or all")
    args = parser.parse_args()
    names = list(CIRCUITS) if args.circuits == "all" else [n.strip() for n in args.circuits.split(",")]
    unknown = [name for name in names if name not in CIRCUITS]
    if unknown:
        parser.error(f"add the location of {', '.join(unknown)} to CIRCUITS first")

    races = json.loads((OUT_DIR / "races.json").read_text())
    SCENERY_DIR.mkdir(parents=True, exist_ok=True)
    failed = []
    for name in names:
        log(name)
        usable = [
            race
            for race in races
            if race["circuitName"] == name
            and not race.get("noReplay")
            and "track-shape" not in race.get("warnings", [])
        ]
        try:
            if not usable:
                raise RuntimeError("no race with a usable track shape")
            usable.sort(key=lambda race: race["year"])
            exported = [json.loads((OUT_DIR / race["file"]).read_text()) for race in usable]
            points = np.array(exported[-1]["track"]["points"], dtype=float)[:, :2]
            file = SCENERY_DIR / f"{slug(name)}.json"
            file.write_text(json.dumps(build_scenery(name, points, exported), separators=(",", ":")))
            log(f"  {file.relative_to(ROOT)}: {file.stat().st_size / 1000:.0f} kB")
        except (RuntimeError, requests.RequestException) as error:
            log(f"  failed: {error}")
            failed.append(name)
    # The viewer reads this list to know which circuits have scenery.
    circuits = sorted(file.stem for file in SCENERY_DIR.glob("*.json") if file.stem != "index")
    (SCENERY_DIR / "index.json").write_text(json.dumps(circuits))
    if failed:
        raise SystemExit(f"No scenery written for: {', '.join(failed)}")


if __name__ == "__main__":
    main()

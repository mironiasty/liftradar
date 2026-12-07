"""Cut OpenSkiData's lifts, runs and ski areas into static tiles, for liftradar's map and other apps.

Writes `<out>/v1/10/{x}/{y}.json` (XYZ tiles at zoom 10, only those with a lift or a downhill run),
`<out>/v1/resorts.geojson` (each liftradar resort's outline and map point, made from its lifts
and runs), `<out>/v1/meta.json` and `<out>/v1/tile.schema.json`. Each lift and run gets the
liftradar resort it belongs to (`lr`, "<country>/<id>"), when there is one (ski_resorts.py), and
the item of a details file it matches (`item`, experimental; lift_links.py).
The format is in DEVELOPMENT.md, "Ski tiles".

    for f in lifts runs ski_areas; do
      curl --compressed -o $f.geojson https://tiles.openskimap.org/geojson/$f.geojson
    done
    uv run --no-project --with shapely --with ijson python3 ski-tiles/ski_tiles.py ski_areas.geojson lifts.geojson \
        runs.geojson ../liftradar-data/json/index.json ski

OpenSkiData may be downloaded at most once a day (.github/workflows/ski.yml does it weekly).
With --previous (the last build's meta.json) the script fails, leaving the old tiles, when
the counts drop by more than MAX_DROP; the counts must reach the MIN_* floors in any case.
"""

import argparse
import hashlib
import itertools
import json
import math
import shutil
import sys
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path

import ijson
import lift_links
import shapely
import ski_resorts
from shapely.geometry import box, shape

ZOOM = 10
VERSION = 1
SCHEMA = Path(__file__).with_name("ski-tile.schema.json")
ATTRIBUTION = "Data from OpenSkiData / OpenSkiMap.org, © OpenStreetMap contributors (ODbL), Skimap.org, Who's On First, © Mapterhorn"
# Lifts and runs that were never built aren't in the tiles; disused and abandoned ones stay, as an
# old GPX track may have used them.
SKIPPED_STATUS = {"proposed", "planned", "construction"}
SIMPLIFY_M = 5  # Douglas–Peucker tolerance for lifts and runs
OUTLINE_SIMPLIFY_M = 25  # and for ski-area outlines
DENSIFY_M = 1000  # steps along a segment when finding the tiles it crosses
ON_LIFT_M = 10  # a route relation's run this close to a lift at both ends of a segment rides it there
MAX_DROP = 0.15
MIN_LIFTS = 25000  # about 32,000 in November 2026
MIN_RUNS = 180000  # about 231,000 in November 2026
MIN_AREAS = 6000  # downhill areas, or with lifts: about 7,100 in November 2026
# The lifts and runs given to a resort, without a previous build to compare with too (it couldn't be read, say).
MIN_LIFTS_LR = 9000  # about 11,100 in November 2026
MIN_RUNS_LR = 50000  # about 62,600 in November 2026
M_PER_DEG = 111_320


def tile_of(lon: float, lat: float) -> tuple[int, int]:
    n = 2**ZOOM
    lat = max(-85.0511, min(85.0511, lat))
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return min(max(x, 0), n - 1), min(max(y, 0), n - 1)


def tile_box(x: int, y: int):
    n = 2**ZOOM

    def lat(row: int) -> float:
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / n))))

    return box(x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y))


def metres(a, b) -> float:
    """Distance in metres between two (lon, lat) points, flat-earth: fine below some 10 km."""
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * M_PER_DEG


def simplify(coords: list, tolerance: float) -> list:
    """Douglas–Peucker in local metres, keeping the original points (and their elevations)."""
    if len(coords) < 3:
        return coords
    k = math.cos(math.radians(coords[0][1])) * M_PER_DEG
    xy = [(c[0] * k, c[1] * M_PER_DEG) for c in coords]
    keep = {0, len(xy) - 1}
    stack = [(0, len(xy) - 1)]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = xy[i], xy[j]
        length = math.hypot(bx - ax, by - ay)
        best, index = 0.0, None
        for m in range(i + 1, j):
            px, py = xy[m]
            d = abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length if length else math.hypot(px - ax, py - ay)
            if d > best:
                best, index = d, m
        if index is not None and best > tolerance:
            keep.add(index)
            stack += [(i, index), (index, j)]
    return [coords[i] for i in sorted(keep)]


def rounded(c: list) -> list:
    point = [round(c[0], 5), round(c[1], 5)]
    if len(c) > 2 and c[2] is not None:
        point.append(round(c[2]))
    return point


def line_tiles(coords: list) -> set[tuple[int, int]]:
    tiles = set()
    for a, b in itertools.pairwise(coords):
        steps = max(1, math.ceil(metres(a, b) / DENSIFY_M))
        for s in range(steps + 1):
            tiles.add(tile_of(a[0] + (b[0] - a[0]) * s / steps, a[1] + (b[1] - a[1]) * s / steps))
    if len(coords) == 1:
        tiles.add(tile_of(*coords[0][:2]))
    return tiles


def geometry_tiles(geom) -> set[tuple[int, int]]:
    west, south, east, north = geom.bounds
    x0, y0 = tile_of(west, north)
    x1, y1 = tile_of(east, south)
    shapely.prepare(geom)
    return {(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1) if geom.intersects(tile_box(x, y))}


def osm_ids(properties: dict) -> list[str]:
    return [s["id"] for s in properties.get("sources") or [] if s.get("type") == "openstreetmap"]


def run_osm(osm: list[str]) -> str:
    """A run's OSM id: its way's. OpenSkiData lists a ski route's relation first, also on a piste way that is one of
    its members (all of Saalbach's in "The Challenge"), and lift_links.py leaves out the runs of a relation alone."""
    return next((s for s in osm if not s.startswith("relation/")), osm[0])


def from_metres(here: tuple, line: list, point: list) -> float:
    """Distance in metres from a (lon, lat) point to a line, flat-earth around here."""
    k = math.cos(math.radians(here[1]))
    px, py = point[0] * k, point[1]
    best = math.inf
    for a, b in itertools.pairwise(line):
        ax, ay, bx, by = a[0] * k, a[1], b[0] * k, b[1]
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length)) if length else 0.0
        best = min(best, math.hypot(px - ax - t * dx, py - ay - t * dy))
    return best * M_PER_DEG


def on_lifts(point: list, lines: list) -> set[int]:
    """The indexes of the lift lines within ON_LIFT_M of a point."""
    return {k for k, line in enumerate(lines) if from_metres(point, line, point) <= ON_LIFT_M}


def off_lifts(runs: list, lifts: list) -> tuple[list, int]:
    """The runs without the stretches that are a lift, and how many runs lost one. OpenSkiData makes
    runs of a ski route relation's members, the lifts the route rides included, sometimes joined to the
    piste before them: Saalbach's "The Challenge" drew pistes under some 30 lifts. Only runs from
    relations alone are cut: a piste way of its own along a drag lift is real."""
    tree = shapely.STRtree([f["_geom"] for f in lifts])
    kept, cut = [], 0
    for f in runs:
        osm = osm_ids(f["properties"])
        if f["geometry"]["type"] != "LineString" or not osm or not all(s.startswith("relation/") for s in osm):
            kept.append(f)
            continue
        coords = f["geometry"]["coordinates"]
        reach = ON_LIFT_M / (M_PER_DEG * math.cos(math.radians(coords[0][1])))
        near = [lifts[i]["_coords"] for i in tree.query(f["_geom"], predicate="dwithin", distance=reach)]
        if not near:
            kept.append(f)
            continue
        # A segment whose ends and middle are on the same lift rides it.
        ends = [on_lifts(c, near) for c in coords]
        pieces, piece = [], [coords[0]]
        for i in range(1, len(coords)):
            a, b = coords[i - 1], coords[i]
            both = ends[i - 1] & ends[i]
            if both and metres(a, b) > 2 * ON_LIFT_M and both & on_lifts([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], near):
                if len(piece) > 1:
                    pieces.append(piece)
                piece = [coords[i]]
            else:
                piece.append(coords[i])
        if len(piece) > 1:
            pieces.append(piece)
        if len(pieces) == 1 and len(pieces[0]) == len(coords):
            kept.append(f)
            continue
        cut += 1
        for piece in pieces:
            geometry = {"type": "LineString", "coordinates": piece}
            kept.append({**f, "geometry": geometry, "_geom": shape(geometry)})
    return kept, cut


def outline(geom) -> list:
    """A simplified outline as GeoJSON polygon coordinates (a list of polygons, outer rings only)."""
    k = math.cos(math.radians(geom.centroid.y)) * M_PER_DEG
    simple = geom.simplify(OUTLINE_SIMPLIFY_M / k)
    polygons = getattr(simple, "geoms", [simple])
    return [[[round(c[0], 5), round(c[1], 5)] for c in p.exterior.coords] for p in polygons if not p.is_empty]


def rings(geom) -> list:
    """A run area's polygon (simplified, holes kept) as GeoJSON polygon coordinates."""
    k = math.cos(math.radians(geom.centroid.y)) * M_PER_DEG
    simple = geom.simplify(SIMPLIFY_M / k)
    if simple.is_empty or simple.geom_type != "Polygon":
        simple = geom
    return [[[round(c[0], 5), round(c[1], 5)] for c in r.coords] for r in [simple.exterior, *simple.interiors]]


def load(path: str, keep: set | None = None):
    """The features of a GeoJSON file, read as a stream (runs.geojson is near 1 GB); with keep,
    only those properties."""
    with open(path, "rb") as f:
        for feature in ijson.items(f, "features.item", use_float=True):
            if keep is not None:
                feature["properties"] = {k: v for k, v in feature["properties"].items() if k in keep}
            yield feature


def compact(properties: dict, fields: dict) -> dict:
    """The given OpenSkiData properties under our names, without the empty ones."""
    return {ours: v for theirs, ours in fields.items() if (v := properties.get(theirs)) not in (None, [], "")}


LIFT_FIELDS = {"liftType": "type", "name": "name", "ref": "ref", "status": "status", "capacity": "capacity"}
LIFT_FIELDS |= {"duration": "duration", "occupancy": "occupancy", "heating": "heating", "bubble": "bubble"}
LIFT_FIELDS |= {"tunnel": "tunnel"}
RUN_FIELDS = {"uses": "uses", "difficulty": "difficulty", "name": "name", "ref": "ref", "grooming": "grooming"}
RUN_FIELDS |= {"lit": "lit", "oneway": "oneway", "gladed": "gladed", "patrolled": "patrolled", "tunnel": "tunnel"}
KEEP = {"sources", "skiAreas", "status", "difficultyConvention"} | set(LIFT_FIELDS) | set(RUN_FIELDS)


def build(args) -> dict:
    with open(args.index, encoding="utf-8") as f:
        resorts = json.load(f)["resorts"]
    by_key = {f"{r['country']}/{r['id']}": r for r in resorts}

    areas = {}
    for f in load(args.ski_areas):
        p = f["properties"]
        geom = shape(f["geometry"])
        areas[p["id"]] = {
            "name": p.get("name"),
            "osm": osm_ids(p),
            "wd": p.get("wikidataID"),
            "geom": geom,
            "point": geom if geom.geom_type == "Point" else geom.representative_point(),
            "downhill": "downhill" in (p.get("activities") or []),
        }

    def prepare(f):
        f["_areas"] = [
            a["properties"]["id"] for a in f["properties"].pop("skiAreas", None) or [] if a["properties"]["id"] in areas
        ]
        f["_geom"] = shape(f["geometry"])
        return f

    lifts = []
    for f in load(args.lifts, KEEP):
        if f["properties"].get("status") in SKIPPED_STATUS or f["geometry"]["type"] != "LineString":
            continue
        f["_coords"] = f["geometry"]["coordinates"]
        lifts.append(prepare(f))
    runs = []
    for f in load(args.runs, KEEP):
        if f["properties"].get("status") in SKIPPED_STATUS or f["geometry"]["type"] not in ("LineString", "Polygon"):
            continue
        runs.append(prepare(f))
    runs, cut = off_lifts(runs, lifts)
    print(f"{cut} runs from route relations cut where they ride a lift")

    lift_lr, run_lr = ski_resorts.assign(resorts, areas, lifts, runs)
    features = ski_resorts.outlines(resorts, lifts, runs, lift_lr, run_lr, areas)

    # An OpenSkiData area's liftradar resort: the one most of its lifts belong to.
    votes = defaultdict(Counter)
    for i, key in lift_lr.items():
        for a in lifts[i]["_areas"]:
            votes[a][key] += 1
    area_lr = {a: v.most_common(1)[0][0] for a, v in votes.items()}

    tiles = defaultdict(lambda: {"areas": {}, "lifts": [], "runs": []})
    tile_lifts, tile_runs = [], []  # each once, for lift_links
    measured = {}  # id() of a tile lift or run -> its length before simplifying, for lift_links.lengths
    full = {}  # id() of a tile lift or run -> its full line, for lift_links.profiles
    # Areas: in every tile their outline (or point) touches; and in those of their lifts and runs, below.
    lifted = {a for f in lifts for a in f["_areas"]}
    for a, area in areas.items():
        if not (area["downhill"] or a in lifted):
            continue
        for t in geometry_tiles(area["geom"]):
            tiles[t]["areas"][a] = None
    for i, f in enumerate(lifts):
        p = f["properties"]
        lift = compact(p, LIFT_FIELDS)
        if osm := osm_ids(p):
            lift["osm"] = osm[0]
        if i in lift_lr:
            lift["lr"] = lift_lr[i]
        lift["c"] = [rounded(c) for c in simplify(f["_coords"], SIMPLIFY_M)]
        measured[id(lift)] = lift_links.line_metres(f["_coords"])
        full[id(lift)] = f["_coords"]
        tile_lifts.append(lift)
        for t in line_tiles(f["_coords"]):
            for a in f["_areas"]:
                tiles[t]["areas"][a] = None
            tiles[t]["lifts"].append((lift, f["_areas"]))
    for j, f in enumerate(runs):
        p = f["properties"]
        run = compact(p, RUN_FIELDS)
        if (convention := p.get("difficultyConvention")) and convention != "europe":
            run["conv"] = convention
        if osm := osm_ids(p):
            run["osm"] = run_osm(osm)
        if j in run_lr:
            run["lr"] = run_lr[j]
        tile_runs.append(run)
        if f["geometry"]["type"] == "LineString":
            coords = f["geometry"]["coordinates"]
            run["c"] = [rounded(c[:2]) for c in simplify(coords, SIMPLIFY_M)]
            measured[id(run)] = lift_links.line_metres(coords)
            full[id(run)] = coords
            covered = line_tiles(coords)
        else:
            run["poly"] = rings(f["_geom"])
            covered = geometry_tiles(f["_geom"])
        for t in covered:
            for a in f["_areas"]:
                tiles[t]["areas"][a] = None
            tiles[t]["runs"].append((run, f["_areas"]))

    shared_edges(tile_runs)

    # Experimental: the lifts and slopes of the resorts' details files (next to the index), for their status.
    linked = lift_links.link(Path(args.index).parent, tile_lifts, tile_runs)
    print(lift_links.summary(linked))
    item_lines = lift_links.item_lines(Path(args.index).parent, tile_lifts, tile_runs)
    map_lengths = lift_links.lengths(Path(args.index).parent, tile_lifts, tile_runs, measured, item_lines)
    print(lift_links.length_summary(map_lengths))

    def area_entry(a: str) -> dict:
        area = areas[a]
        entry = {"name": area["name"]} if area["name"] else {}
        if a in area_lr:
            key = area_lr[a]
            entry["lr"] = {"id": key, "name": by_key[key]["name"]}
        if area["osm"]:
            entry["osm"] = area["osm"][0]
        if area["wd"]:
            entry["wd"] = area["wd"]
        entry["p"] = rounded(list(area["point"].coords[0]))
        if area["geom"].geom_type != "Point":
            entry["outline"] = outline(area["geom"])
        return entry

    out = Path(args.out) / f"v{VERSION}"
    new = out.with_name(out.name + ".new")
    if new.exists():
        shutil.rmtree(new)
    digest = hashlib.sha256()
    sizes = []
    # The areas count is of every tile, OpenSkiData's as it was, for check(); the tiles written are those with a lift
    # or a downhill run: the rest (a cross-country trail far from any resort, say) were a third of the files.
    area_count = len({a for t in tiles.values() for a in t["areas"]})
    tiles = {t: tile for t, tile in tiles.items() if useful(tile)}
    for (x, y), tile in sorted(tiles.items()):
        index = {a: n for n, a in enumerate(tile["areas"])}
        body = {
            "v": VERSION,
            "areas": [area_entry(a) for a in tile["areas"]],
            "lifts": [insert_areas(lift, [index[a] for a in la]) for lift, la in tile["lifts"]],
            "runs": [insert_areas(run, [index[a] for a in ra]) for run, ra in tile["runs"]],
        }
        text = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
        path = new / str(ZOOM) / str(x) / f"{y}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        digest.update(f"{x}/{y}:".encode() + text.encode())
        sizes.append(len(text.encode()))
    collection = {"type": "FeatureCollection", "features": features}
    resorts_text = json.dumps(collection, ensure_ascii=False, separators=(",", ":"))
    digest.update(resorts_text.encode())
    new.mkdir(parents=True, exist_ok=True)
    digest.update(lift_links.write_lengths(new, map_lengths, args.data_time).encode())
    resort_elevations = lift_links.elevations(tile_lifts)
    print(f"bottom and top of {len(resort_elevations)} resorts")
    resort_profiles = lift_links.profiles(tile_lifts, tile_runs, full)
    print(lift_links.profile_summary(resort_profiles))
    for key, parts in resort_profiles.items():
        resort_elevations.setdefault(key, {}).update(parts)
    for key, items in lift_links.item_ends(item_lines, full).items():
        resort_elevations.setdefault(key, {})["items"] = items
    resort_elevations = dict(sorted(resort_elevations.items()))
    digest.update(lift_links.write_elevations(new, resort_elevations, args.data_time).encode())
    # The schema and the attribution go out with the tiles too: a change to either is a new build.
    digest.update(SCHEMA.read_bytes() + ATTRIBUTION.encode())

    counts = {
        "tiles": len(tiles),
        "lifts": len(lifts),
        "runs": len(runs),
        "areas": area_count,
        "lifts_lr": len(lift_lr),
        "runs_lr": len(run_lr),
        "resorts_lr": len(features),
    }
    meta = {
        "$schema": "tile.schema.json",
        "v": VERSION,
        "build": digest.hexdigest()[:12],
        "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "data_time": args.data_time,
        "zoom": ZOOM,
        "tiles": f"{ZOOM}/{{x}}/{{y}}.json",
        "resorts": "resorts.geojson",
        "lengths": lift_links.LENGTHS_FILE,
        "elevations": lift_links.ELEVATIONS_FILE,
        "counts": counts,
        "attribution": ATTRIBUTION,
        "license": "ODbL-1.0",
    }
    if problems := check(counts, args.previous):
        shutil.rmtree(new)
        sys.exit("Not written, the previous tiles stay: " + "; ".join(problems))
    (new / "resorts.geojson").write_text(resorts_text + "\n", encoding="utf-8")
    (new / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    shutil.copy(SCHEMA, new / "tile.schema.json")
    if out.exists():
        shutil.rmtree(out)
    new.rename(out)
    sizes.sort()
    print(json.dumps(meta["counts"]), f"build {meta['build']}")
    print(
        f"tile bytes: median {sizes[len(sizes) // 2]}, 95% {sizes[int(len(sizes) * 0.95)]}, "
        f"max {sizes[-1]}, total {sum(sizes) / 1e6:.1f} MB; resorts.geojson {len(resorts_text) / 1e6:.2f} MB"
    )
    return meta


def useful(tile: dict) -> bool:
    """A tile worth a file: with a lift, or a downhill run. Without one, it's only cross-country, ski-touring or
    sledging trails and areas' edges: the site's static files are limited (Cloudflare: 20,000)."""
    return bool(tile["lifts"]) or any("downhill" in (run.get("uses") or []) for run, _ in tile["runs"])


HARDER = ["novice", "easy", "intermediate", "advanced", "expert"]
SHARED_END_M = 30


def refs_of(run: dict) -> list[str]:
    return [r for r in (x.strip() for x in run.get("ref", "").replace(";", ",").split(",")) if r]


def shared_edges(runs: list) -> None:
    """OpenSkiData makes a stretch two pistes share a run of its own, numbered for both ("22, 19") and as
    hard as the easier, so the harder one seems to stop there. `shared` names the harder difficulty, whose
    colour the maps draw along its edges (web/assets/ski-style.json): the hardest piste with one of those
    numbers, harder than the stretch, that starts or ends within SHARED_END_M of it."""
    by_ref = defaultdict(list)
    for run in runs:
        if "c" in run and len(refs := refs_of(run)) == 1:
            by_ref[refs[0]].append(run)
    for run in runs:
        refs = refs_of(run)
        if len(refs) < 2 or "c" not in run:
            continue
        ends = (run["c"][0], run["c"][-1])
        hardest = run.get("difficulty")
        rank = HARDER.index(hardest) if hardest in HARDER else -1
        for other in (o for r in refs for o in by_ref.get(r, ())):
            theirs = HARDER.index(other["difficulty"]) if other.get("difficulty") in HARDER else -1
            if theirs <= rank:
                continue
            if any(metres(a, b) <= SHARED_END_M for a in (other["c"][0], other["c"][-1]) for b in ends):
                hardest, rank = other["difficulty"], theirs
        if hardest != run.get("difficulty"):
            run["shared"] = hardest


def insert_areas(feature: dict, indexes: list) -> dict:
    """The feature with its areas' indexes in the tile, before its geometry."""
    geometry = {k: feature[k] for k in ("c", "poly") if k in feature}
    rest = {k: v for k, v in feature.items() if k not in geometry}
    return {**rest, "areas": indexes, **geometry}


def check(counts: dict, previous: str | None) -> list[str]:
    problems = []
    if counts["lifts"] < MIN_LIFTS:
        problems.append(f"{counts['lifts']} lifts, fewer than {MIN_LIFTS}")
    if counts["runs"] < MIN_RUNS:
        problems.append(f"{counts['runs']} runs, fewer than {MIN_RUNS}")
    if counts["areas"] < MIN_AREAS:
        problems.append(f"{counts['areas']} areas, fewer than {MIN_AREAS}")
    if counts["lifts_lr"] < MIN_LIFTS_LR:
        problems.append(f"{counts['lifts_lr']} lifts given to a resort, fewer than {MIN_LIFTS_LR}")
    if counts["runs_lr"] < MIN_RUNS_LR:
        problems.append(f"{counts['runs_lr']} runs given to a resort, fewer than {MIN_RUNS_LR}")
    if previous and Path(previous).exists():
        before = json.loads(Path(previous).read_text(encoding="utf-8"))["counts"]
        for key in ("lifts", "runs", "areas", "lifts_lr", "runs_lr"):
            if before.get(key) and counts[key] < before[key] * (1 - MAX_DROP):
                problems.append(f"{key}: {counts[key]}, down from {before[key]}")
    return problems


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ski_areas")
    parser.add_argument("lifts")
    parser.add_argument("runs")
    parser.add_argument("index", help="liftradar's json/index.json")
    parser.add_argument("out", help="output directory, e.g. ski")
    parser.add_argument("--previous", help="the last build's meta.json, to compare the counts with")
    parser.add_argument("--data-time", help="when OpenSkiData built the files (their Last-Modified), ISO 8601")
    build(parser.parse_args())


if __name__ == "__main__":
    main()

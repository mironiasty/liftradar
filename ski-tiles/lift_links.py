"""Link the ski tiles' lifts and runs to the lifts and slopes of the experimental details files, so the map can
draw them by status. Each linked lift or run gets `item`, "<country>/<id>/<item id>": the resort whose
json/<country>/<id>.details.json lists it, and its id there.

There's no shared id: the details come from the resorts' Intermaps slope maps and from the sources that list lifts
and slopes one by one (infosnow, Lumiplan, ...; their ids are made from the name when the source has none), most of
which have no coordinates. An item is matched to the OpenStreetMap lines in and around its resort (within NEARBY_KM of
the resort's own lifts) by its number (`ref`, or the code its name starts with), its name with lift-type words left out, its lift type or
slope difficulty and, for lifts, the length and the altitudes of its stations, and where they are when the details
give them (`stations`: Dolomiti Superski and South Tyrol's LTS): a line ending within STATION_M of both is the lift
unless its section numeral differs, one further than FAR_M from both is never it. The best pairs go first, each
lift and slope once; a slope takes every OSM segment with its name and number. A resort's own lines go to its own
list first; a neighbour's list (whose map may show them too) only gets those still unlinked afterwards, and only
with a known status. Greek and Bulgarian names are compared in Latin letters (`romanize`), each of a line's names by
itself, and the very same name is enough there whatever the type or difficulty. About 82% of the lifts and 72% of the
slopes match, nearly all correctly (docs/plans/2026-11-13-lift-details.md in liftradar-fetcher).

`lengths` then measures the linked lifts and slopes on the map, for lengths.json, which liftradar-fetcher reads as the
details' `map_length_m` (DEVELOPMENT.md "Ski tiles"); a slope's segments it measures get its `item` too.

ski_tiles.py calls `link` and `lengths` while it builds the tiles. To link tiles that are already built (e.g. to try it out):

    python3 ski-tiles/lift_links.py ../liftradar-data/json ski

Its lengths are measured on the tiles' simplified lines, so they come out a little shorter than the build's, which
measures the full ones: for trying the matching out, not for lengths.json on the site.
"""

import argparse
import hashlib
import itertools
import json
import math
import re
import sys
import unicodedata
from collections import defaultdict
from difflib import SequenceMatcher
from pathlib import Path

NEARBY_KM = 4

# --- names ---------------------------------------------------------------------------------------------------

FOLD = str.maketrans({"ß": "ss", "ä": "a", "ö": "o", "ü": "u", "'": "", "’": "", '"': " "})
# Lift-type and slope words, and the maps' abbreviations (10EUB, 6er-SB, KSB, ...), in the Alps' languages.
GENERIC = re.compile(
    r"\b(\d+\s*(er|ser|p|pl)?[-\s]?)?(e?ub|g?eub|kseb|ksb|ksl|ksk|sb|sk|ssb|sl|dsl|ds|gub|gb|pb|lsb|gsb|kb|ts|tsd|"
    r"cb|ss|sesselbahn|sessellift|sessel|gondelbahn|gondel|kabinenbahn|seilbahn|luftseilbahn|pendelbahn|"
    r"standseilbahn|schlepplift|schlepper|tellerlift|zauberteppich|forderband|forderbander|teppich|kombibahn|"
    r"seggiovia|cabinovia|funivia|sciovia|skilift|tapis|telesiege|telecabine|teleski|chairlift|chair|gondola|"
    r"lift|t-bar|express|bahn|tilekampina|anavatiras|sektion|section|tronco|nur fur skischulbetrieb|piste|abfahrt|pista|talabfahrt|"
    r"skiroute|ski route|route|nr|no|verbindung|verbindungspiste|skiweg|schiweg|umfahrung|ubungshang|"
    r"ubungsgelande|ubungslift|uebungslift|variante|pisten|skipiste|mountain|valley|station|berg|tal|mitte)\b"
)
# Piste colours, as some maps name a slope only by its number and colour.
COLOURS = {
    "rot", "rote", "blau", "blaue", "schwarz", "schwarze", "grun", "red", "blue", "black", "green",
    "rossa", "blu", "nera", "verde", "rouge", "bleue", "noire", "verte",
}  # fmt: skip
ROMAN = re.compile(r"\b(i{1,3}|iv|v|vi{0,3}|[1-9])\b$")
CODE = re.compile(r"^\s*([A-Za-z]{0,2}\d{1,3}[a-z]?|[IVX]{1,4}|[A-Z])[.)]?(\s+(?=\S)|$)")
NUMBER = re.compile(r"\b(?:nr\.?|no\.?|piste|pista|skiroute)\s*(\d{1,3}[a-z]?)\b", re.IGNORECASE)
TYPE_CODE = re.compile(r"^\d+[A-Z]{2,}\b")  # 10EUB, 6SK: a lift type, not a number
# Kinds of slope that mustn't match each other: a ski way isn't a practice area.
CATEGORIES = [
    ("way", ("skiweg", "schiweg", "verbindung", "umfahrung", "ziehweg", "zubringer")),
    ("practice", ("ubungs", "kinderland", "kinder", "baby", "anfanger", "zauberteppich", "forderband")),
    ("route", ("skiroute", "freeride", "route")),
    ("valley", ("talabfahrt",)),
]


# Greek and Cyrillic (Bulgarian) letters in Latin ones: not a proper romanization, only the same on both sides, and
# close to the Latin names OpenStreetMap often adds ("Στύγα, Styga").
NON_LATIN = re.compile(r"[\u0370-\u03ff\u1f00-\u1fff\u0400-\u04ff]")
ROMANIZED = str.maketrans(
    {"α": "a", "β": "v", "γ": "g", "δ": "d", "ε": "e", "ζ": "z", "η": "i", "θ": "th", "ι": "i", "κ": "k", "λ": "l",
     "μ": "m", "ν": "n", "ξ": "x", "ο": "o", "π": "p", "ρ": "r", "σ": "s", "ς": "s", "τ": "t", "υ": "y", "φ": "f",
     "χ": "ch", "ψ": "ps", "ω": "o", "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ж": "zh", "з": "z",
     "и": "i", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
     "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sht", "ъ": "a", "ь": "y", "ю": "yu", "я": "ya"}
)  # fmt: skip


def romanize(s: str) -> str:
    """The name with its Greek and Cyrillic letters in Latin ones, lowercase and without accents; as it is when it has
    none."""
    if not NON_LATIN.search(s):
        return s
    plain = "".join(c for c in unicodedata.normalize("NFKD", s.lower()) if not unicodedata.combining(c))
    return plain.replace("път", "road").replace("ου", "ou").translate(ROMANIZED)  # "Ски път 1": OSM's "Ski Road 1"


def fold(s: str | None) -> str:
    s = romanize(s or "").lower().translate(FOLD)
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()


def code_of(name: str | None) -> str | None:
    """The number a name starts with ("A1 Silvrettabahn", "32. Millennium-Express", "Piste Nr. 19", "Πίστα 7")."""
    name = romanize(name or "")
    if TYPE_CODE.match(name or ""):
        return None
    m = CODE.match(name or "") or NUMBER.search(name or "")
    return m.group(1).lower() if m else None


def core(name: str | None) -> tuple[str, str | None]:
    """The distinctive words of a name, and its section numeral (I, II, 2) if it ends with one."""
    s = name or ""
    if not TYPE_CODE.match(s):
        s = CODE.sub("", s)
    s = re.sub(r"\(.*?\)", " ", fold(s))
    s = GENERIC.sub(" ", re.sub(r"[^a-z0-9 ]", " ", s))
    s = re.sub(r"(bahn|lift|sesselbahn|express|abfahrt)\b", " ", s)  # compounds: "kuhalmlift"
    words = s.split()
    numeral = words[-1] if words and ROMAN.match(words[-1]) else None
    return " ".join(w for w in words if w != numeral and len(w) > 1), numeral


def same_numeral(a: str | None, b: str | None) -> bool:
    arabic = {"1": "i", "2": "ii", "3": "iii", "4": "iv"}
    return not (a and b) or arabic.get(a, a) == arabic.get(b, b)


def bare_name(name: str | None) -> str:
    """A name made only of generic words, as it's written ("12er-Bahn", "12-er Bahn": "12erbahn"), when it has a
    number: the number tells two such lifts apart. Empty for any other name."""
    s = re.sub(r"[^a-z0-9]", "", fold(name))
    return s if not core(name)[0] and re.search(r"\d", s) and re.search(r"[a-z]{4}", s) else ""


def names_of(name: str | None) -> list[str | None]:
    """A line's names: OpenSkiData joins them with commas, and a Greek or Bulgarian one often has its Latin spelling
    too ("Αίολος, Aeolus"), so each is compared by itself."""
    if name and NON_LATIN.search(name):
        return [part for part in name.split(",") if part.strip()]
    return [name]


def name_similarity(a: str | None, b: str | None) -> float:
    """How alike an item's name (`a`) and a line's (`b`, its best one) are, 0 to 1."""
    parts = names_of(b)
    if a and NON_LATIN.search(a):  # "Маркуджик 2-А" isn't "2Б", nor "Паница B" "Panica D"
        mine = variant(a)
        parts = [p for p in parts if not other_variant(mine, p)]
    return max((one_name_similarity(a, part) for part in parts), default=0.0)


def other_variant(mine: str | None, name: str | None) -> bool:
    """Whether a line's name is another variant than the item's (`mine`): another letter, or a lettered number ("Ski
    Road 1a") where the item has none."""
    theirs = variant(name)
    return bool(theirs and theirs != mine and (mine or re.search(r"\d[a-d]$", fold(name).strip())))


def variant(name: str | None) -> str | None:
    """The letter that tells apart lifts or slopes of one name, at its end ("2-A", "2Б", "Panica B")."""
    m = re.search(r"(?:\d[\s-]*|\s)([a-d])$", fold(name).strip())
    return m.group(1) if m else None


def one_name_similarity(a: str | None, b: str | None) -> float:
    (ca, na), (cb, nb) = core(a), core(b)
    if not ca and not cb and bare_name(a) and bare_name(a) == bare_name(b):
        return 1.0  # Serfaus-Fiss-Ladis's "12er-Bahn" and OpenStreetMap's "12-er Bahn" (7.12.2026)
    if not ca or not cb or not same_numeral(na, nb):
        return 0.0
    da, db = set(re.findall(r"\d+[a-z]?", ca)), set(re.findall(r"\d+[a-z]?", cb))
    if da and db and not da & db:
        return 0.0
    ca, cb = re.sub(r"\d+[a-z]?", " ", ca).strip(), re.sub(r"\d+[a-z]?", " ", cb).strip()
    if not ca or not cb:
        return 0.0
    sa, sb = ca.replace(" ", ""), cb.replace(" ", "")
    r = SequenceMatcher(None, sa, sb).ratio()
    short, long_ = sorted((sa, sb), key=len)
    ta, tb = set(ca.split()), set(cb.split())
    small, big = sorted((ta, tb), key=len)
    # One name a large part of the other ("madritschen" in "madritschenbahn"), or all its words in it.
    if len(short) >= 4 and short in long_ and (len(short) >= 0.6 * len(long_) or small <= big):
        r = max(r, 0.9)
    if small and small <= big and sum(map(len, small)) >= 4:
        r = max(r, 0.8 + 0.15 * len(small) / len(big))
    return r


def categories(name: str | None) -> set[str]:
    s = fold(name)
    return {c for c, words in CATEGORIES if any(w in s for w in words)}


def leading_number(name: str | None) -> str | None:
    code = code_of(name)
    return code if code and code[0].isdigit() else None


# --- types ---------------------------------------------------------------------------------------------------

# The details' lift types (liftradar-fetcher's LiftType) against OpenSkiData's.
LIFT_TYPES = {
    "chairlift": {"chair_lift", "mixed_lift"},
    "gondola": {"gondola", "mixed_lift", "cable_car"},
    "cable_car": {"cable_car", "gondola"},
    "funicular": {"funicular", "railway"},
    "drag_lift": {"t-bar", "j-bar", "platter", "drag_lift", "rope_tow"},
    "carpet": {"magic_carpet", "rope_tow"},
    "metro": {"railway", "funicular"},  # the U-Bahn Serfaus, an underground railway
}
DIFFICULTIES = {
    "easy": {"novice", "easy"},
    "intermediate": {"intermediate", "easy", "advanced"},
    "difficult": {"advanced", "expert", "intermediate"},
    "ski_route": {"freeride", "expert", "advanced", "extreme"},
}

# --- geometry ------------------------------------------------------------------------------------------------


def metres(a: list, b: list) -> float:
    k = math.cos(math.radians(a[1]))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111_320


STATION_M = 100  # both ends of an OSM lift within this of the item's stations: the same lift
FAR_M = 1000  # an OSM lift whose nearer end is further than this from both stations: another lift


def station_distances(item: dict, c: list) -> tuple[float, float] | None:
    """How far an OSM lift line is from the item's stations (where the details give them): its farther end from the
    station it's nearer to, either way round, and its nearer end from either station."""
    stations = item.get("stations")
    if not stations or not c:
        return None
    bottom, top = ([stations[k]["lon"], stations[k]["lat"]] for k in ("bottom", "top"))
    a, b = c[0], c[-1]
    both = min(max(metres(bottom, a), metres(top, b)), max(metres(bottom, b), metres(top, a)))
    return both, min(metres(p, q) for p in (bottom, top) for q in (a, b))


def lift_geometry(c: list) -> tuple[float, float | None, float | None]:
    """A lift's length along the slope, and its lowest and highest elevation (None without elevations)."""
    flat = sum(metres(a, b) for a, b in itertools.pairwise(c))
    heights = [p[2] for p in c if len(p) > 2]
    if not heights:
        return flat, None, None
    return math.hypot(flat, max(heights) - min(heights)), min(heights), max(heights)


# --- scoring -------------------------------------------------------------------------------------------------


def refs_of(item: dict) -> set[str]:
    return {r for r in (romanize(item.get("ref") or "").lower(), code_of(item["name"])) if r}


def osm_refs(feature: dict) -> set[str]:
    refs = {romanize(r.strip()).lower() for r in re.split(r"[,;]", feature.get("ref") or "") if r.strip()}
    name = feature.get("name") or ""
    if NON_LATIN.search(name):  # a lift named only by its code ("Π1, P1")
        refs |= {p for part in name.split(",") if re.fullmatch(r"[a-z]\d{1,2}", p := fold(part).strip())}
    if feature.get("name") and re.fullmatch(r"\s*\d{1,3}[a-z]?\s*", feature["name"]):
        refs.add(feature["name"].strip().lower())  # a slope named only by its number
    return refs


def score(item: dict, feature: dict, kind: str) -> float | None:
    """How well a details item fits an OSM lift or run (higher is better), or None when it doesn't."""
    refs, theirs = refs_of(item), osm_refs(feature)
    ref = bool(refs & theirs)
    # A ski road has its own numbers (Bansko's "Ski Road 1" isn't its slope 1).
    greek_or_cyrillic = bool(NON_LATIN.search(item["name"]))
    if kind == "slopes" and greek_or_cyrillic:
        road = "ski road" in fold(item["name"])
        if road != ("ski road" in fold(feature.get("name"))):
            return None
    if kind == "slopes" and refs and theirs and not ref and any(r[0].isdigit() for r in refs | theirs):
        return None  # both numbered, differently
    names = name_similarity(item["name"], feature.get("name"))
    if kind == "slopes":
        a, b = categories(item["name"]), categories(feature.get("name"))
        if a and b and not a & b:
            names = min(names, 0.4)
    na, nb = leading_number(item["name"]), leading_number(feature.get("name"))
    if na and nb and na != nb and not theirs:
        # A number its name starts with, unless OSM gives the line its own: that one is checked above ("6 KSB
        # Holzalm Berg zu Tal", Hochfügen's slopes 2 and 3, start with the chairlift's seats).
        return None
    mine = core(item["name"])[0]
    if ref and core(feature.get("name"))[0] and mine and mine not in COLOURS and names < 0.3:
        # Same number, unrelated names: often a neighbour's slope with the same numbering. A name that is only the
        # slope's colour ("35 - Rot", Pitztal: "Family Cross" in OSM) names nothing to compare.
        ref = False
    s = names + (0.6 if ref else 0)

    if kind == "lifts":
        # The stations (Dolomiti Superski, LTS): a line far from them is another lift whatever its name; one ending at
        # both is the lift unless its section differs (twin lifts side by side: the name decides between them).
        at_stations = False
        if distances := station_distances(item, feature.get("c") or []):
            both, nearer = distances
            if nearer > FAR_M:
                return None
            if both <= STATION_M and same_numeral(core(item["name"])[1], core(feature.get("name"))[1]):
                at_stations = True
                s += 0.8 - both / 250
        allowed = LIFT_TYPES.get(item.get("type"))
        if allowed and feature.get("type"):
            s += 0.1 if feature["type"] in allowed else -0.4
        geometry_ok = None
        if item.get("length_m") and feature.get("c"):
            length, low, high = lift_geometry(feature["c"])
            ratio = length / item["length_m"]
            geometry_ok = 0.8 < ratio < 1.25
            if low is not None and item.get("bottom_m") and item.get("top_m"):
                geometry_ok = geometry_ok and abs(low - item["bottom_m"]) < 80 and abs(high - item["top_m"]) < 80
            s += 0.3 if geometry_ok else (-0.3 if not 0.5 < ratio < 2 else 0)
        ok = at_stations or (names >= 0.6 and s >= 0.8) or (ref and s >= 0.7) or (geometry_ok and names >= 0.45)
    else:
        allowed = DIFFICULTIES.get(item.get("difficulty"))
        if allowed and feature.get("difficulty"):
            s += 0.1 if feature["difficulty"] in allowed else -0.3
        ok = (names >= 0.65 and s >= 0.8) or (ref and s >= 0.65)
    # The very same Greek or Bulgarian name is enough: the type or difficulty often differs from OSM's there.
    ok = ok or (greek_or_cyrillic and names >= 0.95)
    return s if ok else None


# --- linking -------------------------------------------------------------------------------------------------


def start(feature: dict) -> list | None:
    if feature.get("c"):
        return feature["c"][0]
    return feature["poly"][0][0] if feature.get("poly") else None


def nearby(features: list[dict], key: str, listed: set[str], neighbours: bool) -> list[dict]:
    """The lifts or runs within NEARBY_KM of the resort's own (a map may cover more). First (`neighbours` false)
    the resort's own and those of resorts without a details file of their own (`listed`); then the still unlinked
    ones of the listed resorts around it. A resort's own list goes first, as a neighbour's map often shows its
    lifts without a status (SkiWelt's map has KitzSki's, all "unknown"), but a lift OSM gives to one resort may be
    in the other's list only (Seiser Alm's Mont Sëuc gondola, in Val Gardena's)."""
    own = [start(f) for f in features if f.get("lr") == key]
    own = [p for p in own if p]
    if not own:
        return []
    pad_lat = NEARBY_KM / 111.32
    pad_lon = pad_lat / math.cos(math.radians(own[0][1]))
    west, east = min(p[0] for p in own) - pad_lon, max(p[0] for p in own) + pad_lon
    south, north = min(p[1] for p in own) - pad_lat, max(p[1] for p in own) + pad_lat

    def wanted(f: dict) -> bool:
        if neighbours:
            return f.get("lr") != key and f.get("lr") in listed and not f.get("item")
        return f.get("lr") == key or f.get("lr") not in listed

    return [f for f in features if (p := start(f)) and west < p[0] < east and south < p[1] < north and wanted(f)]


APART_M = 1000  # segments with one name and number further apart than this: two slopes


def points_of(f: dict) -> list[list]:
    return f.get("c") or [p for ring in f.get("poly") or [] for p in ring]


def clusters(group: list[dict]) -> list[list[dict]]:
    """A slope's segments (one name and number) split where they are more than APART_M apart: villages that number
    their slopes each from 1 (Hochzillertal and Hochfügen, whose 13s OSM gives the same number and no name)."""
    if len(group) < 2:
        return [group]
    boxes = []
    for f in group:
        ps = points_of(f)
        boxes.append((min(p[0] for p in ps), min(p[1] for p in ps), max(p[0] for p in ps), max(p[1] for p in ps)))
    pad = APART_M / 111_320

    def near(i: int, j: int) -> bool:
        a, b = boxes[i], boxes[j]
        k = 1 / math.cos(math.radians(a[1]))
        if a[0] - pad * k > b[2] or b[0] - pad * k > a[2] or a[1] - pad > b[3] or b[1] - pad > a[3]:
            return False
        pj = points_of(group[j])
        return any(metres(p, q) < APART_M for p in points_of(group[i]) for q in pj)

    parent = list(range(len(group)))

    def root(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, j in itertools.combinations(range(len(group)), 2):
        if root(i) != root(j) and near(i, j):
            parent[root(i)] = root(j)
    found: dict[int, list[dict]] = defaultdict(list)
    for i, f in enumerate(group):
        found[root(i)].append(f)
    return list(found.values())


ALONG_M = 800  # a slope named after one of its resort's lifts has a segment this close to that lift


def lift_places(files: list[dict], lifts: list[dict]) -> dict[str, list[tuple[set[str], list[list]]]]:
    """After the lifts are linked: each resort's linked lifts, as the words of their names (the details' and OSM's)
    and their lines."""
    names = {f"{d['country']}/{d['id']}/{lift['id']}": lift["name"] for d in files for lift in d["lifts"]}
    found: dict[str, dict] = defaultdict(lambda: {"words": set(), "lines": []})
    for f in lifts:
        if (item := f.get("item")) and item in names:
            place = found[item]
            for name in (names[item], f.get("name")):
                if words := set(core(name)[0].split()):
                    place["words"].add(frozenset(words))
            place["lines"].append(f["c"])
    places: dict[str, list] = defaultdict(list)
    for item, place in found.items():
        places[item.rsplit("/", 1)[0]].append((place["words"], place["lines"]))
    return places


def to_segment(p: list, a: list, b: list) -> float:
    """Metres from p to the line from a to b."""
    k = math.cos(math.radians(p[1]))
    ax, ay, bx, by = (a[0] - p[0]) * k, a[1] - p[1], (b[0] - p[0]) * k, b[1] - p[1]
    dx, dy = bx - ax, by - ay
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
    return math.hypot(ax + t * dx, ay + t * dy) * 111_320


def along_lift(places: list[tuple[set, list]], slopes: list[dict]):
    """`fits` for a resort's slopes: one whose number another of them has too, and whose name has all the words of
    one of its lifts' names ("13 8er Jet Berg zu Tal", "13 Wedelexpress - Normal"), takes only lines that come within
    ALONG_M of that lift. A resort whose villages each number their slopes from 1 (Hochzillertal and Hochfügen) has
    several slopes with one number: the lift they are named after tells them apart. (A slope named from one place to
    another, "Vorab - Sogn Martin", may run far from the lifts there: those with a number of their own are left
    alone.)"""
    numbers: dict[str, int] = defaultdict(int)
    for slope in slopes:
        for r in refs_of(slope):
            numbers[r] += 1

    def lifts_named(item: dict) -> list[list]:
        if not any(numbers[r] > 1 for r in refs_of(item)):
            return []
        words = set(core(item["name"])[0].split())
        return [
            line for names, lines in places if any(len("".join(n)) >= 4 and n <= words for n in names) for line in lines
        ]

    cache: dict[int, list] = {}

    def fits(item: dict, candidate: list[dict]) -> bool:
        if id(item) not in cache:
            cache[id(item)] = lifts_named(item)
        lines = cache[id(item)]
        if not lines:
            return True
        points = [p for f in candidate for p in points_of(f)]
        return any(to_segment(p, a, b) < ALONG_M for line in lines for a, b in itertools.pairwise(line) for p in points)

    return fits


def group_metres(group: list[dict]) -> float:
    return sum(line_metres(f["c"]) for f in group if f.get("c"))


def length_fit(item: dict, group: list[dict]) -> float:
    """For ties between slopes (two slopes whose names differ only by words `core` leaves out, "Stollenhang" and
    "Umfahrung Stollenhang"): the group nearer the slope's length, or the longer one when it has none."""
    metres_ = group_metres(group)
    if item.get("length_m") and metres_:
        return -abs(math.log(metres_ / item["length_m"]))
    return -100 + metres_ / 1e6


def main_piece(group: list[dict]) -> dict:
    """The OSM segments of a slope with one name and number, for `score`: the first, with the difficulty most of
    their length has (Königsleiten's "52" begins with a red piece and is blue for 3 km)."""
    by_difficulty: dict = defaultdict(float)
    for f in group:
        by_difficulty[f.get("difficulty")] += line_metres(f["c"]) if f.get("c") else 0
    difficulty = max(by_difficulty, key=lambda d: by_difficulty[d])
    return group[0] if difficulty == group[0].get("difficulty") else {**group[0], "difficulty": difficulty}


def best_pairs(
    items: list[dict], candidates: list, kind: str, key: str, first, size=lambda item, c: 0, fits=lambda item, c: True
) -> dict[int, int]:
    """Item index -> candidate index, best scores first, each once, of those `fits` allows; the resort's own lines win
    ties, then the pair `size` ranks higher."""
    scored = []
    for a, item in enumerate(items):
        for b, candidate in enumerate(candidates):
            f = first(candidate)
            s = score(item, f, kind)
            if s is not None and fits(item, candidate):
                scored.append((s + (0.05 if f.get("lr") == key else 0), size(item, candidate), a, b))
    pairs, used = {}, set()
    for *_, a, b in sorted(scored, reverse=True):
        if a not in pairs and b not in used:
            pairs[a] = b
            used.add(b)
    return pairs


def link_items(
    items: list[dict],
    features: list[dict],
    kind: str,
    key: str,
    listed: set[str],
    neighbours: bool,
    done: set[int],
    fits=lambda item, candidate: True,
) -> None:
    """Link the resort's lifts or slopes (`items`) not linked yet (`done`, their indexes, updated) to the lines
    nearby, those `fits` allows. A neighbour's line only takes an item with a known status."""
    todo = [a for a, item in enumerate(items) if a not in done and not (neighbours and item["status"] == "unknown")]
    groups = defaultdict(list)
    for f in nearby(features, key, listed, neighbours):
        if kind == "lifts":
            # One OSM lift each, by its OSM id (the same lift is in several tiles).
            groups[f.get("osm") or id(f)].append(f)
        elif f.get("name") or f.get("ref"):
            # Every OSM segment with the slope's name and number.
            groups[(f.get("name"), f.get("ref"), f.get("lr"))].append(f)
    candidates = list(groups.values()) if kind == "lifts" else [c for g in groups.values() for c in clusters(g)]
    if kind == "lifts":
        pairs = best_pairs([items[a] for a in todo], candidates, kind, key, lambda c: c[0])
    else:
        pairs = best_pairs([items[a] for a in todo], candidates, kind, key, main_piece, length_fit, fits)
    for i, b in pairs.items():
        done.add(todo[i])
        for f in candidates[b]:
            f["item"] = f"{key}/{items[todo[i]]['id']}"
    if kind == "lifts":
        # A lift OSM has in sections ("Fimbabahn I", "II") with one number: the other sections too.
        linked = {(c[0].get("ref"), c[0].get("lr")): c[0]["item"] for c in candidates if c[0].get("item")}
        for c in candidates:
            if not c[0].get("item") and c[0].get("ref") and (item := linked.get((c[0]["ref"], c[0].get("lr")))):
                for f in c:
                    f["item"] = item


def load_details(details_dir: Path) -> list[dict]:
    """The details files that list lifts and slopes: the others only have the resort's bottom and top."""
    files = (json.loads(p.read_text(encoding="utf-8")) for p in sorted(Path(details_dir).glob("*/*.details.json")))
    return [d for d in files if d.get("lifts") is not None and d.get("slopes") is not None]


def link(details_dir: Path, lifts: list[dict], runs: list[dict]) -> dict:
    """Set `item` on the lifts and runs (tile dicts; the same lift may be several dicts, one per tile) that match
    an item of a details file. Returns the counts, per resort and in all."""
    lifts = [f for f in lifts if f.get("status", "operating") == "operating" and f.get("c")]
    runs = [f for f in runs if "downhill" in (f.get("uses") or [])]
    files = load_details(details_dir)
    listed = {f"{details['country']}/{details['id']}" for details in files}
    done = {key: (set(), set()) for key in listed}  # the indexes of the linked lifts and slopes
    for neighbours in (False, True):
        for details in files:
            key = f"{details['country']}/{details['id']}"
            link_items(details["lifts"], lifts, "lifts", key, listed, neighbours, done[key][0])
        places = lift_places(files, lifts)
        for details in files:
            key = f"{details['country']}/{details['id']}"
            fits = along_lift(places.get(key, []), details["slopes"])
            link_items(details["slopes"], runs, "slopes", key, listed, neighbours, done[key][1], fits)

    counts = {"lifts": [0, 0], "slopes": [0, 0], "resorts": {}}
    for details in files:
        key = f"{details['country']}/{details['id']}"
        lm, sm = (len(d) for d in done[key])
        counts["lifts"][0] += lm
        counts["lifts"][1] += len(details["lifts"])
        counts["slopes"][0] += sm
        counts["slopes"][1] += len(details["slopes"])
        counts["resorts"][key] = (lm, len(details["lifts"]), sm, len(details["slopes"]))
    return counts


# --- lengths -------------------------------------------------------------------------------------------------

TOUCH_M = 25  # a piste's segments meet within this


def line_metres(c: list) -> float:
    """A line's length, along the slope when it has elevations."""
    total = 0.0
    for a, b in itertools.pairwise(c):
        flat = metres(a, b)
        total += math.hypot(flat, b[2] - a[2]) if len(a) > 2 < len(b) and None not in (a[2], b[2]) else flat
    return total


def from_relation(feature: dict) -> bool:
    """A run OpenSkiData made from a route relation alone: its members are runs of their own too. (A piste way in a
    route has the way's id: ski_tiles.py's `run_osm`.)"""
    return (feature.get("osm") or "").startswith("relation/")


SLOPE_NUMBER = re.compile(r"[a-z]{0,2}\d{1,3}[a-z]?")
ROUTE_NUMBERS = 3  # a name or ref on pieces of this many numbered slopes is a route's, not a slope's


def piece_refs(feature: dict) -> set[str]:
    return osm_refs(feature) | {r.strip().lower() for r in (feature.get("ref") or "").split("/") if r.strip()}


def piece_names(feature: dict) -> set[str]:
    """The names a segment of several pistes carries ("Hochalm, Panorama"), without bare numbers."""
    parts = re.split(r"[,;/]", feature.get("name") or "")
    return {fold(p).strip() for p in parts if p.strip() and not re.fullmatch(r"\s*\d{1,3}[a-z]?\s*", p)}


def route_labels(lines: list[dict]) -> set[tuple[str | None, str]]:
    """The names and refs of ski routes, by resort: (lr, name or ref). OpenSkiData gives a piste in a route relation
    the route's name and ref next to its own ("The Challenge, Tirol-Runde, Bärnkogelabfahrt", "The Challenge,
    Tirol-Runde, 146": Saalbach's circuits), so they are on pieces of many slopes, which they mustn't join."""
    numbers: dict[tuple[str | None, str], set[str]] = defaultdict(set)
    for f in lines:
        refs = piece_refs(f)
        mine = {r for r in refs if SLOPE_NUMBER.fullmatch(r)}
        for label in (refs - mine) | piece_names(f):
            numbers[(f.get("lr"), label)] |= mine
    return {label for label, found in numbers.items() if len(found) >= ROUTE_NUMBERS}


GAP_M = 400  # pieces of a slope with its number this far apart: one slope, when no other slope has that number


def grow(
    item: dict,
    key: str,
    seeds: list[int],
    lines: list[dict],
    touching,
    routes=frozenset(),
    numbered=None,
) -> list[int]:
    """A slope's segments: those it's linked to, and the ones joined to them that carry its number, or one of the
    seeds' names, in the same resort. OpenSkiData cuts a piste into pieces named differently (its name, only its
    number, none, several pistes' names), and `link` takes only the pieces with one name and number. The names and
    refs of ski routes (`routes`, from `route_labels`) join nothing. A segment `link` gave another slope joins only
    when it carries several numbers, this one's among them (a piece two pistes share): two slopes with one number
    (Hochzillertal's "12 Topjet - Normal" and "- Schwarz", Hochfügen's own 1 to 14 next to Hochzillertal's) keep
    their own. `numbered` (a function of a number) gives the segments of the resort's own slope with that number when
    no other has it: they join across gaps up to GAP_M, where OpenSkiData's pieces don't meet (Gerlos' 31: a piste
    area between its lines)."""
    resorts = {lines[i].get("lr") for i in seeds}

    def own(f: dict, labels: set[str]) -> set[str]:
        return {label for label in labels if (f.get("lr"), label) not in routes}

    refs = refs_of(item) | {r for i in seeds for r in own(lines[i], piece_refs(lines[i]))}
    names = {n for i in seeds for n in own(lines[i], piece_names(lines[i]))}

    def fits(f: dict) -> bool:
        if from_relation(f) or f.get("lr") not in resorts:
            return False
        theirs = own(f, piece_refs(f))
        if f.get("item") and f["item"] != key and (len(theirs) < 2 or not refs & theirs):
            return False  # another slope's, not shared with this one
        if refs and theirs:
            return bool(refs & theirs)
        return bool(names & own(f, piece_names(f)))

    have, todo = set(seeds), list(seeds)
    apart = {j for r in refs_of(item) for j in (numbered(r) if numbered else ())}
    while todo:
        while todo:
            for j in touching(todo.pop()):
                if j not in have and fits(lines[j]):
                    have.add(j)
                    todo.append(j)
        for j in sorted(apart - have):
            if fits(lines[j]) and any(
                metres(p, q) < GAP_M for i in have if lines[i].get("c") for p in lines[i]["c"] for q in lines[j]["c"]
            ):
                have.add(j)
                todo.append(j)
    ways = [i for i in have if not from_relation(lines[i])]
    return ways or sorted(have)


def item_lines(details_dir: Path, lifts: list[dict], runs: list[dict]) -> dict[str, dict[str, list[dict]]]:
    """After `link`: the lines of each linked lift and slope, {"lifts": {item: [lines]}, "slopes": {...}}. A lift is
    its OSM lines (its sections, each once); a slope its segments (`grow`), drawn as lines (a piste drawn only as an
    area has none), which get its `item` too where they have none."""
    items = {
        f"{d['country']}/{d['id']}/{slope['id']}": slope for d in load_details(details_dir) for slope in d["slopes"]
    }
    found: dict[str, dict[str, list[dict]]] = {"lifts": defaultdict(list), "slopes": {}}
    seen = set()
    for f in lifts:
        if f.get("item") and f.get("c") and (f.get("osm") or id(f)) not in seen:
            seen.add(f.get("osm") or id(f))
            found["lifts"][f["item"]].append(f)

    lines = [f for f in runs if f.get("c") and "downhill" in (f.get("uses") or [])]
    cell = lambda p: (round(p[0] * 400), round(p[1] * 600))  # cells of about 150-200 m
    ends = defaultdict(list)
    for i, f in enumerate(lines):
        for p in (f["c"][0], f["c"][-1]):
            ends[cell(p)].append(i)
    near: dict[int, set[int]] = {}

    def touching(i: int) -> set[int]:
        """The segments with an end within TOUCH_M of a point of this one."""
        if i not in near:
            found = set()
            for p in lines[i]["c"]:
                x, y = cell(p)
                for j in {j for dx in (-1, 0, 1) for dy in (-1, 0, 1) for j in ends.get((x + dx, y + dy), ())}:
                    if (
                        j != i
                        and j not in found
                        and min(metres(p, lines[j]["c"][0]), metres(p, lines[j]["c"][-1])) < TOUCH_M
                    ):
                        found.add(j)
            near[i] = found
        return near[i]

    seeds = defaultdict(list)
    for i, f in enumerate(lines):
        if f.get("item"):
            seeds[f["item"]].append(i)
    routes = route_labels(lines)
    # The numbers only one slope of a resort has, and the segments with each.
    slopes_with: dict[tuple[str, str], int] = defaultdict(int)
    for item, slope in items.items():
        for r in refs_of(slope):
            slopes_with[(item.rsplit("/", 1)[0], r)] += 1
    with_number: dict[tuple[str | None, str], list[int]] = defaultdict(list)
    for i, f in enumerate(lines):
        for r in piece_refs(f):
            if (f.get("lr"), r) not in routes:
                with_number[(f.get("lr"), r)].append(i)
    for item, mine in seeds.items():
        details = items.get(item)
        resort = item.rsplit("/", 1)[0]

        def numbered(r: str, resort: str = resort) -> list[int]:
            return with_number.get((resort, r), []) if slopes_with[(resort, r)] == 1 else []

        segments = grow(details, item, mine, lines, touching, routes, numbered) if details else mine
        found["slopes"][item] = [lines[i] for i in segments]
    # The map draws a slope's status on every segment it's measured on, not only those `link` took (a segment two
    # slopes share keeps the one it has, or the first's).
    for item, fs in found["slopes"].items():
        for f in fs:
            f.setdefault("item", item)
    return found


def by_resort(values: dict[str, dict], keep) -> dict:
    """{kind: {"<country>/<id>/<item id>": value}} as {"<country>/<id>": {kind: {item id: kept value}}}, without
    the values `keep` gives None for."""
    out: dict = defaultdict(lambda: {"lifts": {}, "slopes": {}})
    for kind, found in values.items():
        for item, value in found.items():
            if (kept := keep(value)) is not None:
                resort, item_id = item.rsplit("/", 1)
                out[resort][kind][item_id] = kept
    return {k: out[k] for k in sorted(out)}


def lengths(
    details_dir: Path,
    lifts: list[dict],
    runs: list[dict],
    measured: dict[int, float] | None = None,
    lines: dict | None = None,
) -> dict:
    """After `link`: the length of each linked lift and slope on the map, in metres (rounded to 10), as
    {"<country>/<id>": {"lifts": {item id: m}, "slopes": {...}}}: the sum of its lines (`item_lines`, or `lines`
    when given), along the slope. `measured`: id() of a line -> its length from the full geometry, before
    simplifying."""
    measured = measured or {}
    lines = lines if lines is not None else item_lines(details_dir, lifts, runs)
    total = {
        kind: {item: sum(measured.get(id(f)) or line_metres(f["c"]) for f in fs) for item, fs in found.items()}
        for kind, found in lines.items()
    }
    return by_resort(total, lambda m: int(round(m, -1)) if m >= 10 else None)


def item_ends(lines: dict, full: dict[int, list] | None = None) -> dict:
    """After `link`: the lowest and highest elevation (m) of each linked lift and slope (its lines from `item_lines`,
    the full ones from `full` when there), as {"<country>/<id>": {"lifts": {item id: [bottom, top]}, "slopes":
    {...}}}; for elevations.json, which liftradar-fetcher reads as the details' `bottom_m` and `top_m`. Items whose
    lines have no elevations are left out."""
    full = full or {}

    def ends(fs: list[dict]) -> list[int] | None:
        heights = [p[2] for f in fs for p in full.get(id(f)) or f["c"] if len(p) > 2 and p[2] is not None]
        return [round(min(heights)), round(max(heights))] if heights else None

    return by_resort(lines, ends)


LENGTHS_FILE = "lengths.json"


def write_lengths(out: Path, measured: dict, data_time: str | None) -> str:
    """Write lengths.json next to the tiles (DEVELOPMENT.md "Ski tiles"); returns its text."""
    body = {"data_time": data_time, "resorts": measured}
    text = json.dumps(body, ensure_ascii=False, separators=(",", ":")) + "\n"
    (out / LENGTHS_FILE).write_text(text, encoding="utf-8")
    return text


ELEVATIONS_FILE = "elevations.json"
# Rack railways (OpenSkiData's "railway": the Bayerische Zugspitzbahn, the Tramway du Mont-Blanc, the
# Wendelsteinbahn) keep their resort in the tiles, for a GPS track that rides them, but aren't counted
# among its lifts (ski_resorts.py), drawn in its outline or taken for its bottom and top: they're mapped as dozens
# of segments, most of them far below the area.
NOT_COUNTED = {"railway"}
# Lifts kept on the map for old tracks, but no longer the resort's.
GONE = {"disused", "abandoned"}


def elevations(lifts: list[dict]) -> dict:
    """Each resort's lowest and highest point on its lifts (`lr`), `[lon, lat, elevation]`: its bottom and top, for
    elevations.json. Resorts whose lifts have no elevations are left out, and so are rack railways, which keep their
    resort in the tiles but often start far below its area (the Bayerische Zugspitzbahn in Garmisch, at 706 m)."""
    ends = {}
    for lift in lifts:
        if not (key := lift.get("lr")) or lift.get("status") in GONE or lift.get("type") in NOT_COUNTED:
            continue
        for point in lift.get("c") or []:
            if len(point) < 3:
                continue
            low, high = ends.get(key, (point, point))
            ends[key] = (point if point[2] < low[2] else low, point if point[2] > high[2] else high)
    return {key: {"bottom": low, "top": high} for key, (low, high) in sorted(ends.items())}


PROFILE_STEP_M = 25  # a line is weighed in steps of about this length
BAND_M = 500  # elevation bands of `km_by_band`
ASPECTS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"]
FLAT = 0.03  # a stretch of piste dropping less than this (3%) has no aspect


GRADIENT_STEP_M = 25  # a run's gradient is read every this many metres (on the map, flat)
GRADIENT_WINDOW_M = 100  # over this stretch, which smooths the terrain model's noise
GRADIENT_BANDS = [0, 15, 25, 40]  # %, bands of `km_by_band`: under 15% is gentle, 40% and over very steep
MIN_GRADIENT_LINE_M = 30  # a shorter run has no gradient


def gradients(line: list) -> list[tuple[float, float]]:
    """A line's gradient (%, unsigned) over each GRADIENT_WINDOW_M stretch, read every GRADIENT_STEP_M, each with the
    flat metres it stands for. A line shorter than the window is one stretch; points without elevation are skipped."""
    points = [p for p in line if len(p) > 2 and p[2] is not None]
    if len(points) < 2:
        return []
    at = [0.0]
    for a, b in itertools.pairwise(points):
        at.append(at[-1] + metres(a, b))
    total = at[-1]
    if total < MIN_GRADIENT_LINE_M:
        return []
    if total <= GRADIENT_WINDOW_M:
        return [(abs(points[0][2] - points[-1][2]) / total * 100, total)]

    def height(d: float) -> float:
        i = max(1, min(len(at) - 1, next((j for j in range(1, len(at)) if at[j] >= d), len(at) - 1)))
        span = at[i] - at[i - 1]
        t = (d - at[i - 1]) / span if span else 0.0
        return points[i - 1][2] + (points[i][2] - points[i - 1][2]) * t

    steps = int((total - GRADIENT_WINDOW_M) // GRADIENT_STEP_M) + 1
    weight = total / steps
    return [
        (
            abs(height(k * GRADIENT_STEP_M + GRADIENT_WINDOW_M) - height(k * GRADIENT_STEP_M))
            / GRADIENT_WINDOW_M
            * 100,
            weight,
        )
        for k in range(steps)
    ]


def percentile(weights: dict[int, float], share: float) -> int | None:
    """The value below which `share` of the weight lies, of {value: weight}."""
    total = sum(weights.values())
    seen = 0.0
    for value in sorted(weights):
        seen += weights[value]
        if seen >= total * share:
            return value
    return None


class Profile:
    """The elevations along a resort's lifts or downhill runs, weighed by length (along the slope)."""

    def __init__(self) -> None:
        self.metres: dict[int, float] = defaultdict(float)  # elevation (m) -> metres of line at it
        self.low: list | None = None
        self.high: list | None = None
        self.aspect: dict[str, float] = defaultdict(float)
        self.gradient: dict[int, float] = defaultdict(float)  # % -> flat metres of run that steep
        self.by_difficulty: dict[str, dict[int, float]] = defaultdict(lambda: defaultdict(float))

    def add(self, line: list, aspect: bool = False, difficulty: str | None = None) -> None:
        if aspect:  # a run: its gradient too
            for g, m in gradients(line):
                self.gradient[round(g)] += m
                if difficulty:
                    self.by_difficulty[difficulty][round(g)] += m
        for p in line:
            if len(p) > 2 and p[2] is not None:
                if self.low is None or p[2] < self.low[2]:
                    self.low = p
                if self.high is None or p[2] > self.high[2]:
                    self.high = p
        for a, b in itertools.pairwise(line):
            if len(a) < 3 or len(b) < 3 or None in (a[2], b[2]):
                continue
            flat = metres(a, b)
            drop = a[2] - b[2]
            along = math.hypot(flat, drop)
            steps = max(1, math.ceil(along / PROFILE_STEP_M))
            for k in range(steps):
                self.metres[round(a[2] - drop * (k + 0.5) / steps)] += along / steps
            if aspect and flat > 0 and abs(drop) / flat >= FLAT:
                # The way the slope faces: the direction it descends in (a piste may be drawn either way).
                high, low = (a, b) if drop > 0 else (b, a)
                east = (low[0] - high[0]) * math.cos(math.radians(high[1]))
                north = low[1] - high[1]
                bearing = math.degrees(math.atan2(east, north)) % 360
                self.aspect[ASPECTS[round(bearing / 45) % 8]] += along

    def summary(self) -> dict | None:
        total = sum(self.metres.values())
        if not total or self.low is None or self.high is None:
            return None
        median, seen = None, 0.0
        for elevation in sorted(self.metres):
            seen += self.metres[elevation]
            if seen >= total / 2:
                median = elevation
                break
        bands: dict[int, float] = defaultdict(float)
        for elevation, m in self.metres.items():
            bands[elevation // BAND_M * BAND_M] += m
        out = {
            "min": [round(self.low[0], 5), round(self.low[1], 5), round(self.low[2])],
            "max": [round(self.high[0], 5), round(self.high[1], 5), round(self.high[2])],
            "median": median,
            "mean": round(sum(e * m for e, m in self.metres.items()) / total),
            "km": round(total / 1000, 1),
            "km_by_band": {str(b): round(m / 1000, 1) for b, m in sorted(bands.items()) if m >= 50},
        }
        if self.aspect:
            out["km_by_aspect"] = {a: round(self.aspect[a] / 1000, 1) for a in ASPECTS if self.aspect[a] >= 50}
        if gradient := self.gradient:
            flat = sum(gradient.values())
            bands: dict[int, float] = defaultdict(float)
            for g, m in gradient.items():
                bands[max(b for b in GRADIENT_BANDS if b <= g)] += m
            out["gradient"] = {
                "median": percentile(gradient, 0.5),
                "mean": round(sum(g * m for g, m in gradient.items()) / flat),
                "p90": percentile(gradient, 0.9),
                "max": max(gradient),
                "km_by_band": {str(b): round(bands[b] / 1000, 1) for b in GRADIENT_BANDS if bands[b] >= 50},
            }
            out["gradient_by_difficulty"] = {
                d: {"median": percentile(w, 0.5), "p90": percentile(w, 0.9), "km": round(sum(w.values()) / 1000, 1)}
                for d, w in sorted(self.by_difficulty.items())
                if sum(w.values()) >= 50
            }
        return out


def profiles(lifts: list[dict], runs: list[dict], full: dict[int, list]) -> dict:
    """Each resort's lifts and downhill runs (`lr`) by elevation, for elevations.json: the lowest and highest point,
    the median and mean elevation along them, their km, km in each BAND_M band and, for the runs, km facing each way.
    `full`: id() of a tile line -> its full geometry, before simplifying. The same lifts as `elevations`; runs drawn as
    lines only (not as areas), without those made from route relations, whose members are runs too."""
    found: dict[str, dict[str, Profile]] = defaultdict(lambda: {"lifts": Profile(), "runs": Profile()})
    for lift in lifts:
        if (key := lift.get("lr")) and lift.get("status") not in GONE and lift.get("type") not in NOT_COUNTED:
            found[key]["lifts"].add(full.get(id(lift)) or lift.get("c") or [])
    for run in runs:
        if (key := run.get("lr")) and run.get("c") and "downhill" in (run.get("uses") or []) and not from_relation(run):
            found[key]["runs"].add(full.get(id(run)) or run["c"], aspect=True, difficulty=run.get("difficulty"))
    out = {}
    for key in sorted(found):
        parts = {kind: s for kind, p in found[key].items() if (s := p.summary())}
        if parts:
            out[key] = parts
    return out


def write_elevations(out: Path, found: dict, data_time: str | None) -> str:
    """Write elevations.json next to the tiles (DEVELOPMENT.md "Ski tiles"); returns its text."""
    body = {"data_time": data_time, "resorts": found}
    text = json.dumps(body, ensure_ascii=False, separators=(",", ":")) + "\n"
    (out / ELEVATIONS_FILE).write_text(text, encoding="utf-8")
    return text


def summary(counts: dict) -> str:
    (lm, lt), (sm, st) = counts["lifts"], counts["slopes"]
    resorts = len(counts["resorts"])
    return f"linked {lm} of {lt} lifts and {sm} of {st} slopes of {resorts} resorts' details"


def profile_summary(found: dict) -> str:
    lifts = sum("lifts" in r for r in found.values())
    runs = sum("runs" in r for r in found.values())
    return f"elevations along the lifts of {lifts} resorts and the runs of {runs}"


def length_summary(measured: dict) -> str:
    lifts = sum(len(r["lifts"]) for r in measured.values())
    slopes = sum(len(r["slopes"]) for r in measured.values())
    return f"measured {lifts} lifts and {slopes} slopes on the map"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("details", help="the data's json/ folder, with <country>/<id>.details.json")
    parser.add_argument("ski", help="built ski tiles, e.g. ski: their lifts and runs get `item`, in place")
    parser.add_argument("-v", "--verbose", action="store_true", help="the counts per resort")
    args = parser.parse_args()
    out = Path(args.ski) / "v1"
    tiles = {path: json.loads(path.read_text(encoding="utf-8")) for path in sorted(out.glob("10/*/*.json"))}
    if not tiles:
        sys.exit(f"no tiles in {out}")
    for tile in tiles.values():
        for f in tile["lifts"] + tile["runs"]:
            f.pop("item", None)
    lifts = [f for t in tiles.values() for f in t["lifts"]]
    runs = [f for t in tiles.values() for f in t["runs"]]
    counts = link(Path(args.details), lifts, runs)
    # A line crossing tiles is in each of them: measured once.
    once = {}
    for kind, features in (("lifts", lifts), ("runs", runs)):
        for f in features:
            once.setdefault((kind, f.get("osm"), json.dumps(f.get("c") or f.get("poly"))), f)
    measured = lengths(
        Path(args.details),
        [f for (k, *_), f in once.items() if k == "lifts"],
        [f for (k, *_), f in once.items() if k == "runs"],
    )
    # Its copies in the other tiles: the item `lengths` gave it.
    for f in runs:
        twin = once[("runs", f.get("osm"), json.dumps(f.get("c") or f.get("poly")))]
        if twin.get("item"):
            f.setdefault("item", twin["item"])
    meta_path = out / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    digest = hashlib.sha256()
    for path, tile in tiles.items():
        text = json.dumps(tile, ensure_ascii=False, separators=(",", ":"))
        path.write_text(text, encoding="utf-8")
        digest.update(text.encode())
    digest.update(write_lengths(out, measured, meta.get("data_time")).encode())
    meta["lengths"] = LENGTHS_FILE
    meta["build"] = digest.hexdigest()[:12]  # so browsers don't keep the unlinked tiles
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.verbose:
        for key, (lm, lt, sm, st) in counts["resorts"].items():
            print(f"{key:40} lifts {lm:3}/{lt:3}  slopes {sm:3}/{st:3}")
    print(summary(counts))
    print(length_summary(measured))


if __name__ == "__main__":
    main()

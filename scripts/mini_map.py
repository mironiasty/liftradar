"""Draw the small map on the home page's map card: shaded relief and country borders of Europe.

Writes three files to the output folder, all covering the same frame (below):

- `mini-europe-light.webp` and `mini-europe-dark.webp`: shaded relief for each theme, from the
  open Terrain Tiles on AWS (Mapzen's terrarium format, https://registry.opendata.aws/terrain-tiles/).
- `mini-europe.svg`: one path per country, with the country's code as `data-country`, from
  Natural Earth's 1:50m countries (ne_50m_admin_0_countries.geojson from
  https://github.com/nvkelso/natural-earth-vector/tree/master/geojson).

The map is in the Lambert azimuthal equal-area projection centred on LON0, LAT0 (Europe's own maps' projection,
ETRS89-LAEA, which keeps Scandinavia from being stretched as a grid of degrees would). The page draws the resorts
on top with the same projection, from the frame stored on the SVG's root element (miniMap() in common.js):

    x = (X - x0) * scale,  y = (y1 - Y) * scale,  with X, Y the projected point on the unit sphere

    uv run --no-project --with shapely --with numpy --with pillow \\
        python3 scripts/mini_map.py ne_50m_admin_0_countries.geojson web/assets
"""

import io
import json
import math
import sys
import urllib.request
from pathlib import Path

import numpy as np
import shapely
from PIL import Image
from shapely.geometry import box, shape
from shapely.geometry.base import BaseGeometry

LON0, LAT0 = 10.0, 52.0
# On the unit sphere: from Portugal to the North Cape, all the resorts with a margin, about as tall as wide, the
# shape of the card on a computer (on a phone the page shows the part around the Alps).
X0, X1, Y0, Y1 = -0.28, 0.27, -0.27, 0.345
SCALE = 1300
WIDTH, HEIGHT = round((X1 - X0) * SCALE), round((Y1 - Y0) * SCALE)
# The relief images are this many times the SVG's size, so they stay sharp on wide phones.
PIXELS = 1.5

TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
ZOOM = 6
EXAGGERATION = 3

# Elevation (m) to colour, per theme; the first entry is the sea.
PALETTES = {
    "light": [
        (None, (196, 218, 234)),
        (0, (222, 230, 216)),
        (600, (214, 222, 200)),
        (1200, (226, 220, 200)),
        (1900, (234, 231, 226)),
        (2500, (247, 249, 251)),
        (3500, (255, 255, 255)),
    ],
    "dark": [
        (None, (24, 33, 44)),
        (0, (33, 37, 35)),
        (600, (40, 44, 40)),
        (1200, (52, 52, 50)),
        (1900, (78, 82, 88)),
        (2500, (118, 126, 136)),
        (3500, (150, 158, 168)),
    ],
}


def project(lon, lat):
    """Lambert azimuthal equal-area: (lon, lat) in degrees to the unit sphere's plane. Takes numbers or arrays."""
    lam, phi, phi0 = np.radians(np.asarray(lon) - LON0), np.radians(lat), math.radians(LAT0)
    cos_c = math.sin(phi0) * np.sin(phi) + math.cos(phi0) * np.cos(phi) * np.cos(lam)
    k = np.sqrt(2 / (1 + cos_c))
    return k * np.cos(phi) * np.sin(lam), k * (
        math.cos(phi0) * np.sin(phi) - math.sin(phi0) * np.cos(phi) * np.cos(lam)
    )


def unproject(x: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The inverse of project(), back to degrees."""
    phi0 = math.radians(LAT0)
    rho = np.maximum(np.hypot(x, y), 1e-12)
    c = 2 * np.arcsin(np.clip(rho / 2, -1, 1))
    lat = np.arcsin(np.cos(c) * math.sin(phi0) + y * np.sin(c) * math.cos(phi0) / rho)
    lon = LON0 + np.degrees(
        np.arctan2(x * np.sin(c), rho * math.cos(phi0) * np.cos(c) - y * math.sin(phi0) * np.sin(c))
    )
    return lon, np.degrees(lat)


def pixel(lon, lat):
    """A point's place in the SVG."""
    x, y = project(lon, lat)
    return (x - X0) * SCALE, (Y1 - y) * SCALE


def path(geometry: BaseGeometry) -> str:
    polygons = getattr(geometry, "geoms", [geometry])
    parts = []
    for polygon in polygons:
        if polygon.geom_type != "Polygon":
            continue
        for ring in [polygon.exterior, *polygon.interiors]:
            coords = list(ring.coords)[:-1]
            parts.append("M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in coords) + "Z")
    return "".join(parts)


def borders(countries: Path) -> str:
    # Europe and around it in degrees first, so nothing far away (the projection's other side) comes in.
    around = box(-40, 25, 60, 80)
    frame = box(-5, -5, WIDTH + 5, HEIGHT + 5)
    paths = []
    for feature in json.loads(countries.read_text(encoding="utf-8"))["features"]:
        geometry = shape(feature["geometry"]).intersection(around)
        if geometry.is_empty:
            continue
        geometry = (
            shapely.transform(geometry, lambda xy: np.column_stack(pixel(xy[:, 0], xy[:, 1])))
            .intersection(frame)
            .simplify(0.6, preserve_topology=True)
        )
        if geometry.is_empty:
            continue
        code = feature["properties"]["ISO_A2_EH"].lower()
        paths.append(f'<path data-country="{code}" d="{path(geometry)}"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" '
        f'data-lon0="{LON0}" data-lat0="{LAT0}" data-x0="{X0}" data-y1="{Y1}" data-scale="{SCALE}">\n'
        + "\n".join(sorted(paths))
        + "\n</svg>\n"
    )


def mercator(lon: np.ndarray, lat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Pixel position in the world at ZOOM."""
    size = 256 * 2**ZOOM
    lat = np.radians(lat)
    return (lon + 180) / 360 * size, (1 - np.log(np.tan(lat) + 1 / np.cos(lat)) / math.pi) / 2 * size


def elevation() -> np.ndarray:
    """Elevation in metres for every pixel of the relief images."""
    width, height = round(WIDTH * PIXELS), round(HEIGHT * PIXELS)
    px = X0 + (np.arange(width) + 0.5) / width * (X1 - X0)
    py = Y1 - (np.arange(height) + 0.5) / height * (Y1 - Y0)
    x, y = mercator(*unproject(*np.meshgrid(px, py)))
    x0, y0 = int(x.min()) // 256, int(y.min()) // 256
    x1, y1 = int(x.max()) // 256, int(y.max()) // 256
    mosaic = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            with urllib.request.urlopen(TILES.format(z=ZOOM, x=tx, y=ty), timeout=30) as response:
                rgb = np.asarray(Image.open(io.BytesIO(response.read())).convert("RGB"), dtype=float)
            tile = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
            mosaic[(ty - y0) * 256 : (ty - y0 + 1) * 256, (tx - x0) * 256 : (tx - x0 + 1) * 256] = tile
    # Bilinear sampling of the mosaic.
    mx, my = x - x0 * 256 - 0.5, y - y0 * 256 - 0.5
    ix, iy = np.clip(mx.astype(int), 0, mosaic.shape[1] - 2), np.clip(my.astype(int), 0, mosaic.shape[0] - 2)
    fx, fy = np.clip(mx - ix, 0, 1), np.clip(my - iy, 0, 1)
    top = mosaic[iy, ix] * (1 - fx) + mosaic[iy, ix + 1] * fx
    bottom = mosaic[iy + 1, ix] * (1 - fx) + mosaic[iy + 1, ix + 1] * fx
    return top * (1 - fy) + bottom * fy


def hillshade(height: np.ndarray) -> np.ndarray:
    """Light from the north-west, 1 on flat ground, darker on slopes facing away."""
    metres = (X1 - X0) * 6_371_000 / height.shape[1]
    dy, dx = np.gradient(height * EXAGGERATION, metres)
    slope = np.arctan(np.hypot(dx, dy))
    aspect = np.arctan2(-dx, dy)
    azimuth, altitude = math.radians(315), math.radians(45)
    shade = np.sin(altitude) * np.cos(slope) + np.cos(altitude) * np.sin(slope) * np.cos(azimuth - math.pi / 2 - aspect)
    return np.clip(1 + 0.75 * (shade - math.sin(altitude)), 0.45, 1.15)


def relief(height: np.ndarray, shade: np.ndarray, palette: list) -> Image.Image:
    sea, *land = palette
    stops = np.array([h for h, _ in land], dtype=float)
    colours = np.array([c for _, c in land], dtype=float)
    rgb = np.stack([np.interp(height, stops, colours[:, i]) for i in range(3)], axis=-1)
    rgb *= np.where(height > 0, shade, 1)[..., None]
    rgb[height <= 0] = sea[1]
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))


def main() -> None:
    countries, target = Path(sys.argv[1]), Path(sys.argv[2])
    (target / "mini-europe.svg").write_text(borders(countries), encoding="utf-8")
    height = elevation()
    shade = hillshade(height)
    for theme, palette in PALETTES.items():
        relief(height, shade, palette).save(target / f"mini-europe-{theme}.webp", quality=80, method=6)


if __name__ == "__main__":
    main()

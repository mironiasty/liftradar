// MapLibre GL JS, an ES module since version 6 (the page's import map pins it), as the global maplibregl the pages'
// other scripts use: they're loaded with defer, so they run after this, in the page's order.
import * as maplibregl from "maplibre-gl";

globalThis.maplibregl = maplibregl;

import type {
  GeoJSONSource,
  Map as MapLibreMap,
  FilterSpecification,
} from "maplibre-gl";
import type {
  Feature,
  FeatureCollection,
  Geometry,
  GeoJsonProperties,
  Point,
} from "geojson";
import type { FeatureKey, VideoLookupMap } from "../types";
import { isFeatureMappable } from "./feature-visibility";

export const REGION_LAYER_ID = "dwik-regions-fill";
export const REGION_SOURCE_ID = "dwik-regions";
export const COUNTRY_AREA_LAYER_ID = "wik-country-areas";
const BASE_SOURCE_ID = "dwik-base";
const BASE_COUNTRY_LAYER = "countries";
const COUNTRY_PALETTE = [
  "#F8B4B4",
  "#FFD6A5",
  "#FDFFB6",
  "#CAFFBF",
  "#9BF6FF",
  "#A0C4FF",
  "#BDB2FF",
  "#FFC6FF",
] as const;

const EMPTY_FEATURE_COLLECTION: FeatureCollection<Geometry, GeoJsonProperties> =
  {
    type: "FeatureCollection",
    features: [],
  };

function resolveCssToken(name: string, fallback: string): string {
  const root = document.documentElement;
  const value = getComputedStyle(root).getPropertyValue(name).trim();
  return value || fallback;
}

export const ZOOM_THRESHOLDS = {
  regions: 4,
  cities: 7,
} as const;

export const CITY_MARKER_THRESHOLD = ZOOM_THRESHOLDS.cities;

export function ensureFeatureLayers(map: MapLibreMap) {
  ensureCountryAreaLayer(map);

  if (!map.getSource(REGION_SOURCE_ID)) {
    const fillColor = resolveCssToken(
      "--dwik-region-fill",
      "rgba(249, 115, 22, 0.3)"
    );
    const strokeColor = resolveCssToken(
      "--dwik-region-outline",
      "rgba(249, 115, 22, 0.95)"
    );

    map.addSource(REGION_SOURCE_ID, {
      type: "geojson",
      promoteId: "id",
      data: EMPTY_FEATURE_COLLECTION,
    });

    map.addLayer({
      id: REGION_LAYER_ID,
      type: "circle",
      source: REGION_SOURCE_ID,
      paint: {
        "circle-color": fillColor,
        "circle-stroke-color": strokeColor,
        "circle-stroke-width": 2,
        "circle-radius": 12,
        "circle-opacity": 0,
        "circle-stroke-opacity": 0,
      },
      layout: { visibility: "none" },
    });
  }
}

function ensureCountryAreaLayer(map: MapLibreMap) {
  if (map.getLayer(COUNTRY_AREA_LAYER_ID)) {
    return;
  }

  const beforeLayer = map.getLayer("dwik-borders") ? "dwik-borders" : undefined;

  map.addLayer(
    {
      id: COUNTRY_AREA_LAYER_ID,
      type: "fill",
      source: BASE_SOURCE_ID,
      "source-layer": BASE_COUNTRY_LAYER,
      paint: {
        "fill-color": "rgba(0, 0, 0, 0)",
        "fill-opacity": [
          "case",
          ["boolean", ["feature-state", "selected"], false],
          0.55,
          0.35,
        ],
      },
      layout: {
        visibility: "visible",
      },
      filter: ["==", ["get", "ADM0_A3"], ""],
    },
    beforeLayer
  );
}

export function updateLayerVisibility(map: MapLibreMap) {
  const zoom = map.getZoom();

  if (map.getLayer(REGION_LAYER_ID)) {
    const showRegions = zoom >= ZOOM_THRESHOLDS.regions;
    map.setLayoutProperty(
      REGION_LAYER_ID,
      "visibility",
      showRegions ? "visible" : "none"
    );
  }
}

function toPointFeature(
  featureKey: FeatureKey,
  title: string,
  coordinates: [number, number]
): Feature<Point, GeoJsonProperties> {
  return {
    type: "Feature",
    id: featureKey,
    geometry: {
      type: "Point",
      coordinates,
    },
    properties: {
      featureKey,
      level: "region",
      title,
    },
  };
}

export function updateFeatureData(
  map: MapLibreMap,
  groupedVideos: VideoLookupMap
) {
  const regionFeatures: Feature<Point, GeoJsonProperties>[] = [];
  const countryIso3s: string[] = [];

  groupedVideos.forEach((group, featureKey) => {
    const { feature } = group;
    switch (feature.level) {
      case "country":
        if (isFeatureMappable(feature) && feature.countryIso3) {
          countryIso3s.push(feature.countryIso3);
        }
        break;
      case "region":
        if (isFeatureMappable(feature) && feature.center) {
          regionFeatures.push(
            toPointFeature(featureKey, feature.name, feature.center)
          );
        }
        break;
      default:
        break;
    }
  });

  const regionSource = map.getSource(REGION_SOURCE_ID) as
    | GeoJSONSource
    | undefined;
  if (regionSource) {
    const collection: FeatureCollection<Point, GeoJsonProperties> = {
      type: "FeatureCollection",
      features: regionFeatures,
    };
    regionSource.setData(collection);
  }

  const uniqueCountryIso3s = Array.from(new Set(countryIso3s));
  applyCountryAreaFilter(map, uniqueCountryIso3s);
  if (map.getLayer(COUNTRY_AREA_LAYER_ID)) {
    map.setPaintProperty(
      COUNTRY_AREA_LAYER_ID,
      "fill-color",
      buildCountryColorExpression(uniqueCountryIso3s)
    );
  }
}

export function countryColorForIso3(isoA3: string): string {
  const hash = Array.from(isoA3).reduce(
    (sum, character) => sum + character.charCodeAt(0),
    0
  );
  return COUNTRY_PALETTE[hash % COUNTRY_PALETTE.length];
}

export function buildCountryColorExpression(codes: string[]): unknown[] {
  return [
    "match",
    ["get", "ADM0_A3"],
    ...codes.flatMap((code) => [code, countryColorForIso3(code)]),
    "rgba(0, 0, 0, 0)",
  ];
}

let activeFeature:
  | { sourceId: string; sourceLayer?: string; id: string | number }
  | undefined;

function applyCountryAreaFilter(map: MapLibreMap, codes: string[]) {
  if (!map.getLayer(COUNTRY_AREA_LAYER_ID)) {
    return;
  }

  const filter: FilterSpecification = codes.length
    ? ([
        "match",
        ["get", "ADM0_A3"],
        codes,
        true,
        false,
      ] as FilterSpecification)
    : (["==", ["get", "ADM0_A3"], ""] as FilterSpecification);

  map.setFilter(COUNTRY_AREA_LAYER_ID, filter);
}

export function setActiveFeature(
  map: MapLibreMap,
  sourceId: string,
  featureId: string | number,
  sourceLayer?: string
) {
  if (activeFeature) {
    try {
      map.setFeatureState(
        {
          source: activeFeature.sourceId,
          ...(activeFeature.sourceLayer
            ? { sourceLayer: activeFeature.sourceLayer }
            : {}),
          id: activeFeature.id,
        },
        { selected: false }
      );
    } catch {
      // Feature might not exist yet; ignore.
    }
  }

  activeFeature = { sourceId, sourceLayer, id: featureId };

  try {
    map.setFeatureState(
      {
        source: sourceId,
        ...(sourceLayer ? { sourceLayer } : {}),
        id: featureId,
      },
      { selected: true }
    );
  } catch {
    // Safe no-op until real geometry is loaded.
  }
}

export function clearActiveFeature(map: MapLibreMap) {
  if (!activeFeature) return;

  try {
    map.setFeatureState(
      {
        source: activeFeature.sourceId,
        ...(activeFeature.sourceLayer
          ? { sourceLayer: activeFeature.sourceLayer }
          : {}),
        id: activeFeature.id,
      },
      { selected: false }
    );
  } catch {
    // ignore
  }

  activeFeature = undefined;
}

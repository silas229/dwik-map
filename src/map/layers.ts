import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type {
  Feature,
  FeatureCollection,
  Geometry,
  GeoJsonProperties,
  Point,
} from "geojson";
import type { FeatureKey, VideoLookupMap } from "../types";

export const COUNTRY_LAYER_ID = "dwik-countries-fill";
export const REGION_LAYER_ID = "dwik-regions-fill";
export const COUNTRY_SOURCE_ID = "dwik-countries";
export const REGION_SOURCE_ID = "dwik-regions";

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
  if (!map.getSource(COUNTRY_SOURCE_ID)) {
    const fillColor = resolveCssToken(
      "--dwik-country-fill",
      "rgba(56, 189, 248, 0.3)"
    );
    const strokeColor = resolveCssToken(
      "--dwik-country-outline",
      "rgba(56, 189, 248, 0.9)"
    );

    map.addSource(COUNTRY_SOURCE_ID, {
      type: "geojson",
      promoteId: "id",
      data: EMPTY_FEATURE_COLLECTION,
    });

    map.addLayer({
      id: COUNTRY_LAYER_ID,
      type: "circle",
      source: COUNTRY_SOURCE_ID,
      paint: {
        "circle-color": fillColor,
        "circle-stroke-color": strokeColor,
        "circle-stroke-width": 2,
        "circle-radius": 16,
      },
      layout: { visibility: "visible" },
    });
  }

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
      },
      layout: { visibility: "none" },
    });
  }
}

export function updateLayerVisibility(map: MapLibreMap) {
  const zoom = map.getZoom();

  if (map.getLayer(COUNTRY_LAYER_ID)) {
    map.setLayoutProperty(COUNTRY_LAYER_ID, "visibility", "visible");
  }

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
  level: "country" | "region",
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
      level,
      title,
    },
  };
}

export function updateFeatureData(
  map: MapLibreMap,
  groupedVideos: VideoLookupMap
) {
  const countryFeatures: Feature<Point, GeoJsonProperties>[] = [];
  const regionFeatures: Feature<Point, GeoJsonProperties>[] = [];

  groupedVideos.forEach((group, featureKey) => {
    const { feature } = group;
    if (!feature.center) {
      return;
    }

    switch (feature.level) {
      case "country":
        countryFeatures.push(
          toPointFeature(featureKey, "country", feature.name, feature.center)
        );
        break;
      case "region":
        regionFeatures.push(
          toPointFeature(featureKey, "region", feature.name, feature.center)
        );
        break;
      default:
        break;
    }
  });

  const countrySource = map.getSource(COUNTRY_SOURCE_ID) as
    | GeoJSONSource
    | undefined;
  if (countrySource) {
    const collection: FeatureCollection<Point, GeoJsonProperties> = {
      type: "FeatureCollection",
      features: countryFeatures,
    };
    countrySource.setData(collection);
  }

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
}

let activeFeature: { sourceId: string; id: FeatureKey } | undefined;

export function setActiveFeature(
  map: MapLibreMap,
  sourceId: string,
  featureId: FeatureKey
) {
  if (activeFeature) {
    try {
      map.setFeatureState(
        { source: activeFeature.sourceId, id: activeFeature.id },
        { selected: false }
      );
    } catch {
      // Feature might not exist yet; ignore.
    }
  }

  activeFeature = { sourceId, id: featureId };

  try {
    map.setFeatureState(
      { source: sourceId, id: featureId },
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
      { source: activeFeature.sourceId, id: activeFeature.id },
      { selected: false }
    );
  } catch {
    // ignore
  }

  activeFeature = undefined;
}

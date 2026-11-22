import maplibregl, { type Map as MapLibreMap, type Marker } from "maplibre-gl";
import type { FeatureKey, LoadedFeatureVideos } from "../types";
import { CITY_MARKER_THRESHOLD, ZOOM_THRESHOLDS } from "../map/layers";
import { isFeatureMappable } from "../map/feature-visibility";
import { featureName } from "./geo-names";

export interface MarkerHandle {
  key: FeatureKey;
  marker: Marker;
}

export type MarkerSelectHandler = (key: FeatureKey) => void;

function createMarkerElement(title: string, level: "city" | "region"): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `video-marker video-marker--${level}`;
  button.setAttribute("aria-label", title);
  if (level === "region") {
    const label = document.createElement("span");
    label.className = "video-marker__label";
    label.textContent = title;
    button.append(label);
  } else {
    button.title = title;
  }
  return button;
}

export function createCityMarkers(
  map: MapLibreMap,
  groupedVideos: Map<FeatureKey, LoadedFeatureVideos>,
  onSelect: MarkerSelectHandler
): MarkerHandle[] {
  return createMarkers(map, groupedVideos, onSelect, "city");
}

export function createRegionMarkers(
  map: MapLibreMap,
  groupedVideos: Map<FeatureKey, LoadedFeatureVideos>,
  onSelect: MarkerSelectHandler
): MarkerHandle[] {
  return createMarkers(map, groupedVideos, onSelect, "region");
}

function createMarkers(
  map: MapLibreMap,
  groupedVideos: Map<FeatureKey, LoadedFeatureVideos>,
  onSelect: MarkerSelectHandler,
  level: "city" | "region"
): MarkerHandle[] {
  const handles: MarkerHandle[] = [];

  groupedVideos.forEach((group, key) => {
    const { feature } = group;
    if (feature.level !== level) {
      return;
    }

    const center = feature.center;
    if (!isFeatureMappable(feature) || !center) {
      console.warn(`Skipping ${level} marker without center for ${key}`);
      return;
    }

    const el = createMarkerElement(featureName(feature), level);
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      onSelect(key);
    });

    const marker = new maplibregl.Marker({ element: el, anchor: level === "city" ? "bottom" : "center" })
      .setLngLat(center)
      .addTo(map);

    handles.push({ key, marker });
  });

  return handles;
}

export function updateMarkerVisibility(regions: MarkerHandle[], cities: MarkerHandle[], zoom: number) {
  regions.forEach(({ marker }) => { marker.getElement().style.display = zoom >= ZOOM_THRESHOLDS.regions ? "" : "none"; });
  cities.forEach(({ marker }) => { marker.getElement().style.display = zoom >= CITY_MARKER_THRESHOLD ? "" : "none"; });
}

export function destroyMarkers(handles: MarkerHandle[]) {
  handles.forEach(({ marker }) => marker.remove());
  handles.length = 0;
}

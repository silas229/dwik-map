import maplibregl, { type Map as MapLibreMap, type Marker } from "maplibre-gl";
import type { FeatureKey, LoadedFeatureVideos } from "../types";

export interface MarkerHandle {
  key: FeatureKey;
  marker: Marker;
}

export type MarkerSelectHandler = (key: FeatureKey) => void;

function createMarkerElement(title: string): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "video-marker";
  button.title = title;
  return button;
}

export function createCityMarkers(
  map: MapLibreMap,
  groupedVideos: Map<FeatureKey, LoadedFeatureVideos>,
  onSelect: MarkerSelectHandler
): MarkerHandle[] {
  const handles: MarkerHandle[] = [];

  groupedVideos.forEach((group, key) => {
    const { feature } = group;
    if (feature.level !== "city") {
      return;
    }

    const center = feature.center;
    if (!center) {
      console.warn(`Skipping city marker without center for ${key}`);
      return;
    }

    const el = createMarkerElement(feature.name);
    el.addEventListener("click", () => onSelect(key));

    const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
      .setLngLat(center)
      .addTo(map);

    handles.push({ key, marker });
  });

  return handles;
}

export function destroyMarkers(handles: MarkerHandle[]) {
  handles.forEach(({ marker }) => marker.remove());
  handles.length = 0;
}

import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import "./style.css";
import { loadVideos, buildVideoLookup } from "./data/videos";
import {
  createCityMarkers,
  destroyMarkers,
  type MarkerHandle,
} from "./ui/markers";
import { VideoModal } from "./ui/video-modal";
import {
  CITY_MARKER_THRESHOLD,
  clearActiveFeature,
  ensureFeatureLayers,
  setActiveFeature,
  updateFeatureData,
  updateLayerVisibility,
  COUNTRY_LAYER_ID,
  REGION_LAYER_ID,
  COUNTRY_SOURCE_ID,
  REGION_SOURCE_ID,
} from "./map/layers";
import type { FeatureKey } from "./types";

const bundledStyleUrl = new URL("./map/style.json", import.meta.url);
const styleHref = import.meta.env.VITE_MAP_STYLE_URL ?? bundledStyleUrl.href;

async function bootstrap() {
  const map = new maplibregl.Map({
    container: "map",
    style: styleHref,
    center: [10, 20],
    zoom: 2,
  });

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }));

  const modal = new VideoModal();
  let markers: MarkerHandle[] = [];

  modal.setOnClose(() => {
    clearActiveFeature(map);
  });

  const featureGroups = await loadVideos();
  const lookup = buildVideoLookup(featureGroups);

  map.on("load", () => {
    ensureFeatureLayers(map);
    updateLayerVisibility(map);
    updateFeatureData(map, lookup);

    markers = createCityMarkers(map, lookup, (key) => {
      const group = lookup.get(key);
      if (!group) {
        return;
      }
      modal.open(group);
    });

    const showCities = map.getZoom() >= CITY_MARKER_THRESHOLD;
    markers.forEach(({ marker }) => {
      const el = marker.getElement();
      el.style.display = showCities ? "block" : "none";
    });
  });

  const handleFeatureClick = (featureKey: FeatureKey | undefined) => {
    if (!featureKey) {
      return;
    }
    const group = lookup.get(featureKey);
    if (!group) {
      return;
    }
    const sourceId =
      group.feature.level === "region" ? REGION_SOURCE_ID : COUNTRY_SOURCE_ID;
    setActiveFeature(map, sourceId, featureKey);
    modal.open(group);
  };

  const attachLayerInteractions = (layerId: string) => {
    map.on("click", layerId, (event) => {
      const feature = event.features?.[0];
      const featureKey = feature?.properties?.featureKey as
        | FeatureKey
        | undefined;
      handleFeatureClick(featureKey);
    });

    map.on("mouseenter", layerId, () => {
      map.getCanvas().style.cursor = "pointer";
    });

    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
    });
  };

  attachLayerInteractions(COUNTRY_LAYER_ID);
  attachLayerInteractions(REGION_LAYER_ID);

  map.on("zoomend", () => {
    updateLayerVisibility(map);

    const showCities = map.getZoom() >= CITY_MARKER_THRESHOLD;
    markers.forEach(({ marker }) => {
      const el = marker.getElement();
      el.style.display = showCities ? "block" : "none";
    });
  });

  window.addEventListener("beforeunload", () => {
    destroyMarkers(markers);
    map.remove();
  });
}

void bootstrap().catch((error) => {
  console.error("Failed to bootstrap dwik-map", error);
});

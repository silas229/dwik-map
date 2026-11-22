import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import "./style.css";
import {
  buildVideoLookup,
  countryFeatureKeyForIso3,
  loadVideos,
} from "./data/videos";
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
  COUNTRY_AREA_LAYER_ID,
  REGION_LAYER_ID,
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

  const handleFeatureClick = (
    featureKey: FeatureKey | undefined,
    activeTarget?: {
      sourceId: string;
      featureId: string | number;
      sourceLayer?: string;
    }
  ) => {
    if (!featureKey) {
      return;
    }
    const group = lookup.get(featureKey);
    if (!group) {
      return;
    }
    if (activeTarget) {
      setActiveFeature(
        map,
        activeTarget.sourceId,
        activeTarget.featureId,
        activeTarget.sourceLayer
      );
    }
    modal.open(group);
  };

  const attachLayerCursorInteractions = (layerId: string) => {
    map.on("mouseenter", layerId, () => {
      map.getCanvas().style.cursor = "pointer";
    });

    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
    });
  };

  map.on("click", COUNTRY_AREA_LAYER_ID, (event) => {
    const feature = event.features?.[0];
    const isoA3 = feature?.properties?.ADM0_A3;
    const featureKey = countryFeatureKeyForIso3(
      typeof isoA3 === "string" ? isoA3 : undefined,
      lookup
    );
    if (!featureKey) {
      return;
    }

    const activeTarget =
      typeof feature?.id === "string" || typeof feature?.id === "number"
        ? {
            sourceId: "dwik-base",
            featureId: feature.id,
            sourceLayer: "countries",
          }
        : undefined;
    if (!activeTarget) {
      console.warn(
        `Country polygon ${isoA3} has no vector feature ID; selection state was not set.`
      );
    }
    handleFeatureClick(featureKey, activeTarget);
  });
  attachLayerCursorInteractions(COUNTRY_AREA_LAYER_ID);

  const attachLayerInteractions = (layerId: string) => {
    map.on("click", layerId, (event) => {
      const feature = event.features?.[0];
      const featureKey = feature?.properties?.featureKey as
        | FeatureKey
        | undefined;
      if (featureKey) {
        handleFeatureClick(featureKey, {
          sourceId: REGION_SOURCE_ID,
          featureId: featureKey,
        });
      }
    });

    attachLayerCursorInteractions(layerId);
  };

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

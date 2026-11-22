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
  createRegionMarkers,
  destroyMarkers,
  updateMarkerVisibility,
  type MarkerHandle,
} from "./ui/markers";
import { VideoModal } from "./ui/video-modal";
import { createVideoList } from "./ui/video-list";
import {
  clearActiveFeature,
  ensureFeatureLayers,
  setActiveFeature,
  updateFeatureData,
  updateLayerVisibility,
  COUNTRY_AREA_LAYER_ID,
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
    locale: {
      "NavigationControl.ZoomIn": "Vergrößern",
      "NavigationControl.ZoomOut": "Verkleinern",
      "NavigationControl.ResetBearing": "Nach Norden ausrichten",
      "AttributionControl.ToggleAttribution": "Quellenangaben ein- oder ausblenden",
      "AttributionControl.MapFeedback": "Rückmeldung zur Karte",
      "LogoControl.Title": "MapLibre-Logo",
      "Map.Title": "Karte",
      "Marker.Title": "Kartenmarkierung",
    },
  });
  const mapReady = new Promise<void>((resolve) => {
    map.on("load", () => resolve());
    if (map.loaded()) resolve();
  });
  const mapResizeObserver = new ResizeObserver(() => map.resize());
  mapResizeObserver.observe(map.getContainer());

  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }));

  const modal = new VideoModal();
  let markers: MarkerHandle[] = [];
  let regionMarkers: MarkerHandle[] = [];

  modal.setOnClose(() => {
    clearActiveFeature(map);
    regionMarkers.forEach(({ marker }) => marker.getElement().removeAttribute("data-selected"));
  });

  const featureGroups = await loadVideos();
  const lookup = buildVideoLookup(featureGroups);
  document.body.append(createVideoList(featureGroups, (group, index) => {
    clearActiveFeature(map);
    regionMarkers.forEach(({ marker }) => marker.getElement().removeAttribute("data-selected"));
    modal.open(group, index);
  }));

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
    regionMarkers.forEach(({ key, marker }) => {
      marker.getElement().toggleAttribute("data-selected", activeTarget?.sourceId === REGION_SOURCE_ID && key === featureKey);
    });
    if (activeTarget) {
      setActiveFeature(
        map,
        activeTarget.sourceId,
        activeTarget.featureId,
        activeTarget.sourceLayer
      );
    } else {
      clearActiveFeature(map);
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

  map.on("zoomend", () => {
    updateLayerVisibility(map);
    updateMarkerVisibility(regionMarkers, markers, map.getZoom());
  });
  map.on("zoom", () => {
    updateMarkerVisibility(regionMarkers, markers, map.getZoom());
  });

  window.addEventListener("beforeunload", () => {
    destroyMarkers(markers);
    destroyMarkers(regionMarkers);
    mapResizeObserver.disconnect();
    map.remove();
  });

  await mapReady;
  ensureFeatureLayers(map);
  updateLayerVisibility(map);
  updateFeatureData(map, lookup);
  markers = createCityMarkers(map, lookup, (key) => handleFeatureClick(key));
  regionMarkers = createRegionMarkers(map, lookup, (key) => {
    handleFeatureClick(key, { sourceId: REGION_SOURCE_ID, featureId: key });
  });
  updateMarkerVisibility(regionMarkers, markers, map.getZoom());
}

void bootstrap().catch((error) => {
  console.error("Failed to bootstrap dwik-map", error);
});

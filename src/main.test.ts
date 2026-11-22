// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LoadedFeatureVideos } from "./types";

const groups: LoadedFeatureVideos[] = [
  { feature: { level: "region", osmType: "relation", osmId: "1", name: "Region", center: [1, 2] }, videos: [{ id: "region", title: "Region", thumbnail: "", videoUrl: "" }] },
  { feature: { level: "city", osmType: "node", osmId: "2", name: "City", center: [1, 2] }, videos: [{ id: "city", title: "City", thumbnail: "", videoUrl: "" }] },
  { feature: { level: "country", osmType: "relation", osmId: "3", name: "Country", countryIso3: "DEU", continent: "Europe" }, videos: [{ id: "country", title: "Country", thumbnail: "", videoUrl: "" }] },
];

async function setup() {
  vi.resetModules();
  let resolveData!: (groups: LoadedFeatureVideos[]) => void;
  const data = new Promise<LoadedFeatureVideos[]>(resolve => { resolveData = resolve; });
  const events = new Map<string, Array<(...args: any[]) => void>>();
  let loaded = false;
  const map = {
    on: vi.fn((event: string, layerOrCallback: string | ((...args: any[]) => void), callback?: (...args: any[]) => void) => {
      const key = typeof layerOrCallback === "string" ? `${event}:${layerOrCallback}` : event;
      events.set(key, [...(events.get(key) ?? []), callback ?? layerOrCallback as (...args: any[]) => void]);
    }),
    loaded: () => loaded,
    addControl: vi.fn(), getContainer: () => document.body, resize: vi.fn(),
    getZoom: () => 4, getCanvas: () => document.createElement("canvas"), remove: vi.fn(),
  };
  const emit = (event: string, payload?: unknown) => events.get(event)?.forEach(callback => callback(payload));
  const mapLoad = () => { loaded = true; emit("load"); };
  const region = document.createElement("button");
  let regionSelect!: (key: string) => void;
  let citySelect!: (key: string) => void;
  let listSelect!: (group: LoadedFeatureVideos, index: number) => void;
  const modalOpen = vi.fn();
  const ensure = vi.fn();
  const updateData = vi.fn();
  const updateMarkers = vi.fn();
  const createCities = vi.fn((_map, _lookup, callback) => { citySelect = callback; return []; });
  const createRegions = vi.fn((_map, _lookup, callback) => {
    regionSelect = callback;
    return [{ key: "relation:1", marker: { getElement: () => region, remove: vi.fn() } }];
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.doMock("maplibre-gl", () => ({ default: { Map: class { constructor() { return map; } }, NavigationControl: class {} } }));
  vi.doMock("./data/videos", () => ({
    loadVideos: () => data,
    buildVideoLookup: () => new Map([["relation:1", groups[0]], ["node:2", groups[1]], ["relation:3", groups[2]]]),
    countryFeatureKeyForIso3: () => "relation:3",
  }));
  vi.doMock("./map/layers", () => ({
    COUNTRY_AREA_LAYER_ID: "countries", REGION_SOURCE_ID: "regions",
    ensureFeatureLayers: ensure, updateFeatureData: updateData,
    updateLayerVisibility: vi.fn(), setActiveFeature: vi.fn(), clearActiveFeature: vi.fn(),
  }));
  vi.doMock("./ui/markers", () => ({
    createCityMarkers: createCities,
    createRegionMarkers: createRegions,
    destroyMarkers: vi.fn(), updateMarkerVisibility: updateMarkers,
  }));
  vi.doMock("./ui/video-modal", () => ({ VideoModal: class {
    setOnClose() {}
    open = modalOpen;
  } }));
  vi.doMock("./ui/video-list", () => ({
    createVideoList: (_groups: unknown, callback: typeof listSelect) => {
      listSelect = callback;
      return document.createElement("aside");
    },
  }));
  await import("./main");
  const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
  return { mapLoad, resolveData, flush, ensure, updateData, createCities, createRegions, emit, region, modalOpen, updateMarkers,
    selectRegion: () => regionSelect("relation:1"),
    selectCity: () => citySelect("node:2"),
    selectList: () => listSelect(groups[0], 0) };
}

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe("map bootstrap", () => {
  it.each(["map-first", "data-first"])("initializes once when %s completes first", async (order) => {
    const app = await setup();
    if (order === "map-first") { app.mapLoad(); app.resolveData(groups); }
    else { app.resolveData(groups); await app.flush(); app.mapLoad(); }
    await app.flush();
    app.mapLoad();
    await app.flush();
    expect(app.ensure).toHaveBeenCalledTimes(1);
    expect(app.updateData).toHaveBeenCalledTimes(1);
    expect(app.createCities).toHaveBeenCalledTimes(1);
    expect(app.createRegions).toHaveBeenCalledTimes(1);
  });

  it("clears selected region labels when city, country or list entries open", async () => {
    const app = await setup();
    app.resolveData(groups);
    await app.flush();
    app.mapLoad();
    await app.flush();
    app.selectRegion();
    expect(app.region.hasAttribute("data-selected")).toBe(true);
    app.selectCity();
    expect(app.region.hasAttribute("data-selected")).toBe(false);
    app.selectRegion();
    app.emit("click:countries", { features: [{ id: 3, properties: { ADM0_A3: "DEU" } }] });
    expect(app.region.hasAttribute("data-selected")).toBe(false);
    app.selectRegion();
    app.selectList();
    expect(app.region.hasAttribute("data-selected")).toBe(false);
  });

  it("updates marker visibility during zoom, not only after scrolling finishes", async () => {
    const app = await setup();
    app.resolveData(groups);
    await app.flush();
    app.mapLoad();
    await app.flush();
    app.updateMarkers.mockClear();
    app.emit("zoom");
    expect(app.updateMarkers).toHaveBeenCalledOnce();
  });
});

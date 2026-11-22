import { describe, expect, it, vi } from "vitest";
import videosJson from "../../data/videos.json?raw";
import type { Map as MapLibreMap, GeoJSONSource } from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";

import { buildVideoLookup, loadVideos } from "./videos";
import {
  COUNTRY_AREA_LAYER_ID,
  REGION_SOURCE_ID,
  clearActiveFeature,
  ensureFeatureLayers,
  setActiveFeature,
  updateFeatureData,
} from "../map/layers";
import type {
  FeatureKey,
  FeatureVideos,
  VideoEntry,
  VideoLookupMap,
} from "../types";

const createVideo = (overrides: Partial<VideoEntry> = {}): VideoEntry => ({
  id: overrides.id ?? "video-id",
  title: overrides.title ?? "Sample Title",
  videoUrl: overrides.videoUrl ?? "https://www.youtube.com/watch?v=sample",
  thumbnail: overrides.thumbnail ?? "https://example.com/thumb.jpg",
  youtubeVideoId: overrides.youtubeVideoId ?? "sample",
  publishedAt: overrides.publishedAt,
  description: overrides.description,
});

const sampleGroups: FeatureVideos[] = [
  {
    feature: {
      osmId: "100",
      osmType: "relation",
      level: "country",
      name: "Sample Country",
      isoA3: "AFG",
      center: [10, 20],
    },
    videos: [
      createVideo({
        id: "country-video-1",
        title: "Country Overview",
        videoUrl: "https://www.youtube.com/watch?v=country",
        thumbnail: "https://example.com/thumb-country.jpg",
        youtubeVideoId: "country",
      }),
    ],
  },
  {
    feature: {
      osmId: "200",
      osmType: "relation",
      level: "city",
      name: "Sample City",
      center: [30, 40],
    },
    videos: [
      createVideo({
        id: "city-video-1",
        title: "City Ride Along",
        videoUrl: "https://www.youtube.com/watch?v=city",
        thumbnail: "https://example.com/thumb-city.jpg",
        youtubeVideoId: "city",
      }),
    ],
  },
  {
    feature: {
      osmId: "300",
      osmType: "relation",
      level: "region",
      name: "Sample Region",
      center: [50, 60],
    },
    videos: [
      createVideo({
        id: "region-video-1",
        title: "Regional Cuisine",
        videoUrl: "https://www.youtube.com/watch?v=abc123",
        thumbnail: "https://example.com/thumb-region.jpg",
        youtubeVideoId: "abc123",
      }),
      createVideo({
        id: "region-video-2",
        title: "More Regional Stories",
        videoUrl: "https://www.youtube.com/watch?v=def456",
        thumbnail: "https://example.com/thumb-region-2.jpg",
        youtubeVideoId: "def456",
      }),
    ],
  },
];

describe("buildVideoLookup", () => {
  it("groups entries by feature key", () => {
    const lookup = buildVideoLookup(structuredClone(sampleGroups));
    expect(lookup.size).toBe(3);
    expect(lookup.get("relation:100")?.videos).toHaveLength(1);
    expect(lookup.get("relation:300")?.videos).toHaveLength(2);
  });
});

it("classifies Germany as a country for polygon highlighting", () => {
  const groups = JSON.parse(videosJson) as FeatureVideos[];
  const germany = groups.find(
    ({ feature }) =>
      feature.osmType === "relation" && feature.osmId === "51477"
  );

  expect(germany?.feature).toMatchObject({
    level: "country",
    name: "Germany",
  });
});

describe("updateFeatureData", () => {
  it("adds country polygons without rendering country point circles", () => {
    const addLayer = vi.fn();
    const mapStub = {
      getLayer: vi.fn((id: string) =>
        id === "dwik-borders" ? {} : undefined
      ),
      getSource: vi.fn(() => undefined),
      addSource: vi.fn(),
      addLayer,
    } as unknown as MapLibreMap;

    ensureFeatureLayers(mapStub);

    const addedLayers = addLayer.mock.calls.map(([layer]) => layer);
    expect(addedLayers).toContainEqual(
      expect.objectContaining({
        id: COUNTRY_AREA_LAYER_ID,
        type: "fill",
        source: "dwik-base",
        "source-layer": "countries",
      })
    );
    expect(addedLayers.filter((layer) => layer.type === "circle")).toHaveLength(
      1
    );
    expect(addLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: COUNTRY_AREA_LAYER_ID }),
      "dwik-borders"
    );
  });

  it("filters country polygons by ISO code and keeps region point data", () => {
    const regionSetData = vi.fn();
    const regionSource = { setData: regionSetData } as unknown as GeoJSONSource;

    const mapStub = {
      getSource: vi.fn((id: string) => {
        if (id === REGION_SOURCE_ID) return regionSource;
        return undefined;
      }),
      getLayer: vi.fn((id: string) =>
        id === COUNTRY_AREA_LAYER_ID ? {} : undefined
      ),
      setFilter: vi.fn(),
      setPaintProperty: vi.fn(),
    } as unknown as MapLibreMap;

    const lookup = buildVideoLookup(structuredClone(sampleGroups));
    updateFeatureData(mapStub, lookup);

    expect(regionSource.setData).toHaveBeenCalledTimes(1);

    const [[regionCollection]] = regionSetData.mock.calls as unknown as [
      [FeatureCollection<Point>]
    ];

    expect(regionCollection.features).toHaveLength(1);
    expect(regionCollection.features[0].id).toBe("relation:300");
    expect(mapStub.setFilter).toHaveBeenCalledWith(
      COUNTRY_AREA_LAYER_ID,
      ["match", ["get", "ADM0_A3"], ["AFG"], true, false]
    );
    expect(mapStub.setPaintProperty).toHaveBeenCalledWith(
      COUNTRY_AREA_LAYER_ID,
      "fill-color",
      ["match", ["get", "ADM0_A3"], "AFG", "#BDB2FF", "rgba(0, 0, 0, 0)"]
    );
  });

  it("loads the explicit ISO-3 mapping onto country features only", async () => {
    const inputGroups = structuredClone(sampleGroups);
    inputGroups[0].feature.osmId = "303427";
    Reflect.deleteProperty(inputGroups[0].feature, "isoA3");
    Reflect.deleteProperty(inputGroups[2].feature, "isoA3");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const body = String(input).endsWith("country-iso-codes.json")
        ? { "303427": "AFG" }
        : inputGroups;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const groups = await loadVideos();

      expect(Reflect.get(groups[0].feature, "isoA3")).toBe("AFG");
      expect(Reflect.get(groups[2].feature, "isoA3")).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("resolves country clicks by ISO-3 and ignores regions", async () => {
    const module = await import("./videos");
    const helper = Reflect.get(module, "countryFeatureKeyForIso3") as
      | ((
          isoA3: string | undefined,
          lookup: VideoLookupMap
        ) => FeatureKey | undefined)
      | undefined;
    expect(helper).toBeTypeOf("function");

    if (!helper) return;

    const lookup = buildVideoLookup(structuredClone(sampleGroups));
    const regionFeature = lookup.get("relation:300")?.feature;
    if (!regionFeature) {
      throw new Error("Missing region fixture");
    }
    regionFeature.isoA3 = "JPN";

    expect(helper("AFG", lookup)).toBe("relation:100");
    expect(helper("JPN", lookup)).toBeUndefined();
    expect(helper("XXX", lookup)).toBeUndefined();
  });

  it("sets and clears selection on the vector country source layer", () => {
    const setFeatureState = vi.fn();
    const mapStub = { setFeatureState } as unknown as MapLibreMap;

    setActiveFeature(mapStub, "dwik-base", 129, "countries");
    expect(setFeatureState).toHaveBeenNthCalledWith(
      1,
      { source: "dwik-base", sourceLayer: "countries", id: 129 },
      { selected: true }
    );

    clearActiveFeature(mapStub);
    expect(setFeatureState).toHaveBeenNthCalledWith(
      2,
      { source: "dwik-base", sourceLayer: "countries", id: 129 },
      { selected: false }
    );
  });
});

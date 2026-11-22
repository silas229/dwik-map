import { describe, expect, it, vi } from "vitest";
import videosJson from "../../data/videos.json?raw";
import countryIsoCodesJson from "../../data/country-iso-codes.json?raw";
import type { Map as MapLibreMap, GeoJSONSource } from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";

import {
  buildVideoLookup,
  countryFeatureKeyForIso3,
  loadVideos,
} from "./videos";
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
      countryIso3: "AFG",
      continent: "Asia",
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
      countryIso3: "AFG",
      continent: "Asia",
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
      countryIso3: "AFG",
      continent: "Asia",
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

  it("uses stable synthetic keys for world and continent scopes", () => {
    const broadGroups: FeatureVideos[] = [
      {
        feature: { level: "world", name: "World" },
        videos: [createVideo({ id: "world111111" })],
      },
      {
        feature: {
          level: "continent",
          name: "Europe",
          continent: "Europe",
        },
        videos: [createVideo({ id: "europe11111" })],
      },
    ];

    const lookup = buildVideoLookup(broadGroups);
    expect(lookup.get("scope:world")?.videos).toHaveLength(1);
    expect(lookup.get("scope:continent:Europe")?.videos).toHaveLength(1);
  });
});

describe("loadVideos", () => {
  it("resolves Germany's country polygon from the actual legacy dataset", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const body = String(input).endsWith("country-iso-codes.json")
        ? JSON.parse(countryIsoCodesJson)
        : JSON.parse(videosJson);
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const groups = await loadVideos();
      const germany = groups.find(
        ({ feature }) =>
          feature.level === "country" &&
          feature.osmType === "relation" &&
          feature.osmId === "51477"
      );

      expect(germany?.feature).toMatchObject({
        level: "country",
        name: "Germany",
        countryIso3: "DEU",
      });
      expect(
        germany && Reflect.get(germany.feature, "continent")
      ).toBeUndefined();
      expect(
        buildVideoLookup(groups).get("relation:51477")?.feature
      ).toMatchObject({
        countryIso3: "DEU",
      });
      const setFilter = vi.fn();
      const mapStub = {
        getSource: vi.fn(() => undefined),
        getLayer: vi.fn((id: string) =>
          id === COUNTRY_AREA_LAYER_ID ? {} : undefined
        ),
        setFilter,
        setPaintProperty: vi.fn(),
      } as unknown as MapLibreMap;
      updateFeatureData(mapStub, buildVideoLookup(groups));
      const [[, countryFilter]] = setFilter.mock.calls as unknown as [
        [string, unknown[]],
      ];
      expect(countryFilter).toEqual([
        "match",
        ["get", "ADM0_A3"],
        expect.arrayContaining(["DEU"]),
        true,
        false,
      ]);
    } finally {
      warning.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("rejects a country ISO-3 value that disagrees with its verified relation", async () => {
    const inputGroups = structuredClone(sampleGroups);
    const countryFeature = inputGroups[0].feature;
    if (countryFeature.level !== "country") {
      throw new Error("Missing country fixture");
    }
    countryFeature.countryIso3 = "DEU";
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const body = String(input).endsWith("country-iso-codes.json")
        ? { "100": "AFG" }
        : inputGroups;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(loadVideos()).rejects.toThrow(/does not match.*AFG/i);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each([
    { osmType: "relation" as const, mappings: {}, suppliedIso3: "AFG" },
    { osmType: "relation" as const, mappings: {}, suppliedIso3: "invalid" },
    { osmType: "way" as const, mappings: { "100": "AFG" }, suppliedIso3: "AFG" },
    { osmType: "node" as const, mappings: { "100": "AFG" }, suppliedIso3: "AFG" },
  ])(
    "skips a supplied country ISO-3 without a verified $osmType mapping",
    async ({ osmType, mappings, suppliedIso3 }) => {
      const inputGroups = structuredClone(sampleGroups.slice(0, 1));
      const countryFeature = inputGroups[0].feature;
      if (countryFeature.level !== "country") {
        throw new Error("Missing country fixture");
      }
      countryFeature.osmType = osmType;
      countryFeature.countryIso3 = suppliedIso3;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) =>
          new Response(JSON.stringify(
            String(input).endsWith("country-iso-codes.json")
              ? mappings
              : inputGroups
          ))
        )
      );
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});

      try {
        const groups = await loadVideos();
        const lookup = buildVideoLookup(groups);
        const mapStub = {
          getSource: vi.fn(() => undefined),
          getLayer: vi.fn(() => ({})),
          setFilter: vi.fn(),
          setPaintProperty: vi.fn(),
        } as unknown as MapLibreMap;
        updateFeatureData(mapStub, lookup);

        expect(Reflect.get(groups[0].feature, "countryIso3")).toBeUndefined();
        expect(warning).toHaveBeenCalledWith(
          expect.stringContaining(
            `No ISO-3 mapping for country feature ${osmType}:100`
          )
        );
        expect(countryFeatureKeyForIso3("AFG", lookup)).toBeUndefined();
        expect(mapStub.setFilter).toHaveBeenCalledWith(
          COUNTRY_AREA_LAYER_ID,
          ["==", ["get", "ADM0_A3"], ""]
        );
      } finally {
        warning.mockRestore();
        vi.unstubAllGlobals();
      }
    }
  );

  it("uses a supplied country ISO-3 when its relation mapping verifies it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        new Response(JSON.stringify(
          String(input).endsWith("country-iso-codes.json")
            ? { "100": "AFG" }
            : sampleGroups.slice(0, 1)
        ))
      )
    );

    try {
      const groups = await loadVideos();
      const lookup = buildVideoLookup(groups);
      expect(groups[0].feature).toMatchObject({ countryIso3: "AFG" });
      expect(countryFeatureKeyForIso3("AFG", lookup)).toBe("relation:100");
      const mapStub = {
        getSource: vi.fn(() => undefined),
        getLayer: vi.fn(() => ({})),
        setFilter: vi.fn(),
        setPaintProperty: vi.fn(),
      } as unknown as MapLibreMap;
      updateFeatureData(mapStub, lookup);
      expect(mapStub.setFilter).toHaveBeenCalledWith(
        COUNTRY_AREA_LAYER_ID,
        ["match", ["get", "ADM0_A3"], ["AFG"], true, false]
      );
    } finally {
      vi.unstubAllGlobals();
    }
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

    const broadGroups: FeatureVideos[] = [
      ...structuredClone(sampleGroups),
      {
        feature: { level: "world", name: "World" },
        videos: [createVideo({ id: "world111111" })],
      },
      {
        feature: {
          level: "continent",
          name: "Europe",
          continent: "Europe",
        },
        videos: [createVideo({ id: "europe11111" })],
      },
    ];
    const lookup = buildVideoLookup(broadGroups);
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
    expect(regionCollection.features).toHaveLength(1);
    expect(regionCollection.features[0].id).toBe("relation:300");
  });

  it("loads the explicit ISO-3 mapping onto country features only", async () => {
    const inputGroups = structuredClone(sampleGroups);
    const countryFeature = inputGroups[0].feature;
    if (countryFeature.level !== "country") {
      throw new Error("Missing country fixture");
    }
    countryFeature.osmId = "303427";
    Reflect.deleteProperty(countryFeature, "countryIso3");
    Reflect.deleteProperty(inputGroups[2].feature, "countryIso3");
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

      expect(Reflect.get(groups[0].feature, "countryIso3")).toBe("AFG");
      expect(Reflect.get(groups[2].feature, "countryIso3")).toBeUndefined();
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

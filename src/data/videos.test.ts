import { describe, expect, it, vi } from "vitest";
import type { Map as MapLibreMap, GeoJSONSource } from "maplibre-gl";
import type { FeatureCollection, Point } from "geojson";

import { buildVideoLookup } from "./videos";
import {
  COUNTRY_SOURCE_ID,
  REGION_SOURCE_ID,
  updateFeatureData,
} from "../map/layers";
import type { FeatureVideos, VideoEntry } from "../types";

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
    const lookup = buildVideoLookup(sampleGroups);
    expect(lookup.size).toBe(3);
    expect(lookup.get("relation:100")?.videos).toHaveLength(1);
    expect(lookup.get("relation:300")?.videos).toHaveLength(2);
  });
});

describe("updateFeatureData", () => {
  it("writes grouped feature collections to map sources", () => {
    const countrySetData = vi.fn();
    const regionSetData = vi.fn();
    const countrySource = {
      setData: countrySetData,
    } as unknown as GeoJSONSource;
    const regionSource = { setData: regionSetData } as unknown as GeoJSONSource;

    const mapStub = {
      getSource: vi.fn((id: string) => {
        if (id === COUNTRY_SOURCE_ID) return countrySource;
        if (id === REGION_SOURCE_ID) return regionSource;
        return undefined;
      }),
    } as unknown as MapLibreMap;

    const lookup = buildVideoLookup(sampleGroups);
    updateFeatureData(mapStub, lookup);

    expect(countrySource.setData).toHaveBeenCalledTimes(1);
    expect(regionSource.setData).toHaveBeenCalledTimes(1);

    const [[countryCollection]] = countrySetData.mock.calls as unknown as [
      [FeatureCollection<Point>]
    ];
    const [[regionCollection]] = regionSetData.mock.calls as unknown as [
      [FeatureCollection<Point>]
    ];

    expect(countryCollection.features).toHaveLength(1);
    expect(regionCollection.features).toHaveLength(1);
    expect(countryCollection.features[0].id).toBe("relation:100");
    expect(regionCollection.features[0].id).toBe("relation:300");
  });
});

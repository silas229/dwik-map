import { describe, expect, it, vi } from "vitest";

import { syncVideoCatalog } from "./catalog-sync";
import type { VideoDatasetGroup } from "../src/types";

const existingGroups: VideoDatasetGroup[] = [
  {
    feature: {
      level: "world",
      name: "World",
    },
    videos: [
      {
        id: "world-video",
        title: "World",
        videoUrl: "https://www.youtube.com/watch?v=world-video",
        thumbnail: "world.jpg",
      },
    ],
  },
  {
    feature: {
      level: "continent",
      name: "Europe",
      continent: "Europe",
    },
    videos: [
      {
        id: "europe-video",
        title: "Europe",
        videoUrl: "https://www.youtube.com/watch?v=europe-video",
        thumbnail: "europe.jpg",
      },
    ],
  },
  {
    feature: {
      osmId: "1",
      osmType: "relation",
      level: "city",
      name: "Paris",
    },
    videos: [
      {
        id: "old-upload",
        title: "An older upload",
        videoUrl: "https://www.youtube.com/watch?v=old-upload",
        thumbnail: "old.jpg",
      },
    ],
  },
];

const newVideo = {
  id: "new-upload",
  title: "Paris",
  description: "New video",
  thumbnail: "new.jpg",
};

const classification = {
  name: "France",
  entityType: "country" as const,
  searchQuery: "France",
  countryCode: "fr",
  countryIso3: "FRA",
  continent: "Europe" as const,
};

describe("syncVideoCatalog", () => {
  it("preserves old uploads and list-only groups while adding only new IDs", async () => {
    const saved: VideoDatasetGroup[][] = [];
    const classify = vi.fn(async () => classification);
    const groups = await syncVideoCatalog({
      readCatalog: async () => structuredClone(existingGroups),
      fetchVideos: async () => [
        newVideo,
        { ...newVideo },
      ],
      classify,
      resolve: async () => ({
        osmId: "2",
        osmType: "relation",
        level: "country",
        name: "France",
      }),
      writeCatalog: async (catalog) => {
        saved.push(catalog);
      },
    });

    expect(groups.slice(0, 3)).toEqual(existingGroups);
    expect(groups[2].videos.map(({ id }) => id)).toEqual(["old-upload"]);
    expect(groups[3]).toMatchObject({
      feature: {
        osmId: "2",
        osmType: "relation",
        level: "country",
        name: "France",
        countryIso3: "FRA",
        continent: "Europe",
      },
      videos: [{ id: "new-upload" }],
    });
    expect(saved).toHaveLength(1);
    expect(saved[0][0].videos[0].id).toBe("world-video");
    expect(classify).toHaveBeenCalledOnce();
  });

  it.each(["classification", "lookup"] as const)(
    "does not write the catalog when a new video's %s fails",
    async (failure) => {
      const writeCatalog = vi.fn(async () => {});
      await expect(
        syncVideoCatalog({
          readCatalog: async () => structuredClone(existingGroups),
          fetchVideos: async () => [newVideo],
          classify: async () => {
            if (failure === "classification") {
              throw new Error("classification failed");
            }
            return classification;
          },
          resolve: async () => {
            throw new Error("lookup failed");
          },
          writeCatalog,
        })
      ).rejects.toThrow(`${failure} failed`);

      expect(writeCatalog).not.toHaveBeenCalled();
    }
  );

  it("does not write when a new video cannot be classified", async () => {
    const writeCatalog = vi.fn(async () => {});
    await expect(
      syncVideoCatalog({
        readCatalog: async () => structuredClone(existingGroups),
        fetchVideos: async () => [newVideo],
        classify: async () => null,
        resolve: async () => null,
        writeCatalog,
      })
    ).rejects.toThrow("Could not classify newly fetched video new-upload");
    expect(writeCatalog).not.toHaveBeenCalled();
  });

  it("rejects conflicting metadata for an existing OSM key without writing", async () => {
    const writeCatalog = vi.fn(async () => {});
    await expect(
      syncVideoCatalog({
        readCatalog: async () => [
          {
            feature: {
              osmId: "1",
              osmType: "relation",
              level: "country",
              name: "Existing feature",
              countryIso3: "DEU",
              continent: "Europe",
            },
            videos: [],
          },
        ],
        fetchVideos: async () => [newVideo],
        classify: async () => classification,
        resolve: async () => ({
          osmId: "1",
          osmType: "relation",
          level: "country",
          name: "France",
        }),
        writeCatalog,
      })
    ).rejects.toThrow(/conflicting.*metadata/i);
    expect(writeCatalog).not.toHaveBeenCalled();
  });

  it("keeps a legacy mapped group without metadata when adding a matching video", async () => {
    const legacy = existingGroups[2];
    const groups = await syncVideoCatalog({
      readCatalog: async () => [structuredClone(legacy)],
      fetchVideos: async () => [newVideo],
      classify: async () => ({
        ...classification,
        entityType: "city",
        countryIso3: "FRA",
      }),
      resolve: async () => ({
        osmId: "1",
        osmType: "relation",
        level: "city",
        name: "Paris",
      }),
      writeCatalog: async () => {},
    });

    expect(groups[0].feature).toEqual(legacy.feature);
    expect(groups[0].videos.map(({ id }) => id)).toEqual([
      "old-upload",
      "new-upload",
    ]);
  });

  it("recognizes legacy YouTube IDs to avoid duplicating an existing video", async () => {
    const groupsWithLegacyId = structuredClone(existingGroups);
    groupsWithLegacyId[2].videos.push({
      id: "legacy-record-id",
      title: "Existing upload",
      videoUrl: "https://www.youtube.com/watch?v=new-upload",
      thumbnail: "legacy.jpg",
      youtubeVideoId: "new-upload",
    } as (typeof groupsWithLegacyId)[number]["videos"][number]);
    const classify = vi.fn(async () => classification);
    const writeCatalog = vi.fn(async () => {});

    await syncVideoCatalog({
      readCatalog: async () => groupsWithLegacyId,
      fetchVideos: async () => [newVideo],
      classify,
      resolve: async () => null,
      writeCatalog,
    });

    expect(classify).not.toHaveBeenCalled();
    expect(writeCatalog).not.toHaveBeenCalled();
  });

  it("does not write a partially processed batch when a lookup has no result", async () => {
    const writeCatalog = vi.fn(async () => {});
    const resolve = vi.fn()
      .mockResolvedValueOnce({
        osmId: "2",
        osmType: "relation",
        level: "country",
        name: "France",
      })
      .mockResolvedValueOnce(null);
    await expect(
      syncVideoCatalog({
        readCatalog: async () => structuredClone(existingGroups),
        fetchVideos: async () => [newVideo, { ...newVideo, id: "unresolved" }],
        classify: async () => classification,
        resolve,
        writeCatalog,
      })
    ).rejects.toThrow(/unresolved/);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(writeCatalog).not.toHaveBeenCalled();
  });
});

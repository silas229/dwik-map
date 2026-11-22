// @vitest-environment node
import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  FeatureVideos,
  MappedFeature,
  OsmFeature,
  VideoDatasetGroup,
  VideoEntry,
} from "../src/types";
import {
  parseWriteFlag,
  reclassifyCatalog,
  validateReclassifiedCatalog,
  writeReclassifiedCatalog,
  type ReclassificationServices,
  type VideoClassification,
} from "./reclassification";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    writeFile: vi.fn(actual.writeFile),
    rename: vi.fn(actual.rename),
  };
});

type LegacyVideo = VideoEntry & {
  youtubeVideoId: string;
  sourceMetadata?: { channel: string };
};

const video = (id: string, extras: Partial<LegacyVideo> = {}): LegacyVideo => ({
  id,
  title: `Title ${id}`,
  description: `Description ${id}`,
  videoUrl: `https://www.youtube.com/watch?v=${id}`,
  thumbnail: `https://img.example/${id}.jpg`,
  publishedAt: "2025-01-02T03:04:05Z",
  youtubeVideoId: id,
  ...extras,
});

const strictVideo = (id: string): VideoEntry => {
  const { youtubeVideoId: _legacyId, ...entry } = video(id);
  return entry;
};

const legacyGroups = (
  videos: LegacyVideo[] = [video("abcdefghijk")]
): VideoDatasetGroup[] => [
  {
    feature: {
      level: "city",
      osmId: "1",
      osmType: "relation",
      name: "Old city",
    },
    videos,
  },
];

const mappedFeature = (
  overrides: Partial<MappedFeature> = {}
): MappedFeature => ({
  level: "city",
  name: "New city",
  osmId: "42",
  osmType: "relation",
  countryIso3: "DEU",
  continent: "Europe",
  center: [13.4, 52.5],
  ...overrides,
});

const services = (
  classification: VideoClassification,
  resolved: OsmFeature | null = {
    level: "city",
    name: "New city",
    osmId: "42",
    osmType: "relation",
    center: [13.4, 52.5],
  }
): ReclassificationServices => ({
  classify: vi.fn(async () => classification),
  resolveOsmFeature: vi.fn(async () => resolved),
});

const mappedClassification: VideoClassification = {
  level: "city",
  name: "New city",
  searchQuery: "New city, Germany",
  countryIso3: "DEU",
  continent: "Europe",
  countryCode: "de",
};

const temporaryDirectories: string[] = [];

afterEach(async () => {
  const actual =
    await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(writeFile).mockReset().mockImplementation(actual.writeFile);
  vi.mocked(rename).mockReset().mockImplementation(actual.rename);
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  );
});

describe("reclassifyCatalog", () => {
  it("creates a world group without resolving an OSM feature", async () => {
    const api = services({ level: "world", name: "World" });

    const result = await reclassifyCatalog(legacyGroups(), api);

    expect(result).toEqual([
      {
        feature: { level: "world", name: "World" },
        videos: [expect.objectContaining({ id: "abcdefghijk" })],
      },
    ]);
    expect(api.resolveOsmFeature).not.toHaveBeenCalled();
  });

  it("creates a continent group without resolving an OSM feature", async () => {
    const api = services({
      level: "continent",
      name: "Europe",
      continent: "Europe",
    });

    const result = await reclassifyCatalog(legacyGroups(), api);

    expect(result[0].feature).toEqual({
      level: "continent",
      name: "Europe",
      continent: "Europe",
    });
    expect(api.resolveOsmFeature).not.toHaveBeenCalled();
  });

  it("resolves mapped classifications and groups by the returned OSM identity", async () => {
    const api = services(mappedClassification);

    const result = await reclassifyCatalog(legacyGroups(), api);

    expect(api.resolveOsmFeature).toHaveBeenCalledTimes(1);
    expect(api.resolveOsmFeature).toHaveBeenCalledWith({
      searchQuery: "New city, Germany",
      name: "New city",
      level: "city",
      countryCode: "de",
    });
    expect(result[0].feature).toEqual(mappedFeature());
  });

  it("preserves every video field except the legacy duplicate ID", async () => {
    const entry = video("abcdefghijk", {
      sourceMetadata: { channel: "DW" },
    });
    const result = await reclassifyCatalog(
      legacyGroups([entry]),
      services(mappedClassification)
    );
    const outputVideo = result[0].videos[0] as VideoEntry & Record<string, unknown>;

    expect(result.flatMap((group) => group.videos.map(({ id }) => id))).toEqual([
      entry.id,
    ]);
    expect(outputVideo).toEqual({
      id: entry.id,
      title: entry.title,
      description: entry.description,
      videoUrl: entry.videoUrl,
      thumbnail: entry.thumbnail,
      publishedAt: entry.publishedAt,
      sourceMetadata: { channel: "DW" },
    });
    expect(outputVideo).not.toHaveProperty("youtubeVideoId");
  });

  it("rejects a legacy duplicate ID mismatch without classifying or mutating input", async () => {
    const groups = legacyGroups([video("abcdefghijk", { youtubeVideoId: "lmnopqrstuv" })]);
    const before = structuredClone(groups);
    const api = services({ level: "world", name: "World" });

    await expect(reclassifyCatalog(groups, api)).rejects.toThrow(/youtubeVideoId/i);

    expect(api.classify).not.toHaveBeenCalled();
    expect(groups).toEqual(before);
  });

  it("rejects the whole run on classifier or unresolved-feature failure without mutating input", async () => {
    const groups = legacyGroups();
    const before = structuredClone(groups);
    const classifierFailure: ReclassificationServices = {
      classify: vi.fn(async () => {
        throw new Error("classifier failed");
      }),
      resolveOsmFeature: vi.fn(async () => null),
    };
    const unresolved = services(mappedClassification, null);

    await expect(reclassifyCatalog(groups, classifierFailure)).rejects.toThrow(
      /abcdefghijk.*classifier failed/i
    );
    await expect(reclassifyCatalog(groups, unresolved)).rejects.toThrow(
      /could not resolve/i
    );
    expect(groups).toEqual(before);
  });

  it("includes the video ID and preserves the cause when classification throws", async () => {
    const failure = new Error("classifier unavailable");
    const api: ReclassificationServices = {
      classify: vi.fn(async () => {
        throw failure;
      }),
      resolveOsmFeature: vi.fn(async () => null),
    };

    await expect(reclassifyCatalog(legacyGroups(), api)).rejects.toMatchObject({
      message: expect.stringMatching(/abcdefghijk.*classifier unavailable/i),
      cause: failure,
    });
  });

  it("includes the video ID and preserves the cause when OSM resolution throws", async () => {
    const failure = new Error("OSM service unavailable");
    const api: ReclassificationServices = {
      classify: vi.fn(async () => mappedClassification),
      resolveOsmFeature: vi.fn(async () => {
        throw failure;
      }),
    };

    await expect(reclassifyCatalog(legacyGroups(), api)).rejects.toMatchObject({
      message: expect.stringMatching(/abcdefghijk.*OSM service unavailable/i),
      cause: failure,
    });
  });

  it("includes the video ID when the classifier returns an invalid shape", async () => {
    const api = services(
      { level: "city", name: "" } as unknown as VideoClassification
    );

    await expect(reclassifyCatalog(legacyGroups(), api)).rejects.toThrow(
      /abcdefghijk.*invalid.*classification/i
    );
    expect(api.resolveOsmFeature).not.toHaveBeenCalled();
  });

  it("isolates input groups from a classifier that mutates its arguments and fails", async () => {
    const groups = legacyGroups();
    const before = structuredClone(groups);
    const mutatingClassifier: ReclassificationServices = {
      classify: vi.fn(async (entry, currentFeature) => {
        entry.title = "mutated by classifier";
        currentFeature.name = "mutated feature";
        throw new Error("classifier failed after mutation");
      }),
      resolveOsmFeature: vi.fn(async () => null),
    };

    await expect(reclassifyCatalog(groups, mutatingClassifier)).rejects.toThrow(
      "classifier failed after mutation"
    );

    expect(groups).toEqual(before);
  });

  it("sorts videos newest-first after regrouping", async () => {
    const groups = legacyGroups([
      video("abcdefghijk", { publishedAt: "2024-01-01T00:00:00Z" }),
      video("lmnopqrstuv", { publishedAt: "2025-01-01T00:00:00Z" }),
    ]);

    const result = await reclassifyCatalog(groups, services(mappedClassification));

    expect(result[0].videos.map(({ id }) => id)).toEqual([
      "lmnopqrstuv",
      "abcdefghijk",
    ]);
  });
});

describe("validateReclassifiedCatalog", () => {
  const before = legacyGroups();
  const after: FeatureVideos[] = [
    { feature: mappedFeature(), videos: [video("abcdefghijk")] },
  ];

  it.each([
    ["duplicate", [{ ...after[0], videos: [...after[0].videos, video("abcdefghijk")] }]],
    ["missing", [{ ...after[0], videos: [] }]],
  ])("rejects a %s video ID", (_case, proposed) => {
    expect(() =>
      validateReclassifiedCatalog(
        before,
        proposed as unknown as FeatureVideos[]
      )
    ).toThrow(/video id/i);
  });

  it("rejects non-YouTube IDs that do not contain exactly 11 valid characters", () => {
    const invalid = [{ ...after[0], videos: [video("short")] }];
    expect(() =>
      validateReclassifiedCatalog(before, invalid as unknown as FeatureVideos[])
    ).toThrow(/11-character/i);
  });

  it("rejects a resolved OSM feature whose level differs from the requested level", async () => {
    const api = services(mappedClassification, {
      level: "region",
      name: "New city",
      osmId: "42",
      osmType: "relation",
    });

    await expect(reclassifyCatalog(before, api)).rejects.toThrow(
      /abcdefghijk.*level/i
    );
  });

  it("rejects inconsistent country or continent metadata for one OSM key", async () => {
    const groups: VideoDatasetGroup[] = [
      ...legacyGroups([video("abcdefghijk")]),
      {
        feature: {
          level: "city",
          osmId: "2",
          osmType: "node",
          name: "Old city 2",
        },
        videos: [video("lmnopqrstuv")],
      },
    ];
    const api: ReclassificationServices = {
      classify: vi.fn(async (entry: VideoEntry): Promise<VideoClassification> => ({
        ...mappedClassification,
        countryIso3: entry.id === "abcdefghijk" ? "DEU" : "FRA",
        continent: "Europe" as const,
      })),
      resolveOsmFeature: vi.fn(async (): Promise<OsmFeature> => ({
        level: "city",
        name: "New city",
        osmId: "42",
        osmType: "relation",
      })),
    };

    await expect(reclassifyCatalog(groups, api)).rejects.toThrow(
      /lmnopqrstuv.*country\/continent metadata/i
    );
  });

  it("rejects changes to non-geographic video metadata", () => {
    const changed = [
      { ...after[0], videos: [{ ...strictVideo("abcdefghijk"), title: "Changed" }] },
    ];

    expect(() => validateReclassifiedCatalog(before, changed)).toThrow(
      /metadata changed/i
    );
  });

  it("rejects a proposed catalog with multiple groups for the same feature key", () => {
    const input = legacyGroups([video("abcdefghijk"), video("lmnopqrstuv")]);
    const splitGroups: FeatureVideos[] = [
      { feature: mappedFeature(), videos: [strictVideo("abcdefghijk")] },
      {
        feature: mappedFeature({ countryIso3: "FRA" }),
        videos: [strictVideo("lmnopqrstuv")],
      },
    ];

    expect(() => validateReclassifiedCatalog(input, splitGroups)).toThrow(
      /duplicate feature key/i
    );
  });
});

describe("parseWriteFlag", () => {
  it("accepts only the optional --write flag", () => {
    expect(parseWriteFlag([])).toBe(false);
    expect(parseWriteFlag(["--write"])).toBe(true);
    expect(() => parseWriteFlag(["--force"])).toThrow(/unexpected argument/i);
    expect(() => parseWriteFlag(["--write", "--force"])).toThrow(
      /unexpected argument/i
    );
  });
});

describe("writeReclassifiedCatalog", () => {
  async function createCatalogFile() {
    const directory = path.resolve(
      "scripts",
      `.reclassification-test-${randomUUID()}`
    );
    temporaryDirectories.push(directory);
    await mkdir(directory, { recursive: true });
    const target = path.join(directory, "videos.json");
    const original = "{ user-edited bytes }\n";
    await writeFile(target, original, "utf8");
    return { directory, target, original };
  }

  it("leaves existing file bytes unchanged when validation fails", async () => {
    const { directory, target, original } = await createCatalogFile();
    const invalid = [
      {
        feature: { level: "city", name: "Missing mapped fields" },
        videos: [video("abcdefghijk")],
      },
    ];

    await expect(
      writeReclassifiedCatalog(
        target,
        legacyGroups(),
        invalid as unknown as FeatureVideos[]
      )
    ).rejects.toThrow();

    expect(await readFile(target, "utf8")).toBe(original);
    expect(await readdir(directory)).toEqual(["videos.json"]);
  });

  it.each(["write", "rename"] as const)(
    "leaves existing file bytes unchanged when atomic %s fails",
    async (failure) => {
      const actual =
        await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      const { directory, target, original } = await createCatalogFile();
      const strictResult: FeatureVideos[] = [
        { feature: mappedFeature(), videos: [strictVideo("abcdefghijk")] },
      ];
      vi.mocked(writeFile).mockImplementation(async (...args) => {
        await actual.writeFile(...args);
        if (failure === "write") throw new Error("write failed");
      });
      vi.mocked(rename).mockImplementation(async (...args) => {
        if (failure === "rename") {
          throw Object.assign(new Error("rename failed"), { code: "EEXIST" });
        }
        await actual.rename(...args);
      });

      await expect(
        writeReclassifiedCatalog(target, legacyGroups(), strictResult)
      ).rejects.toThrow(`${failure} failed`);

      expect(await readFile(target, "utf8")).toBe(original);
      expect(await readdir(directory)).toEqual(["videos.json"]);
    }
  );

  it("atomically replaces the file with the validated strict catalog", async () => {
    const { directory, target } = await createCatalogFile();
    const strictResult: FeatureVideos[] = [
      { feature: mappedFeature(), videos: [strictVideo("abcdefghijk")] },
    ];

    await writeReclassifiedCatalog(target, legacyGroups(), strictResult);

    expect(JSON.parse(await readFile(target, "utf8"))).toEqual(strictResult);
    expect(await readdir(directory)).toEqual(["videos.json"]);
  });
});

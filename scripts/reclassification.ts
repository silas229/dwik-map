import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { featureKeyFor } from "../src/data/feature-key";
import type {
  Continent,
  FeatureVideos,
  GeographicFeature,
  LegacyMappedFeature,
  MappedFeature,
  MappedVideoLevel,
  OsmFeature,
  RuntimeGeographicFeature,
  VideoDatasetGroup,
  VideoEntry,
} from "../src/types";
import type { OsmFeatureQuery } from "./osmnames";

export type VideoClassification =
  | { level: "world"; name: string }
  | { level: "continent"; name: string; continent: Continent }
  | {
      level: MappedVideoLevel;
      name: string;
      searchQuery: string;
      countryIso3: string;
      continent: Continent;
      countryCode?: string;
    };

export interface ReclassificationServices {
  classify(
    video: VideoEntry,
    currentFeature: RuntimeGeographicFeature
  ): Promise<VideoClassification>;
  resolveOsmFeature(query: OsmFeatureQuery): Promise<OsmFeature | null>;
}

const CONTINENTS: readonly Continent[] = [
  "Africa",
  "Antarctica",
  "Asia",
  "Europe",
  "North America",
  "Oceania",
  "South America",
];
const MAPPED_LEVELS: readonly MappedVideoLevel[] = [
  "country",
  "region",
  "city",
];
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const OSM_ID_PATTERN = /^[1-9]\d*$/;
const OSM_TYPES = ["relation", "way", "node"] as const;
const LEGACY_YOUTUBE_ID = "youtubeVideoId";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isContinent(value: unknown): value is Continent {
  return typeof value === "string" && CONTINENTS.includes(value as Continent);
}

function isMappedLevel(value: unknown): value is MappedVideoLevel {
  return (
    typeof value === "string" &&
    MAPPED_LEVELS.includes(value as MappedVideoLevel)
  );
}

function flattenedVideos(groups: readonly VideoDatasetGroup[]): VideoEntry[] {
  if (!Array.isArray(groups)) {
    throw new Error("Catalog must be an array of feature groups");
  }
  return groups.flatMap((group) => {
    if (!isRecord(group) || !Array.isArray(group.videos)) {
      throw new Error("Catalog contains an invalid feature group");
    }
    return group.videos.map((video) => {
      if (!isRecord(video)) {
        throw new Error("Catalog contains an invalid video entry");
      }
      const id = video.id;
      if (typeof id !== "string" || !VIDEO_ID_PATTERN.test(id)) {
        throw new Error(`Video ID must be an 11-character YouTube ID: ${id}`);
      }
      const legacyId = video[LEGACY_YOUTUBE_ID];
      if (legacyId !== undefined && legacyId !== id) {
        throw new Error(
          `Legacy youtubeVideoId does not match canonical video ID ${id}`
        );
      }
      return video as unknown as VideoEntry;
    });
  });
}

function indexUniqueVideos(
  videos: readonly VideoEntry[],
  catalogName: string
): Map<string, VideoEntry> {
  const byId = new Map<string, VideoEntry>();
  for (const video of videos) {
    if (byId.has(video.id)) {
      throw new Error(`Duplicate video ID in ${catalogName}: ${video.id}`);
    }
    byId.set(video.id, video);
  }
  return byId;
}

function withoutLegacyYoutubeId(video: VideoEntry): Record<string, unknown> {
  const copy = { ...video } as Record<string, unknown>;
  delete copy[LEGACY_YOUTUBE_ID];
  return copy;
}

function featureShapeIsValid(feature: unknown): feature is GeographicFeature {
  if (!isRecord(feature) || typeof feature.name !== "string" || !feature.name.trim()) {
    return false;
  }

  const fields = Object.keys(feature);
  if (feature.level === "world") {
    return fields.every((key) => key === "level" || key === "name");
  }
  if (feature.level === "continent") {
    return (
      isContinent(feature.continent) &&
      fields.every(
        (key) => key === "level" || key === "name" || key === "continent"
      )
    );
  }
  if (!isMappedLevel(feature.level)) return false;
  const allowedFields = new Set([
    "level",
    "name",
    "osmId",
    "osmType",
    "countryIso3",
    "continent",
    "center",
  ]);
  return (
    typeof feature.osmId === "string" &&
    OSM_ID_PATTERN.test(feature.osmId) &&
    typeof feature.osmType === "string" &&
    OSM_TYPES.includes(feature.osmType as (typeof OSM_TYPES)[number]) &&
    typeof feature.countryIso3 === "string" &&
    /^[A-Z]{3}$/.test(feature.countryIso3) &&
    isContinent(feature.continent) &&
    (feature.center === undefined ||
      (Array.isArray(feature.center) &&
        feature.center.length === 2 &&
        feature.center.every(
          (coordinate) =>
            typeof coordinate === "number" && Number.isFinite(coordinate)
        ))) &&
    fields.every((key) => allowedFields.has(key))
  );
}

function copyWithoutLegacyYoutubeId(video: VideoEntry): VideoEntry {
  const copy = { ...video } as VideoEntry & Record<string, unknown>;
  delete copy[LEGACY_YOUTUBE_ID];
  return copy;
}

function validateMediaMetadata(
  beforeById: ReadonlyMap<string, VideoEntry>,
  afterById: ReadonlyMap<string, VideoEntry>
): void {
  for (const [id, inputVideo] of beforeById) {
    const outputVideo = afterById.get(id);
    if (
      !outputVideo ||
      !isDeepStrictEqual(
        withoutLegacyYoutubeId(inputVideo),
        withoutLegacyYoutubeId(outputVideo)
      )
    ) {
      throw new Error(`Video metadata changed during reclassification: ${id}`);
    }
  }
}

export function validateReclassifiedCatalog(
  before: VideoDatasetGroup[],
  after: FeatureVideos[]
): void {
  const beforeById = indexUniqueVideos(flattenedVideos(before), "input catalog");
  const afterById = indexUniqueVideos(
    flattenedVideos(after as VideoDatasetGroup[]),
    "reclassified catalog"
  );
  if (
    beforeById.size !== afterById.size ||
    [...beforeById.keys()].some((id) => !afterById.has(id))
  ) {
    throw new Error("Reclassified catalog video IDs do not match the input");
  }

  const featureKeys = new Set<ReturnType<typeof featureKeyFor>>();
  for (const group of after) {
    if (!featureShapeIsValid(group.feature)) {
      throw new Error("Reclassified catalog contains an invalid geographic feature");
    }
    const key = featureKeyFor(group.feature);
    if (featureKeys.has(key)) {
      throw new Error(`Duplicate feature key in reclassified catalog: ${key}`);
    }
    featureKeys.add(key);
    for (const video of group.videos) {
      if (LEGACY_YOUTUBE_ID in video) {
        throw new Error("Reclassified videos must not include youtubeVideoId");
      }
    }
  }

  validateMediaMetadata(beforeById, afterById);
}

function copyFeature(
  resolved: OsmFeature,
  classification: Extract<VideoClassification, { level: MappedVideoLevel }>
): MappedFeature {
  if (resolved.level !== classification.level) {
    throw new Error(
      `Resolved OSM feature level ${resolved.level} does not match requested level ${classification.level}`
    );
  }
  return {
    ...resolved,
    countryIso3: classification.countryIso3,
    continent: classification.continent,
  };
}

function assertCompatibleFeature(
  existing: GeographicFeature | LegacyMappedFeature,
  incoming: MappedFeature
): void {
  if (existing.level !== incoming.level) {
    throw new Error(
      `Conflicting feature level for OSM key ${incoming.osmType}:${incoming.osmId}`
    );
  }
  if (
    (existing.countryIso3 !== undefined &&
      existing.countryIso3 !== incoming.countryIso3) ||
    (existing.continent !== undefined &&
      existing.continent !== incoming.continent)
  ) {
    throw new Error(
      `Conflicting country/continent metadata for OSM key ${incoming.osmType}:${incoming.osmId}`
    );
  }
}

function publishedTimestamp(video: VideoEntry): number {
  const timestamp = video.publishedAt ? Date.parse(video.publishedAt) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}

export async function reclassifyCatalog(
  groups: VideoDatasetGroup[],
  services: ReclassificationServices
): Promise<FeatureVideos[]> {
  const inputVideos = flattenedVideos(groups);
  indexUniqueVideos(inputVideos, "input catalog");
  const outputByKey = new Map<
    ReturnType<typeof featureKeyFor>,
    FeatureVideos
  >();

  for (const group of groups) {
    for (const inputVideo of group.videos) {
      const currentFeature = structuredClone(
        group.feature
      ) as RuntimeGeographicFeature;
      const classification = await services.classify(
        structuredClone(inputVideo),
        currentFeature
      );
      let feature: GeographicFeature;

      switch (classification.level) {
        case "world":
          feature = { level: "world", name: classification.name };
          break;
        case "continent":
          feature = {
            level: "continent",
            name: classification.name,
            continent: classification.continent,
          };
          break;
        case "country":
        case "region":
        case "city": {
          const query: OsmFeatureQuery = {
            searchQuery: classification.searchQuery,
            name: classification.name,
            level: classification.level,
            countryCode: classification.countryCode,
          };
          const resolved = await services.resolveOsmFeature(query);
          if (!resolved) {
            throw new Error(
              `Could not resolve OSM feature for video ${inputVideo.id}`
            );
          }
          feature = copyFeature(resolved, classification);
          break;
        }
      }

      const key = featureKeyFor(feature);
      const existing = outputByKey.get(key);
      if (existing) {
        if (feature.level !== "world" && feature.level !== "continent") {
          assertCompatibleFeature(existing.feature, feature);
        }
        existing.videos.push(copyWithoutLegacyYoutubeId(inputVideo));
      } else {
        outputByKey.set(key, {
          feature,
          videos: [copyWithoutLegacyYoutubeId(inputVideo)],
        });
      }
    }
  }

  const result = [...outputByKey.values()];
  for (const group of result) {
    group.videos.sort(
      (left, right) => publishedTimestamp(right) - publishedTimestamp(left)
    );
  }
  result.sort((left, right) =>
    left.feature.name.localeCompare(right.feature.name, "de")
  );
  validateReclassifiedCatalog(groups, result);
  return result;
}

export function parseWriteFlag(args: string[]): boolean {
  if (args.length === 0) return false;
  if (args.length === 1 && args[0] === "--write") return true;
  throw new Error(`Unexpected argument${args.length === 1 ? "" : "s"}: ${args.join(" ")}`);
}

export async function writeReclassifiedCatalog(
  outputPath: string,
  before: VideoDatasetGroup[],
  after: FeatureVideos[]
): Promise<void> {
  validateReclassifiedCatalog(before, after);

  const content = `${JSON.stringify(after, null, 2)}\n`;
  const tempPath = path.join(
    path.dirname(outputPath),
    `.${path.basename(outputPath)}.${randomUUID()}.tmp`
  );
  let writeCompleted = false;
  try {
    await writeFile(tempPath, content, { encoding: "utf-8", flag: "wx" });
    writeCompleted = true;
    await rename(tempPath, outputPath);
  } catch (error) {
    if (
      writeCompleted ||
      !(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "EEXIST"
      )
    ) {
      await rm(tempPath, { force: true });
    }
    throw error;
  }
}

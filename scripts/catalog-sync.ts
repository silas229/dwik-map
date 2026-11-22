import type {
  Continent,
  FeatureVideos,
  MappedFeature,
  MappedVideoLevel,
  OsmFeature,
  RuntimeGeographicFeature,
  VideoDatasetGroup,
  VideoEntry,
} from "../src/types";
import type { OsmFeatureQuery } from "./osmnames";

export interface CatalogVideo {
  id: string;
  title: string;
  description: string;
  publishedAt?: string;
  thumbnail: string;
}

export interface VideoClassification {
  searchQuery: string;
  name: string;
  entityType: MappedVideoLevel;
  countryCode?: string;
  countryIso3: string;
  continent: Continent;
}

export interface SyncVideoCatalogOptions {
  readCatalog: () => Promise<VideoDatasetGroup[]>;
  fetchVideos: () => Promise<CatalogVideo[]>;
  classify: (video: CatalogVideo) => Promise<VideoClassification | null>;
  resolve: (query: OsmFeatureQuery) => Promise<OsmFeature | null>;
  writeCatalog: (groups: VideoDatasetGroup[]) => Promise<void>;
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

function featureIdentity(feature: RuntimeGeographicFeature) {
  if (feature.level === "world" || feature.level === "continent") {
    return undefined;
  }
  return {
    key: `${feature.osmType}:${feature.osmId}`,
    level: feature.level,
    countryIso3: feature.countryIso3,
    continent: feature.continent,
  };
}

function validateClassification(
  classification: VideoClassification | null,
  video: CatalogVideo
): asserts classification is VideoClassification {
  if (!classification) {
    throw new Error(`Could not classify newly fetched video ${video.id}`);
  }
  if (!/^[A-Z]{3}$/.test(classification.countryIso3)) {
    throw new Error(
      `Invalid countryIso3 for newly fetched video ${video.id}: ${classification.countryIso3}`
    );
  }
  if (!CONTINENTS.includes(classification.continent)) {
    throw new Error(
      `Invalid continent for newly fetched video ${video.id}: ${classification.continent}`
    );
  }
  if (
    classification.entityType !== "country" &&
    classification.entityType !== "region" &&
    classification.entityType !== "city"
  ) {
    throw new Error(
      `Invalid entity type for newly fetched video ${video.id}: ${classification.entityType}`
    );
  }
  if (!classification.name.trim() || !classification.searchQuery.trim()) {
    throw new Error(`Incomplete classification for newly fetched video ${video.id}`);
  }
}

function toVideoEntry(video: CatalogVideo): VideoEntry {
  return {
    id: video.id,
    title: video.title,
    description: video.description,
    videoUrl: `https://www.youtube.com/watch?v=${video.id}`,
    thumbnail: video.thumbnail,
    publishedAt: video.publishedAt,
  };
}

function validateFeatureCompatibility(
  existing: ReturnType<typeof featureIdentity>,
  resolved: MappedFeature
): void {
  if (!existing) return;
  if (existing.level !== resolved.level) {
    throw new Error(
      `Conflicting feature level for OSM key ${resolved.osmType}:${resolved.osmId}`
    );
  }
  if (
    (existing.countryIso3 && existing.countryIso3 !== resolved.countryIso3) ||
    (existing.continent && existing.continent !== resolved.continent)
  ) {
    throw new Error(
      `Conflicting country/continent metadata for OSM key ${resolved.osmType}:${resolved.osmId}`
    );
  }
}

export async function syncVideoCatalog(
  options: SyncVideoCatalogOptions
): Promise<VideoDatasetGroup[]> {
  const groups = await options.readCatalog();
  const knownVideoIds = new Set<string>();
  for (const group of groups) {
    for (const video of group.videos) {
      knownVideoIds.add(video.id);
      const youtubeVideoId = Reflect.get(video, "youtubeVideoId");
      if (typeof youtubeVideoId === "string") {
        knownVideoIds.add(youtubeVideoId);
      }
    }
  }
  const videos = await options.fetchVideos();
  const seenFetchedIds = new Set<string>();
  const groupsByKey = new Map<string, number[]>();

  const indexGroup = (index: number) => {
    const identity = featureIdentity(groups[index].feature);
    if (!identity) return;
    const indices = groupsByKey.get(identity.key) ?? [];
    indices.push(index);
    groupsByKey.set(identity.key, indices);
  };
  groups.forEach((_, index) => indexGroup(index));

  let addedVideoCount = 0;
  for (const video of videos) {
    if (knownVideoIds.has(video.id) || seenFetchedIds.has(video.id)) continue;
    seenFetchedIds.add(video.id);

    const classification = await options.classify(video);
    validateClassification(classification, video);
    const resolved = await options.resolve({
      searchQuery: classification.searchQuery,
      name: classification.name,
      level: classification.entityType,
      countryCode: classification.countryCode,
    });
    if (!resolved) {
      throw new Error(
        `Could not resolve location for newly fetched video ${video.id}`
      );
    }

    const feature: MappedFeature = {
      ...resolved,
      countryIso3: classification.countryIso3,
      continent: classification.continent,
    };
    const key = `${feature.osmType}:${feature.osmId}`;
    const existingIndices = groupsByKey.get(key);
    const entry = toVideoEntry(video);

    if (existingIndices?.length) {
      for (const index of existingIndices) {
        validateFeatureCompatibility(
          featureIdentity(groups[index].feature),
          feature
        );
      }
      groups[existingIndices[0]].videos.push(entry);
    } else {
      const group: FeatureVideos = { feature, videos: [entry] };
      groups.push(group);
      groupsByKey.set(key, [groups.length - 1]);
    }
    knownVideoIds.add(video.id);
    addedVideoCount += 1;
  }

  if (addedVideoCount > 0) {
    await options.writeCatalog(groups);
  }
  return groups;
}

import { featureKeyFor } from "./feature-key";
import type {
  FeatureKey,
  LoadedFeatureVideos,
  VideoDatasetGroup,
  VideoLookupMap,
} from "../types";

const videosDataUrl = new URL("../../data/videos.json", import.meta.url);
const countryIsoCodesUrl = new URL(
  "../../data/country-iso-codes.json",
  import.meta.url
);

export async function loadVideos(): Promise<LoadedFeatureVideos[]> {
  const [videosResponse, isoCodesResponse] = await Promise.all([
    fetch(videosDataUrl.href),
    fetch(countryIsoCodesUrl.href),
  ]);
  if (!videosResponse.ok) {
    throw new Error(
      `Failed to load videos.json: ${videosResponse.status} ${videosResponse.statusText}`
    );
  }
  if (!isoCodesResponse.ok) {
    throw new Error(
      `Failed to load country-iso-codes.json: ${isoCodesResponse.status} ${isoCodesResponse.statusText}`
    );
  }

  const [groups, rawIsoCodes] = await Promise.all([
    videosResponse.json() as Promise<VideoDatasetGroup[]>,
    isoCodesResponse.json() as Promise<unknown>,
  ]);
  const countryIsoCodes = parseCountryIsoCodes(rawIsoCodes);
  const countryOsmIdsByIso3 = new Map<string, string>();

  return groups.map((group) => {
    const { feature } = group;
    if (feature.level !== "country") {
      return group;
    }

    const verifiedIso3 =
      feature.osmType === "relation"
        ? countryIsoCodes[feature.osmId]
        : undefined;
    if (!verifiedIso3) {
      console.warn(
        `No ISO-3 mapping for country feature ${feature.osmType}:${feature.osmId} (${feature.name}); polygon highlight skipped.`
      );
      return {
        ...group,
        feature: { ...feature, countryIso3: undefined },
      };
    }

    const suppliedIso3 = feature.countryIso3;
    if (suppliedIso3 && !/^[A-Z]{3}$/.test(suppliedIso3)) {
      throw new Error(
        `Invalid country ISO-3 code ${suppliedIso3} for ${feature.osmType}:${feature.osmId}.`
      );
    }
    if (suppliedIso3 && verifiedIso3 && suppliedIso3 !== verifiedIso3) {
      throw new Error(
        `Country feature ${feature.osmType}:${feature.osmId} countryIso3 ${suppliedIso3} does not match verified relation mapping ${verifiedIso3}.`
      );
    }

    const countryIso3 = verifiedIso3;
    const previousOsmId = countryOsmIdsByIso3.get(countryIso3);
    if (previousOsmId && previousOsmId !== feature.osmId) {
      throw new Error(
        `Country features ${previousOsmId} and ${feature.osmId} both map to ISO-3 code ${countryIso3}.`
      );
    }
    countryOsmIdsByIso3.set(countryIso3, feature.osmId);

    return {
      ...group,
      feature: {
        ...feature,
        countryIso3,
      },
    };
  });
}

export function buildVideoLookup(
  groups: readonly (VideoDatasetGroup | LoadedFeatureVideos)[]
): VideoLookupMap {
  const lookup: VideoLookupMap = new Map();

  for (const group of groups) {
    const key = featureKeyFor(group.feature);
    lookup.set(key, group);
  }

  return lookup;
}

export function countryFeatureKeyForIso3(
  countryIso3: string | undefined,
  groupedVideos: VideoLookupMap
): FeatureKey | undefined {
  if (!countryIso3) {
    return undefined;
  }

  for (const [featureKey, group] of groupedVideos) {
    if (
      group.feature.level === "country" &&
      group.feature.countryIso3 === countryIso3
    ) {
      return featureKey;
    }
  }

  return undefined;
}

function parseCountryIsoCodes(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("country-iso-codes.json must contain an object.");
  }

  const countryIsoCodes: Record<string, string> = {};
  for (const [osmId, isoA3] of Object.entries(value)) {
    if (
      !/^\d+$/.test(osmId) ||
      typeof isoA3 !== "string" ||
      !/^[A-Z]{3}$/.test(isoA3)
    ) {
      throw new Error(
        `Invalid country ISO-3 mapping for OSM relation ${osmId}.`
      );
    }
    countryIsoCodes[osmId] = isoA3;
  }

  return countryIsoCodes;
}

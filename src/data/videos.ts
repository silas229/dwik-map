import type { FeatureKey, FeatureVideos, VideoLookupMap } from "../types";

const videosDataUrl = new URL("../../data/videos.json", import.meta.url);
const countryIsoCodesUrl = new URL(
  "../../data/country-iso-codes.json",
  import.meta.url
);

export async function loadVideos(): Promise<FeatureVideos[]> {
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
    videosResponse.json() as Promise<FeatureVideos[]>,
    isoCodesResponse.json() as Promise<unknown>,
  ]);
  const countryIsoCodes = parseCountryIsoCodes(rawIsoCodes);
  const codesByIsoA3 = new Map<string, string>();

  return groups.map((group) => {
    const { feature } = group;
    if (feature.level !== "country") {
      return group;
    }

    const isoA3 =
      feature.osmType === "relation"
        ? countryIsoCodes[feature.osmId]
        : undefined;
    if (!isoA3) {
      console.warn(
        `No ISO-3 mapping for country feature ${feature.osmType}:${feature.osmId} (${feature.name}); polygon highlight skipped.`
      );
      return group;
    }

    const previousOsmId = codesByIsoA3.get(isoA3);
    if (previousOsmId && previousOsmId !== feature.osmId) {
      throw new Error(
        `Country features ${previousOsmId} and ${feature.osmId} both map to ISO-3 code ${isoA3}.`
      );
    }
    codesByIsoA3.set(isoA3, feature.osmId);

    return {
      ...group,
      feature: {
        ...feature,
        isoA3,
      },
    };
  });
}

export function buildVideoLookup(groups: FeatureVideos[]): VideoLookupMap {
  const lookup: VideoLookupMap = new Map();

  for (const group of groups) {
    const key: FeatureKey = `${group.feature.osmType}:${group.feature.osmId}`;
    lookup.set(key, group);
  }

  return lookup;
}

export function countryFeatureKeyForIso3(
  isoA3: string | undefined,
  groupedVideos: VideoLookupMap
): FeatureKey | undefined {
  if (!isoA3) {
    return undefined;
  }

  for (const [featureKey, group] of groupedVideos) {
    if (group.feature.level === "country" && group.feature.isoA3 === isoA3) {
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

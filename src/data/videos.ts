import type { FeatureKey, FeatureVideos, VideoLookupMap } from "../types";

const videosDataUrl = new URL("../../data/videos.json", import.meta.url);

export async function loadVideos(): Promise<FeatureVideos[]> {
  const response = await fetch(videosDataUrl.href);
  if (!response.ok) {
    throw new Error(
      `Failed to load videos.json: ${response.status} ${response.statusText}`
    );
  }

  const groups = (await response.json()) as FeatureVideos[];
  return groups;
}

export function buildVideoLookup(groups: FeatureVideos[]): VideoLookupMap {
  const lookup: VideoLookupMap = new Map();

  for (const group of groups) {
    const key: FeatureKey = `${group.feature.osmType}:${group.feature.osmId}`;
    lookup.set(key, group);
  }

  return lookup;
}

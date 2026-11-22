export type OSMType = "relation" | "way" | "node";

export type VideoLevel = "country" | "region" | "city";

export interface VideoEntry {
  id: string;
  title: string;
  description?: string;
  videoUrl: string;
  thumbnail: string;
  publishedAt?: string;
  youtubeVideoId?: string;
}

export interface OsmFeature {
  osmId: string;
  osmType: OSMType;
  level: VideoLevel;
  name: string;
  isoA3?: string;
  center?: [number, number];
}

export type FeatureKey = `${OSMType}:${string}`;

export interface FeatureVideos {
  feature: OsmFeature;
  videos: VideoEntry[];
}

export type VideoLibrary = FeatureVideos[];

export type VideoLookupMap = Map<FeatureKey, FeatureVideos>;

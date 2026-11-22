export type OSMType = "relation" | "way" | "node";

export type VideoLevel =
  | "world"
  | "continent"
  | "country"
  | "region"
  | "city";

export type MappedVideoLevel = Extract<
  VideoLevel,
  "country" | "region" | "city"
>;

export type Continent =
  | "Africa"
  | "Antarctica"
  | "Asia"
  | "Europe"
  | "North America"
  | "Oceania"
  | "South America";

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
  level: MappedVideoLevel;
  name: string;
  center?: [number, number];
}

export interface MappedFeature extends OsmFeature {
  countryIso3: string;
  continent: Continent;
}

export type GeographicFeature =
  | MappedFeature
  | { level: "continent"; name: string; continent: Continent }
  | { level: "world"; name: string };

export type FeatureKey =
  | `${OSMType}:${string}`
  | "scope:world"
  | `scope:continent:${Continent}`;

export interface FeatureVideos {
  feature: GeographicFeature;
  videos: VideoEntry[];
}

export type LegacyMappedFeature = OsmFeature & {
  countryIso3?: string;
  continent?: Continent;
};

export interface LegacyFeatureVideos {
  feature: LegacyMappedFeature;
  videos: VideoEntry[];
}

export type VideoDatasetGroup = FeatureVideos | LegacyFeatureVideos;

export type RuntimeGeographicFeature = GeographicFeature | LegacyMappedFeature;

export interface LoadedFeatureVideos {
  feature: RuntimeGeographicFeature;
  videos: VideoEntry[];
}

export type VideoLibrary = FeatureVideos[];

export type VideoLookupMap = Map<FeatureKey, LoadedFeatureVideos>;

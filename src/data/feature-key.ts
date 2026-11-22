import type {
  FeatureKey,
  GeographicFeature,
  LegacyMappedFeature,
} from "../types";

export function featureKeyFor(
  feature: GeographicFeature | LegacyMappedFeature
): FeatureKey {
  switch (feature.level) {
    case "world":
      return "scope:world";
    case "continent":
      return `scope:continent:${feature.continent}`;
    default:
      return `${feature.osmType}:${feature.osmId}`;
  }
}

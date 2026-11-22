import type { RuntimeGeographicFeature } from "../types";

export function isFeatureMappable(feature: RuntimeGeographicFeature): boolean {
  switch (feature.level) {
    case "country":
      return Boolean(feature.countryIso3);
    case "region":
    case "city":
      return Boolean(feature.center);
    case "world":
    case "continent":
      return false;
  }
}

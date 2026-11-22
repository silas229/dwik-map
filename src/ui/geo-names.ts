import isoRegions from "./iso3-regions.json";
import type { Continent, RuntimeGeographicFeature } from "../types";

const regions = new Intl.DisplayNames(["de"], { type: "region" });
const iso3ToIso2: Record<string, string> = isoRegions;
const continents: Record<Continent, string> = {
  Africa: "Afrika",
  Antarctica: "Antarktika",
  Asia: "Asien",
  Europe: "Europa",
  "North America": "Nordamerika",
  Oceania: "Ozeanien",
  "South America": "Südamerika",
};
const localNames: Record<string, string> = {
  "Bavaria": "Bayern",
  "California": "Kalifornien",
  "Cairo": "Kairo",
  "Catalonia": "Katalonien",
  "Cologne": "Köln",
  "Far Eastern Federal District": "Föderationskreis Ferner Osten",
  "Greenland": "Grönland",
  "Hesse": "Hessen",
  "Hokkaidō Region": "Hokkaidō",
  "Kaliningrad Oblast": "Oblast Kaliningrad",
  "Lower Saxony": "Niedersachsen",
  "Metropolitan France": "Europäisches Frankreich",
  "Milan": "Mailand",
  "Moscow": "Moskau",
  "Munich": "München",
  "New England": "Neuengland",
  "New York City": "New York",
  "North Caucasian Federal District": "Föderationskreis Nordkaukasus",
  "North Rhine-Westphalia": "Nordrhein-Westfalen",
  "Quebec": "Québec",
  "Rhineland-Palatinate": "Rheinland-Pfalz",
  "Saxony": "Sachsen",
  "Saxony-Anhalt": "Sachsen-Anhalt",
  "Scotland": "Schottland",
  "South Tyrol": "Südtirol",
  "Stockholms kommun": "Stockholm",
  "Thuringia": "Thüringen",
  "Tokyo": "Tokio",
  "Vienna": "Wien",
  "Åland Islands": "Ålandinseln",
};

export function countryName(iso3?: string): string | undefined {
  const iso2 = iso3 && iso3ToIso2[iso3];
  return iso2 ? regions.of(iso2) : undefined;
}

export function continentName(continent?: Continent): string | undefined {
  return continent ? continents[continent] : undefined;
}

export function featureName(feature: RuntimeGeographicFeature): string {
  if (feature.level === "world") return "Welt";
  if (feature.level === "continent") return continentName(feature.continent) ?? feature.name;
  if (feature.level === "country") return countryName(feature.countryIso3) ?? feature.name;
  return localNames[feature.name] ?? feature.name;
}

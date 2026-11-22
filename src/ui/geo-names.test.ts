import { expect, it } from "vitest";
import { countryName, featureName, continentName } from "./geo-names";

it("renders German country, region, city and continent names", () => {
  expect(countryName("DEU")).toBe("Deutschland");
  expect(countryName("JPN")).toBe("Japan");
  expect(continentName("Europe")).toBe("Europa");
  expect(featureName({ level: "region", osmType: "relation", osmId: "62771", name: "Lower Saxony" })).toBe("Niedersachsen");
  expect(featureName({ level: "city", osmType: "node", osmId: "1", name: "Cologne" })).toBe("Köln");
  expect(featureName({ level: "region", osmType: "relation", osmId: "2", name: "Saxony" })).toBe("Sachsen");
  expect(featureName({ level: "region", osmType: "relation", osmId: "3", name: "Rhineland-Palatinate" })).toBe("Rheinland-Pfalz");
});

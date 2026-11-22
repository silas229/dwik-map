// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { Map as MapLibreMap } from "maplibre-gl";
import { buildVideoLookup } from "../data/videos";
import { createCityMarkers, createRegionMarkers, updateMarkerVisibility } from "./markers";

vi.mock("maplibre-gl", () => ({
  default: { Marker: class {
    element: HTMLElement;
    constructor(options: { element: HTMLElement }) { this.element = options.element; this.element.classList.add("maplibregl-marker"); }
    setLngLat() { return this; }
    addTo() { return this; }
    getElement() { return this.element; }
    remove() {}
  } },
}));

describe("map markers", () => {
  it("provides keyboard-accessible region labels and city pins at their zoom thresholds", () => {
    const lookup = buildVideoLookup([
      { feature: { level: "region", osmType: "relation", osmId: "1", name: "Region", center: [1, 2] }, videos: [] },
      { feature: { level: "city", osmType: "node", osmId: "2", name: "City", center: [1, 2] }, videos: [] },
    ]);
    const select = vi.fn();
    const map = {} as MapLibreMap;
    const regions = createRegionMarkers(map, lookup, select);
    const cities = createCityMarkers(map, lookup, select);
    const region = regions[0].marker.getElement();
    const city = cities[0].marker.getElement();
    expect(region.tagName).toBe("BUTTON");
    expect(region.textContent).toContain("Region");
    expect(region.getAttribute("aria-label")).toBe("Region");
    expect(city.classList.contains("video-marker--city")).toBe(true);
    region.click();
    expect(select).toHaveBeenCalledWith("relation:1");
    updateMarkerVisibility(regions, cities, 3.9);
    expect(region.style.display).toBe("none");
    expect(city.style.display).toBe("none");
    updateMarkerVisibility(regions, cities, 4);
    expect(region.style.display).not.toBe("none");
    expect(city.style.display).toBe("none");
    updateMarkerVisibility(regions, cities, 7);
    expect(city.style.display).not.toBe("none");
  });

  it("keeps markers absolutely positioned and prevents clicks reaching the country map", () => {
    const styles = document.createElement("style");
    const maplibreCss = readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.css", "utf8");
    const appCss = readFileSync("src/style.css", "utf8");
    styles.textContent = [
      maplibreCss.match(/\.maplibregl-marker\{[^}]*\}/)?.[0],
      appCss.match(/\.video-marker\s*\{[^}]*\}/)?.[0],
    ].join("\n");
    document.head.append(styles);
    const container = document.createElement("div");
    document.body.append(container);
    const lookup = buildVideoLookup([
      { feature: { level: "city", osmType: "node", osmId: "2", name: "Köln", center: [6.96, 50.94] }, videos: [] },
    ]);
    const select = vi.fn();
    const countryClick = vi.fn();
    container.addEventListener("click", countryClick);
    const [handle] = createCityMarkers({} as MapLibreMap, lookup, select);
    const element = handle.marker.getElement();
    container.append(element);
    expect(getComputedStyle(element).position).toBe("absolute");
    element.click();
    expect(select).toHaveBeenCalledWith("node:2");
    expect(countryClick).not.toHaveBeenCalled();
    styles.remove();
    container.remove();
  });
});

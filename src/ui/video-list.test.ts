// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost"}
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { LoadedFeatureVideos } from "../types";
import { createVideoList, listVideos } from "./video-list";

const video = (id: string, title: string, publishedAt?: string) => ({
  id, title, publishedAt, videoUrl: "https://example.com", thumbnail: "",
});
const groups: LoadedFeatureVideos[] = [
  { feature: { level: "country", osmType: "relation", osmId: "1", name: "Germany", countryIso3: "DEU", continent: "Europe" }, videos: [video("a", "Berlin", "2020-01-01"), video("b", "Rhine", "2024-01-01")] },
  { feature: { level: "city", osmType: "node", osmId: "2", name: "Tokyo", countryIso3: "JPN", continent: "Asia", center: [1, 2] }, videos: [video("c", "Tokyo", "2022-01-01")] },
  { feature: { level: "world", name: "World" }, videos: [video("d", "Earth")] },
  { feature: { level: "continent", name: "Africa", continent: "Africa" }, videos: [video("e", "African stories")] },
  { feature: { level: "region", osmType: "relation", osmId: "3", name: "Legacy" }, videos: [video("f", "Old story")] },
];

beforeEach(() => {
  const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
  document.body.replaceChildren(...page.body.childNodes);
  // Node's experimental localStorage may be unavailable even in jsdom.
  if (!window.localStorage) vi.stubGlobal("localStorage", window.sessionStorage);
  window.localStorage.clear();
});

describe("video list", () => {
  it("clones the page template without consuming or sharing its content", () => {
    const template = document.querySelector<HTMLTemplateElement>("#video-library-template");
    expect(template).not.toBeNull();
    const first = createVideoList(groups, vi.fn());
    const second = createVideoList(groups, vi.fn());
    expect(template?.content.querySelector("aside")).not.toBeNull();
    expect(template?.content.querySelectorAll(".video-list__item")).toHaveLength(0);
    first.querySelector<HTMLInputElement>('input[type="search"]')!.value = "Tokyo";
    first.querySelector<HTMLInputElement>('input[type="search"]')!.dispatchEvent(new Event("input"));
    expect(first.querySelectorAll(".video-list__item")).toHaveLength(1);
    expect(second.querySelectorAll(".video-list__item")).toHaveLength(6);
  });

  it("searches titles, locations and geographic metadata across individual videos", () => {
    expect(listVideos(groups, { query: "GERMANY", sort: "country", unmappedOnly: false }).map(x => x.video.id)).toEqual(["a", "b"]);
    expect(listVideos(groups, { query: "asia", sort: "country", unmappedOnly: false }).map(x => x.video.id)).toEqual(["c"]);
  });

  it("sorts by country, continent and newest upload, keeping missing metadata last", () => {
    expect(listVideos(groups, { query: "", sort: "country", unmappedOnly: false }).map(x => x.video.id)).toEqual(["a", "b", "c", "e", "d", "f"]);
    expect(listVideos(groups, { query: "", sort: "continent", unmappedOnly: false }).map(x => x.video.id)).toEqual(["e", "c", "a", "b", "d", "f"]);
    expect(listVideos(groups, { query: "", sort: "date", unmappedOnly: false }).slice(0, 3).map(x => x.video.id)).toEqual(["b", "c", "a"]);
  });

  it("filters all videos without renderable geography, not merely broad scopes", () => {
    const additional: LoadedFeatureVideos[] = [
      { feature: { level: "country", osmType: "relation", osmId: "4", name: "Unverified", center: [1, 2] }, videos: [video("g", "Country")] },
      { feature: { level: "city", osmType: "node", osmId: "5", name: "No center", countryIso3: "DEU", continent: "Europe" }, videos: [video("h", "City")] },
      { feature: { level: "region", osmType: "relation", osmId: "6", name: "Mapped", center: [1, 2] }, videos: [video("i", "Region")] },
      { feature: { level: "city", osmType: "node", osmId: "7", name: "Mapped legacy city", center: [1, 2] }, videos: [video("j", "Legacy city")] },
      { feature: { level: "region", osmType: "relation", osmId: "8", name: "No center", countryIso3: "DEU", continent: "Europe" }, videos: [video("k", "No region center")] },
    ];
    const ids = listVideos([...groups, ...additional], { query: "", sort: "country", unmappedOnly: true }).map(x => x.video.id);
    expect(ids.sort()).toEqual(["d", "e", "f", "g", "h", "k"]);
    const root = createVideoList([...groups, ...additional], vi.fn());
    const filter = root.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    expect(filter.parentElement?.textContent).toMatch(/nicht.*Karte/i);
    filter.checked = true;
    filter.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelectorAll(".video-list__item")).toHaveLength(6);
  });

  it("displays and searches German locations and labels", () => {
    const root = createVideoList(groups, vi.fn());
    expect(root.textContent).toContain("Deutschland");
    expect(root.textContent).toContain("Europa");
    expect(root.textContent).toContain("Hochgeladen");
    expect(root.textContent).toContain("Suche");
    expect(listVideos(groups, { query: "deutschland", sort: "country", unmappedOnly: false }).map(x => x.video.id)).toEqual(["a", "b"]);
  });

  it("links to the YouTube channel in a new tab", () => {
    const root = createVideoList(groups, vi.fn());
    const link = root.querySelector<HTMLAnchorElement>(".video-library__channel")!;
    expect(link.href).toBe("https://www.youtube.com/@dieweltinkarten");
    expect(link.textContent).toBe("YouTube-Kanal");
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
  });

  it("opens the exact selected playlist entry and renders unsafe titles as text", () => {
    const select = vi.fn();
    const root = createVideoList(groups, select);
    document.body.append(root);
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".video-list__item")];
    buttons.find(button => button.textContent?.includes("Rhine"))!.click();
    expect(select).toHaveBeenCalledWith(groups[0], 1);
    const unsafe = [{ ...groups[0], videos: [video("bad", "<img src=x onerror=alert(1)>")] }];
    const unsafeRoot = createVideoList(unsafe, select);
    expect(unsafeRoot.querySelector(".video-list__item img")).toBeNull();
    expect(unsafeRoot.textContent).toContain("<img src=x onerror=alert(1)>");
    root.remove();
  });

  it("restores the list visibility and sort order in a new instance", () => {
    const first = createVideoList(groups, vi.fn());
    const sort = first.querySelector<HTMLSelectElement>("select")!;
    sort.value = "date";
    sort.dispatchEvent(new Event("change"));
    first.querySelector<HTMLButtonElement>(".video-library__toggle")!.click();

    const second = createVideoList(groups, vi.fn());
    expect(second.querySelector<HTMLSelectElement>("select")!.value).toBe("date");
    expect(second.querySelector<HTMLElement>(".video-library__content")!.hidden).toBe(true);
    expect(second.querySelector(".video-library__toggle")!.getAttribute("aria-expanded")).toBe("false");
    expect(second.classList.contains("video-library--collapsed")).toBe(true);
    expect(second.querySelector(".video-list__item strong")!.textContent).toBe("Rhine");

    second.querySelector<HTMLButtonElement>(".video-library__toggle")!.click();
    const third = createVideoList(groups, vi.fn());
    expect(third.querySelector<HTMLElement>(".video-library__content")!.hidden).toBe(false);
  });

  it("uses the defaults for invalid saved list settings", () => {
    window.localStorage.setItem("dwik-map.list-expanded", "invalid");
    window.localStorage.setItem("dwik-map.list-sort", "invalid");
    const root = createVideoList(groups, vi.fn());
    expect(root.querySelector<HTMLSelectElement>("select")!.value).toBe("date");
    expect(root.querySelector<HTMLElement>(".video-library__content")!.hidden).toBe(false);
  });
});

import type { LoadedFeatureVideos, VideoEntry } from "../types";
import { isFeatureMappable } from "../map/feature-visibility";
import { continentName, countryName, featureName } from "./geo-names";
import { preferenceKeys, readPreference, writePreference } from "./preferences";

type SortOrder = "country" | "continent" | "date";
interface ListOptions {
  query: string;
  sort: SortOrder;
  unmappedOnly: boolean;
}
interface ListEntry {
  group: LoadedFeatureVideos;
  video: VideoEntry;
  index: number;
  country?: string;
  continent?: string;
}

export function listVideos(
  groups: readonly LoadedFeatureVideos[],
  options: ListOptions,
): ListEntry[] {
  const countryNames = new Map<string, string>();
  groups.forEach(({ feature }) => {
    if (feature.level === "country" && feature.countryIso3) {
      countryNames.set(feature.countryIso3, featureName(feature));
    }
  });
  const query = options.query.trim().toLocaleLowerCase("de");
  const entries = groups
    .flatMap((group) => {
      const feature = group.feature;
      const broad = feature.level === "world" || feature.level === "continent";
      if (options.unmappedOnly && isFeatureMappable(feature)) return [];
      const country =
        !broad && feature.countryIso3
          ? (countryName(feature.countryIso3) ??
            countryNames.get(feature.countryIso3) ??
            feature.countryIso3)
          : undefined;
      const continent =
        feature.level === "world"
          ? undefined
          : continentName(feature.continent);
      return group.videos.map((video, index) => ({
        group,
        video,
        index,
        country,
        continent,
      }));
    })
    .filter(({ group, video, country, continent }) =>
      [
        video.title,
        video.description,
        group.feature.name,
        featureName(group.feature),
        country,
        continent,
        group.feature.level === "world" ? undefined : group.feature.continent,
      ].some((value) => value?.toLocaleLowerCase("de").includes(query)),
    );
  const compare = (a: string | undefined, b: string | undefined) =>
    a && b ? a.localeCompare(b, "de") : a ? -1 : b ? 1 : 0;
  return entries.sort((a, b) => {
    if (options.sort === "date") {
      const dateA = Date.parse(a.video.publishedAt ?? "");
      const dateB = Date.parse(b.video.publishedAt ?? "");
      return (
        (Number.isFinite(dateB) ? dateB : -Infinity) -
          (Number.isFinite(dateA) ? dateA : -Infinity) || 0
      );
    }
    if (options.sort === "continent") return compare(a.continent, b.continent);
    const rank = (entry: ListEntry) =>
      entry.country
        ? 0
        : entry.group.feature.level === "world" ||
            entry.group.feature.level === "continent"
          ? 1
          : 2;
    return (
      rank(a) - rank(b) ||
      compare(a.country, b.country) ||
      (rank(a) === 1 ? compare(a.continent, b.continent) : 0)
    );
  });
}

export function createVideoList(
  groups: readonly LoadedFeatureVideos[],
  onSelect: (group: LoadedFeatureVideos, index: number) => void,
): HTMLElement {
  const template = document.querySelector("#video-library-template");
  if (!(template instanceof HTMLTemplateElement)) {
    throw new Error("Video library template is missing.");
  }
  const fragment = document.importNode(template.content, true);
  const aside = fragment.querySelector("aside");
  const toggle = fragment.querySelector<HTMLButtonElement>(".video-library__toggle");
  const content = fragment.querySelector<HTMLDivElement>(".video-library__content");
  const search = fragment.querySelector<HTMLInputElement>('input[type="search"]');
  const sort = fragment.querySelector("select");
  const filter = fragment.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const count = fragment.querySelector<HTMLParagraphElement>(".video-library__count");
  const list = fragment.querySelector<HTMLUListElement>(".video-library__list");
  if (!aside || !toggle || !content || !search || !sort || !filter || !count || !list) {
    throw new Error("Video library template is missing required elements.");
  }
  content.hidden = readPreference(preferenceKeys.listExpanded) === "false";
  toggle.setAttribute("aria-expanded", String(!content.hidden));
  aside.classList.toggle("video-library--collapsed", content.hidden);
  toggle.addEventListener("click", () => {
    content.hidden = !content.hidden;
    toggle.setAttribute("aria-expanded", String(!content.hidden));
    aside.classList.toggle("video-library--collapsed", content.hidden);
    writePreference(preferenceKeys.listExpanded, String(!content.hidden));
  });
  const savedSort = readPreference(preferenceKeys.listSort);
  if (
    savedSort === "date" ||
    savedSort === "country" ||
    savedSort === "continent"
  ) {
    sort.value = savedSort;
  }
  const render = () => {
    const entries = listVideos(groups, {
      query: search.value,
      sort: sort.value as SortOrder,
      unmappedOnly: filter.checked,
    });
    count.textContent = `${entries.length} ${entries.length === 1 ? "Video" : "Videos"}`;
    list.replaceChildren();
    entries.forEach(({ group, video, index, country, continent }) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "video-list__item";
      const title = document.createElement("strong");
      title.textContent = video.title;
      const location = document.createElement("span");
      location.textContent =
        [featureName(group.feature), country, continent]
          .filter((value, i, all) => value && all.indexOf(value) === i)
          .join(" · ") +
        (!country &&
        group.feature.level !== "world" &&
        group.feature.level !== "continent"
          ? " · Land unbekannt"
          : "") +
        (!continent && group.feature.level !== "world"
          ? " · Kontinent unbekannt"
          : "");
      const date = document.createElement("span");
      const timestamp = Date.parse(video.publishedAt ?? "");
      date.textContent = Number.isFinite(timestamp)
        ? `Hochgeladen ${new Date(timestamp).toLocaleDateString("de-DE")}`
        : "Uploaddatum unbekannt";
      button.append(title, location, date);
      button.addEventListener("click", () => onSelect(group, index));
      item.append(button);
      list.append(item);
    });
  };
  search.addEventListener("input", render);
  sort.addEventListener("change", () => {
    writePreference(preferenceKeys.listSort, sort.value);
    render();
  });
  filter.addEventListener("change", render);
  render();
  return aside;
}

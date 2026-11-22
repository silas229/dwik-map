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
  const aside = document.createElement("aside");
  aside.className = "video-library";
  aside.setAttribute("aria-label", "Videothek");
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "video-library__toggle";
  toggle.textContent = "Videos";
  toggle.setAttribute("aria-controls", "video-library-content");
  const content = document.createElement("div");
  content.className = "video-library__content";
  content.id = "video-library-content";
  content.hidden = readPreference(preferenceKeys.listExpanded) === "false";
  toggle.setAttribute("aria-expanded", String(!content.hidden));
  aside.classList.toggle("video-library--collapsed", content.hidden);
  toggle.addEventListener("click", () => {
    content.hidden = !content.hidden;
    toggle.setAttribute("aria-expanded", String(!content.hidden));
    aside.classList.toggle("video-library--collapsed", content.hidden);
    writePreference(preferenceKeys.listExpanded, String(!content.hidden));
  });
  const heading = document.createElement("h1");
  heading.textContent = "Videos entdecken";
  const channelLink = document.createElement("a");
  channelLink.className = "video-library__channel";
  channelLink.href = "https://www.youtube.com/@dieweltinkarten";
  channelLink.target = "_blank";
  channelLink.rel = "noopener noreferrer";
  channelLink.textContent = "YouTube-Kanal";
  const searchLabel = document.createElement("label");
  searchLabel.textContent = "Suche";
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = "Titel, Ort oder Kontinent";
  searchLabel.append(search);
  const sortLabel = document.createElement("label");
  sortLabel.textContent = "Sortieren nach";
  const sort = document.createElement("select");
  for (const [value, label] of [
    ["date", "Uploaddatum (neueste zuerst)"],
    ["country", "Land"],
    ["continent", "Kontinent"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    sort.append(option);
  }
  const savedSort = readPreference(preferenceKeys.listSort);
  if (
    savedSort === "date" ||
    savedSort === "country" ||
    savedSort === "continent"
  ) {
    sort.value = savedSort;
  }
  sortLabel.append(sort);
  const filterLabel = document.createElement("label");
  filterLabel.className = "video-library__filter";
  const filter = document.createElement("input");
  filter.type = "checkbox";
  filterLabel.append(
    filter,
    document.createTextNode(
      " Nur Videos, die nicht auf der Karte angezeigt werden",
    ),
  );
  const count = document.createElement("p");
  count.className = "video-library__count";
  count.setAttribute("aria-live", "polite");
  const list = document.createElement("ul");
  list.className = "video-library__list";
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
  content.append(heading, channelLink, searchLabel, sortLabel, filterLabel, count, list);
  aside.append(toggle, content);
  render();
  return aside;
}

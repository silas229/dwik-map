// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost"}
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { VideoModal } from "./video-modal";
import { createVideoList } from "./video-list";
import type { LoadedFeatureVideos } from "../types";

beforeEach(() => {
  const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
  document.body.replaceChildren(...page.body.childNodes);
  // Node's experimental localStorage may be unavailable even in jsdom.
  if (!window.localStorage) vi.stubGlobal("localStorage", window.sessionStorage);
  window.localStorage.clear();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("opens the selected list video safely within its original playlist", () => {
  const group: LoadedFeatureVideos = {
    feature: { level: "world", name: "World" },
    videos: [
      { id: "aaaaaaaaaaa", title: "First", thumbnail: "", videoUrl: "" },
      { id: "bbbbbbbbbbb", title: "<img onerror=alert(1)>", description: "<script>bad</script>", thumbnail: "", videoUrl: "" },
    ],
  };
  const modal = new VideoModal();
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = vi.fn();
  const list = createVideoList([group], (selected, index) => modal.open(selected, index));
  list.querySelectorAll<HTMLButtonElement>(".video-list__item")[1].click();
  expect(dialog.querySelector("h2")?.textContent).toBe("<img onerror=alert(1)>");
  expect(dialog.querySelector("iframe")).toBeNull();
  expect(dialog.textContent).toContain("Beim Laden des Videos werden Daten an Google übertragen");
  expect(dialog.textContent).toContain("Die Einwilligung wird im Browser gespeichert");
  expect(dialog.querySelector("img")).toBeNull();
  dialog.querySelector<HTMLButtonElement>(".video-dialog__consent-button")!.click();
  const embed = new URL(dialog.querySelector("iframe")!.src);
  expect(embed.origin).toBe("https://www.youtube-nocookie.com");
  expect(embed.pathname).toBe("/embed/bbbbbbbbbbb");
  expect(Object.fromEntries(embed.searchParams)).toMatchObject({
    autoplay: "1",
    mute: "1",
    rel: "0",
  });
  expect(dialog.querySelector("script")).toBeNull();
  expect(dialog.querySelector("strong")?.textContent).toBe("First");
  expect(dialog.querySelectorAll("strong")[1].textContent).toBe("<img onerror=alert(1)>");
  dialog.remove();
});

it("loads no YouTube resources until consent, and retains consent for later videos during the page session", () => {
  const group: LoadedFeatureVideos = {
    feature: { level: "world", name: "Welt" },
    videos: [
      { id: "aaaaaaaaaaa", title: "Eins", thumbnail: "https://i.ytimg.com/one.jpg", videoUrl: "" },
      { id: "bbbbbbbbbbb", title: "Zwei", thumbnail: "https://i.ytimg.com/two.jpg", videoUrl: "" },
    ],
  };
  const modal = new VideoModal();
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = vi.fn();
  modal.open(group);
  dialog.querySelectorAll<HTMLButtonElement>(".video-dialog__playlist-button")[1].click();
  expect(dialog.querySelector("iframe, img")).toBeNull();
  dialog.querySelector<HTMLButtonElement>(".video-dialog__consent-button")!.click();
  expect(dialog.querySelector("iframe")?.src).toContain("bbbbbbbbbbb");
  expect(dialog.querySelectorAll("img")).toHaveLength(2);
  dialog.dispatchEvent(new Event("close"));
  modal.open(group);
  expect(dialog.querySelector("iframe")?.src).toContain("aaaaaaaaaaa");
  dialog.remove();
});

it("remembers YouTube consent in a new instance and allows revocation", () => {
  const group: LoadedFeatureVideos = {
    feature: { level: "world", name: "Welt" },
    videos: [{ id: "aaaaaaaaaaa", title: "Video", thumbnail: "https://i.ytimg.com/one.jpg", videoUrl: "" }],
  };
  const first = new VideoModal();
  const firstDialog = document.querySelector("dialog")!;
  firstDialog.showModal = vi.fn();
  first.open(group);
  expect(firstDialog.querySelector("iframe, img")).toBeNull();
  firstDialog.querySelector<HTMLButtonElement>(".video-dialog__consent-button")!.click();
  firstDialog.remove();

  const second = new VideoModal();
  const secondDialog = document.querySelector("dialog")!;
  secondDialog.showModal = vi.fn();
  second.open(group);
  expect(secondDialog.querySelector("iframe")?.src).toContain("aaaaaaaaaaa");
  const revoke = secondDialog.querySelector<HTMLButtonElement>(".video-dialog__revoke-consent")!;
  expect(revoke.closest(".video-dialog__meta")).not.toBeNull();
  expect(revoke.classList.contains("video-dialog__consent-button")).toBe(false);
  revoke.click();
  expect(secondDialog.querySelector("iframe, img")).toBeNull();
  secondDialog.remove();

  const third = new VideoModal();
  const thirdDialog = document.querySelector("dialog")!;
  thirdDialog.showModal = vi.fn();
  third.open(group);
  expect(thirdDialog.querySelector("iframe, img")).toBeNull();
  thirdDialog.remove();
});

it("does not load YouTube resources for invalid consent", () => {
  window.localStorage.setItem("dwik-map.youtube-consent", "yes");
  const modal = new VideoModal();
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = vi.fn();
  modal.open({
    feature: { level: "world", name: "Welt" },
    videos: [{ id: "aaaaaaaaaaa", title: "Video", thumbnail: "https://i.ytimg.com/one.jpg", videoUrl: "" }],
  });
  expect(dialog.querySelector("iframe, img")).toBeNull();
  dialog.remove();
});

it("warns when a revocation cannot be saved and stops the video", () => {
  window.localStorage.setItem("dwik-map.youtube-consent", "true");
  const modal = new VideoModal();
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = vi.fn();
  modal.open({
    feature: { level: "world", name: "Welt" },
    videos: [{ id: "aaaaaaaaaaa", title: "Video", thumbnail: "https://i.ytimg.com/one.jpg", videoUrl: "" }],
  });

  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const write = vi.spyOn(Object.getPrototypeOf(window.localStorage), "setItem").mockImplementation(() => {
    throw new Error("storage unavailable");
  });
  try {
    dialog.querySelector<HTMLButtonElement>(".video-dialog__revoke-consent")!.click();
    expect(dialog.querySelector("iframe, img")).toBeNull();
    expect(dialog.textContent).toContain("Der Widerruf konnte nicht gespeichert werden");
    expect(warn).toHaveBeenCalled();
  } finally {
    write.mockRestore();
    warn.mockRestore();
    dialog.remove();
  }
});

it("does not load YouTube resources if saved consent cannot be read", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const read = vi.spyOn(Object.getPrototypeOf(window.localStorage), "getItem").mockImplementation(() => {
    throw new Error("storage unavailable");
  });
  let dialog: HTMLDialogElement | null = null;
  try {
    const modal = new VideoModal();
    dialog = document.querySelector("dialog")!;
    dialog.showModal = vi.fn();
    modal.open({
      feature: { level: "world", name: "Welt" },
      videos: [{ id: "aaaaaaaaaaa", title: "Video", thumbnail: "https://i.ytimg.com/one.jpg", videoUrl: "" }],
    });
    expect(dialog.querySelector("iframe, img")).toBeNull();
    expect(warn).toHaveBeenCalled();
  } finally {
    read.mockRestore();
    warn.mockRestore();
    dialog?.remove();
  }
});

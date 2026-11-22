import type { LoadedFeatureVideos, VideoEntry } from "../types";
import { buildYouTubeEmbedUrl } from "./youtube-embed";
import { featureName } from "./geo-names";
import { preferenceKeys, readPreference, writePreference } from "./preferences";

interface VideoModalOptions {
  onClose?: () => void;
}

export class VideoModal {
  private dialog: HTMLDialogElement;
  private mediaContainer: HTMLDivElement;
  private currentMediaEl: HTMLIFrameElement | null = null;
  private youtubeConsent = readPreference(preferenceKeys.youtubeConsent) === "true";
  private revokeConsentButton: HTMLButtonElement;
  private preferenceStatus: HTMLParagraphElement;
  private titleEl: HTMLHeadingElement;
  private locationEl: HTMLParagraphElement;
  private descriptionEl: HTMLParagraphElement;
  private playlistEl: HTMLUListElement;
  private videos: VideoEntry[] = [];
  private activeIndex = 0;
  private opts: VideoModalOptions;
  private group: LoadedFeatureVideos | null = null;

  constructor(options: VideoModalOptions = {}) {
    this.opts = options;
    this.dialog = document.createElement("dialog");
    this.dialog.classList.add("video-dialog");
    this.dialog.setAttribute("aria-labelledby", "video-dialog-title");
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.close();
    });
    this.dialog.addEventListener("close", () => {
      this.stopActiveMedia();
      this.group = null;
      this.videos = [];
      this.activeIndex = 0;
      this.opts.onClose?.();
    });

    const content = document.createElement("article");
    content.className = "video-dialog__content";

    const header = document.createElement("header");
    header.className = "video-dialog__header";

    this.titleEl = document.createElement("h2");
    this.titleEl.className = "video-dialog__title";
    this.titleEl.id = "video-dialog-title";

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "video-dialog__close";
    closeButton.ariaLabel = "Video schließen";
    closeButton.innerHTML = "&times;";
    closeButton.addEventListener("click", () => this.close());

    header.append(this.titleEl, closeButton);

    this.mediaContainer = document.createElement("div");
    this.mediaContainer.className = "video-dialog__player";

    this.locationEl = document.createElement("p");
    this.locationEl.className = "video-dialog__location";

    this.descriptionEl = document.createElement("p");
    this.descriptionEl.className = "video-dialog__description";

    this.revokeConsentButton = document.createElement("button");
    this.revokeConsentButton.type = "button";
    this.revokeConsentButton.className = "video-dialog__revoke-consent";
    this.revokeConsentButton.textContent = "YouTube-Einwilligung widerrufen";
    this.revokeConsentButton.hidden = !this.youtubeConsent;
    this.revokeConsentButton.addEventListener("click", () => {
      this.youtubeConsent = false;
      this.preferenceStatus.textContent = writePreference(preferenceKeys.youtubeConsent, "false")
        ? ""
        : "Der Widerruf konnte nicht gespeichert werden. Bitte lösche die Websitedaten im Browser.";
      this.revokeConsentButton.hidden = true;
      this.renderPlaylist();
      this.updateVideo();
    });

    this.preferenceStatus = document.createElement("p");
    this.preferenceStatus.className = "video-dialog__description";
    this.preferenceStatus.setAttribute("role", "status");

    const meta = document.createElement("div");
    meta.className = "video-dialog__meta";
    meta.append(this.locationEl, this.revokeConsentButton);

    this.playlistEl = document.createElement("ul");
    this.playlistEl.className = "video-dialog__playlist";

    content.append(
      header,
      meta,
      this.mediaContainer,
      this.descriptionEl,
      this.preferenceStatus,
      this.playlistEl
    );

    this.dialog.append(content);
    document.body.append(this.dialog);
  }

  setOnClose(handler: () => void) {
    this.opts.onClose = handler;
  }

  open(group: LoadedFeatureVideos, initialIndex = 0) {
    if (!group.videos.length) {
      throw new Error("Cannot open video modal with no videos");
    }

    this.group = group;
    this.locationEl.textContent = featureName(group.feature);
    this.videos = group.videos;
    this.activeIndex = Math.min(initialIndex, this.videos.length - 1);
    this.renderPlaylist();
    this.updateVideo();
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
  }

  close() {
    if (this.dialog.open) {
      this.dialog.close();
    }
  }

  private renderPlaylist() {
    this.playlistEl.innerHTML = "";

    this.videos.forEach((video, index) => {
      const item = document.createElement("li");
      item.className = "video-dialog__playlist-item";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "video-dialog__playlist-button";
      button.dataset.active = index === this.activeIndex ? "true" : "false";
      const image = this.youtubeConsent
        ? document.createElement("img")
        : document.createElement("span");
      if (image instanceof HTMLImageElement) {
        image.src = video.thumbnail;
        image.alt = `Vorschaubild für ${video.title}`;
      }
      const details = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = video.title;
      details.append(title);
      if (video.description) {
        const description = document.createElement("em");
        description.textContent = video.description;
        details.append(description);
      }
      button.append(image, details);
      button.addEventListener("click", () => {
        if (this.activeIndex !== index) {
          this.activeIndex = index;
          this.updateVideo();
          this.renderPlaylist();
        }
      });

      item.append(button);
      this.playlistEl.append(item);
    });
  }

  private updateVideo() {
    if (!this.group) {
      return;
    }
    const activeVideo = this.videos[this.activeIndex];
    this.titleEl.textContent = activeVideo.title;
    this.descriptionEl.textContent = activeVideo.description ?? "";
    if (this.youtubeConsent) this.renderMedia(activeVideo);
    else this.renderConsent();
  }

  private renderConsent() {
    this.stopActiveMedia();
    const container = document.createElement("div");
    container.className = "video-dialog__consent";
    const message = document.createElement("p");
    message.textContent = "Beim Laden des Videos werden Daten an Google übertragen";
    const persistence = document.createElement("p");
    persistence.textContent = "Die Einwilligung wird im Browser gespeichert und kann im Video widerrufen werden.";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "video-dialog__consent-button";
    button.textContent = "Video laden";
    button.addEventListener("click", () => {
      this.youtubeConsent = true;
      this.preferenceStatus.textContent = writePreference(preferenceKeys.youtubeConsent, "true")
        ? ""
        : "Die Einwilligung konnte nicht gespeichert werden und gilt nur für diese Sitzung.";
      this.revokeConsentButton.hidden = false;
      this.renderPlaylist();
      this.updateVideo();
    });
    container.append(message, persistence, button);
    this.mediaContainer.replaceChildren(container);
  }

  private renderMedia(video: VideoEntry) {
    this.stopActiveMedia();
    this.mediaContainer.innerHTML = "";

    const iframe = document.createElement("iframe");
    iframe.src = buildYouTubeEmbedUrl(video.id);
    iframe.title = video.title;
    iframe.allowFullscreen = true;
    iframe.loading = "lazy";
    iframe.className = "video-dialog__iframe";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

    this.mediaContainer.append(iframe);
    this.currentMediaEl = iframe;
  }

  private stopActiveMedia() {
    if (this.currentMediaEl instanceof HTMLIFrameElement) {
      this.currentMediaEl.src = "about:blank";
    }

    this.currentMediaEl = null;
  }
}

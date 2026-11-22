import type { LoadedFeatureVideos, VideoEntry } from "../types";

interface VideoModalOptions {
  onClose?: () => void;
}

export class VideoModal {
  private dialog: HTMLDialogElement;
  private mediaContainer: HTMLDivElement;
  private currentMediaEl: HTMLIFrameElement | null = null;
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

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "video-dialog__close";
    closeButton.ariaLabel = "Close video";
    closeButton.innerHTML = "&times;";
    closeButton.addEventListener("click", () => this.close());

    header.append(this.titleEl, closeButton);

    this.mediaContainer = document.createElement("div");
    this.mediaContainer.className = "video-dialog__player";

    this.locationEl = document.createElement("p");
    this.locationEl.className = "video-dialog__location";

    this.descriptionEl = document.createElement("p");
    this.descriptionEl.className = "video-dialog__description";

    this.playlistEl = document.createElement("ul");
    this.playlistEl.className = "video-dialog__playlist";

    content.append(
      header,
      this.locationEl,
      this.mediaContainer,
      this.descriptionEl,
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
    this.locationEl.textContent = group.feature.name;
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
      button.innerHTML = `
        <img src="${video.thumbnail}" alt="Thumbnail for ${video.title}" />
        <span>
          <strong>${video.title}</strong>
          ${video.description ? `<em>${video.description}</em>` : ""}
        </span>
      `;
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
    this.renderMedia(activeVideo);
  }

  private renderMedia(video: VideoEntry) {
    this.stopActiveMedia();
    this.mediaContainer.innerHTML = "";

    const iframe = document.createElement("iframe");
    iframe.src = this.buildYouTubeEmbedUrl(video);
    iframe.title = video.title;
    iframe.allowFullscreen = true;
    iframe.loading = "lazy";
    iframe.className = "video-dialog__iframe";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

    this.mediaContainer.append(iframe);
    this.currentMediaEl = iframe;
  }

  private buildYouTubeEmbedUrl(video: VideoEntry): string {
    const defaultUrl = video.videoUrl;

    const resolveFromVideoId = (videoId: string | undefined) =>
      `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&rel=0`;

    if (video.youtubeVideoId) {
      return resolveFromVideoId(video.youtubeVideoId);
    }

    try {
      const url = new URL(video.videoUrl);

      if (url.hostname === "youtu.be") {
        const candidate = url.pathname.replace(/^\//, "");
        if (candidate) {
          return resolveFromVideoId(candidate);
        }
      }

      const vParam = url.searchParams.get("v");
      if (vParam) {
        return resolveFromVideoId(vParam);
      }

      const embedMatch = url.pathname.match(/\/embed\/([^/?]+)/);
      if (embedMatch) {
        return resolveFromVideoId(embedMatch[1]);
      }
    } catch {
      return defaultUrl;
    }

    return defaultUrl;
  }

  private stopActiveMedia() {
    if (this.currentMediaEl instanceof HTMLIFrameElement) {
      this.currentMediaEl.src = "about:blank";
    }

    this.currentMediaEl = null;
  }
}

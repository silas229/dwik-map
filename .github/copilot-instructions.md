# Copilot Instructions for dwik-map

## Snapshot

- Vite `vanilla-ts` scaffold is in place with MapLibre wired up. Entry point: `src/main.ts`.
- Dataset lives in `data/videos.json` (generated via `npm run data:sync`); map configuration under `src/map/` (vector style + highlight layers).
- UI is vanilla TypeScript + DOM helpers (`src/ui/`) and MapLibre markers. No React/Vue frameworks.

## Getting oriented

- Install once with `npm install`; run locally via `npm run dev`. Production bundle: `npm run build`, preview with `npm run preview`. Tests: `npm run test` / `npm run test:coverage` (Vitest + jsdom).
- `npm run data:sync` pulls channel uploads through the YouTube Data API, enriches entries via OpenAI (default `gpt-5-nano`) + OSMNames, and rewrites `data/videos.json` based on mappings in `data/video-locations.json`. Set `YOUTUBE_API_KEY`, `OPENAI_API_KEY`, and `OSMNAMES_API_KEY` before running.
- Map style falls back to `src/map/style.json`; override per-environment using `VITE_MAP_STYLE_URL` (see `.env.example`).
- Static assets (icons, thumbnails) live in `public/`; Vite copies `data/videos.json` automatically because it’s imported via `new URL(..., import.meta.url)`.

## Architecture highlights

- `src/data/videos.ts`: fetches the JSON dataset and groups entries into a `Map<FeatureKey, VideoEntry[]>` keyed by `${osmType}:${osmId}`. Every entry is assumed to originate from YouTube.
- `src/map/layers.ts`: registers GeoJSON sources/layers, exposes `updateLayerVisibility`, `updateFeatureData`, and `setActiveFeature`. Layers currently use circle markers anchored on `VideoEntry.center` until polygon geometry is added.
- `src/ui/video-modal.ts`: native `<dialog>` modal that autoplays muted YouTube embeds, pauses on tab blur, and handles playlist switching.
- `src/ui/markers.ts`: DOM-based city markers rendered as minimalist white squares, gated by zoom level.
- `src/types.ts`: canonical types (OSM identifiers, playlist structures, optional `center` fallback for geometry).

## Map & interaction behavior

- Zoom thresholds live in `layers.ts`: `<4` shows country markers only, `4–6.99` additionally reveals regions, `≥7` enables city markers (DOM markers toggle display while layers remain loaded).
- `updateFeatureData` derives GeoJSON point features from the grouped dataset; future polygon support should extend this function and the associated Vitest coverage in `src/data/videos.test.ts`.
- Feature clicks use `setFeatureState` for highlight persistence; modal close clears the active feature.
- City markers are throttled via `CITY_MARKER_THRESHOLD` so any additional UI should reuse that constant.

## Data expectations

- `data/videos.json` drives everything. Required fields: `id`, `title`, `videoUrl`, `thumbnail`, `osmId`, `osmType (relation|way|node)`, `level (country|region|city)`. Optional: `description`, `language`, `tags`, `center` (fallback `[lon, lat]`), `youtubeVideoId`, `publishedAt`.
- `data/video-locations.json` links YouTube ids to OSM features + metadata consumed by the sync script.
- Entries sharing an OSM feature key become a playlist inside the modal. Provide at least one media entry per feature to avoid empty UI states.
- Keep thumbnails either in `public/` or from stable CDNs; they are used for both modal playlist and marker overlays.

## Styling & UX conventions

- Global tokens sit in `src/style.css` under `:root`; update them instead of scattering colors. Styles lean toward a full-bleed map with floating overlays.
- Marker buttons are simple white squares sized purely via CSS. Prefer DOM markers for city-level detail; use MapLibre layers for country/region shapes.
- Modal relies on the `<dialog>` element; remember to polyfill if targeting browsers without support.

## Tests & observability

- Vitest covers data grouping and layer source updates (`src/data/videos.test.ts`). Extend coverage as you add new behaviors (e.g., modal state helpers, zoom toggles); fixtures already include YouTube entries.
- When altering zoom thresholds or layer IDs, update both `layers.ts` and the associated assertions in the tests to prevent regressions.

## Updating this file

- Document any new directories, build tools, or environment variables introduced in future work.
- Note deviations if you move from point-based layers to polygon geometry, or if you introduce additional services (tile providers, analytics, etc.).

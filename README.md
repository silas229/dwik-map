# dwik-map

Curated video explorer layered on top of an interactive MapLibre map. Countries, regions, and cities unlock playlists that play inline inside a reusable modal component.

## Quick start

```bash
npm install
npm run dev
```

The dev server serves the static JSON dataset from `data/videos.json`. Vite copies it into the build automatically via `new URL(..., import.meta.url)` imports.

Sync the dataset from the YouTube channel feed with OSMNames-backed geometry when needed:

```bash
npm run data:sync
```

## Project layout

```text
├── data/
│   ├── videos.json           # Primary dataset (OSM references + metadata)
│   └── country-iso-codes.json # OSM country relation IDs mapped to ISO-3
├── public/
│   └── icons/               # Marker and UI assets surfaced to the map
├── src/
│   ├── data/videos.ts       # Fetch helper + Map-compatible grouping utilities
│   ├── map/
│   │   ├── layers.ts        # Layer/source registration + zoom toggles
│   │   └── style.json       # Minimal vector base style (water, land, borders)
│   ├── ui/
│   │   ├── markers.ts       # DOM-backed MapLibre markers for city-level entries
│   │   └── video-modal.ts   # Native dialog modal with playlist swapping
│   ├── types.ts             # Shared TypeScript types (VideoEntry, FeatureKey, etc.)
│   └── main.ts              # Bootstraps MapLibre, wires data + UI interactions
└── README.md
```

## Data model

`data/videos.json` is the single source of truth. It contains groups with a
`feature` and a `videos` array. Existing mapped groups may lack the country and
continent metadata introduced for reclassification.

| Field | Type | Notes |
| ----- | ---- | ----- |
| `id` | string | Unique YouTube video ID |
| `title` | string | Display name in modal and marker tooltips |
| `description` | string? | Optional short copy rendered under the player |
| `videoUrl` | string | YouTube watch URL for the video |
| `thumbnail` | string | Image URL used for modal playlist |
| `osmId` | string? | OpenStreetMap element ID for mapped features |
| `osmType` | relation • way • node? | OSM element type for mapped features |
| `level` | world • continent • country • region • city | Geographic scope |
| `countryIso3` | string? | ISO 3166-1 alpha-3 country code for mapped features |
| `continent` | string? | Canonical continent for mapped and continent features |
| `language` | string? | ISO 639-1 preferred |
| `tags` | string[]? | Arbitrary taxonomy; used for future filtering |
| `center` | `[lon, lat]?` | Optional fallback centroid if geometry lookup is pending |
| `publishedAt` | ISO datetime? | Channel publish timestamp; optional for UI sorting |

Mapped entries with a shared `${osmType}:${osmId}` key become a playlist inside
the modal. World and continent groups have no OSM identifiers and are not
rendered on the map.

### Data sourcing

- `data/country-iso-codes.json` maps country-level OSM relation IDs to ISO 3166-1 alpha-3 codes. The bundled vector source exposes these as `ADM0_A3`; add a verified mapping for each new country-level entry. The app does not match countries by name.
- `scripts/generate-videos.ts` fetches the latest uploads via the YouTube Data API and uses OpenAI and OSMNames to classify new videos. Existing entries are retained, including videos absent from the latest feed and list-only groups. If a new video's classification or lookup fails, the sync exits without writing a partial update.
- OSMNames responses are cached in-memory during a single run to minimise duplicate lookups.

### Historical reclassification

The existing catalog can be reclassified with `gpt-5-nano` without fetching
the YouTube feed. Set `OPENAI_API_KEY` and `OSMNAMES_API_KEY`, then run:

```bash
npm run data:reclassify           # Preview; does not write
npm run data:reclassify -- --write # Write the validated preview, without API calls
```

Successful classifications and OSM resolutions are saved incrementally in
the Git-ignored `data/reclassification-cache.local` (owner-only permissions).
The cache stores geographic results and hashes, not API keys or raw video
metadata. Input, model, schema, prompt and endpoint changes invalidate the
relevant entries. A preview reports every failed video and exits nonzero
without changing the catalog; rerun it to retry failures while reusing successes.
Corrupt or unreadable cache files cause an explicit error and are not replaced.

Review the complete preview before `--write`. The write requires a successful
preview for the exact source bytes and configuration, reconstructs and checks
the same validated result from the cache without calling services, and checks
the source again immediately before atomic replacement. Do not edit the catalog
or run concurrent reclassification processes during a write; the final check
and filesystem rename cannot be an indivisible compare-and-swap.

To retry an incorrect cached classification or resolution, stop any running
reclassification process, remove the cache, then run and review a new preview:

```bash
rm -f -- data/reclassification-cache.local
npm run data:reclassify
```

This clears all cached successes, so the next preview repeats API requests.
Before writing, the command validates video IDs and preserves video metadata, removing the
legacy duplicate `youtubeVideoId`. Each mapped result requires an ISO-3
country code and one of `Africa`, `Antarctica`, `Asia`, `Europe`,
`North America`, `Oceania`, or `South America`; `world` and `continent`
results have no OSM identifiers. Verify country-relation mappings in
`data/country-iso-codes.json` for country polygon highlighting. The historical
command does not require `YOUTUBE_API_KEY`.

## Map behavior

- Base style lives in `src/map/style.json` and renders MapLibre's demo vector tiles with water (#589ED5), land (#808080), and highlighted borders (#CBC9CA).
- `layers.ts` renders country-level entries as pastel fills on the bundled `countries` vector layer, joined through `ADM0_A3` and the explicit `data/country-iso-codes.json` mapping. The fill uses the same geometry as the basemap and is drawn below country borders. Regions remain GeoJSON circle highlights.
- Zoom thresholds (`<4` countries only, `4–6.99` adds regions, `≥7` unlocks city markers) are enforced via `setLayoutProperty` and a shared `CITY_MARKER_THRESHOLD` constant. City markers use simple white DOM squares to match the minimalist base style.
- `VideoModal` relies on the native `<dialog>` element, autoplays YouTube iframes (muted), and pauses playback on tab blur.

## Testing

Vitest is installed. Add suites under `src/**/*.test.ts` to cover grouping logic and layer visibility helpers. Run tests with:

```bash
npm run test
```

## Environment

The default tile style uses public OSM raster endpoints. If you switch to a provider that requires credentials, surface keys in `.env`, document them here, and consume them via Vite's `import.meta.env`. Avoid hardcoding secrets in the repo.

- `VITE_MAP_STYLE_URL` — optional override for the bundled `src/map/style.json`. Useful when pointing at hosted MapLibre styles or when rate limiting requires self-hosted tiles. Ensure the replacement style provides land, border, and water layers comparable to the bundled demo tiles.

## API credentials

The dataset sync script (`npm run data:sync`) contacts three external services (YouTube Data API, OpenAI, and OSMNames). Provide the following secrets before running it locally or via the scheduled GitHub Action.

### YouTube Data API v3

1. Visit the [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. From **APIs & Services → Library**, enable [**YouTube Data API v3**](https://console.cloud.google.com/apis/library/youtube.googleapis.com) for that project.
3. Navigate to [**APIs & Services → Credentials**](https://console.cloud.google.com/apis/credentials) and create an **API key**. Store the generated key somewhere secure.
4. (Recommended) Use the **API restrictions** panel to allow only the YouTube Data API and lock the key to known domains or IPs as appropriate.

Set the key as the `YOUTUBE_API_KEY` environment variable. The workflow also accepts an optional `YOUTUBE_CHANNEL_ID`; if omitted, it defaults to the main `@dieweltinkarten` channel (`UCpowGd5wTdcU3a926YehtUg`).

### OpenAI API access

1. Sign in at [platform.openai.com](https://platform.openai.com/).
2. Create a [new API key](https://platform.openai.com/account/api-keys) with permission to call the Chat Completions API.
3. Copy the key and store it securely; the UI only shows it once.

Expose the value as `OPENAI_API_KEY`. You can optionally override the model (`OPENAI_MODEL`, default `gpt-5-nano`) or the base URL (`OPENAI_API_URL`, default `https://api.openai.com/v1/chat/completions`) when pointing at compatible gateways.

### OSMNames access

1. Request an API key from the [OSMNames search service](https://search.osmnames.org/).
2. Store the key as `OSMNAMES_API_KEY`.
3. (Optional) Override the base URL via `OSMNAMES_BASE_URL` if you operate a private mirror.

### Local development

Export the credentials before running the sync:

```bash
export YOUTUBE_API_KEY=your-google-cloud-key
export OPENAI_API_KEY=your-openai-key
# Optional overrides
# export YOUTUBE_CHANNEL_ID=custom-channel-id
# export OPENAI_MODEL=gpt-5-nano
# export OPENAI_API_URL=https://api.openai.com/v1/chat/completions
# export OSMNAMES_API_KEY=your-osmnames-key
# export OSMNAMES_BASE_URL=https://search.osmnames.org

npm run data:sync
```

Alternatively, prefix the command with the variables in a single line. Avoid committing `.env` files that contain secrets.

### GitHub Actions secrets

To keep the scheduled workflow working, add the following repository secrets under **Settings → Secrets and variables → Actions**:

- `YOUTUBE_API_KEY` (required)
- `OPENAI_API_KEY` (required)
- `YOUTUBE_CHANNEL_ID` (optional override)
- `OPENAI_MODEL` (optional)
- `OPENAI_API_URL` (optional)
- `OSMNAMES_API_KEY` (required)
- `OSMNAMES_BASE_URL` (optional)

The composite action skips the sync if either required secret is missing, so the build continues without updating `data/videos.json`.

## Contributing

- Update `data/videos.json` whenever you add or remove playable content.
- Keep modal/marker styles aligned with the CSS variables declared in `:root`.
- If you introduce new MapLibre sources or layers, extend `layers.ts` so zoom toggles stay centralized.
- Refresh `.github/copilot-instructions.md` when the architecture diverges from the outline.

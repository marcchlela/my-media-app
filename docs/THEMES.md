# Cinema themes

Choose **Settings > Appearance** in the responsive web client. Each theme changes the presentation of the same catalog and actions. Electric Lounge remains the default. Both `/desktop` and `/mobile` support all six themes. The Electron standalone renderer is a separate frontend and is not part of this web theme pass.

## Preview locally

```powershell
npm run preview:themes
```

Open `http://localhost:4173/desktop` or `/mobile`. This development preview uses 220 fictional fixture records, sample artwork, and a sample account. Changes there do not reach the actual server. It uses the real production HTML, CSS, and rendering code. The preview is visibly labeled and binds to localhost only. The optional tiny test clip is created when the browser smoke test runs; no real media is included.

Use `npm run server` to try the themes against the real local catalog instead. This feature branch has not been pushed to the bunker.

## Choices

| Theme | Library presentation |
| --- | --- |
| Electric Lounge | Original framed posters, ticket, walnut, brass, cinema room |
| Archive | Warm paper, indexed serif catalogue, selected poster, optional poster grid |
| Broadcast | Graphite programme guide, artwork preview, monospaced metadata |
| Midnight | Interactive seated-car Lobby on desktop; static drive-in and poster rails on phones |
| The Shelf | Deterministic clothbound spines, horizontal bookcases, selected-title preview; poster fallback for fewer than four titles |
| Video Store | Cobalt shop signage, cream pegboard walls, original Blu-ray case sleeves, shelf rails and full movie/box-set aisles |

Theme preference is stored in this browser under `myflix:appearance:user:<id>`, with a separate `guest` preference. It is restored after account verification. A saved active-account pointer applies the last palette before styles render. Logging out or changing account loads that account's own preference. Storage failure and unknown IDs fall back safely. These preferences do not yet sync between devices.

## Video Store

Choose **Settings > Appearance > Video Store** for the independent video-shop experiment. Midnight and the other themes are preserved. The visual direction combines cobalt/yellow storefront signs, cream pegboard walls, condensed shop typography, shelf-edge labels and cases that lift forward on hover without moving their labels. The opening display uses genuinely recent library items; every case opens its own existing movie/show details. See All opens the complete movie or TV catalog. Continue Watching remains account-specific.

The supplied root `blu-ray-case.PNG` is unchanged. A byte-for-byte copy lives at `web/themes/assets/blu-ray-case.png` so the existing static server and Docker image can serve it. The 1166x1500 RGBA sleeve is layered over live poster artwork, retaining its actual transparent window and Blu-ray header. Its displayed width is narrowed to give the opening the same 2:3 proportions as standard posters: the complete artwork fills the window without stretching, cropping or blurred side padding. Missing artwork uses the existing fallback. Detail pages and account favorites use the same case component; poster-picker options remain unframed so choosing artwork stays clear.

The opening display and Lobby rails share dimensional wooden shelves: a visible top surface, beveled front edge, grain, fixing screws, metal supports and soft contact shadows. Movies, TV Shows and search results use these same shelves in wrapping rows, recalculated with a cleaned-up ResizeObserver when the available width changes. Shelf boards stay stationary while Lobby case rails scroll; labels sit below the front edge and remain still when a case lifts on hover. Smaller cases preserve the overall display height despite the corrected portrait proportions.

Video Store's Movies and TV Shows pages initially render up to 24 titles. **Load more** appends the next 24, with a live "Showing ... of ..." count; it disappears when every matching title is shown. Filtering and sorting happen before batching, so they still cover the complete catalog. Existing shelf/image nodes and scroll position are preserved when appending. Loaded batches are remembered in this page session when returning from details or resizing, reset when the filter/sort or matching catalog changes, and cleared on account changes. Lobby rails and search results are unchanged. This is client-side rendering pagination: the existing library API still returns the complete catalog, with no new server/database changes.

### Staff Picks and case backs

**Admin > Library > Movies / Shows > Add Staff Pick** selects shared Lobby titles. **Library > Staff Picks** removes or reorders the selections with Up/Down controls. Up to 12 movies and 12 shows are supported. These replace the Movies and TV Shows rails in the Video Store Lobby only; Continue Watching, the recent-title window and complete catalog pages remain independent. Unconfigured shelves display a clear empty message and See All, not an automatic full-library fallback. Hidden or unavailable titles are not displayed as picks.

Selections persist in the existing `app_settings` table under `lobby_staff_picks`, so database backups include them without a schema migration. Admin-only GET/PUT `/api/admin/library/staff-picks` validates existing movie/show IDs, duplicates and limits before saving either shelf. The library-management response includes the selection lists. Public library records include only a nullable `staffPickOrder` field; account-specific posters and progress remain isolated. Deleted selections are pruned on read. Existing clients can ignore the new field.

Series use layered box-set spines, a BOX SET header and an imported-season label; the transparent poster opening stays unchanged. Video Store movie/show details resemble a printed Blu-ray back cover, with a story heading, compact cast credits, a technical strip using real library information and a decorative catalog imprint. Existing play, trailer, favorites, poster and metadata actions remain intact; series also have a primary Play/Resume action. No fabricated ratings or certification labels are added.

Returning with the detail page's Back button restores the originating title, vertical scroll, horizontal rail positions and loaded batches on desktop and mobile, with focus returned without scrolling. This short-lived state is context/account-checked and is not persisted after a reload. Other themes keep their established detail design.

The shop font is locally served Barlow Condensed 800 Latin from `@fontsource/barlow-condensed` 5.3.0, with its OFL license included. There is no runtime font CDN or new application dependency. Phones use smaller swipeable cases, no rail arrows, a two-column full catalog and the existing fixed bottom tabs. Reduced motion disables the pull-forward transitions. Playback, favorites, custom posters, metadata permissions, settings and account services still use the existing app functions.

Implementation is isolated in `web/themes/video-store.js` and `video-store.css`, with registry, layout and poster-frame integration hooks. Run `node scripts/video-store-browser-smoke.cjs` for asset transparency/fit, wrapping shelf geometry, in-page genre browsing, independent featured links, hover stability, responsive geometry, account cases, playback, cast/director portraits, search suggestions/history/refresh, missing artwork and guest/empty-state checks. Screenshots are written to `.data/theme-previews/video-store-*.png`. The general theme browser audit also includes Video Store.

## Search and catalog controls

Across the web themes, the existing header search offers up to six local-library title suggestions without changing the current page. Enter submits `/search?q=...` (or `/mobile/search?q=...`); refresh and browser Back/Forward restore submitted searches. Old `/desktop?q=...` and `/mobile?q=...` links still resolve. Arrow keys select suggestions, Enter opens a selected suggestion's details, and Escape dismisses the list. Suggestions group TV episodes as shows and do not call a new account or TMDB API. Matching handles punctuation, accents and non-Latin titles. Filters apply to submitted results, not a draft being typed.

Genre and sort controls live inside Movies, TV Shows and search results, including empty-result pages. Lobby, account and detail views do not show filters. Returning to Lobby clears its hidden filter state. Header search stays in its existing location (Midnight retains its compact search toggle). `web/catalog.css` styles these shared controls and constrains cast/director portraits outside Electric Lounge to 38x48px; Electric Lounge keeps its established compact portraits. `web/library-search.js` provides the shared, unit-tested matching/ranking functions. Search uses the existing library response with no new database or search API.

The **Watch status** filter adds All titles, Unwatched / unfinished, and Watched across the web themes. It uses the app's existing 92% completion threshold. For a show, every episode currently in the library must be complete; a partially watched series remains unfinished. The filter applies before batching, resets on account changes, and is disabled for guests. It does not hide content on Lobby or invent guest watch history.

Run `node scripts/store-upgrades-browser-smoke.cjs` for the focused Staff Picks admin/curation, watched-filter, box-set, case-back and desktop/mobile browsing-position audit. API tests separately verify permissions, validation, persistence and hidden/deleted selections against a real temporary SQLite database.

## Addressable pages and transitions

Web pages now have real routes: `/movies`, `/tv-shows`, `/settings`, `/account` and `/search?q=...`. Lobby remains `/desktop`; mobile links keep the `/mobile` prefix. Movie details use `/movies/{encoded-library-id}/{title-slug}` and series use `/tv-shows/{encoded-show-id}/{title-slug}`. IDs, not names, resolve titles, so duplicate names cannot collide and stale slugs are corrected without breaking bookmarks. The client restores details after loading the current account and library, including fresh tabs with no history state. Missing or hidden titles show an unavailable message rather than silently redirecting to Lobby.

`web/routes.js` supplies the same explicit route matcher to Express and the local design preview. Only recognized browser routes receive the app shell; missing API/static paths still return 404. Restart an existing server or preview process after changing these routes. No proxy changes are needed when the existing proxy forwards all application paths to Express.

Browser Back/Forward restores page and detail routes. Detail Back uses the actual preceding in-app history entry, with a catalog fallback for a fresh deep link. Filter context is kept in history state and account-checked; Video Store's exact shelf position and loaded batches remain session-only. Reloading a title keeps the title open, but does not persist its previous shelf scroll or load count.

Ordinary page changes reveal the incoming content with a 170ms opacity fade, without delaying clicks, moving the layout or animating every metadata/filter update. Reduced motion disables it. The full curtain effect is reserved for Electric Lounge playback, not ordinary page navigation. `web/button-interactions.css` provides shared hover, press/release, focus and disabled feedback across themes and admin.

Run `node scripts/navigation-browser-smoke.cjs` for refresh, fresh-tab detail links, browser history, search origin, mobile routes, unavailable titles, late metadata responses and reduced-motion transitions. It uses the existing temporary fixture server and closes it on completion.

Theme startup uses the head-loaded registry and the blocking external `web/theme-bootstrap.js` immediately inside `<body>`, before shell markup. No default Lounge attributes or inline boot script are embedded in the body. This applies the saved account palette before the shell is painted and works with production `script-src 'self'`; the security policy is unchanged. A pending body is hidden until its saved palette is applied.

Video Store's Movie Night and suggestion dialogs use blue/yellow counter-card styling, themed hover/press states, compact responsive controls, poster borders and explicit missing-art placeholders. The lucky-dip wheel rotates a decorative disc, not its centered hub/label, so shared button transitions cannot shorten its 2.2-second spin. Reduced motion resolves without spinning. Run `node scripts/store-dialogs-browser-smoke.cjs` for strict-CSP first-paint/refresh checks, spin geometry/timing, suggestion submission/hover and 1440/390/360px screenshots.

## Personal counter and settings

Video Store settings use a balanced six-theme picker, a playback-preferences panel capped at 640px, and separated library-management totals, actions and scan reports. The settings page is capped at 1160px; management controls remain admin-only and retain the existing API permissions. Count/label spacing also has a shared non-Lounge fallback rather than depending on Electric Lounge CSS. Preferences and scan operations still use their original handlers.

Account uses a printed Video Club membership card, coordinated inline profile fields, and blue/cream password/auth dialogs. Favorites now appear above statistics for all themes, including an explicit empty collection followed by statistics. Video Store favorites reuse the catalog's physical shelves, cases, box sets, personal posters and title-return focus/scroll handling through `VideoStore.renderCollection`; other themes keep their own poster designs. Guests never receive a personal collection or statistics section. No membership tier, activity data, database schema or account API is added.

Profile save/cancel rerenders through the shared cleanup path so old shelf observers are released. A late profile response is ignored if the editor was closed or the account changed/logged out. Run `node scripts/store-account-settings-browser-smoke.cjs` for 1918/1440/768/390/360px screenshots, preference persistence, admin visibility/actions, profile/password flows, empty collections, poster overrides, shelf restoration and delayed-save logout checks.

## Drive-in artwork

Midnight's desktop Lobby is a first-person drive-in with an original windshield/dashboard, nine car bays and a raised screen. Hover or keyboard-focus a car for a poster and short details; click or press Enter to select its title on the screen. The three areas are Continue Watching, Recently Added and For Tonight. Titles are deduplicated, empty areas are omitted, and Another Selection rotates discoveries. The full Movies and TV Shows catalogs remain normal grids, reached through the compact desktop top navigation. Search expands into a filter panel.

Drag the empty windshield gently to look around; Recenter restores the seat view. Arrival lasts 2.2 seconds on first entry after a page load or theme activation, with Skip and Replay controls. Returning from details does not replay arrival. Reduced motion starts seated without animated head movement. Rendering is demand-driven, capped at 1.5 device-pixel ratio, pauses while hidden and is disposed when leaving Lobby. Car parts are batched by material to reduce draw calls.

Play/Resume uses the **same HTML video and player controls** already used elsewhere, projected onto the model's named screen surface. Native WebVTT cues, HLS, marker actions and progress persistence are unchanged. Camera and car interactions stop during playback; Browse saves progress and returns to the lot. Media fullscreen removes the scene, and exiting fullscreen returns to the outdoor screen without restarting. Progress updates do not rerender an active scene player. Play from details enters the seated view without arrival.

Settings > Appearance > **Drive-in rendering** selects Interactive or Simplified, remembered per account/browser. The new setting defaults to Interactive on capable desktop devices; the retired still-image checkbox does not disable it. Viewports below 1024px or with coarse/non-hover input use static artwork and ordinary cards without downloading the graphics bundle or GLB. Failed graphics/assets fall back to the static view; context loss during playback restores the ordinary player without changing the video source.

Open `design-sources/midnight/midnight-drive-in.blend` to edit the original grouped car models, cockpit, materials, screen and steelwork. Runtime asset `web/themes/assets/drive-in.glb` is about 2.4 MB; `drive-in-seated.webp` is a 1600x900 static fallback. The live screen projection follows the exported `ProjectionSurface` mesh automatically. To rebuild:

```powershell
& 'C:\Program Files\Blender Foundation\Blender 4.5\blender.exe' --background --python scripts/create-drivein-scene.py
```

The generator recreates the model; save any hand-edited Blender variants separately before running it.

The graphics runtime is bundled locally from pinned Three.js and esbuild development dependencies. After changing the scene JavaScript, run `npm run build:midnight` and include the generated `drive-in.bundle.js` in the changes. Production serves the checked-in bundle and assets through its existing `/web` static route: no CDN, Blender installation, build tool, database migration or CSP relaxation is needed on the server. The bundle includes upstream license comments.

## Change map

| File | Responsibility / new hooks |
| --- | --- |
| `web/themes.js` | Head-loaded theme registry, account storage, palette and theme-color application; sets `data-app-theme` on root/body and `data-theme` on body |
| `web/theme-layouts.js` | Live collection descriptors, selected title previews, indexed rows, spines, drive-in screen; `.theme-library-*`, `.theme-preview-*`, `.collection-*`, `.theme-spine`, `.spine-rail`, `.bookcase-section`, `.midnight-drivein`, `.midnight-screen`, `.drivein-scenery` |
| `web/app.js` | Appearance picker, theme-aware library branches and transitions, account preference restore; new `appearanceHeading` ID, `.appearance-panel`, `.theme-picker`, `.theme-choice`, `data-choice`, body `data-view` |
| `web/index.html` | Loads the registry before first paint, applies the body palette immediately, links the shared/new theme styles and layout renderer; all existing IDs retained |
| `web/themes/shared.css` | Locally bundled fonts, appearance selector, shared component/restyle contracts, accessible mobile bottom navigation, dialogs, account, episodes, playback controls |
| `web/themes/archive.css` | Archive palette/list layout and mobile continuation section |
| `web/themes/broadcast.css` | Broadcast palette, preview and programme rows |
| `web/themes/midnight.css` | Midnight top navigation, seated composition, projected player and mobile/static layouts |
| `web/themes/the-shelf.css` | Shelf palette, stable materials/heights and bookcase layout |
| `web/fonts/` | Fraunces, Inter, IBM Plex Mono Latin WOFF2 files and their license texts; no font CDN requests |
| `web/themes/midnight.js`, `midnight-data.js`, `midnight/scene.js` | Scene lifecycle, accessible interactions, account-aware grouping, projection math, lazy-loaded graphics |
| `web/themes/assets/drive-in.glb`, `drive-in-seated.webp` | Original 3D scene and static fallback |
| `design-sources/midnight/` | Editable Blender scene, excluded from production Docker context |
| `design-references/claude-themes/` | Original supplied spec and four direction boards, excluded from Docker |
| `scripts/create-drivein-scene.py` | Reproducible Blender scene generator |
| `scripts/theme-browser-smoke.cjs` | Browser interaction audit, fictional fixtures, screenshots under `.data/theme-previews/`, optional local design preview |
| `test/themes.test.js` | Preference isolation, restoration, storage failure, unknown theme fallback |
| `media-store.js` | Adds safe `addedAt` timestamp to existing library response so Recently Added is genuinely chronological |
| `test/server.test.js` | Verifies the catalog timestamp is supplied |
| `package.json` | Local preview and graphics build commands; graphics tools are development-only |
| `.dockerignore` | Excludes design source/reference folders and handoff ZIPs |

The shared styles include compact people portraits and aligned back buttons. Admin includes ordered Staff Picks selection. Theme-specific styles remain scoped to the chosen theme. No existing player DOM ID was removed or renamed. Navigation selectors should stay scoped to `.nav-btn` because the body also carries a `data-view` attribute.

## Verification

`npm test` includes account theme storage tests. The optional browser audit uses Playwright Core supplied through `MYFLIX_PLAYWRIGHT_PATH` and a Chromium executable through `MYFLIX_BROWSER_PATH`. Neither is a production dependency. Run `node scripts/theme-browser-smoke.cjs` after providing those tools. The audit checks 360, 768, and 1440px layouts with the fixture catalog, theme selection/reload, user switching, favorite actions, actual sample video playback, quality menu, poster picker, Movie Night, suggestions, account editing, and mobile episode pages.

Local screenshots are stored in `.data/theme-previews/`. Physical iPhone/Safari, server-library behavior, and real movie codecs still merit a user preview before deployment.

Run `node scripts/midnight-browser-smoke.cjs` for the focused drive-in audit. It checks viewport fit and four-corner projection at 1280x720, 1440x900, 1918x1080 and 2560x1080; selection, arrival, keyboard/drag, actual subtitle playback, media fullscreen, HLS/manual/Auto switching, progress, episode markers, mobile/no-3D, reduced motion and failure modes. It uses a deterministic short FFmpeg-generated test video/HLS rendition; set `FFMPEG_PATH` if needed. Both audits close their temporary localhost servers and browsers when finished.

`npm test` additionally validates grouping, account-local rendering preferences, homography math, named GLB nodes and asset budgets. Docker Desktop must be running to test a container build; model sources and design references stay excluded from the production context.

The release pass patched the production advisories in body-parser, proxy-addr and qs, plus compatible development dependency updates. `npm audit --omit=dev` reports zero vulnerabilities. Remaining full-audit advisories affect Electron and the installer development toolchain; resolving them requires separately tested dependency changes. Those packages are not installed in the production image.

## Release checks

`node scripts/release-browser-smoke.cjs` exercises touch layouts at 360/390px and tablet at 768px, loading/retry/empty states, reduced motion, cast/poster loading, real Skip Intro/Next Episode playback and outgoing progress persistence. It saves local screenshots alongside the focused Video Store, navigation, dialogs and account/settings audits. These are Chromium emulations, not physical Safari/iPhone certification.

`web-assets.js` versions the HTML's JS/CSS entry URLs using a content hash of the web runtime and lockfile. HTML is never cached; exact versioned entries are immutable; unversioned nested assets revalidate. Manifest and iOS icon paths are unchanged. This prevents an old stylesheet or script surviving the new release without needing users to clear their cache.

Build with `docker build -t myflix:release-check .`, then run `scripts/container-smoke.cjs` inside that image with disposable writable `/data` and `/tmp`, a read-only root and no real media mounts. The script checks production startup, all page routes, runtime assets, icons and admin protection, then stops its child server.

Before pushing main, verify a fresh server database backup and preserve custom posters (see [BUNKER-UPGRADE.md](BUNKER-UPGRADE.md)). This theme release adds no database migrations or media writes. Keep the prior deployed SHA for rollback; pushing main can trigger the server's external automatic deployer. Development screenshots, npm caches, raw design handoff ZIPs, duplicate source PNG and local reference/model files stay excluded from Git and Docker. Required fonts, theme assets and the prebuilt lazy-loaded graphics bundle are included.

# MyFlix

MyFlix is a private self-hosted home media system for its owner and explicitly permitted family or friends. It is not a public service or store-distributed product. Its user-facing clients are the responsive Electric Lounge web app in a browser or Home Screen installation, plus the optional Electron desktop shell. Private remote access is designed around a Tailscale tailnet, never public exposure.

Original-quality direct play remains the default; the server can also generate reusable HLS quality variants on demand.

## Architecture

- The filesystem stores movies, episodes, and subtitle files.
- SQLite stores the catalog, accounts, sessions, favorites, poster overrides, watch progress, cached metadata, and availability state.
- Server clients receive stable media/show IDs. Absolute server paths are never returned by the library API.
- `ffprobe` runs only when a file is new or changed. It records duration, codecs, container, and dimensions.
- Original playback uses HTTP byte ranges with no conversion.
- Choosing Auto asks FFmpeg for the adaptive ladder, while an explicit quality generates one manual rendition. A fatal Direct incompatibility automatically requests one cheaper compatibility rendition. All variants are cached separately under `DATA_DIR/cache/hls` and reused until the source size/mtime changes.
- Chromaprint compares audio fingerprints across episodes in a season to detect recurring intros. Manual markers always remain authoritative.
- `/admin` is an administrator-only operations dashboard for library, streams, jobs, markers, storage, backups, and server health.

`library.json` is not a server runtime source. On first startup, an existing file may be imported once to preserve IDs/metadata where practical. SQLite remains authoritative afterward.

`/desktop` and `/mobile` serve the same responsive Electric Lounge application. On phones and tablets, open `/mobile` in Safari or Chrome and use the browser's **Add to Home Screen** or install action for a standalone MyFlix experience with the General icon.

## Modes

### Server mode

Run `npm run server` or Docker. The SQLite catalog under `DATA_DIR` is authoritative. Web clients use `/api/library`, and media streams use `/api/media/:id/stream`.

`/desktop` and `/mobile` serve one responsive Electric Lounge client. Screen-size rules change navigation, poster sizing, rails, and dialogs without maintaining two separate feature implementations.

When Electron has `SHARED_SERVER_URL` configured, the server catalog is authoritative for every user, including administrators. Local import controls are disabled; use **Settings > Rescan Server Library**.

### Electron standalone mode

Run `npm start`. Without `SHARED_SERVER_URL`, the existing local Electron library, file picker, and local account behavior remain available.

## Requirements

- Node.js 22.5 or newer for `node:sqlite`.
- Docker Engine with Compose for the recommended Ubuntu deployment.
- The Docker image includes FFmpeg and Chromaprint. Direct play works without transcoding; adaptive quality and fingerprint detection require those tools.

## Ubuntu preparation

On `chlela-bunker`, prepare the persistent application directory:

```bash
sudo mkdir -p /srv/myflix/data
sudo chown -R 1000:1000 /srv/myflix/data
```

Mount the Kingston media disk read-only at `/srv/media/kingston`. Expected folders are:

```text
/srv/media/kingston/Movies
/srv/media/kingston/TV Shows
```

The Compose mount maps these to `/media/Movies` and `/media/TV Shows` inside the container.

## First deployment

1. Clone the repository on the server.
2. Create `.env` from `.env.example`.
3. Set `ADMIN_EMAILS` to your account email and optionally set `TMDB_API_KEY`.
4. Start MyFlix:

```bash
docker compose up -d --build
docker compose logs -f myflix
```

5. Open `http://192.168.1.115:3000/desktop`.
6. For a new installation, run `docker compose exec myflix node account-store.js --create-admin you@example.com` in a private terminal, using your configured address. Log in with the printed password and immediately change it in Account. Existing admins do not need this step.
7. Open `/admin` to monitor the startup scan, media analysis, and server status.
8. After creating the intended accounts, set `ALLOW_SIGNUP=false` and run `docker compose up -d` again if you want closed registration.

Health information is available at `/health`. It contains catalog counts and source availability, but no paths or secrets.

### Adaptive quality and hardware acceleration

`TRANSCODE_ACCEL=auto` prefers a usable hardware encoder and falls back to `libx264`. `TRANSCODE_CONCURRENCY=1` protects a small homelab from running several expensive encodes simultaneously. `TRANSCODE_FALLBACK_HEIGHT=720` caps automatic compatibility mode at one H.264/AAC rendition and never intentionally upscales a lower-resolution source. Adaptive outputs are generated once, cached, and reused; this is not continuous live transcoding on every playback.

For Intel or AMD graphics on Linux, expose the render device by uncommenting the `/dev/dri` device mapping in `compose.yaml`. Confirm the result under **Admin > System**. NVIDIA requires the NVIDIA container runtime in addition to FFmpeg encoder support.

## Media naming

Movies can be directly inside the movie directory or nested in folders:

```text
Movies/Rounders.mp4
Movies/Sound.of.Metal.mp4
Movies/The Batman.mp4
Movies/Subtitles/Interstellar.English-Subtitles.srt
```

TV episodes must contain an `SxxExx` code. Both layouts work:

```text
TV Shows/I Will Find You/Season 1/I.Will.Find.You.S01E01.mp4
TV Shows/Off Campus/Off.Campus.S01E01.mp4
```

Multi-episode names such as `Show.Name.S03E24-E25.mkv` are supported. Season directories are optional.

Subtitle matching considers same-directory names, nearby `Subtitles` folders, normalized names, and matching episode codes. `.srt` files are converted to WebVTT in `/data/cache/subtitles`; source subtitle files remain unchanged.

## Rescanning and unavailable media

- Startup scanning is controlled by `SCAN_ON_STARTUP`.
- Administrators can start and monitor scans from `/admin`, web Settings, or Electron Settings.
- New and changed files are inspected; unchanged size/mtime entries are not re-probed.
- Unchanged entries that are missing TMDB data can be enriched without running `ffprobe` again.
- Missing files are marked unavailable, never automatically deleted.
- If a configured root is missing or unexpectedly empty, the scan fails safely and preserves its catalog.
- Reconnect the USB and rescan to restore availability.

The media USB is mounted read-only. MyFlix never renames, deletes, or writes video files.

## Accounts and security

- Accounts are optional by default: anonymous users can browse and stream; signed-in users gain progress/favorites.
- Set `REQUIRE_AUTH=true` to require login for the catalog and streams.
- Passwords use Node's `crypto.scrypt`; new passwords require at least 10 characters.
- Sessions expire and stale sessions are pruned.
- `ADMIN_EMAILS` reserves addresses for local provisioning. Public signup cannot claim them. Editing the list does not grant or revoke roles on existing accounts.
- Windows installers no longer bundle `.env`. Configure the shared server address separately on desktop clients.
- Cross-origin requests are rejected unless their full origin is listed in `ALLOWED_ORIGINS`.
- Keep `ENABLE_LEGACY_PATH_ROUTES=false`.
- Set `COOKIE_SECURE=true` only when the site is served over HTTPS.

### Optional server maintenance

- Set `MYFLIX_DAILY_BACKUP=true` for scheduled snapshots under `/data/backups`. Checked on startup and hourly. The seven latest scheduled databases and matching `.sqlite.posters` directories are kept separately from manual database snapshots. Copy both to another disk for recovery. Restore the database and its corresponding poster directory together while MyFlix is stopped.
- `HLS_CACHE_GB=20` sets an example 20 GiB soft limit. The hourly check removes the oldest completed transcodes first, skips streams in use and keeps new renditions for at least one hour. Zero disables automatic eviction. Leave headroom for ongoing conversions.
- To identify deployed commits in Admin, pass `MYFLIX_REVISION=$(git rev-parse HEAD)` to the Compose command. Otherwise the overview shows a hash of the web build alongside the app version.
- Viewing time from before schema version 8 is a one-time estimate based on saved positions. The updated web player counts actual playback separately, including rewatches. Take a fresh backup before upgrading.

## Collections and viewer preferences

Schema version 9 adds movie collections, viewer preferences and production release history. Back up the database before upgrading. No media files are changed.

- In **Admin > Collections**, select movies and arrange the order. Collections are shared. Empty collections, hidden movies and offline movies are omitted in the Lobby. Removing a collection leaves the movies untouched.
- **Library checks** reports potential duplicates by TMDB ID or title/year and overlapping episode numbers. It checks gaps from episode 1 to the highest available episode within each season, not unaired or trailing episodes. Season zero is excluded from gaps.
- **Account > My suggestions** shows review status and links to a title when its TMDB ID matches an available library entry. Use **Account > Choose banner** to select library art.
- Signed-in web viewers sync their theme, banner, spoiler mode and personalized Lobby setting across browsers on this server. Recommendations use shared genres, viewing progress, favorites and collection membership, without sending viewing activity to third parties.

### Import notifications and releases

- To enable Telegram summaries, set `MYFLIX_TELEGRAM_TOKEN` and `MYFLIX_TELEGRAM_CHAT` in the server's private environment and recreate the container. Give the bot permission to post to the selected chat. One message per scan includes the number of imported items and up to twelve titles. The initial scan also counts. Leave either variable unset to disable. Keep the token out of Git and logs.
- **Admin > Deployments** records production starts when the revision, version or web build differs from the previous entry. Supply `MYFLIX_REVISION` for each deployment (especially backend-only releases). Optionally supply `MYFLIX_RELEASE_NOTES` or edit notes in Admin. This is not a record of failed builds or releases that predate this version.

## TMDB

The library works without TMDB. When configured, automatic matching uses cleaned titles, optional filename years, title similarity, original titles, and an ambiguity margin. Strong matches are stored in SQLite; uncertain results remain unmatched instead of accepting the first search result.

Administrators can use **Fix Metadata** from a movie or show details page to search TMDB, inspect candidate posters/titles/years, and lock the correct match. **Clear Manual Match** restores filename-derived metadata, while **Retry Automatic Match** runs the conservative matcher again. Correcting a show also refreshes metadata for its associated episodes.

The Settings page's **Library Management** panel provides **Refresh Missing Metadata**. This background job only targets catalog rows missing a TMDB match or poster. It does not scan video contents, run `ffprobe`, or modify media files.

Catalog schema version 7 adds marker confidence and analysis provenance, subtitle visibility controls, and account-scoped media suggestions. The migration is additive and preserves media IDs, accounts, progress, favorites, poster overrides, and existing metadata.

Administrators can open **Settings > Library Management** or `/admin` to rescan, refresh metadata, hide or remove catalog entries without deleting media files, manage subtitles, and review intro/credits markers. Rescans read named chapters, reuse season timing templates, conservatively estimate credits, and schedule season-level audio fingerprint analysis. Manual timings remain authoritative. Users can edit their profile name, change their password, view account-scoped statistics, suggest exact TMDB titles, and choose a per-account TMDB or uploaded custom poster from movie/show details.

## Server upgrade (schema 11)

Before production startup upgrades an existing database, MyFlix creates a verified SQLite copy in
`/data/backups/my-media-app-before-v11-<timestamp>.sqlite`. Startup stops if the backup cannot be
created or verified. Keep an independent copy of the data directory, including custom posters.
To roll back, stop the server, preserve the upgraded data directory separately, restore the snapshot as
`my-media-app.sqlite` in a clean data directory with the corresponding posters and no stale WAL/SHM files,
then start the previous image. Do not run the old image against schema 11.

- Admin > Deployments lists completed migrations. For a local upgrade rehearsal from the Git checkout
  with commit `de11237` available, run `node scripts/check-schema-upgrade.cjs` (disposable data only).
- Production retires the desktop path tables to `legacy_*`. Exact matches are imported once; unmatched
  records (including local poster paths) stay archived. Future scans retry unresolved references.
  Standalone desktop installs keep their original tables.
- Collections use ordered links. Genre links update when catalog metadata changes. When TMDB is
  configured, a background job fills missing movie and series credits. Series credits are not
  episode-specific. Credit lookups on details pages refresh the saved data.
- Account > My activity & devices shows dated sessions, the last 20 submitted searches, private
  ratings and active logins. Search storage can be disabled. Device labels are browser/platform
  summaries, not unique hardware identifiers. Old logins may appear as unknown until used.
  Clear history resets sessions, totals and resume points, not ratings, favorites or existing backups.

## Viewing history

Back up the database before upgrading. Startup adds session tracking for signed-in web players (including mobile).
No dates are assigned to previous totals, guest plays or old clients. A new play, replay after ending,
episode change or resuming after a 30-minute break starts a new session. Short pauses and changes of
quality keep the same session. Progress is checkpointed during playback and on pause/exit; an abrupt
disconnect can lose time since the last successful checkpoint.

The SQLite view `viewing_history` combines `viewing_sessions` with the existing per-play counters
in `playback_totals`, catalog and current resume state. Times are Unix milliseconds, positions and
watch time are seconds. The end is the last observed playback, not the time the tab closed.
Use `watched_seconds`, not the difference between timestamps or positions, for actual viewing time.
The current resume position comes from `media_watch_progress` and is zero on completion. Starting a
rewatch resets current progress but not the lifetime completion flag. Removing a catalog entry
archives its viewing records without retaining a playable file reference. Deleting the user
removes their history. The activity API requires an authenticated account.

Example read-only query (replace `1` with the intended account ID):

```sql
SELECT datetime(started_at / 1000, 'unixepoch') AS start_utc,
       datetime(ended_at / 1000, 'unixepoch') AS end_utc,
       show_title, season_number, episode_number, episode_end_number, title,
       start_position, end_position, round(watched_seconds / 60.0, 2) AS minutes_watched,
       completed, current_resume_position
FROM viewing_history WHERE user_id = 1 ORDER BY started_at DESC LIMIT 50;
```

## Backups and restore

Back up the complete directory:

```text
/srv/myflix/data
```

It contains the SQLite database and generated caches. Videos are not duplicated into this directory. **Admin > Storage** can create a consistent SQLite snapshot while MyFlix is running; a full filesystem backup can still be made while the container is stopped.

Restore by stopping MyFlix, replacing `/srv/myflix/data` from backup, ensuring UID 1000 can write it, and starting the container again.

## Updating

```bash
git pull
docker compose up -d --build
docker image prune
```

Schema migrations run automatically and preserve existing catalog/account data.

## Local development and tests

```bash
npm ci
npm test
npm run server
```

The test suite uses Node's built-in test runner and temporary media directories. It does not alter real media.

Deployment: chlela-bunker auto-deploy enabled.

# CLAUDE.md — sgaumont's OpenSkyLight fork

Personal fork of [lowerygt/OpenSkyLight](https://github.com/lowerygt/OpenSkyLight)
(Electron 34 + React 19 + TypeScript family calendar kiosk), maintained to ship
my own changes to one wall kiosk while staying mergeable with upstream.

- `origin`   → https://github.com/sgaumont/OpenSkyLight (my fork, publishes releases)
- `upstream` → https://github.com/lowerygt/OpenSkyLight (pull new upstream work from here)

## Goals

- Run my own improvements on my kiosk, delivered through the app's normal
  GitHub-Releases auto-update.
- Keep changes small and upstream-friendly so `git merge upstream/main` stays easy.
- Never lose kiosk data or the Google Calendar connection when upgrading.

## Hard rules

- **Never change the app name, `productName`, or `appId`** (`electron-builder.yml`:
  `appId: com.openskylight.app`, `productName: OpenSkyLight`; `package.json`
  `name: openskylight`). The kiosk's data lives in `%APPDATA%\OpenSkyLight`
  (Electron `userData`, derived from productName): `openskylight.db` plus
  Chromium's `Local State`, which holds the DPAPI-wrapped key that `safeStorage`
  uses to encrypt the Google refresh token and client secret. A rename means a
  new data folder → empty calendar and a broken Google connection.
- Explain each step briefly; **ask before anything destructive** (force pushes,
  deleting branches/tags/releases, touching kiosk data, history rewrites).
- Do feature work on a branch; keep `npm test` and `npm run typecheck` passing.
- Release versions must sort above upstream's latest (upstream was at v0.8.0 when
  this fork was created), or electron-updater won't offer them.

## Kiosk

- Device: Microsoft Surface Pro (~10" screen), Windows 10, touch-only wall display.
  Screen 2160×1440 at 150% Windows scaling → app viewport **1440×960** (test UI at this size).
  I develop on a 55" screen, so sizes/layout/fonts can only be judged on the device.
- **Every change gets tested on the Surface before release:** build the portable
  exe (`npm run dist` → `dist\OpenSkyLight <ver>.exe`), I run it on the device
  (fully quit the running copy first — single-instance lock), and nothing is
  released until I approve.
- Runs the **portable exe**, deliberately — I deploy by copying it over myself.
  Its autorun points at a file named **`OpenSkyLight 0.8.0.exe`**, so that name
  never changes: `npm run dist` triggers `postdist` (`scripts/copy-kiosk-exe.mjs`),
  which renames the portable build to `dist\OpenSkyLight 0.8.0.exe` (overwriting
  the previous one) and deletes older versions' installers. That file is the one
  to copy to the Surface, whatever the real app version is.
- The updater is disabled in portable builds (`PORTABLE_EXECUTABLE_FILE` check in
  `src/main/updater.ts`); otherwise electron-updater would silently install the
  Setup version at 03:30. Keep that check when merging upstream.
- Setup and portable share `%APPDATA%\OpenSkyLight`, so switching keeps all data.
- After my first fork release is installed over the top, its `app-update.yml`
  points at `sgaumont/OpenSkyLight`, so the kiosk follows my releases, not upstream's.

## Dev environment notes (this PC)

- Node 24 / npm 11.16 blocks dependency install scripts by default
  (`allow-scripts`). The project's own `postinstall`
  (`electron-builder install-app-deps`) still builds `better-sqlite3`, but the
  Electron binary must be installed by hand if `node_modules\electron\dist\electron.exe`
  is missing. `node node_modules\electron\install.js` exits silently without
  extracting on this machine, so extract the cached zip from
  `%LOCALAPPDATA%\electron\Cache\*\electron-v<ver>-win32-x64.zip` into
  `node_modules\electron\dist` with `tar -xf`, then write `path.txt` containing
  `electron.exe` (no newline).
- Tests run inside Electron's Node (`scripts/run-vitest.mjs`, `ELECTRON_RUN_AS_NODE`)
  so `better-sqlite3`'s Electron ABI build loads.
- CI (`.github/workflows/release.yml`) uses Node 22 + `npm ci`; it publishes a
  GitHub Release when a `v*` tag is pushed.

## Codebase map (where things live)

- `src/main` — Electron main process: services, SQLite (drizzle), Google/ICS sync,
  kiosk idle/sleep logic (`kiosk/kiosk.ts`), auto-updater (`updater.ts`).
- `src/renderer/src` — React UI. Home tiles: `features/home/tiles.tsx`.
  Calendar views: `features/calendar/*`. Screensaver/sleep overlays:
  `features/kiosk/KioskOverlays.tsx`. Settings UI: `features/settings/SettingsSheet.tsx`.
  Navigation state: `stores/uiStore.ts`; period label/arrows: `features/shell/Header.tsx`.
- `src/shared` — types, settings defaults (`types/index.ts`), zod IPC schemas
  (`ipc/schemas.ts`), date ranges (`dates.ts`).
- `tests/unit` — vitest suites.

## Round 1 changes — shipped in v0.8.1 (branch `feature/round-1`)

A. **Today tile hides finished events.** Drop timed events whose end time has
   passed; keep all-day and in-progress events. Re-evaluate as time passes (no
   restart needed). *Ask before applying this to other views.*
B. **Wake tap doesn't click through.** The tap that dismisses the screensaver or
   sleep overlay must not trigger the UI underneath: consume the event and
   ignore input for ~300 ms after dismissal.
C. **Week view start mode.** New setting: "Rolling (starts today)" vs "Fixed start
   day" (the existing `weekStartsOn`), default **rolling**. Arrows step by a week
   from the rolling start; the header label and meal strip must stay aligned with
   the displayed days.

Add unit tests where sensible.

## Round 2 — v0.8.3 (branch `feature/round-2`)

- **Text sizes** (whole percents 70–200, step 10; math in `src/shared/textSize.ts`):
  - Overall: `settings.textSize.global` → the window zoom factor
    (`kiosk.applyTextSize`, applied on every page load and on change). Scales everything.
  - Per tab: `settings.textSize.tabs[view]` (absolute) → CSS `zoom` on the `<main>`
    content wrapper in `App.tsx`, relative to overall. Header unaffected.
  - Home is special: zooming the grid would break `useHomeGrid`'s pixel math, so
    the Home tab size is applied per tile, times each tile's own
    `config.textSize` (A−/A+ pill on each tile in Home edit mode). Camera/photo
    tiles are excluded (edge-to-edge media, no text).
  - UI: Settings → General → Text size.
- **Scrollable Home tiles:** `TileScroll` in `tiles.tsx` — scrolls when content
  overflows, fades the bottom edge while there's more (scrollbars are hidden).

## v0.8.4 — Home "This week" tile (branch `feature/this-week-tile`)

- Covers the 6 days after today (today has its own tile); rolls over at midnight.
- Shows every event (the tile scrolls) — no more "+N more" trimming.
- Time before the name; the whole tile is one grid, so the time column is as wide
  as the longest entry shown and every name lines up. All-day rows show "All Day"
  in the time column (v0.8.9).

## v0.8.5 — photos + CI (same branch; 0.8.4 was never released)

- Screensaver shuffle: `ShuffleDeck` (`src/shared/shuffleDeck.ts`) deals every
  photo once per pass in random order, reshuffles each pass, never repeats
  back-to-back. The deck lives for the app's lifetime (module scope in
  `KioskOverlays.tsx`), so successive screensaver sessions continue the pass.
- Home photo tile: tap to advance; the 30s timer restarts on every change.
- Release workflow: `actions/checkout@v7`, `actions/setup-node@v7` (Node 24
  runtime; clears GitHub's Node 20 deprecation warning).

## v0.8.6 — sleep tap-to-wake lasts while in use (branch `fix/sleep-wake-while-used`)

- Was: a tap during the sleep window woke the screen for a fixed 5 min (renderer
  timer), then blacked out mid-use; the display power hold also stayed released,
  so Windows could blank the screen on its own.
- Now: main owns it (`kiosk.ts` `wake()`/`updateSleep()`, `stillAwake()` in
  `shared/sleepWindow.ts`): awake until `WAKE_IDLE_SECONDS` (5 min) pass with no
  input (`powerMonitor.getSystemIdleTime`), or the window ends; the display hold
  is re-taken while awake.

## v0.8.7 — Week meals text size (same branch; 0.8.6 not released separately)

- `settings.textSize.weekMeals` (percent of the Week tab size, absent = 100):
  CSS zoom on the meal strip wrapper in `WeekView.tsx` (`weekMealsZoom`).
  Settings → General → Text size → "Week meals" (A−/A+, Reset). Day view's meal
  strip is not affected.

## v0.8.8 — no Day button in the header menu (same branch)

- Removed 'Day' from the header `SegmentedControl` (`Header.tsx`). The Day view
  itself stays: the Home Today tile and tapping a Month date still open it
  (no menu tab is highlighted while it's shown).

## v0.8.10 — meals on the Today tile; Customize pencil in the header (same branch)

- Home Today tile: `TodayMeals` (in `tiles.tsx`) puts the Week view's `MealStrip`
  at the bottom (events scroll above it). Tapping it opens `MealsDialog` via a
  portal (escapes the tile's clipping/zoom); a wrapper stops clicks so the strip
  and dialog don't also trigger the tile's tap (which opens Day view).
- The Home "Customize" pencil moved from a floating bottom-left button (it covered
  that strip) into the header, left of the gear, Home tab only. It bumps
  `uiStore.homeEditRequest`; `HomeView` enters edit mode on change (ignores the
  value seen on mount, and requests while already editing). Same aria-label, so
  `e2e-home` still finds it.

## v0.8.11 — Weather tile = 5-day forecast (same branch)

- `WeatherTile` no longer shows the current temperature (the header has it); it
  fills the tile with the 5 fetched days (today + 4; `forecast_days=5` in
  `weatherService.ts`): day, icon, high/low, rain % when ≥ 20%. Side by side when
  the tile is wide, stacked rows when it's taller than wide; narrow (compact)
  tiles put the low under the high.

## v0.8.12 — lower minimum tile heights (same branch)

- `TILE_SPECS.minH` in `src/shared/home.ts` (grid is 12×6; one row ≈ 106–120px on
  the Surface). Scrolling text tiles — This week, List, Chores, Stars, Meals,
  News, Birds — can shrink to 1 row; Today to 2 (room for its meal strip).
  Weather, Clock, Photo, Camera, Timer stay at 2 (they don't scroll).
  Pinned by tests in `tests/unit/homeLayout.test.ts`.

## v0.8.13 — weather tile fills its box; 1-row weather (same branch)

- Weather `minH` 1. `WeatherTile` sets `container-type: size` and sizes everything
  with `fit(min, cqh, cqw, max)` (CSS `clamp(min(cqh, cqw))`), so the forecast grows
  with the tile. Layouts: stacked rows (tall), one line per day (1-row, ≥3 wide;
  low hides via `@max-[17rem]` container query when too narrow), columns otherwise
  (low under high in squarish/narrow tiles; a 1-row 2-wide tile shows highs only).
  The rain line is always reserved so columns line up.

## v0.8.14 — finer Home grid, 36×18 (same branch)

- `HOME_GRID_SCALE = 3` in `src/shared/home.ts`: the original 12×6 cells split 3 ways
  (`HOME_COLS`/`HOME_ROWS` = 36/18). Sizes are written as `cells(n)` (n original
  cells), so `TILE_SPECS` and `DEFAULT_HOME_LAYOUT` read as before. With the fixed
  12px gap, 3 fine cells span exactly 1 old cell, so converted layouts are
  pixel-identical. Snap step ≈ 37×39px on a 1368×912 window (was ≈111×118).
- One-time conversion at boot: `migrateHomeGrid()` (settingsService) scales a saved
  layout ×3 and sets internal key `homeGridScale = 3`. **An older exe would misread a
  converted layout** (tiles oversized/shoved) — only the Home arrangement; re-arrange to fix.
- Anything that reasons in cells must use `cells()`/`HOME_GRID_SCALE` (weather tile
  thresholds, `e2e-home.mjs` coordinates, `homeLayout.test.ts`). Pixel checks use
  `grid.spanW/spanH` (gaps included), not `w * cellW`.

## v0.8.15 — proportional tile padding; weather high-over-low (same branch)

- Tile padding is `tilePadding()` in `HomeView.tsx`: ~7% of the tile's shorter side,
  6px–16px × the tile's text size (large tiles keep 16px; 1-row tiles ~9px). Was a
  fixed `p-4` that ate 26–37% of a 1-row tile's height.
- Camera/photo tiles fill edge to edge via `position:absolute; inset:0` (`BLEED` in
  `tiles.tsx`) — the old negative-margin bleed left an 8px gap at the top.
- Meals/Chores/Stars tile lists are top-aligned (were vertically centred).
- Weather columns: high above the day, low below the icon (one value wide per
  column → larger numbers); width caps sized so "-12°" still fits.
- v0.8.18: the one-line weather layout is only for tiles ≤ 1 row (`rows <= 1`); the fine
  grid's in-between heights (1⅓, 1⅔ rows — the kiosk's tile) use columns and fill
  ~80% of the height instead of ~40%. Icon width cap 14 → 17cqw.
- v0.8.20: tile padding halved and equal on all sides — `tilePadding()` = ~3.5% of the
  shorter side, 3–8px × tile text size. Weather columns: items sized to ~80% of the height,
  `justify-between` + `py-[1.5cqh]` spread the rest, so the forecast fills ~97% of the
  height (descenders overflowed by 2px without the inset).
- v0.8.20: the Home Today tile header shows its date, `TODAY (SUN 1)` (same `ccc d` format
  as the This week day labels), so This week reads as its continuation.

## v0.8.16 — Week view wraps names; no Agenda in the menu (branch `feature/week-wrap`)

- `EventCard` takes `wrap`: titles use `overflow-wrap:anywhere` instead of `truncate`
  (all-day too). Only `WeekView` passes it; Day/Agenda keep one-line titles.
- v0.8.17: the Home Today tile wraps event names the same way; its colour bar
  stretches with the name (`self-stretch min-h-7`).
- v0.8.19: the Home This week tile wraps names too; its grid uses `items-baseline` so day,
  dot (inline-block in a text-sized span) and time stay level with a wrapped name's first line.
- Header menu is now Home · Week · Month · Chores · Lists. The Agenda view stays
  reachable from the Home "This week" tile (`navTarget: 'agenda'`), like Day via
  the Today tile / Month dates.

## v0.8.21 — swipe to change month (same branch)

- `useSwipe()` (`src/renderer/src/lib/useSwipe.ts`) on the Month view container: swipe left =
  next month, right = previous (`uiStore.step`). Rule in `swipeStep()` (`src/shared/swipe.ts`,
  tested): ≥60px sideways, ≥2× more horizontal than vertical, ≤800ms. `touch-action: pan-y`;
  the click after a swipe is swallowed so a swipe starting on a date doesn't open that day.
  Reusable for other views (Week, Chores…).
- v0.8.22: the Week view uses it too. touch-action only reaches up to the nearest scroll
  container, so `global.css` applies `pan-y` to everything inside `[data-swipe]` — without
  it, a swipe starting inside a scrolling Week column was claimed by the browser
  (pointercancel).

## v0.8.23 — today's high/low in the header; weather tile starts tomorrow (same branch)

- `WeatherButton` (`features/weather/WeatherHeader.tsx`) shows today's high over low next to the
  current temperature. Forecast fetch is now `forecast_days=6`: the Home weather tile shows
  `daily.slice(1, 6)` (tomorrow + 4, weekday labels); the header's forecast dialog stays today + 4.
- The header already overflowed (45px) at ~1050px layout width (Surface at 130% text, Week tab,
  4 people). Below 1300px it now uses smaller day/clock/temperature and tighter gaps (`max-[1300px]:`).
- v0.8.24: today's high/low 16 → 20px. To make room on narrow layouts (`max-[1300px]`, i.e. the
  kiosk at 115%+ text): round header buttons 52 → 44px, avatars 44 → 40px, menu items px-2 → px-1.5.
  Verified at the kiosk's real 1440×960 viewport incl. the widest date (Wed Dec 30 12:59 pm,
  `Dec 30 – Jan 5`) with 4 people — fits at 100/115/130% (0px spare in that worst case at 130%).
- v0.8.25: the header high/low stack is right-aligned (`items-end`).
- v0.8.26: clock and current temperature enlarged to the limits of the existing header height and
  width (measured at 1440×960, widest date, 4 people): clock 52.8→56px @100% (layout ≥1300),
  26→50px @115% (1150–1300), 26→34px @130% (<1150); temperature 30→48 / 24→40 / 24→30px; icon
  34→48 / 28→40 / 28→34px. <1150 frees width via tighter avatar overlap (4+ people), menu px-1 and
  header gap-1. Header heights unchanged (97/90/90px). Temperature at 100% is capped at 48px by height
  (button padding + glyph must stay ≤ the 61px date block).
- v0.8.27: the kiosk always runs **100% text** (layout 1440px), so the 100% bucket is maxed: clock 60px
  (= date-block height), weather button py-0.5 (py-1.5 below 1300px) so temperature and icon reach 56px.
  Worst case (widest date, Week, 4 people) still fits with 12px spare; header height unchanged (97px).
- v0.8.28: the screensaver shows the header's weather bottom-right (`ScreensaverWeather` in
  `KioskOverlays.tsx`): icon, current temperature, today's high over low, white + drop-shadow like its
  clock, same 48px margin, centred on the clock digits. Hidden when no weather location is set.
- v0.8.29: the sleep screen shows the same weather (`SleepWeather`), as faint as its clock (white/15),
  on the clock's line just left of it (icon 24px, temp text-xl, high/low 11px stacked).
- v0.8.30 moved both next to the time; the user didn't like it — **reverted in v0.8.31** (layout as v0.8.29).
- v0.8.32: **chores belong to no one.** A chore is just something that needs doing; whoever does it
  claims it when checking it off ("Who did it?" picker), and the completion + stars go to them
  (`chores:complete` now takes `personId`; `DayChoreDto.completedBy` replaces `personId`; `ChoreDto`/create/
  update inputs have no person). Un-ticking takes the stars back from the claimant; a second claim on an
  already-done chore doesn't steal it. `chores.person_id` is legacy and ignored (no migration — old
  assigned chores simply become shared). Chores view = one list grouped Morning/Anytime/Evening + a family
  panel (done today, stars); home "Chores today" tile = one shared progress bar + who claimed how many;
  Settings chore editor and the phone companion lost their "Who" pickers (companion claims inline).
- v0.8.33: home "Chores today" tile lists **every** chore (to-do = empty circle; done = ticked in the
  claimer's colour + their initial) under the shared progress bar. Startup can no longer fail invisibly:
  a boot error shows a dialog and appends to `userData/startup-error.log` (after startup, stray errors are
  only logged); a window that isn't ready after 15s is shown anyway with DevTools. (On the Surface a
  "running but no window" was a leftover instance holding the single-instance lock — end it in Task Manager.)
- v0.8.34: tapping a chore on the home tile claims it in place — the same "Who did it?" popup as the
  Chores tab (shared `useChoreClaim` + `Avatar` in `features/chores/ClaimChore.tsx`); a done one is
  un-ticked. Rows are `role="button"` divs (the tile is itself a button) that stop propagation; the dialog
  is portalled to body (escapes the tile's zoom) inside a stopPropagation wrapper. Tapping the tile outside a
  chore still opens Chores. While arranging Home, tile content is `pointer-events-none` (no claims or photo
  advances mid-drag).
- v0.8.35: sleep (black, overnight) overlay's bottom-right time + weather are twice as big (40px text,
  48px icon, 22px high/low); still faint `text-white/15`.
- v0.8.36: …and 50% bigger again (3× the original: 60px text, 72px icon, 33px high/low).
- v0.8.37: **"Everyone" chores + checklists.** DB migration v2 (`migrations.ts`, first one after the
  initial schema): `chores.mode` ('anyone' | 'each') + `chores.assignees` (JSON ids) + `chores.checklist_id`;
  new `chore_checklists` (title = the prize, assignees, schedule) and `checklist_unlocks` (per checklist +
  person + day, `pending` → `approved`); `chore_completions` rebuilt with UNIQUE(chore, day, **person**)
  (rows copied). `runMigrations(sqlite, upTo)` lets tests upgrade a v1 database.
  - 'each' chore: every assignee ticks it separately (own stars); `DayChoreDto.assignees/doneBy`. Chores tab
    shows a name pill per person (tap = toggle that person); elsewhere the "Who did it?" popup lists only the
    assignees with ticks and toggles.
  - Checklist (Settings → Chores → Checklists, PIN-gated like chores): items are chores with `checklist_id`,
    0 stars, schedule/assignees from the checklist. A person ticking every item that day → unlock `pending`
    (toast "ask a parent to sign off"); a parent approves under Settings → Chores → Waiting for approval →
    "Unlocked!". Un-ticking an item removes that person's unlock (even approved). Resets daily (unlocks are
    per day). Shown as a card at the top of the Chores tab, a section of the home tile, and the companion.
  - Channels (all `chores:`): checklists, checklistCreate/Update/Delete, checklistsDay, pendingUnlocks,
    approveUnlock; `uncomplete` takes optional `personId` (required for 'each').
- v0.8.38: home "Chores today" tile — a claimed chore's filled circle shows the claimer's initial (in their
  colour) instead of a tick; the separate initial on the right is gone. "Everyone" chores keep the green tick
  when all are done, with the doers' mini initials on the right.
- v0.8.39: home chores tile — an "Everyone" chore shows **one circle per person** (filled with their initial
  once done, an outline with a faint initial until then; replaces the right-hand mini initials). Plain chores
  are sorted multi-person first, then A–Z within each kind (checklist items keep their checklist order). The
  circle column is as wide as the most circles any row has, so every title starts at the same x.
- v0.8.40: **changing events needs the parent PIN** (when one is set). `events:create/update/delete` are in
  `PARENT_GATED`. The editor (`EventEditor.tsx`) uses the new `useParentGate()` (`components/ParentGate.tsx`:
  reads `auth:getStatus` fresh, prompts with `PinDialog` only when locked, runs the action after a valid PIN):
  a new event asks before the editor opens (cancel = no editor); an existing event still opens for anyone to
  read, and Save / Delete ask first. Closing the editor re-locks if the gate unlocked it.
- v0.8.41: **all-day events can't spill onto the next day.** They're stored as midnights in the zone they were
  synced/saved in (`events.tz`); if the device zone differs later (e.g. a Surface first set to Pacific), a
  Nov 5 event showed on Thu 5 *and* Fri 6. `getOccurrences` now re-anchors every all-day occurrence to
  midnights of its date in the device zone (`allDayInZone` in `eventService.ts`), so every view is safe. Boot
  re-downloads all calendars in full when the device zone differs from the one stored under the settings key
  `sync.deviceTz` (once on upgrade, then on any zone change), and Google sync now rewrites an all-day event
  whose stored `tz` differs even when its etag is unchanged. Home "Chores today" tile is now titled "Chores".
- v0.8.42: home chores tile titled "Today's chores".
- v0.8.43: header menu is Home · Week · Month · Lists — no Chores button. The Chores view stays (tap the
  "Today's chores" home tile to open it; it keeps its own text size in Settings).
- v0.8.44: tapping the "Today's chores" tile no longer opens the Chores view (no `navTarget`); tapping a chore
  still claims it. The Chores view is now reached only from the Star balances tile.
- v0.8.45: header shows each **child's star balance** as a circle in their colour (number inside, `useBalances`),
  centred between the weather and the family filter (`flex-1` either side). Tapping one opens the Chores view
  (Rewards) — the way in now that the menu button and the chores tile's tap are gone.
- v0.8.46: the star circles are as tall as the date + clock block (60px; 48px below 1300px, 64px from 1500px)
  with a ★ above the number, and show **on Home only** — with the period nav, the worst case (Wednesday,
  12:59, "Dec 30 – Jan 5", −12° with high/low) ran the header ~70px past 1440 and pushed Lists off-screen.
- v0.8.47: header's person-filter circles hidden (`SHOW_PERSON_FILTER = false` in `Header.tsx`) — events aren't
  assigned to people here. `hiddenPeople` isn't persisted, so nothing can stay filtered out.
- v0.8.48: phone companion tabs are Chores · Lists · Meals · Agenda, and it opens on Chores.
- v0.8.49: companion's Today chores use the home tile's order — `sortDayChores` (`src/shared/choreOrder.ts`,
  Everyone chores first, then A–Z), shared by both so they can't drift.
- v0.8.51: companion Chores opens with a **Stars** card (each child, ★ balance; everyone if no children). Tap a
  child → bottom sheet: − / + or type the new total, Save. New channel `stars:adjust` {personId, delta} →
  `rewards.adjust` writes one `manual_adjust` ledger row, refuses unknown people. It's in
  `COMPANION_CHANNELS` (phones aren't PIN-gated, like chores:create there) and `PARENT_GATED` on the kiosk;
  mutation domain `chores` so the kiosk's balances refresh.
- v0.8.52: companion — tapping an "anyone" chore (its circle or its title) opens a "Who did it?" bottom sheet
  (`ClaimSheet`, one big button per person) instead of expanding a picker inside the list. Both sheets share
  a local `Sheet` frame in `ChoresPage.tsx`. Tapping a done one still un-ticks it.
- v0.8.53: companion Chores' per-person summary card ("N today · ★ N") hidden (`SHOW_FAMILY_SUMMARY = false`).
- v0.8.54: companion tabs are Chores · Lists · Meals — no Agenda (`AgendaPage.tsx` kept, unused).
- v0.8.55: "Add a tile" no longer offers Clock, Camera or Birds (`pickable: false` in `tileRegistry.tsx`); one
  already on the home screen keeps working and can still be removed.
- v0.8.56: companion Stars card rows are name · − · ★ N · + (each tap `stars:adjust` ±1);
  tapping the name still opens the type-a-total sheet.
- v0.8.57: **balances may go negative** — `rewards.adjust` no longer refuses below 0, the − button is never
  disabled, and the sheet accepts a negative total. Redeeming a reward still needs enough stars.
- v0.8.58: **3-day chore history.** Tapping the home tile's title ("Today's chores ›", a `role="button"` div)
  opens `ChoreHistoryDialog` (`features/chores/ChoreHistory.tsx`): today, yesterday, the day before — each
  person with the chores they ticked (from `chores:getDay` + `checklistsDay` per date). Window is
  `CHORE_HISTORY_DAYS` in `src/shared/choreHistory.ts`. Main purges `chore_completions` due before the oldest
  day shown at boot and hourly (`chores.purgeCompletionsBefore`); `star_ledger` is never touched, so balances
  and their log are unchanged (test covers it). Older days can no longer be un-ticked — they aren't shown.
- v0.8.59: **chores roll over at midnight.** The home chores and meals tiles read `today()` only when they
  happened to re-render, so a kiosk left on Home showed yesterday's ticks after midnight. They now use
  `useTodayKey()` (re-checked every minute, like This week). The companion got the same: `useToday()` in
  `companion/src/api/hooks.ts`, used by ChoresPage, MealsPage and the header date.
- v0.8.60: header star circles are display-only (`div`s, no tap action). The Chores view is now reached only from
  the Star balances tile.
- v0.8.61: weather tile is today (labelled "Today") + the next 4 days — `daily.slice(0, 5)`, was tomorrow on.
- v0.8.62: the companion edits chores fully — `ChoreSheet` (name, Whoever/Everyone + people, stars, time of day,
  repeats with weekdays, Pause/Resume, two-tap Delete) from + New chore or Manage; `ChecklistSheet` + a "Waiting for
  you" Approve card. `COMPANION_CHANNELS` gained chores:delete + the checklist/unlock channels (a paired phone is
  trusted: pairing needs the kiosk PIN). Schedule helpers moved to `src/shared/choreSchedule.ts`; `anchorOnSave`
  re-anchors a repeating chore switched to One time to today (kiosk too — it used to never show again).
- v0.8.63: `--tablet` launch flag previews the Surface on a dev PC — fixed 1440×960 content window +
  `force-device-scale-factor=1.5` (index.ts, before ready) = 2160×1440 px. Desktop shortcut "OpenSkyLight (tablet
  preview)" runs `dist\win-unpacked\OpenSkyLight.exe --tablet`, so it always opens the latest `npm run dist`.
- v0.8.64: This week tile labels its first day (tomorrow) "Tmrw" instead of "ccc d".
- v0.8.66: This week tile day labels are weekday only ("Fri") — `ccc`, was "ccc d"; tomorrow stays "Tmrw".
- v0.8.67: photos change every 10 s on the screensaver (`SLIDE_MS`, was 12 s) and the home photo tile
  (`PHOTO_TILE_MS`, was 30 s).
- v0.8.68: Today's chores tile has no progress bar (or its done/total count) — straight to checklists and chores.
- v0.8.69: Today tile's meal strip 1.5× bigger (`MealStrip large`: text-lg, 28px slot circles); Week view unchanged.
- v0.8.70: user meant 2.5×, not 1.5× — Today tile meal strip now text-3xl (30px), 44px slot circles.
- v0.8.71: Today tile meal strip back to 75% of that — 22.5px text, 33px slot circles.
- v0.8.72: Alberta Time — Alberta stayed on UTC−6 from 2026-11-01 (Official Time Act), but Electron 34's ICU tz is
  2024b and still falls back. `src/shared/zones.ts` `zoneFor(tz)` swaps America/Edmonton (+ Yellowknife, Canada/Mountain)
  for a Luxon zone that is −6 after the cutover; used in recurrence expansion, Google EXDATE/RDATE/date parsing and
  all-day anchoring. Fixed repeating Edmonton series 1h late after Nov 1 and Google's moved instances showing twice
  ("Swimming lessons"). Drop it once the bundled tz data knows. Display uses the PC zone.
- v0.8.73: every ★ is now a game controller — `GameIcon` (solid, 1.2em, currentColor) in renderer `components/icons.tsx`
  and companion `components/ui.tsx`; the stars toast says 🎮. Words ("stars", Rewards) unchanged.
- v0.8.74: header kids' star badges twice as far apart (gap-1.5 → gap-3).
- v0.8.75: header star badges 18px apart (gap-4.5).
- v0.8.76: Environment Canada weather alerts — `src/shared/weatherAlerts.ts` (GeoMet `weather-alerts`, tiny bbox around
  the weather location; drops ended/cancelled/expired, one per alert code, warning>watch>advisory>statement), fetched
  with the forecast (`WeatherDto.alerts`, failures keep the last alerts). Weather tile: risk-coloured strip on top;
  header weather button: coloured ⚠ badge, forecast dialog lists alerts in full (`features/weather/WeatherAlerts.tsx`).
- v0.8.77: screensaver "Next up" card top-left (`ScreensaverGlance` in KioskOverlays): next two timed events today,
  "Now" while one is on; hidden once the day is done. Chores were tried there and removed at the user's request.
- v0.8.78: Next up card text smaller to fit more of the titles (24px / 18px, card up to 40rem wide).
- v0.8.79: Next up card 50% wider (max 60rem).
- v0.8.80: Next up card runs into tomorrow ("Tmrw" before the time) once today's timed events are done/too few;
  an overnight event stays under today.
- v0.8.81: Next up card swaps left/right (text aligned to that edge, fade-in) every time the screensaver photo changes.
- v0.8.82: user preferred the swap on a timer: Next up card changes sides once a minute (`GLANCE_SWAP_MS`), not per photo.
- v0.8.83: Next up card lists three events (third styled like the second).
- v0.8.84: backups — `src/main/backup/` (backupFiles.ts pure + tested; backupService.ts). SQLite online backup
  (`sqlite.backup`, integrity-checked) to userData/backups/openskylight-YYYY-MM-DD.db nightly (inside the sleep window,
  or 3 am with sleep off; also ~1 min after start if >24h old; Settings → General → Backups "Back up now"); optional
  extra folder (USB/network — the Surface has no OneDrive) gets a copy. Keeps 14 days + newest per month for 12 months.
  Restore (PIN-gated, two taps) copies the backup to `openskylight.db.restore` and relaunches (portable: relaunches
  PORTABLE_EXECUTABLE_FILE); boot swaps it in via `applyPendingRestore` after saving `before-restore-<stamp>.db`.
  State in settings raw keys `backup.*`; gear shows an ember dot when backups fail or are >3 days old. Preload has its
  own channel allowlist (`src/preload/index.ts`) — new IPC prefixes must be added there too.
- v0.8.85: Week view columns sit closer — grid `gap-1` (4px), was `gap-3`.
- v0.8.86: Week view side margins halved — `px-3` (12px), was `px-6`.
- v0.8.89: Week view columns nearly touch — grid `gap-0.5` (2px), was `gap-1`.
- v0.8.103: Week view column gap halved again — `gap-px` (1px), was `gap-0.5`.
- v0.8.104: game time log. DB migration v6 `star_ledger.note`; every write now says what it was for (chore title, "Reward:
  …", "🎮 Video Games set — approved", "Changed by a parent", "Used game time"). Un-ticks and withdrawn Video Games sets
  no longer DELETE ledger rows: `reverse()` adds a minus line ("Un-ticked: …"), so balances are identical but the log
  keeps both. `stars:log` {personId|null, limit} → newest first with per-kid running `balanceAfter`; old note-less rows
  get a best-guess description. Settings → Chores, top: `features/chores/GameTimeLog.tsx` (kid filter, Show more).
- v0.8.105: Video Games approvals can't be missed. `pendingUnlocks(date)` now returns Video Games rounds from any
  day up to `date` (they used to vanish at midnight, unpaid), oldest day first; lists show "· yesterday" / "· Mon Nov 3"
  (`src/shared/dayLabel.ts`). Kiosk pop-up `features/chores/ApprovalOverlay.tsx` (z-[84]: over screens + screensaver,
  under notes and sleep): "Emma finished 🎮 Video Games! Approve 🎮 60?" — Approve (PinDialog when a PIN is set, then
  re-locks) / Not now (snoozes that request 30 min).
- v0.8.106: the game time log on the phone — Chores → Game time card → History (`GameTimeLogSheet` in companion
  ChoresPage: kid filter, Show more). `stars:log` added to `COMPANION_CHANNELS` (read-only).
- v0.8.107: game time countdown. "Use your time" now converts controllers at a fixed 1 point = 1 minute plus
  `SETUP_MINUTES` = 3 (`src/shared/gameTime.ts`; user asked for both hard-coded) and starts a timer kept main-side in
  settings key `gameTime.timers` (survives restarts; using time again while playing extends the running timer).
  `stars:timers` / `stars:stopTimer`; `stars:useTime` returns {used, minutes, timer}; log note "Used game time (1 h 03 min)".
  `features/chores/GameTimers.tsx` (z-[83]): a countdown pill per kid bottom-centre (every screen + screensaver,
  two-tap Stop), and when one runs out a "<name>'s game time is up!" card + the timer chime until OK (quiet in sleep).
  Toasts move up (bottom-28, z-[84]) while any game timer shows so they don't hide behind the pills.
- v0.8.108: a "Not now"-ed Video Games request can be brought back by the kid: snoozes live in
  `stores/approvalStore.ts` (`reopen(personId?)`, `focus` puts that kid's request first). Tapping a kid's header badge
  while they have a set waiting reopens the approval pop-up instead of "use your time?" (`UseTimeDialog` hands off and
  closes — Header.tsx untouched); the tile's "🎮 VIDEO GAMES" line is a button that reopens it too (stops the tile tap).
  Stopping a game timer early refunds the time left, rounded up to a whole minute, capped at the controllers spent on it
  (`refundPoints`; timers now carry `points`, summed when extended; setup minutes never refunded). Ledger +N "Game time
  stopped early (N min back)"; toast "🎮 N back to …". `stars:stopTimer` returns {refunded}; OK on a finished one = 0.
- v0.8.109: phone Game time card has an "All" row (2+ kids) — − / + call `stars:adjust` once per kid, ±1 each.
- v0.8.110: header top-left — the big clock now comes first, then the divider, then weekday + date (were swapped).
- v0.8.111: family-note chime rings longer — `chimeLoop(NOTE_CHIME_MS, 1.2)` (1.2s fade per note, was 0.5s); the timer alarm keeps 0.5s.
- v0.8.112: countdowns. DB migration v7 `countdowns` (title, emoji, ISO date, soft delete); `countdownsService` lists
  today+future soonest first, refuses blank names and past days. IPC `countdowns:*` (phone allowlist; create/update/delete
  PIN-gated on the kiosk; push domain 'countdowns'). Wording `src/shared/countdown.ts`: "Today!" / "Tomorrow" / "N days"
  (user chose days, not sleeps). Home tile type 'countdowns' (`features/countdowns/CountdownsTile.tsx`, registry +
  TILE_SPECS + the settings zod enum — a test now checks the enum covers every TILE_SPECS type); Settings → General
  `CountdownsSection` (OSK name, emoji row, DateField); screensaver card adds the nearest ("🎄 51 days until …");
  phone Notes tab `CountdownsCard` (native date input). Not on the default layout: add the tile with ✏️.
- v0.8.113: screensaver layout — Next up card fixed top-left (no more side swap), a twin Countdowns card top-right
  (next 3, `countdownLabel`; replaces the countdown line in Next up), weather beside the clock/date bottom-left.
- v0.8.114: screensaver Next up card moved to the bottom-right (user asked, superseding v0.8.113's top-left);
  `GLANCE_CARD` no longer carries a position — Countdowns adds `top-10 right-12`, Next up `right-12 bottom-10`, or
  `bottom-28` while a game timer pill (bottom-centre) is showing, so they never overlap.
- v0.8.115: screensaver bottom-left: the weather is small (temp text-4xl 36px, icon h-11, high/low text-lg; was
  72px) and sits just right of the time on the clock's row, with the date underneath both.
- v0.8.116: meals editor always opens on what's saved for the day tapped (blank if nothing is set). It kept
  its typed text forever, so Week view showed the last day's typing on another day — and Save could write it there
  — and cancelled text or stale text after a phone edit came back. `MealsDialog` now mounts a fresh `MealsEditor`
  (keyed by date) on every open.
- v0.8.117: screensaver bottom-left 1.5× v0.8.115 — time text-[108px], date text-4xl (36px), weather icon 66px,
  temperature 54px, high/low 27px. Next up shows four events, every line text-2xl and full white (was a big first
  line and smaller dimmed ones; `data-next-up-line`). With a game timer the pill only shares a row with the date.
- v0.8.118: screensaver Next up shows five events (Linear OPE-15). Card is ~248px tall at the bottom-right; with a
  game timer it lifts to bottom-28 and still clears the pill and the Countdowns card.
- v0.8.119: screensaver Next up + Countdowns cards 25% less opaque — `bg-black/34`, was `/45`.
- v0.8.120: screensaver items hug the edges — Countdowns `top-5` (20px, was 40), clock/date/weather and Next up
  `bottom-5` (was `bottom-10`). Next up still lifts to `bottom-28` while a game timer pill shows.
- v0.8.121: and the sides — clock block `left-6`, Next up and Countdowns `right-6` (24px, was 48).
- v0.8.122: screensaver top/bottom gaps halved again — Countdowns `top-2.5`, clock block and Next up `bottom-2.5`
  (10px). Sides stay 24px; Next up still lifts to `bottom-28` over a game timer pill.
- v0.8.123: two-way Notes — DB migration v8 `note_replies` (note_id, text, author_id, from_kiosk). Tablet replies go
  through kiosk-only `notes:kioskReply` (not in COMPANION_CHANNELS, so a phone can't post as the tablet); phones use
  `notes:reply` and `notes:recent` (open notes + last 2 days by latest message, newest first). A phone reply to a done/
  expired note reopens it (an "until tonight" one gets the rest of today). NoteOverlay: thread + quick replies + "Write…";
  chimes only while the phone has the last word. Phone has no push — it sees replies on its 20s poll while open.
- v0.8.124: parent PIN — `PinDialog autoAccept` (the four "check the PIN" dialogs: ParentGate, Settings, Home edit,
  approvals) quietly calls `auth:verifyPin` after each digit from the 4th and submits as soon as the digits are the
  PIN; a wrong PIN still waits for OK, which shows the error. Off for choosing a new PIN. Events: tapping an existing
  event now asks for the PIN before the editor opens (was only on Save/Delete); `allowedKey` resets on close, so
  reopening the same event asks again.
- v0.8.125 (OPE-16): after swiping the Week view, Chromium sometimes drops the *click* of the next touch tap
  (pointerdown/up reach the button, no click; ~40% of runs, gone after ~1 s; Month unaffected; animation/overflow CSS
  didn't help). `src/shared/tapFallback.ts`, installed in renderer main.tsx for `<button>`s: a still touch tap (≤10px,
  ≤700ms, lifted on the same button) with no click within 120ms gets `button.click()`; a late real click within
  600ms is swallowed. Repro: CDP touch — Home → Week → 2 swipes → tap header date; was 5–7/16 lost, now 0/16.
- v0.8.126: pairing QR dialog — "Wrong network?" is now a button per other address ("Use Tailscale" / "Use home
  Wi-Fi", IP beside it) that redraws the QR for that host with the same token; a line says which network the code
  uses (`networkLabel`: 100.64/10 = Tailscale, RFC1918 = home Wi-Fi). Pair phones on the Tailscale address to use
  the companion away from home (the phone's Tailscale app must be on).
- v0.8.127: phones update live. Companion `GET /api/events` (Bearer auth) streams `data: {"domain"}` for every
  `push:dataChanged` (router `onBroadcast` → `companion.push`), with a `: ping` every 25s. The phone
  (`companion/src/api/live.ts`, fetch + header, not EventSource, so the token stays out of URLs) invalidates all
  queries on each event, reconnects after 3s or at once when the phone wakes, and refetches on reconnect. The 20s poll
  stays as the fallback. Measured: kiosk note → phone ≈ 50 ms (was up to 20 s).
  Note pop-up quick replies are now 👍, 👎, Not Yet, On my way, Thanks! (`QUICK_REPLIES` in NoteOverlay.tsx).
- v0.8.128: "Leave by" drive times (Settings → Calendars → Leave-by times: on/off, home address, 0/5/10/15 min
  buffer, Google Maps API key stored encrypted via safeStorage under raw key `travel.apiKeyEnc`, Test lookup, usage).
  `main/services/travelService.ts` ticks every 5 min: timed events in the next 24 h whose location
  `isRoutableLocation` (not Teams/Zoom/URLs/bare city) get a Google Routes API `computeRoutes` lookup
  (DRIVE, TRAFFIC_AWARE, departureTime = expected leave time). `refreshDue` (shared/travel.ts) ≈ 5 calls a trip:
  once within a day, every 6 h, hourly from 3 h before leaving, every 20 min in the last 90, none after leave time;
  unroutable places are retried after 24 h. Caps 250/day and 4,000/month (`travel.usage`); cache in `travel.cache`.
  Shown as "🚗 Leave 3:40" on event cards (Week/Day/Agenda), the Today tile and screensaver Next up; `LeaveOverlay`
  shows a top banner with a chime every minute (`startLeaveChime`) from leave time until start or Got it (not during
  sleep). Event/calendar/settings changes trigger a refresh 5 s later (`onBroadcast`).
- v0.8.129: per-calendar "arrive by" offset (Linear OPE-17). DB v9 adds `calendars.arrive_offset_min` (default 0);
  `CalendarDto.arriveOffsetMinutes`, `OccurrenceDto.arriveBy` (start − offset; null for 0 or all-day), set in
  eventService.getOccurrences. Settings → Calendars: an "⏱ Arrive on time / N min early" chip on every calendar row,
  local, Google and ICS (`ArriveOffsetChip`: 0/15/30/45/60 or any 0–240). Shown as "⏱ Arrive 5:14" on event cards
  and the Today tile, and "Arrive by … · N min early, set on the X calendar" in the event editor. Leave-by counts back
  from arrive-by (travelService uses `arriveBy ?? start`); the banner says "arrive by". No per-event override yet.
- v0.8.130: Notes are now "Chat" everywhere the family sees it (phone tab 💬 Chat, "Send to kiosk"; tablet
  pop-up labelled Chat). Code, channels and tables keep the `notes` names. New tablet Chat screen
  (`features/notes/ChatSheet.tsx`) from a 💬 header button at the top right (before the pencil/gear), with a count of
  chats waiting for an answer. It lists `notes:recent`, answers with quick replies or typing, marks done, and starts
  chats from the tablet (`notes:kioskAdd`, not a companion channel). DB v10 adds `notes.from_kiosk`. Rules live in
  `shared/chat.ts`: `popsUp` (tablet-started chats pop up on the tablet only once a phone answers) and `waiting`
  (the last message isn't the tablet's).
- v0.8.131: "What to wear" (Linear OPE-20). Setting `clothing: { enabled, shortsMinC: 20, pantsMinC: 10 }`, off by
  default. Minimums are stored in °C and shown and edited in the kiosk's unit (Settings → General → 👕 What to wear;
  shorts must stay above pants). `shared/clothing.ts` `pickClothing(high, unit, s)` picks the highest minimum today's
  forecast high meets (at or above) → 🩳 / 👖 / 🧥 (jacket below pants). Shown on the screensaver right of the weather
  (78px white disc) and as a white-disc badge on today's icon in the Home weather tile (`ClothingEmoji`). The disc is
  there because Windows draws 🧥 dark grey.
- v0.8.132: What to wear settings — the shorts and pants rows share one grid (`data-clothing-rows`), so the two
  number boxes line up.
- v0.8.133: what-to-wear emoji moved on the regular screen: off the Home weather tile badge, into the header's
  WeatherButton right of the forecast (white disc — Windows' dark-grey 🧥 vanishes on the dark theme). Screensaver unchanged.
- v0.8.134: phone app — swipe left or right on the page to change tabs (Linear OPE-18). `companion/src/lib/useTabSwipe.ts`
  uses the shared `swipeStep` (60px+, mostly sideways, quick). It ignores inputs and textareas, `[data-no-swipe]` and
  anything that scrolls sideways, and doesn't wrap around. The new tab slides in from that side
  (`animate-slide-from-right/left`); taps keep `animate-rise`. Kiosk (Linear OPE-19): when the screensaver or the
  sleep screen goes away, `goToday()` puts Week / Month / Day back on today (KioskOverlays, the `covered` true→false
  edge).
- v0.8.135: kiosk "Chats" screen in the top switcher (Home · Week · Month · Chats · Lists). New view kind `'chats'`
  (types, schemas viewKind, text-size tabs). `features/notes/ChatsView.tsx` replaces the v0.8.130 ChatSheet: the
  new-chat box on the left, conversations on the right. The 💬 header icon is gone and its waiting count is now a
  badge on the Chats button (`SegmentedControl` labels are ReactNode). No period arrows, + button or stepping on
  Chats. Header checked at 1440 wide, 100/115/130%, with clothing and two kids. Playwright screenshots crop a
  zoomed page; use `webContents.capturePage()`.
- v0.8.136: Chat is ONE family conversation (tablet + all phones), like a group text, with no separate chats.
  `notesService.timeline()` merges every `notes` row and every `note_replies` row (old threads fold in by time) →
  `ChatMessageDto[]`; `send(input, fromKiosk)` adds a `notes` row. A tablet message marks all open ones done (=
  seen); `seen()` is the pop-up's two-tap "✓ Seen". `unseen` = a phone message not done/expired — that's what pops
  up and chimes ("phone has the last word"). Channels: `chat:timeline`/`chat:send` (companion too), and
  `chat:kioskSend`/`chat:seen` (tablet only). The old `notes:*` channels stay for phones still on an older page.
  Tablet: NoteOverlay shows the new messages plus 2 before them, quick replies / Write… / ✓ Seen, and the Chats
  button count = unseen. ChatsView is one scrolling list with day dividers and the composer at the bottom, lifted
  above the on-screen keyboard (`useOskHeight()` in Osk.tsx). Phone bubbles are tinted with the sender's colour.
  Phone Chat tab: same stream, mine on the right, composer + From picker below. `shared/chat.ts` removed.
- v0.8.137: screensaver Countdowns lines all one size (text-2xl, full white) — the soonest is no longer bigger.
- v0.8.138: phone Chat — outgoing messages (sent from this phone, remembered in localStorage `osl.chatSent`, or
  written as this phone's From person) sit flush right with right-aligned text; incoming (the tablet, other phones)
  sit flush left with left-aligned text (`data-side="out"|"in"`).
- v0.8.139: the tablet's switcher label is "Chat", not "Chats" (Home · Week · Month · Chat · Lists; the text-size
  tab too). The view kind stays `'chats'`.
- v0.8.140: back from the screensaver or sleep, the tablet goes to the default screen (Settings → Default screen,
  Home) on today, and closes Settings or an event editor left open (KioskOverlays covered→uncovered effect;
  extends OPE-19).
- v0.8.141: phone notifications (Web Push, Android-first). Needs https: `tailscale serve --bg <companion port>` on the
  kiosk → `https://<host>.<tailnet>.ts.net/`; the pairing QR offers "Use Tailscale (https)" (companion:getStatus `secure`,
  from `tailscale status/serve status --json`, main/companion/tailscaleHttps.ts) or shows that command. DB v11
  `push_subscriptions` (endpoint, keys, person_id, prefs JSON). main/services/notifyService.ts: VAPID keys in raw
  `push.vapid`, sent-once keys in `push.sent` (pruned after 3 days), `web-push` sender (404/410 drop the phone).
  Rules in shared/pushAlerts.ts: chat (not to the sender's own phone), leave-by, approvals, weather warnings/watches,
  game timer up — all opt-in per phone, time-based ones skipped if >10 min late; start-up check is quiet. Checked on
  notes/chores dataChanged + every 30 s. Phone: public/sw.js (show + open `/?tab=`), 🔔 header button →
  NotificationsSheet (api/push.ts). notify:* channels are companion-only.
- v0.8.142: phone Chat — no "From" picker. Each message is 🔕 Quiet by default, or 🔔 Ring! (a toggle beside Send
  that resets after every send; Send reads "Send 🔔"). DB v12 adds `notes.ring` (default 1, so older messages rang),
  `device_name` and `sender_endpoint`. Quiet phone messages still notify the other phones, with `silent: true`
  (sw.js), and still pop up on the tablet, but don't chime. Ring and tablet messages always sound. The sending phone
  is skipped by `skipEndpoint` (its push endpoint), since names replace the person pick. "This phone's name" is at
  the top of the phone's 🔔 screen (localStorage `osl.phoneName`); it's shown on its messages and notification
  titles, and Chat shows a hint until it's set. `notes.pushFeed()` = timeline + senderEndpoint (main only).
- v0.8.143: screensaver Next up — tomorrow's events under a small "Tomorrow" header (SMALL_HEADER, like "Next up"),
  no "Tmrw" prefix; the card is one grid (time | title | 🚗 leave) so titles line up whatever the time width.
- v0.8.144: This week tile times always show minutes, no space ("3:00pm", "3:30pm") via `formatTimeFull` in
  lib/format.ts; other screens keep `formatTime` ("3 pm").
- v0.8.145: screensaver clock/date/weather/what-to-wear moved from bottom-left to top-left (`top-2.5 left-6`,
  same 10px/24px margins and sizes); Countdowns stays top-right, Next up bottom-right.
- v0.8.146: screensaver Next up card drawn at 75% (`scale-75 origin-bottom-right`, `data-next-up-card`): text,
  padding and corners all shrink toward the corner, keeping its 10px / 24px margins.
- v0.8.147: screensaver "Meals today" card bottom-left (`data-meals-card`), Next up's twin at 75% (both now use
  `zoom: 0.75` via `STACK_CARD`); today's meals still to come via `mealsAhead` (src/shared/mealsAhead.ts): breakfast
  drops at 9 am, lunch 1 pm, dinner 6 pm, snack always last; empty slots skipped, no card when none left.
- v0.8.148: screensaver Countdowns card at 75% (STACK_CARD zoom) inside an absolute top-2.5 right-6 wrapper,
  so the zoom doesn't shrink its corner margins (`data-countdowns-card`).
- v0.8.149: phone app header button (name + notifications sheet) is 📱 instead of 🔔; Chat's name hint points to 📱.
- v0.8.150: tablet **Shop** screen (switcher: Home · Week · Month · Chat · Shop · Lists; view kind `shop`,
  `features/shop/ShopView.tsx`). One item for now, "Video Game Time": a `GameTimeBadge` per kid (the header badge,
  now shared from Header.tsx) that opens the same UseTimeDialog. `NO_PAGING` in Header.tsx = screens without dates.
- v0.8.151: stars show as stars again (undoes v0.8.73): `GameIcon` renamed `StarIcon` (solid star SVG) in renderer
  components/icons.tsx and companion components/ui.tsx; every use follows. 🎮 emoji (Video Games chore type, toasts, push) unchanged.
- v0.8.152: weather tile's alert strip is slimmer (was `text-sm py-1`, 28px) and sized `min(0.75rem, 11cqh)` off the
  tile's height (outer div is a size container), so a big tile/Home text size can't make it crowd and clip the forecast.
- v0.8.153: ⭐ replaces every 🎮 emoji (chore type, titles, toasts, push titles; old ledger notes mapped in
  rewardsService.log). Screensaver cards tighter (GLANCE_CARD px-4 py-3, rounded-2xl). Screensaver weather alert:
  `ScreensaverAlert` under the date, alert colour at 35% alpha (`${bg}59`), "+N" via alertSummary.
- v0.8.154: header star badges open the Shop (`setView('shop')`) instead of the use-time pop-up; the Shop's own
  badges still open UseTimeDialog.
- v0.8.155: Shop's "Video Game Time" row icon is a controller again (`ControllerIcon` in components/icons.tsx,
  used only there); stars stay `StarIcon` everywhere else.
- v0.8.156: phone Chores tab says "Stars" instead of "Game time" (card, "Star history", per-kid sheet, chore editor field, +/− labels).
- v0.8.157: use-time pop-up (UseTimeDialog) has a − N + star picker: starts at the kid's full balance, 1..balance,
  minutes follow; `stars:useTime` takes optional `stars` (rewards.useTime spends min(stars, balance)).
- v0.8.158: "Shop" removed from the top switcher (redundant: the header star badges open Shop since v0.8.154);
  the `shop` view stays, and the switcher shows nothing selected while it's open.
- v0.8.159: Shop screen subheader "💵 Kid's Shop 💵" (top left, above the first item; `data-shop-title`).
- v0.8.160: home Today tile's meal strip drops meals that are over (`mealsAhead`, same as the screensaver:
  breakfast 9 am, lunch 1 pm, dinner 6 pm; snack stays); the meals editor still gets the whole day.
- v0.8.161: Shop is built from Settings → Chores rewards. DB v13: rewards.kind ('static' | 'dynamic') + bonus_minutes;
  seeds Video Game Time (id `video-game-time`, dynamic, 3 bonus, 🎮, sort_order -1). Static: fixed cost, `rewards:redeem`,
  parent Grants. Dynamic: − N + UseTimeDialog, `stars:useTime` {rewardId}, 1 star = 1 min + bonus; one timer per kid
  per reward; GameTimerDto carries rewardId/title/bonusMinutes (`timerTitle`). Chores 'Rewards' button → Shop; RewardsDialog gone.
- v0.8.162: screensaver cards (Countdowns, Next up, Meals) 25% bigger: `CARD_ZOOM` 0.9375; padding and corner radius
  live in STACK_CARD divided by the zoom, so they stay 12px / 9px / 12px on screen; edge distances unchanged.
- v0.8.163: phone Chores tab has a Rewards card (add / edit / delete, same fields as the kiosk editor;
  RewardsCard + RewardSheet in companion ChoresPage). rewards:list/create/update/delete are companion channels;
  rewards:* mutations now broadcast the chores domain (renderer refetches rewards + redemptions). REWARD_ICONS moved
  to src/shared/rewardIcons.ts.
- v0.8.164: every Shop purchase is a request a parent OKs first (phone 'Waiting for you' card + push under approvals,
  or Settings → Chores): `rewards:redeem` {stars?} charges nothing; `rewards:grant` takes the stars (dynamic → useTime starts
  the timer), `rewards:deny` spends nothing. DB v14: reward_redemptions.charged (old rows 1 = paid up front) + decided_at.
  Pending stars are held (rewards.held) so they can't be asked for twice; asking again replaces the request.
- v0.8.165: screensaver Next up: a row with no 🚗 leave time lets its title span the leave column too (col-span-2),
  so long titles stop being cut short when another row has a leave time.
- v0.8.166 (OPE-21/22): phone TimersCard (companion pages/TimersCard.tsx) at the top of every tab: each running timer
  with a live countdown, −5/−1/+1/+5 and Stop (Put away when up). `stars:adjustTimer` {id, minutes} moves endsAt
  (stars untouched); taking off more than is left ends it now (tablet's '… is up'). stars:timers/adjustTimer/stopTimer
  are companion channels; adjustTimer broadcasts 'chores' so the tablet pill updates at once.
- v0.8.167: **coins**, a second currency beside stars (DB v15: `star_ledger.currency`, `chores.coins_value`,
  `rewards.currency`, `reward_redemptions.currency`; all old rows are stars; next migration v16). Chores pay stars
  and/or coins (Coins stepper in both chore editors, 🪙 chips on chore rows); un-tick reverses each currency
  (`reverse` per currency). Only a *static* reward can cost coins ("Paid with" in both reward editors) — dynamic
  (timer) rewards are always stars, enforced in rewardsService create/update. `StarBalanceDto` = { balance (stars),
  coins }; `balanceOf(personId, currency)`; `stars:adjust` takes `currency`; held/redeem/grant/deny per currency;
  log entries carry `currency` with a per-currency running balance. UI: `CoinIcon`/`CurrencyIcon` (renderer
  icons.tsx + companion ui.tsx), `amountLabel` in shared/currency.ts. Header star badge keeps stars in the circle
  and shows coins in a small pill at its foot (`data-coin-pill`); Shop badges show the reward's currency. Phone:
  "Stars & Coins" card (− / + per currency, `AmountStepper`), set-balance sheet with a Stars/Coins toggle,
  history marks ⭐/🪙. Earned only from chores (plus parent corrections); no exchange between the two.
- v0.8.168: kiosk side of the **Android companion app's notifications** (Firebase Cloud Messaging HTTP v1; the
  phone side is another session's Capacitor work). DB v16: `push_subscriptions.kind` ('webpush'|'fcm') +
  `device_name`; an Android phone is a row with endpoint `fcm:<token>` and empty keys, so notify:get/unsubscribe/
  test and chat:send's `endpoint` work unchanged. New `notify:subscribeFcm` {token, personId, prefs, deviceName?}
  → {endpoint} (companion-allowed). Every `PushAlert` now has an Android `channel` (approvals|shop|timers|
  chat_ring|chat_quiet|weather|leave) and optional `actions` [{id,label,rpc,req,input?}] the app POSTs to
  /api/rpc/<rpc>: chat → Reply (chat:send, input text), chore set → Approve (chores:approveUnlock), Shop request
  → OK/No (rewards:grant/deny); timers have none (the alert fires after the timer ends, adjustTimer refuses then).
  `fcmData()` turns an alert into the data-only message (all strings; actions JSON; ring '0'/'1').
  `services/fcmSender.ts` reads `userData\fcm-service-account.json` on each send (gitignored; never commit) via
  google-auth-library JWT; no/broken key → Android phones skipped, Web Push unaffected. Dead token (404 or
  UNREGISTERED) deletes the row. Next migration v17.
- v0.8.169: **swipe between screens on the tablet** (OPE-23) — a sideways flick on the screen body steps through the
  header's selector (Home → Week → Month → Chat → Lists; no wrap; screens outside it — Shop, Chores — ignore it).
  `src/renderer/src/lib/useTabSwipe.ts` (touch events on `<main data-tab-main>` in App.tsx) + `SWIPE_TABS`/`swipeTab` in
  `src/shared/swipe.ts`. Week and Month keep their own swipe (pages the dates, `[data-swipe]`); pop-ups (`Dialog` is
  `data-no-swipe`), Home while customizing, inputs and sideways scrollers are left alone. SegmentedControl buttons
  now carry `aria-pressed`.
- v0.8.170: **Android app "Family Skyview", phase 1** (Capacitor 8 wrapper of the phone companion; the phone WEB app,
  Web Push and browser QR pairing are unchanged and must keep working — user rule "at least for now").
  appId `io.github.sgaumont.familyskyview` (the kiosk's own name/appId never change). `capacitor.config.ts` (webDir
  out/companion, androidScheme https, cleartext + mixed content for LAN http), `android/` (generated by `npx cap add
  android`; minSdk 26 for the barcode scanner; versionName/versionCode from package.json in app/build.gradle).
  **Build: `npm run android`** → `dist/Family-Skyview-<version>.apk` (debug-signed; scripts/build-android.mjs runs
  build:companion → `cap sync android` → gradlew with JDK 21 found in C:\Program Files\Microsoft\jdk-21* — the PC's
  default Java may be 11; Android SDK = ANDROID_HOME or %LOCALAPPDATA%\Android\Sdk). Pairing in the app: Scan
  (@capacitor/barcode-scanner) or paste the QR link → `pairWithLink` (client.ts) saves token + the kiosk's addresses
  from new authed `GET /api/addresses` ({lan[], secure}) via `kioskBases` (src/shared/pairing.ts): LAN first, then
  Tailscale https, then the scanned one. `src/companion/src/api/base.ts` `kioskFetch`: relative on the web app; on the
  app it probes `/api/health` on every saved address and uses the first (preferred) that answers, re-picking on a
  network error, on `online` and on wake. Kiosk: companionServer.ts allows CORS only for `APP_ORIGIN`
  (`https://localhost`), incl. OPTIONS preflight. Native copies for Android code (phase 2 notifications): token,
  bases and phone name are mirrored into @capacitor/preferences (SharedPreferences "CapacitorStorage": keys
  `osl.companionToken`, `osl.kioskBases` JSON array, `osl.phoneName`). Web Push is off inside the app (its 🔔 sheet
  says app notifications come next). Gitignored: android/app/google-services.json, *.keystore, *.jks. Testing on the
  emulator: AVD `osl_phone`, kiosk reachable at http://10.0.2.2:<port>; Playwright can't attach to the Android WebView
  — use raw CDP over `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`.
- v0.8.171: tablet **Settings → General → Companion app → 🔔 Phone notifications** card: Android (Firebase) key
  state (ready + project id / not set up + where the key goes / invalid + why; re-checked every 10 s) and every
  phone getting alerts (🤖 Android app / 🌐 browser, name, owner, alert icons, Test, ✕ → "Remove?"). Kiosk-only
  channels under the `companion:` prefix (renderer-allowed, not in COMPANION_CHANNELS): `companion:notifyStatus`,
  `companion:testPhone` {id}, `companion:removePhone` {id} (PIN-gated). `createFcm().status()`; DTOs FcmStatus /
  NotifyPhoneDto / NotifyStatusDto in shared/types. **docs/ANDROID-FIREBASE.md** = the user's Firebase setup
  checklist (project, Android app `io.github.sgaumont.familyskyview`, FCM-only service account, key on tablet).
- v0.8.172: Family Skyview **phase 2, native notifications** (Java, no Kotlin plugin): `android/app/src/main/java/
  io/github/sgaumont/familyskyview/push/` — `FamilySkyviewMessagingService` (FCM data messages = `fcmData()` →
  `PushNotifier`: one notification per alert, tag = key; channels from `PushChannels` = the PushChannel ids + `other`;
  `ring=0` → silent), `PushActionReceiver` (Approve / OK / No / inline Reply → `KioskClient` POSTs `/api/rpc/<rpc>`
  with the CapacitorStorage token, trying `osl.kioskBases` in order, 2.5 s connect; success → silent "✓" that times
  out, failure → re-posted with "⚠️ <kiosk's error message>" and the buttons kept). Reply sends chat:send {text,
  ring:false, deviceName = `osl.phoneName`, endpoint `fcm:<token>`}. Small icon = drawable `ic_stat_family_skyview`
  if it exists, else the launcher icon. Capacitor plugin **`FamilySkyviewPush`** (registered in MainActivity):
  check/requestPermissions (POST_NOTIFICATIONS, 13+), getToken → {token, endpoint} (rejects `NO_FIREBASE` without
  google-services.json), deleteToken, events `tokenRefresh` and `openTab` {tab,key} (retained → cold start works).
  Web side: `api/nativePush.ts`; `api/push.ts` now works on a `PushHandle` {endpoint, web} for both Web Push and FCM
  (`notify:subscribeFcm`), remembers `osl.fcmEndpoint` so a new token takes over the old one's prefs
  (`startNativePush` in App.tsx, also opens the tapped tab); a 401 deletes the FCM token. NotesPage counts a message
  as mine when its deviceName = this phone's name (notification replies). firebase-messaging 24.1.2. Tested on the
  emulator with a local-only broadcast → `PushNotifier.show` and a stand-in kiosk (real FCM needs the user's
  google-services.json).
- v0.8.173: **the tablet hands out Family Skyview** (download + in-app updates) and the app is **release-signed**.
  Key: `%USERPROFILE%\.familyskyview\family-skyview-release.jks` + `signing.properties` (storeFile/storePassword/
  keyAlias=familyskyview/keyPassword), outside the repo; SHA-1 65:FC:5B:3A:11:86:FF:06:37:FD:43:7A:5A:6E:F1:03:B0:3F:3E:28.
  LOSING IT = every phone must uninstall/reinstall. build.gradle reads `FAMILY_SKYVIEW_SIGNING` or that default path;
  `scripts/build-android.mjs` builds release when it exists (debug otherwise); `--bundle` copies the APK +
  `family-skyview.json` {version,file} to `build/family-skyview/` (gitignored, emptied every run), which
  electron-builder packs as `resources/family-skyview` (extraResources). `npm run dist` = build → android --bundle →
  electron-builder (no key or no google-services.json → warns and the exe has no app); `release` adds `--require`.
  CI (release.yml): setup-java 21 + secrets FAMILY_SKYVIEW_KEYSTORE_B64 / _KEYSTORE_PASSWORD / _GOOGLE_SERVICES_B64.
  Kiosk: `main/companion/androidApp.ts` findAndroidApp; companionServer `GET /api/app-info` {android:{version,
  sizeBytes,path}|null} and `GET /app/family-skyview.apk` (both no token: needed before pairing), and
  `companion:getStatus().androidApp`. Settings → Companion app → **📲 Android app** card: version + "Get it on a phone"
  QR to the APK (switch to other addresses). Phone: `update/FamilySkyviewUpdatePlugin.java` (getVersion, install →
  downloads from the saved bases into cache, FileProvider + ACTION_VIEW; first time opens "Install unknown apps",
  REQUEST_INSTALL_PACKAGES), `api/update.ts`, `components/UpdateBanner.tsx` (checks at start + on resume, every
  30 min), 📱 sheet shows "Family Skyview <ver>" (app) or "📲 Get the Android app" (web app on Android).
  `isNewer` in `src/shared/appVersion.ts`. Tested on the emulator: 0.8.173 → tablet's 0.8.999 through Android's
  installer, still paired. Debug-signed installs (≤0.8.172) must be uninstalled once.
- v0.8.174: Family Skyview **icon "B · Sky window"** (user's pick from six; design canvas
  https://claude.ai/artifact/Cm7HYjukio4WzyAfZEV5Qv). Launcher: adaptive icon = `@color/ic_launcher_background`
  (#263B5E navy) + vector `drawable-v24/ic_launcher_foreground.xml` (sky, sun, cloud, window bars, inside the safe
  zone) + `monochrome` (`drawable/ic_launcher_monochrome.xml` = the notification icon inset 27%, Android 13 themed
  icons). Notification small icon `drawable/ic_stat_family_skyview.xml` (white window + sun; PushNotifier finds it
  by name). Launch: Capacitor's logo PNGs are gone — `drawable/splash.xml` is plain navy and the launch theme sets
  `windowSplashScreenBackground`/`AnimatedIcon` (the window on navy). Old Capacitor mipmap PNGs removed (minSdk 26,
  so only mipmap-anydpi-v26 is used). Pairing screen in the app shows the same icon (`SkyWindowIcon`, PairScreen.tsx);
  the web app keeps icon-192. `android/capacitor.settings.gradle` committed with `../node_modules/…` paths (a
  `cap sync` inside a worktree writes `../../OpenSkyLight/node_modules/…` through the junction — don't commit that).
- v0.8.175: Family Skyview **Android back button** (the app only; browsers keep their own back). Capacitor used
  to close the app on back even with a sheet open. `src/companion/src/lib/backButton.ts` (@capacitor/app `backButton`):
  the newest `useBackHandler(active, onBack)` runs first — ChoresPage's shared `Sheet`, NotificationsSheet (📱),
  Photos select mode; then App.tsx steps back through the tabs visited (last 20, slides from that side); with nothing
  left, `App.minimizeApp()` sends the app to the background (still running and paired, never quit). Any new
  full-screen sheet/mode should call `useBackHandler`. Tested on the emulator (adb `KEYCODE_BACK`, 10 checks).
  Haptics were offered and not wanted.
- v0.8.176: "What to wear" drops the jacket: shorts when today's high meets the shorts minimum, otherwise pants
  (`Clothing` = 'shorts' | 'pants'). Settings keep only `clothing.shortsMinC`; an old stored `pantsMinC` is ignored and
  stripped by the settings schema. Settings → General → What to wear has one number (shorts) + "Pants below that".
- v0.8.177: **phone app layout cleanup** (web app and Family Skyview). The update banner, Timers card and Waiting for
  you card used to stack above every tab (~60% of the screen). Now: **update** = a small "⬆ Update" chip in the header
  (`UpdateBanner` → chip + `BottomSheet`, `data-update-chip`); **timers** = `TimersStrip` (pages/TimersCard.tsx), one
  44px line per timer pinned under the header (avatar · name · reward · live countdown, ember when up); tapping opens
  `TimerSheet` with −5/−1/+1/+5 and two-tap Stop / Put away; **waiting** sign-offs + Shop requests only as the card on
  Chores (ChoresPage, unchanged) plus a count badge on the Chores tab icon (`WaitingBadge` in App.tsx — its own
  component so the queries run only when paired). **Chat** is laid out like a messaging app: `<main>` doesn't scroll on
  the Chat tab; NotesPage has its own `data-chat-scroll` (stays at the newest message, also when the keyboard resizes
  it) and a pinned one-row composer (🔕/🔔 icon toggle · message · Send). Countdowns moved to the top of the
  conversation. New shared `BottomSheet` in companion components/ui.tsx (closes on Android back). The repo has no
  Prettier config — `npx prettier` defaults (double quotes, semicolons) reformat whole files; don't run it bare.
- v0.8.178: phone **📱 sheet tidy-up** — titled "📱 This phone" (it holds the name too); alert choices are Android-style
  switches (new companion `Switch` in components/ui.tsx: `role="switch"`, whole row tappable); `PUSH_LABELS.approvals` =
  "⭐ Approvals (chores and Shop)" (Shop requests ride on it). The phone-name example is "e.g. Mom's phone" — **the
  user's first name must not appear anywhere in the repo** (comments, tests and fixtures included; it was in four places).
- v0.8.179: phone app **header + tab bar** (cleanup item 3). Header = one slim row (`data-app-header`, ~56px):
  tab name, the date only on Chores/Meals (`DATED_TABS`, `data-header-date`), update chip, and a ⚙ settings icon
  instead of 📱 (aria-label still "This phone: name and notifications"). Tab icons = SVG line icons in NEW
  companion `components/icons.tsx` that fill in on the selected tab (`data-icon-active`; inner details drawn in
  var(--color-card)); tab buttons carry `data-tab`. Badges share `CountBadge` (9+): Chores waiting (`data-waiting-badge`)
  and NEW Chat unread (`data-unread-badge`) = messages from the tablet / other phones newer than localStorage
  `osl.chatSeenAt` (set to the newest message while Chat is open; first run counts all as read). Android status bar:
  `android:windowBackground` = `@color/app_paper` (values/ and values-night/app_colors.xml) instead of grey, and the
  bar icons follow a live light/dark switch via `SystemBars.setStyle` (the activity handles uiMode itself, so
  Android doesn't restyle them). Emulator check script: shots-179.mjs in session da7f19d6's scratchpad.
- v0.8.180: phone **Chores tab tidy** (cleanup item 4), all in companion `pages/ChoresPage.tsx`. Order: Waiting for
  you (PendingUnlocksCard, unchanged) → Today → checklist cards → Stars & Coins → ⚙ Manage. `StarsCard` = one row per
  kid (`data-balance-row`: avatar · name · ⭐ n · 🪙 n · ›) + "Everyone at once" (`data-balance-row="all"`, 2+ kids),
  History in the header; a row opens `BalanceSheet` (`data-balance-sheet=<personId|all>`: the AmountStepper − / +
  for stars and coins, "Type a new total" → EditStarsSheet, not for Everyone). Rewards, + New chore and Manage chores
  & checklists sit in a `data-manage-section` ("⚙ Manage rewards, chores & checklists"), closed on every visit.
  With 2 kids + 7 chores the tab fits one phone screen (was ~1,600px). Check script verify-chores-tidy.mjs (phone web
  app in a 412×915 window, 15 checks) in session e9e5dd9e's scratchpad.
- v0.8.181: phone Chores tab order (user's ask; **supersedes the v0.8.180 order**): Stars & Coins at the top,
  then "Waiting for you" (PendingUnlocksCard, only when something waits), then the checklists, then the Today
  card; ⚙ Manage stays folded at the bottom.
- v0.8.182: phone Chores tab — "Waiting for you" (sign-offs + Shop requests, only when there are some) back at the
  very top, above Stars & Coins (user's ask); then checklists, then Today. The running-timer strip stays above all
  tabs (App.tsx).
- v0.8.183: **deploy to the Surface over the network** — `npm run deploy` (builds first; `-- --no-build` ships the
  current dist; `-- --force` re-deploys the same/older version). Target in **`deploy.local`** (repo root, gitignored by
  `*.local`, never commit): `{"target": "\\<tablet IP>\dist", "health"?: url}` — the shared folder the kiosk's
  `OpenSkyLight 0.8.0.exe` runs from. scripts/deploy.mjs refuses a stale dist (app.asar version ≠ package.json), copies
  the exe in as `OpenSkyLight-next.exe` via `.part`, writes `next.json` {version, file, sha256, force} LAST, then waits
  for the tablet's `/api/health` (companion port 8420 default) to answer with the new version. Kiosk side
  (`src/main/deploy/`, portable builds only — `PORTABLE_EXECUTABLE_FILE`): every 15 s it looks for `next.json` next to its
  own exe; a valid, newer (or forced), checksum-matching one is installed **immediately** (user's choice): it writes a
  PowerShell swap script (`swapScript`, deployFiles.ts) and starts it through **WMI `Win32_Process.Create`** — a plain or
  detached child dies with the portable exe's process group (seen in testing) — then quits. The script waits for the
  exe to be free, keeps the old one as `OpenSkyLight 0.8.0.prev.exe`, moves the new one in under the autorun name,
  starts it, and waits up to 120 s for userData/`deploy-ok.json` {version} (written by every start, `markStarted`);
  otherwise it stops it, keeps it as `….failed.exe` and restores the previous one. Bad/old manifests are renamed
  `next.ignored.json`. Log: userData/`deploy.log`. Trust = write access to that Windows share (no network listener;
  phones can't reach it). The first 0.8.183+ exe goes on the tablet by hand. Rehearsed on this PC (swap 45 s; forced
  bad version rolled back after 120 s). This PC must be signed in to the share (`cmdkey /add:<ip> /user:<tablet user> /pass`).
- v0.8.184: tablet chat pop-up's ✓ Seen closes it with **one** tap (user: "one click is enough"); the two-tap "Tap again" confirm is gone (NoteOverlay.tsx).
- v0.8.185: **share photos to the slideshow** from the phone's Gallery (Share → Family Skyview; Android app only).
  Manifest: SEND + SEND_MULTIPLE `image/*` intent-filters on MainActivity. NEW `share/FamilySkyviewSharePlugin.java`
  (registered in MainActivity): cold start in `load()`, warm in `handleOnNewIntent` (singleTask), copies the content://
  photos into `cache/shared` on a background thread (max 50), marks the intent handled (`setAction(MAIN)`) so a
  re-created activity doesn't resend, and fires a retained `shared` event; `take()` hands them over once, `remove()`
  deletes the copies. NEW companion `api/share.ts` `startShareReceiver` (reads them via `Capacitor.convertFileSrc` as
  Files) → App.tsx (only once paired) switches to Photos and passes `incoming` to PhotosPage, which sends them with the
  same shrink + upload as "+ Add photos" (location stripped). The PWA isn't a share target. `adb am start -a SEND`
  can't test this (shell can't grant media URIs) — scratchpad `share-185-ui.mjs` drives the real Files app share sheet.
- v0.8.186: phone **Meals = a week strip** (cleanup item #5): seven day buttons (Today + 6, `data-meal-day`; a dot =
  that day has a meal) and only the picked day's card below (Today / Tomorrow / weekday title, same tap-to-edit rows).
  Was seven stacked day cards (~1,800 px). MealsPage.tsx only; switching day closes an open edit.
- v0.8.187: **more time after a timer is up**, from the phone. `rewards.adjustTimer` on a finished timer with +N now
  restarts it at now + N (−N still refused) and sets `points: 0`, so the gifted minutes can't be stopped and refunded as
  stars. Phone TimerSheet: once Up!, +1 / +5 / +10 and Put away. The "⏳ X's … is up" push now has a **+5 min** button
  (`stars:adjustTimer` {id, minutes: 5}; replaces v0.8.168's "timers have no buttons"). The push key includes endsAt, so a
  restarted timer alerts again when it ends; the tablet's time-is-up card clears by itself.
- v0.8.188: **chores are listed A–Z** (`sortDayChores`, shared/choreOrder.ts: case-insensitive, numeric) — the home
  "Today's chores" tile (no more "Everyone" chores first), the Chores screen within each Morning / Anytime / Evening
  group (was creation order), and the phone's Today list (same function). Checklist steps keep their parent-set order.
- v0.8.189: **one-off "To do" items** (decorate the Christmas tree): a chore with `untilDone` (DB v17:
  `chores.until_done`, `chores.done_at`; next migration v18). Always anyone / once / no repeat / no stars, optional
  coins (create + update force it). Due every day from its start until done (`todoDueOn`); ticking sets `done_at`
  (shown ticked that day only), un-ticking clears it; done ones leave `list()`. Screens hide a ticked one
  `TODO_UNDO_MS` (10 min, shared/todo.ts `stillShown`) after `doneAt` — tap it again before then to undo. Tablet:
  NEW home tile type **`todo`** (TodoTile in tiles.tsx; no navTarget, because its "Who did it?" pop-up sits inside
  the tile), a "To do" group first on the Chores screen (features/chores/todos.ts `splitTodos`/`useNowTick`), the
  Chores tile leaves them out, Settings → Chores "To do" list with remove; the regular chore lists leave them out.
  Phone: NEW pages/TodoCard.tsx on the Chores tab (after checklists): quick add (name + 🪙 stepper), tick → claim
  sheet, ⋯ edit/remove sheet. "One time" chores are unchanged (a single day). Also: the tablet never shows 🪙
  (Windows 10 has no glyph — a box): the claim toast writes "3 coins" (amountLabel), Settings says "Coins".
- v0.8.190: **tablet chimes ring 3 times** (user rule: everything except timers). `chimeLoop(interval, ringS,
  maxRings)` in lib/alarm.ts, `MAX_RINGS` = 3: a 🔔 Ring chat message (10 s apart) and Time to leave (a minute apart)
  ring 3 times per start, then the pop-up/banner stays up quietly. Kitchen/game timers still ring until OK. Phone
  notifications already sound once each. Test tests/unit/alarm.test.ts (fake AudioContext + timers).
- v0.8.191: **calendar events make no sound** (user's ask). The tablet's Time to leave banner no longer chimes (leave
  chime removed from lib/alarm.ts); the phone's Time to leave push is `silent: true` (Android `ring` '0', Web Push silent).
  Banner and notification still show. Nothing else in the calendar ever sounded.
- v0.8.192: **delete a list from the phone** — a line trash button (`TrashIcon`, companion components/icons.tsx) on each
  list card's header opens an inline "Delete “Groceries” and its 5 items?" Cancel / Delete (`data-delete-confirm`);
  Delete calls `lists:delete` (already a companion channel; the kiosk soft-deletes via `deletedAt`). `useListMutations().remove`.
- v0.8.193: **Send back** a finished checklist or Video Games set (a "No" for sign-offs; Shop already had one).
  `chores:sendBackUnlock` (same input as approveUnlock; companion channel, PIN-gated on the kiosk, 'chores' domain) →
  `choresService.sendBackUnlock`: checklist = that person's ticks on its items that day come off (stars reversed
  "Sent back: …") and the unlock row goes; Video Games = each task's ticks past round−1 come off, `syncRounds`, and the
  pending round row is deleted (earlier rounds stay paid). Finishing again asks again. UI: tablet pop-up
  (ApprovalOverlay: "Not done yet? Send it back", two taps, parent PIN like Approve), Settings → Chores waiting list
  (two-tap BigButton), phone Waiting for you card (Send back → inline "Un-tick their items…?" Cancel / Send back,
  `data-send-back-confirm`), and the approvals push gains a **Send back** button. No note to the kid.
- v0.8.194: **backups off the tablet.** The portable kiosk also copies each nightly backup into `backups\` beside its exe
  (`createBackupService` `shareDir` = dirname(PORTABLE_EXECUTABLE_FILE)/backups; same 14 days + monthly prune; a
  failure only logs). That folder is the deploy share, so **`npm run pull-backups`** (scripts/pull-backups.mjs) copies
  new/changed `openskylight-YYYY-MM-DD.db` files to deploy.local `"backups"` or `%USERPROFILE%\OpenSkyLight backups`
  (never deletes there), and deploy.mjs runs it after every successful deploy. `--target` / `--to` override.
- v0.8.195: **phone app Today tab** (Linear OPE-25; supersedes v0.8.54's "no Agenda"). Tabs: Today · Chores · Lists ·
  Meals · Photos · Chat. NEW companion pages/TodayPage.tsx: Waiting for you (PendingUnlocksCard, moved off Chores; the
  waiting badge moved to the Today icon), Coming up (rest of today's events via `withoutEnded` + tomorrow's; an event
  shows on each day it overlaps, all-day too; "Arrive by" line; read-only), Dinner tonight (tap → Meals), Countdowns
  (moved out of Chat). The app reopens on the last tab (localStorage `osl.tab`; `?tab=` / a tapped notification wins),
  first run opens Today. Pushes: approvals, Shop requests, leave and weather open `today` (`PushAlert.tab`); chat
  stays `notes`, timers `chores`. AgendaPage.tsx deleted. Check script verify-today.mjs (16 checks).
- v0.8.196: phone Lists **Undo** — deleting a list or "Clear N done" shows a bar above the tabs (`data-undo-bar`,
  8 s, `UNDO_MS`) with Undo. New companion channels `lists:restore` {id} (clears `deletedAt`) and `listItems:restore`
  {listId, items[{id,text,sortOrder}]} (re-inserts them ticked, same ids, existing ids skipped); `listItems:clearChecked`
  now returns the items it removed. Delete still asks first. Tablet Lists unchanged. Check script verify-undo.mjs.
- deploy.mjs (after v0.8.196): before copying, prints "What's new since <tablet's version>" in the terminal — the
  `vX.Y.Z: …` commit subjects after the tablet's version up to this one (other commits skipped; only this version's
  line when the tablet doesn't answer). Terminal only: the user does NOT want change notes popping up on the tablet.
- v0.8.197: **morning summary** on the screensaver (user picked mockup A, https://claude.ai/artifact/T1VwaK8DCNzK7tJfqMsnxp).
  From wake-up time (`settings.sleep.end` when sleep is on, else 6:00) until 9:00 (`showMorningSummary`, shared/
  morningSummary.ts) the Countdowns / Meals / Next up cards give way to one centred card (features/kiosk/MorningSummary.tsx,
  `data-morning-summary`): On the calendar (today's not-ended events, all-day first, Leave / Arrive by, 6 then +N), Weather
  (high/low, ≥20% precip, what to wear) + Meals (all of today's), Chores due (`choresDue`: per person their 'each' chores
  left + unfinished checklist / Video Games sets, kids first; 'anyone' chores and To dos under For anyone) + the nearest
  countdown. The clock block stays. A tap closes the screensaver as always and puts the summary away for the rest of that
  morning (module `summaryDismissedOn`). Theme tokens, so it follows dark mode. Check script verify-morning.mjs (page.clock).
- v0.8.198: Settings → General → Photo screensaver: **Show morning summary** (any time of day; works without a photo
  folder) under Preview, with "shows by itself from <wake> until 9:00 am". `showMorningSummaryNow()` (KioskOverlays) sets
  `summaryForced` and previews the screensaver; the tap that closes a forced one doesn't count as the morning's dismissal.
  Check script verify-morning-button.mjs.
- v0.8.199: morning summary "For anyone" lists every chore, comma-separated and wrapping (user: lots of room in the
  column); was 4 then "+N more". `MAX_ANYONE` = 20 keeps the card on screen.
- v0.8.200: **kids' AM / PM routines** (mockup https://claude.ai/artifact/KTPufRfCvqk2FCKnxj86Ju). A routine = a checklist
  for ONE kid with DB v18 `chore_checklists.slot` ('am'|'pm'), `coins` (paid on approval: ledger coins, refId = the unlock id;
  un-ticking an approved one reverses them) and `due_time`; steps = checklist items with `icon` (emoji, Win10-safe list
  `ROUTINE_ICONS` in shared/routineIcons.ts) and `chores.timer_minutes`. Next migration v19. Plain checklist editors leave the
  routine fields alone (update sets them only when sent). Parent sign-off as checklists (Approve / Send back, phone Waiting
  card shows the coins, push). Tablet: header Home · AM · PM · Week · Month · Chat · Lists (view kinds 'am'/'pm', swipe order
  too); features/routines/RoutinesView.tsx = a column per kid, big emoji tiles (done = kid colour + ✓, next outlined), a
  step with a timer opens a countdown ring (no sound) → Done!, Approve/Send back under the column (parent PIN). Routines are
  left out of the Chores screen, the Chores tile and Settings → Chores checklists; the morning summary counts AM only.
  Switching (shared/routineSwitch.ts, KioskOverlays): weekdays only, `settings.routines` {autoSwitch, pmAt '18:30'} in
  Settings → General → Kids' routines: the first wake of the morning (sleep end or 4:00 → noon) lands on AM once; at pmAt it
  switches to PM once while in use, and every wake after pmAt lands on PM. Phone: Chores → ⚙ Manage → Routines
  (pages/RoutinesCard.tsx): AM/PM per kid, template steps, emoji picker, timer, ↑↓, done-by, days, coins, Copy from <kid>.
  Check script verify-routines.mjs (22 checks).
- v0.8.201: **one photo folder** — phone photos are saved straight into the screensaver folder (were in a "From
  phones" subfolder). At start `mergePhoneFolder` (companion/photoUpload.ts) moves the old subfolder's files up (never
  overwriting a same-named file) and removes it once empty; kiosk listPhotos still reads it for anything left. Phones
  still only see/fetch/delete their own `phone-…` names (PHONE_PHOTO_RE), never the parent's pictures.
- v0.8.202: **duplicate photo uploads are skipped** (same picture shared twice, e.g. from Google Photos with another
  name/size/quality). Upload names stay `phone-<stamp>-<tag>`; sameness is by picture: `pictureFingerprint` (photoUpload.ts,
  dHash of a 72×64 shrink → 9×8 blocks → 64 bits) and `SAME_PICTURE_BITS` = 3. phonePhotos.add compares against every
  picture in the folder (the parent's own too), cached in userData/photo-fingerprints.json by path + size + mtime (warmed
  60 s after start); a match saves nothing and returns `{name: <copy there>, duplicate: true}`. Phone Photos says "N were
  already in the slideshow, so they were skipped". `PHOTO_EXTENSIONS` moved to photoUpload.ts. Limits: a rotated/cropped/
  edited copy counts as different; a parent's original with EXIF rotation may not match its upright phone copy.
  Real-app check: scratchpad dup-e2e.cjs (session da7f19d6, 7 checks).
- v0.8.203: **mornings keep the tab on wake.** Before 9:00 (`KEEP_TAB_UNTIL_MIN`) on a day with an AM routine
  (`chores:checklistsDay` has a `slot: 'am'`), coming back from the screensaver or sleep stays on whatever tab was showing
  instead of the default screen (`keepTabOnWake` in shared/routineSwitch.ts, KioskOverlays wake effect). Only when
  `landingTab` says nothing: the first wake of the morning still lands on AM, evenings still land on PM. Settings and an
  open event editor are still closed, and Week/Month still go back to today. Check: scratchpad wake-keep-e2e.cjs (da7f19d6).
- v0.8.204: **bin day** from the city's waste-collection calendar (ICS link; mockup https://claude.ai/artifact/JzBYQYwqRhe47UHA2AUh3t).
  The link names the household's address: it lives ONLY in the tablet's settings (`settings.bins.url`), never in the repo,
  tests or fixtures. `settings.bins` {url, remindAt '18:00', coins 2}. main/services/binService.ts fetches it at start + when
  stale (12 h, 30-min tick), keeps the last good pickups on failure (raw `bins.cache`), answers in raw `bins.done`
  {date: {personId|null, at}} (60 days), pays coins (ledger note "Took the bins out", refId `bins:<date>`, once per pickup).
  shared/bins.ts: `parseBinFeed` (DTSTART date + SUMMARY, folded lines, escapes), `kindsOf` (garbage/recycling/food/yard by
  keywords), `activeReminder`: from the evening before at remindAt and NEVER clears itself (user: sometimes the bins go out
  in the morning) until someone answers; only the next pickup's reminder replaces an unanswered one. NO SOUND (user rule).
  Channels `bins:status|takenOut|setUrl|refresh` (companion too; setUrl PIN-gated on the tablet; preload 'bins:').
  Tablet: `BinBanner` under the header on Home/AM/PM (drawn bin tiles, "Who took them out?" kid buttons + Parent),
  `ScreensaverBins` pill under the date, Settings → General → Bin day (link, Check now, next pickups, time, coins).
  Phone: Chores → ⚙ Manage → Bin day (paste the link: easier than the tablet keyboard), Today tab `BinReminderCard`.
  Check script verify-bins.mjs (15 checks, local made-up feed).
- v0.8.205: dark-mode tidy-up. NEW token `--color-panel` (shared/styles/tokens.css: light #f6f0e5 = the old
  paper-deep/50 look; dark #322a21, LIGHTER than the card, since dark paper-deep is darker than the card and the boxes
  vanished). Every tablet `bg-paper-deep/50` is now `bg-panel` (Settings sections, pickers, lists). Routine progress
  track uses `bg-line` (an empty bar showed nothing in dark); done-by countdown reads "5 h 52 min left" (`timeLeft`).
- v0.8.206: routine steps can be done in **any order** (user rule): no "NEXT" tile; every unfinished step looks the same.
  The phone's ↑↓ only arrange the tiles on the tablet.
- v0.8.207: the **Home photo tile shuffles** like the screensaver — its own `ShuffleDeck` per tile id (module-level
  `tileDecks` in tiles.tsx, kept for the app's lifetime): every photo once per pass, new photos first, never twice in a row;
  tap = next, 10 s timer re-armed on each change. Was alphabetical by file name. Check: scratchpad tile-shuffle-e2e.cjs (da7f19d6).
- v0.8.208: screensaver Countdowns card is one grid (emoji | title | days): the emoji sits in a fixed 1.5em centred
  cell, so every title starts at the same x whatever the emoji's width (`data-countdown-title`).
- v0.8.209: the event editor asks for the parent PIN **every time** it opens (+ / tapping an event; user's rule), even
  inside the 5-min unlock window another screen opened: `useParentGate().guard(action, onCancel, always=true)`. Save /
  Delete inside an editor just unlocked don't ask again. No PIN set = no prompt, as before. Check verify-eventpin.mjs.
- v0.8.210: a 🔔 Ring **chat message chimes 10 times** on the tablet (`CHAT_RINGS` in lib/alarm.ts, 10 s apart; user's
  choice, supersedes v0.8.190's 3). Other non-timer chimes stay at `MAX_RINGS` = 3; timers ring until OK; calendar is silent.
- v0.8.211: chat chime every **6 s** (`NOTE_CHIME_MS` 6_000, was 10_000): 10 rings ≈ 55 s.
- v0.8.212: **a signed-off AM / PM routine is locked for the day** (user rule). `uncomplete` refuses a step of a routine
  (`slot` set) whose unlock is `approved` for that kid and date ("…stays done until tomorrow"), so its coins stay paid; plain
  checklists can still be un-ticked after sign-off (coins/stars reversed as before). Tablet RoutinesView: steps `disabled` once
  approved, "Signed off · +N · locked until tomorrow". Send back (pending only) unchanged. Check: scratchpad routine-lock-e2e.cjs.
- v0.8.213: **evening summary** + a **☀️/🌙 corner button**. Evening: every evening for the 2 h before the sleep screen
  (`showEveningSummary`, `EVENING_SUMMARY_LEAD_MIN`; 7–9 pm with sleep off; a window across midnight works), the
  morning card's twin (`EveningSummary` in kiosk/MorningSummary.tsx, `data-evening-summary`): Tomorrow ("Out the door
  by" = earliest AM-routine dueTime, tomorrow's events), Weather + what to wear + Meals for tomorrow, Tonight (each kid's
  PM routine state, the bin reminder, nearest countdown). Tapped away = gone for that evening (`eveningDismissedOn`).
  `kiosk/SummaryButton.tsx`: bottom-left (App.tsx), a sun during the morning window, a moon during the evening one
  (`summaryWindow`, ignores dismissal), tap = `showSummaryNow(kind)` (forced summary, doesn't count as dismissal).
  Settings → Photo screensaver: a second row "Evening summary: shows by itself from … until …" + Show evening summary.
  Check script verify-evening.mjs (11 checks).
- v0.8.214: **voice calls, step 1** (tablet ⇄ one phone, phone's app OPEN; no phone-to-phone, user's choice). WebRTC audio
  direct between the two (no STUN/TURN: home Wi-Fi or Tailscale), non-trickle (invite = whole offer, accept = whole answer).
  Signals (shared/calls.ts `CallSignal` invite|accept|decline|end{reason}) go through main's `calls/callHub.ts`: one call
  at a time (second caller = busy), relays, ends an unanswered call after `CALL_TIMEOUT_MS` 30 s as 'no-answer' to both
  (line free at once), a phone whose stream closes while ringing = 'unavailable'. Phone side: each phone sends
  `X-Phone-Id` (random, localStorage `osl.phoneId`) + `X-Phone-Name` on /api/events; companionServer keeps a
  Map<res, CallPhone>, `phones()`, `pushCall(id, signal)` (`data: {"call":…}`), and POST /api/call (zod
  `callSignalSchema`). Tablet: IPC `call:phones` / `call:send`, push `push:call`, prefix 'call:' (contract + preload).
  Shared client logic lives in the PHONE app: companion lib/callPeer.ts (mic, RTCPeerConnection, `data-call-link` on
  <html> = connection state) + lib/callStore.ts (zustand vanilla store: idle/outgoing/incoming/connecting/active +
  `ended` text); the tablet imports it by relative path (src/shared has no DOM types). Ring: every 3 s (`CALL_RING_MS`)
  until answered or the 30 s timeout (tablet `startCallRing` in lib/alarm.ts; phone WebAudio tone + vibrate). Tablet UI
  features/calls/Calls.tsx: `CallOverlay` (z-[95], over the screensaver and sleep screen too) and Chat → "Call a phone"
  picker (phones with the app open). Phone: header 📞 `CallTabletButton` + full-screen `CallScreen` (Android back
  declines / hangs up). Android manifest: RECORD_AUDIO + MODIFY_AUDIO_SETTINGS (Capacitor asks at the first call).
  The browser web app needs a secure origin (Tailscale https) for the mic. Not yet: ringing a phone whose app is closed
  (step 2, FCM call notification) and staying on the call with the screen off (step 3, a foreground service).
  Check script verify-calls.mjs (19 checks; Chromium --use-fake-device-for-media-stream).
- v0.8.215: **voice calls, steps 2+3**: the tablet rings a phone whose app is CLOSED (and/or screen off), and calls carry
  on with the screen off. The tablet is called **"Home"** on the phone (user's choice): companion `TABLET.name`, the
  📞 "Call Home" button, "Home is calling…", "Missed call from Home". Main: `calls/phoneBook.ts` (settings raw
  `calls.phones` {id: {name, push, seen}}; fed from every /api/events + /api/call request via `onPhoneSeen`; header
  `X-Phone-Push` = the app's FCM token; forgets after 60 days; FCM "gone" → dropPush). callHub deps `lookup`,
  `ringPush`, `cancelPush`: a tablet invite ALWAYS also goes as FCM data `{kind:'call', action:'ring', id, caller:'Home'}`
  (ttl 30s — FcmMessage got `ttl`; **never use the key "from"**: FCM reserves it and drops it from the data) and the
  invite waits in the hub (`waiting`) until that phone's event stream connects (`phoneArrived`, also re-sent after a
  stream drop while ringing). Unreachable = no stream AND no push → 'unavailable'. Tablet hangs up / 30 s no-answer
  while ringing → FCM `action:'cancel'` (phone shows "Missed call"); a phone decline sends none. `call:phones` returns
  `CallPhoneEntry` {id, name, online}: open phones + closed ones with a token when the Firebase key is ready (picker
  shows "App closed · it will still ring"). Phone native (Java, `familyskyview/call/`): `CallService` (FGS):
  RING = phoneCall FGS + `NotificationCompat.CallStyle.forIncomingCall` (Answer opens MainActivity with
  `osl_call_id`/`osl_call_answer`; Decline → `CallActionReceiver`), full-screen intent, ringtone burst + vibrate every
  3 s, missed after 30 s; ONGOING = phoneCall|microphone FGS + `forOngoingCall` (Hang up) + partial wake lock; END.
  Channels `calls_incoming` (HIGH, silent: the service rings), `calls_ongoing` (LOW), `calls_missed`. An app in the
  background can only start the FGS right after a high-priority FCM message; when Android refuses, `send()` posts the
  call notification without the service and `ring()` resolves {ringing:false} so the app's own WebAudio ring keeps
  going (`setNativeRinging`). MessagingService handles `kind=call` before the "title" check. Receiver: with the app
  alive → plugin event; app dead → `KioskClient.post(ctx, '/api/call', …)` (bearer + X-Phone-Id from mirrored
  `osl.phoneId` + name). Plugin **`FamilySkyviewCall`**: ring / handled / ongoing / end / fullScreenAllowed /
  openFullScreenSettings, retained event `callAction` {answer|show|decline|hangup, id}. MainActivity: registers it,
  `showOverLockScreen` (setShowWhenLocked + setTurnScreenOn + requestDismissKeyguard) for call intents, off at end.
  Phone JS `api/nativeCall.ts` `startNativeCalls()` (awaited ≤3 s by live.ts before the stream, for the FCM token):
  incoming+visible → `handled` (native ring stops), incoming+hidden → `ring`, outgoing/connecting/active → `ongoing`,
  idle → `end`; Answer tapped before the invite arrived (cold start) → answers when it does. callStore ignores a
  repeated invite with the same id. 📱 sheet `CallsLine`: asks for notifications / full-screen-intent permission when
  missing. Manifest: FOREGROUND_SERVICE(+_PHONE_CALL, _MICROPHONE), MANAGE_OWN_CALLS, USE_FULL_SCREEN_INTENT,
  VIBRATE, WAKE_LOCK; service type phoneCall|microphone. Note the app freezer: a backgrounded app's JS (and its event
  stream) is frozen, so the FCM ring is what actually reaches it. Checks: verify-calls.mjs (19) + verify-native-calls.mjs
  (31, emulator `osl_phone` with `adb root`: real APK + tablet; Firebase's token + send endpoints stubbed in main
  (JWT.prototype.getAccessToken via `process.getBuiltinModule('module').createRequire`), the captured FCM data
  delivered with `cmd deviceidle tempwhitelist` + `am broadcast … FirebaseInstanceIdReceiver -a
  com.google.android.c2dm.intent.RECEIVE` — the tempwhitelist stands in for FCM's high-priority exemption).
- v0.8.216: **video calls** (user's request after steps 2+3). Chosen at the start (no voice→video upgrade, no
  renegotiation): invite `video: true` (zod optional; sdp max raised to 48 000 chars — the phone's JSON body must stay
  under the companion's 64 KB). companion lib/callPeer.ts now takes `{video, onLost, onMedia}`: one local stream (mic +
  camera, front `facingMode:'user'`, ideal 1280×720@24); no camera → the call goes on with sound and the caller adds a
  `recvonly` video transceiver so it still sees the other side (the answerer's addTrack-before-SRD reuses the offer's
  m-lines); remote tracks collected into one `remote` MediaStream (an <audio> plays it; <video> elements are always
  muted). Data channel "ctl" (offerer creates, answerer `ondatachannel`) carries `{cam: boolean}` so the other side
  shows "<name>'s camera is off" instead of black. `PeerMedia` {local, remote, remoteCamera, cameraOn, facing, canFlip}
  is in the call store's new `media` state; actions `call(party, video)`, `toggleCamera()`, `flipCamera()` (stop the
  old track first, `facingMode: {exact}`, `replaceTrack`; canFlip = >1 videoinput). CallView kinds carry `video`.
  UI: companion components/VideoView.tsx (shared, the tablet imports it by relative path; mirrored for our front camera);
  phone CallScreen: their picture full screen, ours in a 3:4 corner (or full screen while ringing out), Mute / Camera
  off / Flip / Hang up (labels text-xs nowrap — "Camera off" wrapped at 390 px); header gets 🎥 "Video call Home"
  next to 📞 "Call Home" (tests must use `exact: true` for "Call Home"). Tablet: `VideoCall` full-screen overlay (their
  picture `object-contain`, ours top-right 16:9), "Call a phone" rows get a "Video" button (`data-call-video-phone`).
  "is video calling…" / "Video calling…". FCM ring data adds `video:'1'`; CallService EXTRA_VIDEO → "Home is video
  calling…" + `CallStyle.setIsVideo(true)`; hub `ringPush(phoneId, id, video)`. Background: Android pauses the camera
  when the app is hidden; the sound carries on (the phoneCall|microphone service). Checks: verify-video.mjs (17,
  Chromium fake camera both ends) + verify-native-video.mjs (9, emulator: Android camera in the WebView, both pictures,
  the video ring notification). Not tried: flipping cameras (the emulator has one camera).
- v0.8.217: **call quality** (user heard short crackles on the phone during a video call, phone in another room;
  not acoustic feedback). Sturdier sound, companion `lib/callTuning.ts` (phone + tablet): `preferRedAudio` puts
  audio/red first (caller before its offer, answerer after SRD) — Opus with redundancy, measured 84 vs 43 bytes per
  audio packet, so it IS on the wire although getStats always names the inner opus; `tuneMedia` once connected: voice
  sender priority/networkPriority 'high', video `maxBitrate` 1.2 Mbps (`VIDEO_MAX_BPS`), audio receivers
  `jitterBufferTarget` 100 ms. Android `CallService` holds a `WifiLock` (WIFI_MODE_FULL_LOW_LATENCY, 10+; HIGH_PERF
  before) during ONGOING, released in finish()/onDestroy — phone Wi-Fi power saving delivers packets in bursts.
  Diagnostics: `src/shared/callQuality.ts` `QualityMeter` (pure; getStats snapshots every 2 s → `CallQualityReport` in
  shared/calls.ts: send codec (sender's negotiated first codec), path + RTT, audioIn lost/concealed (non-silent)/
  playout-synthesized/jitter/buffer/stretch/level, mic level, audioOut bytes per packet, video in/out kbps/fps/
  cpu- and bandwidth-limited seconds, echo return loss, and up to 60 glitch windows: ≥40 ms concealed, ≥20 ms
  synthesized or any loss). Companion `lib/callStats.ts` `watchQuality` runs it from callPeer.ts; every call now opens
  the "ctl" data channel (voice too) and each end sends `{q: report}` to the other every 10 s and at hang-up
  (`takeRemoteQuality`). The tablet's sink (`setCallQualitySink` in Calls.tsx) → IPC `call:quality` (zod
  `callQualitySchema`, bounded numbers) → main `calls/callQuality.ts` (last 12, replaced by sid+side, final ones
  logged) → **`GET /api/call-quality`** on the companion port, no token like /api/health (numbers and times only):
  `curl http://<tablet>:8420/api/call-quality`. When the tablet hangs up, the phone's last report is its 10 s one.
  Check script verify-quality.mjs (17 checks, tablet + phone web app, fake devices) + verify-red.mjs.
- v0.8.218: **the phone kept ringing through a call** (user: "keeps ringing in the background after the call is
  accepted", tablet → phone). Answer tapped on the notification before the invite reached the app (cold start /
  frozen app) makes nativeCall.ts's store subscriber answer INSIDE callStore's `set(incoming)`; `receive` then called
  `transport.ring.start()` and the app's WebAudio ring looped every 3 s until hang-up (the phone's mic sent it to the
  tablet too). `receive` now starts the ring only if the view is still that incoming call. `phoneRing().stop()` also
  closes its AudioContext (it held a media-usage output open through the call and after). **Echo** (user hears
  their own voice back from the tablet speaker in video calls): the 0.8.217 reports showed the phone's mic sending the
  tablet's voice back (phone mic avg ≈ 0.2 in an empty room) and the phone's `echo` null — Chromium uses the phone's
  BUILT-IN echo canceller when `AcousticEchoCanceler.isAvailable()` (then IN_COMMUNICATION mode; only outputs opened
  after that play as VOICE_COMMUNICATION) and skips its own AEC3; the emulator has none, so it runs AEC3 (echo stats
  present, NORMAL mode, CAMCORDER mic, MEDIA playback) and can't show the real phone's path. Diagnostics for the next
  real call: plugin `FamilySkyviewCall.audioState()` (call/CallAudioState.java: model, sdk, WebView version, audio
  mode, communication route, speakerphone, aecAvailable, the app's mics = source + effects on them (API 29+), playing
  usages with counts) → companion `setDeviceAudioProbe` (callStats.ts, read at the 3rd sample = 6 s in) → report
  `device?: PhoneAudio` (shared/calls.ts; zod bounded) → main logs it on final reports (`deviceLine`). Checks:
  emulator scratchpad verify-ring-after-answer.mjs (answer intent before the invite, call id pinned by stubbing
  Math.random/Date.now in the tablet: ring oscillators 4 → 16 before, 0 after) + verify-ring-normal.mjs (rings while
  incoming, quiet after Answer) + verify-quality.mjs (17). The echo itself is NOT fixed yet: read
  `/api/call-quality` → phone `device` after a real call.
- v0.8.219: **echo + crackle in video calls fixed at the cause.** The 0.8.218 `device` data (Pixel 11, WebView 158,
  IN_COMMUNICATION, mic VOICE_COMMUNICATION + AEC + NS in both calls): a VOICE call played as `VOICE_COMMUNICATION` and
  the phone's mic stayed silent (0.0005) while the user talked; a VIDEO call played as `MEDIA×2` and the mic sent the
  tablet's voice back (0.23) — the Pixel's canceller only cancels voice-usage sound. The crackle "on both ends" was that
  echo being chopped (0 packets lost, no concealment). Cause: the muted <video> elements were given the whole stream
  (audio tracks included) and started their own sound outputs. Now `VideoView` gets `new MediaStream([videoTrack])`
  (keyed on the track: a camera flip swaps it inside the same stream), and callPeer's <audio> plays a `heard` stream of
  the audio tracks only. Emulator video call: players MEDIA×2 → MEDIA (one output, like voice). verify-quality.mjs 17/17.
- v0.8.220: 0.8.219 did NOT fix it — the user's next calls (tablet → phone, voice AND video) both played as `MEDIA`
  while an earlier voice call had been `VOICE_COMMUNICATION`. Chromium picks an output's usage when the output is
  created, and the app's WebAudio ring (opened before the call's mic, closed at answer) left a MEDIA output the
  call's sound then went out on (likely Chromium reusing the idle output). Now the Android app NEVER rings through the
  page: every incoming call rings natively (`NativeCall.ring`, on screen too; heads-up notification over the app),
  the page's WebAudio ring only plays when Android refused (`setNativeRingRefused`; `setNativeRinging` and the
  visibilitychange → handled hand-off are gone). Declined/missed → `handled(id)`; CallService ONGOING adds the id to
  `handled` (a late Firebase ring can't ring an answered call). Emulator (scratchpad verify-ring-native.mjs): while
  ringing only USAGE_NOTIFICATION_RINGTONE/MediaPlayer plays, no page oscillators; on the call one AAudio output,
  notification gone, picture on; verify-ring-after-answer + verify-quality 17/17. Confirm on the real phone:
  phone `device.players` = VOICE_COMMUNICATION and phone mic ≈ 0 while only the tablet talks.
  **Confirmed 2026-12-02** (players VOICE_COMMUNICATION, no echo at the tablet). The leftover "phone crackles for the
  first 5–10 s" was the Surface's mic, not the app: the network was clean (0 lost), the tablet's sent level ran 0.2–0.36
  RMS, and Windows' input meter started maxed and sank. The user fixed it in Windows (mic level/processing too high) and
  turned Dolby off for the speakers. If it comes back, likely Chrome raising the Windows mic volume again: disable
  feature `WebRtcAllowInputVolumeAdjustment` in main (app.commandLine) and/or a per-2 s mic-level trace in the report.
- v0.8.221: **group calls, step 1: voice** (user's mockup https://claude.ai/artifact/NdoGKXp4t9cjXkFPs2SUew, pages "Call a
  phone" + "Group calls"; user's rules: the tablet is ALWAYS in the call — no phone-to-phone calls (they use WhatsApp);
  the tablet starts them, phones can add people). Up to `MAX_ROOM_PHONES` = 4. Every phone keeps ONE connection, to the
  tablet. Tablet: renderer `features/calls/room.ts` `createRoom()` = one leg per phone, each an ordinary one-to-one
  `createCallStore` (+ callPeer); `tabletRoom` replaces `tabletCalls`. One leg = the old one-to-one screens (SingleCall /
  VideoCall in Calls.tsx; Mute/Hang up go through the room); two or more = `GroupCall` (circle per phone, green ring =
  talking, Muted / Ringing… + Stop, Mute, Add someone, **End for all** = every leg). Sound: with ≥2 legs connected, a
  WebAudio mixer (own mic capture + each leg's remote track, an AnalyserNode each) builds a mix-minus per phone (shared
  `mixPlan`: Home + the other phones, never itself) and swaps it into that leg with `CallPeer.sendAudio(track)`
  (replaceTrack; null = back to the mic) — no renegotiation, phones unchanged media-wise; the tablet still plays each
  phone through its leg's own <audio> (which also keeps remote tracks audible to WebAudio). Talking = RMS > 0.03, held
  700 ms. Room info → each phone over the "ctl" channel `{room: RoomInfo}` (members: Home first + other phones with
  ringing/on, muted, talking; addable = phones not on it, from `call:phones`), on every change + every 3 s; a phone sends
  `{muted}` on mute and `{add: phoneId}` from its Add sheet (`CallPeer.sendCtl`, `PeerOptions.onCtl`, callStore
  `room`/`add`/`sendCtl`/`sendAudio`, transport `onCtl`; shared/callRoom.ts `asRoomInfo` checks it). Invite gains
  `with?: string[]` ("with Dad and Grandma" on the phone's incoming screen; zod ≤8×60). Hub (main/calls/callHub.ts):
  a Map of legs, one per phone, each with its own ring/timeout/push/end; a phone calling Home while the tablet is on any
  call = busy; `legs()` (+ `current()` = the oldest, tests). Picker (Calls.tsx `CallPhoneButton`): row = tick · name ·
  🎥 · 📞 (no "App closed" line, user), "Everyone" row (voice), tick 2+ → bar "Call Dad and Mom" + Voice (1 ticked: Video
  too). Phone CallScreen: group view ("Group call", member circles, Add sheet = `BottomSheet`, Leave instead of Hang up);
  a one-to-one voice call with the tablet also shows Add. **Group video is NOT built yet** (step 2): `room.call` forces
  voice for 2+, `room.add` refuses in a video call, Add buttons hidden in video calls. Checks: tests callRoom.test.ts +
  callHub group cases; scratchpad verify-group.mjs (29: tablet + 3 phone web apps in their own Electron partitions =
  separate phone ids; with tablet + Mom muted Dad hears exactly 0 — his own mic is not sent back) + verify-quality 17/17.
- v0.8.222: "Call a phone" picker simplified (user): **Everyone** row on top (just the word, no names — user; 🎥 greyed
  until group video lands — `data-call-everyone-video` disabled; 📞 `data-call-everyone-voice`), then each phone =
  name + 🎥 + 📞. No tick boxes / picked bar any more (a group grows with Add someone). verify-group.mjs 30/30 (now: Dad
  one-to-one → tablet adds Mom → …, and Everyone at the end; call:phones lists phones by name).
  Also in 0.8.222: **morning / evening summaries switched OFF** (user didn't like the screensaver overlay; supersedes the
  v0.8.197/213 behaviour): `SUMMARIES_ON = false` in kiosk/KioskOverlays.tsx makes the screensaver keep its usual cards,
  and hides the ☀️/🌙 `SummaryButton` (App.tsx) and Settings' "Show morning/evening summary" rows. Code kept; flip the
  flag to bring them back. Check: scratchpad verify-nosummary.mjs (5, page.clock 7:30 am / 8 pm).
- v0.8.223: **group video calls** (step 2 of group calls; user's mockup pages "Group calls" →
  https://claude.ai/artifact/NdoGKXp4t9cjXkFPs2SUew#page-group). Same star as voice: every phone keeps its ONE connection
  to the tablet, no renegotiation, phones need nothing new media-wise. The tablet DRAWS each connected phone a picture of
  everyone else — renderer `features/calls/compositor.ts`: one 544×992 portrait canvas per phone (`COMPOSITE_W/H`),
  `captureStream(15)`, `contentHint 'detail'`, swapped into that leg's video sender by NEW `CallPeer.sendVideo(track)`
  (replaceTrack; null = back to the camera; callStore `sendVideo`). Layout = shared `compositeLayout` (Home big on top
  ≈58%, the others below in 2 columns, an odd last one centred); who = shared `videoTilesFor` (roomInfoFor's members —
  Home first, never the recipient — + camera on/off). Drawn in: cover-cropped camera (portrait sources keep the top),
  or initial circle + "Camera off" / dashed "Ringing X…", name pill (red crossed mic when muted), green ring when
  talking. Cameras play in hidden muted <video>s (video track only) in a 2 px `data-call-compositor` box; `scene()` is
  read every frame. room.ts `recompose()` (next to `remix()`): video room + ≥2 legs (ringing ones show) + ≥1 connected →
  composite; back to one leg → `sendVideo(null)` + close. Room state `camera` + `toggleCamera()` (every leg follows;
  a leg joining while it's off starts off); 1:1 VideoCall's Camera button uses it too. Unblocked: `room.call` keeps
  video for 2+, `room.add` in video calls, Add on the tablet's 1:1 VideoCall and the phone's 1:1 video screen, picker
  Everyone 🎥 enabled. callPeer: an offerer without a camera adds `sendrecv` (was recvonly) so a picture can still be
  sent; `flipCamera` doesn't replace a group picture (`sendingOwn`). Tablet `GroupVideoCall` (Calls.tsx): `data-call-grid`,
  2 columns ≤4 pictures / 3 for 5, each picture spans 2 half-columns so a short last row is centred; `PhoneTile` (picture
  `object-contain`, Camera off / Connecting… / Ringing + Stop ringing, `data-call-member` + `data-member-state`),
  `HomeTile` "You (Home)" (mirrored); Mute · Camera · Add someone · End for all. Phone `GroupVideoScreen`
  (CallScreen.tsx, `data-call-group-video`): "Group call · time", the picture `object-contain`, ours 92 px top-right,
  sr-only member list (`data-call-members`), Mute · Camera · Flip · Add · Leave as `compact` buttons (56 px in 64 px —
  also used by the 1:1 video screen when 5 buttons). Checks: tests callRoom (videoTilesFor, compositeLayout); scratchpad
  verify-groupvideo.mjs (37: pixel checks on each phone's received picture — a camera-off phone is a "Camera off" tile
  for the others but never in its own picture; tablet camera off; mix-minus silence; back to 1:1 = the tablet's camera
  again; phone Add; Everyone video = three 544×992 pictures at ~15 fps) + verify-group 30/30 + verify-quality 17/17.
  Old phone apps (≤0.8.222) on a group video call show the picture full-screen cropped (their one-to-one layout).
- v0.8.224: **calls-only phones (the grandparents)**: user's rule — they can call the tablet and be called by it, and
  must NOT see or change calendar, chores, rewards, lists, chat, photos. Same Family Skyview app (user's choice: no
  separate APK); the TABLET enforces it. Tokens (`companionTokens.ts`): calls-only pairings live under their own raw key
  `companion.callTokens.v1` [{id, name, createdAt, h}] (an older build doesn't know them → refused, never full); `check()`
  → `{scope:'full'} | {scope:'calls', id, name}`; `verify()`/`count()`/`revokeAll()` are FULL only ("Unpair all devices"
  leaves the grandparents paired; each has its own Remove). Server: `authorize(req, res, need)` — /api/events, /api/call,
  /api/addresses and NEW `GET /api/me` ({scope, name, home}) take 'calls'; rpc + photos need 'full' and answer a calls-only
  token **403 CALLS_ONLY (never 401: a 401 unpairs the phone)**. A calls-only phone's id/name come from its pairing, not
  its headers: id `calls-<16 hex>` (`callsOnlyPhoneId`), name typed on the tablet, `CallPhone.callsOnly: true`; a family
  phone's X-Phone-Id may not start with `calls-` (400), so the prefix alone marks one (`isCallsOnly`). Its event stream
  gets call signals only (no `{domain}` lines). Removing it closes its stream at once (→ its app's pairing screen) and
  `phoneBook.forget`s it. Names: `HOME_NAME` 'Home' / `CALLS_ONLY_HOME_NAME` **'Family'** (user's choice) / `homeNameFor`
  — FCM ring/cancel `caller` per phone (index.ts `callerFor`), `roomInfoFor` (group calls + group video tiles), the
  phone's `TABLET.name` (getter on the scope store). Group calls: a calls-only recipient gets `addable: []` and the
  tablet room ignores its `{add}` ctl (room.ts `onPhoneCtl`); the family can still add it. `call:phones` entries carry
  `callsOnly` (open and closed). IPC (tablet only, add/remove PIN-gated): `companion:addCallsPhone` {name} → {url, id},
  `companion:callsPhones` → CallsOnlyPhoneDto {id, name, createdAt, online, lastSeen, canRing},
  `companion:removeCallsPhone` {id}. Settings → Companion app → **📞 Calls-only phones** (list: Connected now / Last
  connected today… / rings only while its app is open; two-tap Remove; name box + "Pair a calls-only phone" → the same
  QR dialog titled "Scan from Family Skyview on <name>'s phone"). Phone: NEW `lib/pairScope.ts` (localStorage
  `osl.pairScope` + `osl.homeName`; `refreshPairScope()` = GET /api/me at pairing and after a link opens in the browser,
  `checking` renders nothing meanwhile; any 403 CALLS_ONLY switches to calls; `clearToken` resets it), NEW `Root.tsx`
  (calls → `CallsApp`, else the full `App`, now lazy-loaded so a calls-only phone never loads it), NEW `CallsApp.tsx`
  (Sky window icon, "Family", Ready for calls / Connecting… / Can't reach Family after 8 s down, big "Video call Family"
  + "Call Family", CallsLine permissions (`from` prop), AppLine, update chip, the shared CallScreen; no sounds of its
  own — v0.8.219/220 echo rule). `useLiveUpdates(enabled, {onUnpaired, onLink})`. No Java change (CallService's "Home"
  is only a fallback; the tablet always sends the caller). Checks: unit tests (companion.test.ts calls-only tokens +
  server, callRoom.test.ts) + scratchpad verify-callsonly.mjs (24: calls screen, 403s, Settings list + QR, Grandma →
  Family voice, tablet adds Dad = group with "Family"/"Home" per phone and no Add for her, forged {add} rings no one,
  tablet video-calls her, Remove → pairing screen, Dad unaffected). Reaching the tablet from the grandparents' house:
  **decided 2026-12-03 — Tailscale node share** (not Funnel: Funnel carries HTTPS only, and the call's sound/video is
  direct UDP, so it would need a TURN relay too). The tablet's Tailscale node is shared to the grandparents' own
  Tailscale account; their phone keeps the Tailscale app on (Android Always-on VPN). No code change: /api/addresses
  already lists the tablet's 100.x address (pickLanAddresses keeps every IPv4) and the app's probe only accepts a reply
  with `app: 'openskylight'`, so a stranger's device at the home Wi-Fi IP isn't picked. Not yet tried on real phones: a
  share is one-way (the tablet can't start connections to them); calls should still connect because the phone always
  sends first, but test calls both ways.
- v0.8.225: **"Call a phone" picker with tick boxes again + up to 6 phones a call** (user's decisions, with the grandparents
  now on calls-only phones). Calls.tsx `CallPhoneButton`: the top row is **"Parents"** (🎥 + 📞; household phones only —
  `!isCallsOnly`, never the grandparents; still `data-call-everyone*`); a "Family" and a "Grandparents" heading
  (`data-call-section`) when there are calls-only phones; every row = `Tick` (role=checkbox "Pick <name>"; the name is a
  hidden-from-AT button that ticks too) · name · 🎥 · 📞. While anyone is ticked the rows' own buttons and the Parents row
  step aside and `data-call-picked-bar` shows "Call Dad and Grandma" on its own line (too long beside the buttons) +
  **Video** and **Voice** (`data-call-picked-video/voice`; video for any number now). Hint line `data-call-pick-hint`
  ("Tick names to call several at once" / "N picked · tap a name again to untick it · up to 6 at once"); at the limit the
  rest grey out; closing clears the ticks; a phone that drops off the list stops counting. **`MAX_ROOM_PHONES` 4 → 6**
  (voice AND video, user's choice; hub, room, picker and addablePhones all follow the constant). `compositeLayout`: with
  4–5 others Home takes 44% of the phone's picture (was 58%) so three rows of two fit. Tests follow the constant (callHub,
  callRoom). Checks: scratchpad verify-picker.mjs (7 phones: ticks, bar, cap at 6 with the 7th greyed, six on group video
  = six 544×992 pictures at 14–15 fps + 7 tablet tiles, bar video rings only the ticked) + verify-picker-gp.mjs (2 family
  + 2 calls-only: headings, Parents skips the grandparents, Dad + Grandma ticked rings both) + verify-groupvideo 37/37.
  Not measured: the Surface's CPU with six phones on video.
- v0.8.226: **Spotify "Now playing" on the screensaver** (user's plan: one account, hidden when not playing, music only),
  a card bottom-left directly above Meals today (same column wrapper in `ScreensaverBottomCards`, so it lifts over a
  game timer too): "NOW PLAYING", album picture 64px (♪ tile when none), title + artist truncated, a thin progress bar
  moved on locally each second (`progressNow`). `ScreensaverNowPlaying` (KioskOverlays) is mounted only while the
  screensaver is up, so `useNowPlaying` asks `spotify:nowPlaying` every 5 s (`NOW_PLAYING_POLL_MS`) only then.
  Main `services/spotifyService.ts`: Authorization Code + **PKCE** (Client ID only, no secret) on the FIXED loopback
  redirect `http://127.0.0.1:43180/callback` (`SPOTIFY_REDIRECT_URI`, shared/spotify.ts — Spotify needs the exact URI
  registered, and no longer accepts "localhost"), scopes user-read-currently-playing + user-read-playback-state, state
  checked. Raw settings keys `spotify.clientId`, `spotify.refreshTokenEnc` (safeStorage; Spotify rotates it — saved on
  every refresh), `spotify.account`, `spotify.show` ('0' = off). GET /v1/me/player/currently-playing: 204 = nothing,
  401 → new token + one retry, 429 → waits Retry-After, `invalid_grant` → signed out + "connect again". Answers reused
  4 s; `parseCurrentlyPlaying` returns null unless `is_playing` and type 'track'. Album art is downloaded by main and
  sent as a data: URL (the renderer CSP stays closed to remote images; one-picture cache). Channels `spotify:status|
  setClientId|connect|disconnect|setShow|nowPlaying` (preload prefix 'spotify:'; all but status/nowPlaying PIN-gated;
  not companion channels). Settings → General → 🎵 Spotify — Now playing (under Photo screensaver): show toggle,
  redirect URI + Copy, Client ID, Connect / Disconnect / Change app, last error. The Spotify app is in development
  mode, so the account must be added under the app's User Management. Tests tests/unit/spotify.test.ts; check script
  verify-nowplaying.mjs (9 checks, fake song via a replaced ipcMain handler) in session 150949820209's scratchpad.
- v0.8.227: **Pause / Play and Next on the screensaver's Now playing card** (user's ask) + the card 25% wider
  (`w-[37.5rem]`, ~562px on screen) for longer song names. Two 56px round `CardButton`s right of the title (`data-now-
  playing-toggle` aria Pause/Play, `data-now-playing-next`), only when `NowPlayingDto.controls`. Scope
  `user-modify-playback-state` added (`SPOTIFY_CONTROL_SCOPE`); the granted scope is stored from every token reply (raw
  `spotify.scope`) → `SpotifyStatus.canControl`; 0.8.226 sign-ins lack it, so Settings shows **Reconnect** (`data-spotify-
  reconnect`). Spotify needs **Premium** for these (403 PREMIUM_REQUIRED → "Pause and Next need Spotify Premium"; 404/
  NO_ACTIVE_DEVICE → "Nothing is playing…"), shown under the card for 5 s (`data-now-playing-error`). `spotify:control`
  {action pause|play|next} (not PIN-gated) → PUT /me/player/pause|play, POST /me/player/next, waits 700 ms
  (`SETTLE_MS`) and returns the fresh state; the card flips the button at once (optimistic) and takes that answer.
  **Paused rule (user's pick):** a pause made elsewhere still hides the card; a pause from the card keeps it up as "Now
  playing · Paused" with Play for `PAUSED_HOLD_MS` (5 min, main's `holdUntil`), progress bar frozen (`progressNow`
  ignores time while `playing === false`). `parseCurrentlyPlaying` now returns paused tracks with `playing: false`.
  **Taps on the buttons don't close the screensaver:** pointerdown stops before the overlay's wake handler, AND main's
  idle loop (kiosk.ts) would otherwise close it on the next 5 s check since a touch zeroes Windows' idle time — the
  router calls `kiosk.controlTap()` and `screensaverShouldShow` (shared/screensaverHold.ts) keeps it up while the last
  input was that tap (idle×1000 + 2 s slack ≥ ms since the tap); any other touch ends it as before. Tests: spotify.test.ts
  (18). Check script verify-controls.mjs (11, CDP touch) + verify-nowplaying.mjs (9) in session 150949820209's scratchpad.
- v0.8.228: **choose the speaker** from the screensaver's Now playing card (user picked mockup option A). Under the
  progress bar: a speaker chip (`data-speaker-chip`: icon + the device Spotify plays on, or "Choose speaker"; only when
  `controls`) and "1:03 / 3:05" (`data-now-playing-time`, `formatTrackTime`). Tap the chip → "Play on" list above the
  card at its width (`SpeakerPicker`, `data-speaker-picker`, rows `data-speaker-row=<id>`): Spotify Connect devices that
  are on and signed in, playing one first with "Playing here", restricted (or id-less) ones greyed "Can't switch from
  here"; asked again every 5 s while open; closes after 15 s untouched (`PICKER_IDLE_MS`), on a tap anywhere else
  (transparent `data-speaker-backdrop`, z-1 under the card's z-2 wrapper) or on the card. Tap a device → "Switching…",
  then the chip shows it (set at once; Spotify can lag). The open state lives in `ScreensaverNowPlaying` (the card is
  keyed by song). Main: `ask()` now reads GET /v1/me/player (gives `device`; `NowPlayingDto.device` {name, kind}),
  `devices()` GET /me/player/devices, `transfer(id)` PUT /me/player {device_ids:[id], play:true} then the fresh state;
  `failed()` maps errors for control and transfer (Premium; 404 → "That speaker has gone"; 403/UNKNOWN →
  "can't be switched from here"). Shared: `SpeakerKind`, `deviceKind`/`deviceTypeLabel`/`parseDevice`/`sortDevices`.
  Channels `spotify:devices`, `spotify:transfer` {deviceId} (not PIN-gated) and **`kiosk:controlTap`** (a card tap that
  isn't a wake tap: chip, list, backdrop — keeps main's idle loop from closing the screensaver; `spotify:transfer` calls
  it too, `spotify:devices` doesn't since it polls). Tests spotify.test.ts (24); check script verify-speaker.mjs (12, CDP
  touch) in session 150949820209's scratchpad. A speaker that's asleep doesn't appear until woken (Spotify's rule).
- v0.8.229: **lyrics on the Now playing card** (user picked mockup option 1, https://claude.ai/artifact/NhVLjhFCdWmjMxaGHAYfYV):
  the line being sung (26px, up to 2 lines, `data-lyrics-now`; ♪ in an instrumental gap or before singing starts) and the
  next words dimmed (`data-lyrics-next`) between the title row and the progress bar, in a fixed-height box
  (`data-now-playing-lyrics`) so the card doesn't jump; the card ticks every 250 ms while there are lyrics. Only
  TIME-SYNCED lyrics are shown; plain-only or none = the card as before. Source: **LRCLIB** (shared/lyrics.ts
  `LRCLIB_API`, free, no key, User-Agent "OpenSkyLight"; only title, first artist, album, length are sent): GET /api/get
  (exact, needs the album) then /api/search picked by `pickRecord` (closest length within 3 s). `parseLrc`, `lineAt`,
  `cardLines`. Main (spotifyService `lyricsFor`): looked up in the BACKGROUND the first time a song is seen and sent in
  `NowPlayingDto.lyrics` (LyricLine[] | null) from the next 5-second check — no new polling channel. Cache 40 songs; a miss
  is retried after 6 h, a failed lookup after 5 min. `ParsedTrack` gained `firstArtist` + `album`. Settings → Spotify:
  "Show lyrics" switch under the show toggle (`data-spotify-lyrics-row`, raw key `spotify.lyrics` '0' = off, default on,
  `spotify:setLyrics` {on} PIN-gated, `SpotifyStatus.lyrics`). Tests spotify.test.ts (29; setup() turns lyrics off unless a
  test asks, since the lookup would take queued fake replies); check script verify-lyrics.mjs (7) in session
  150949820209's scratchpad.
- v0.8.230: **full-screen lyrics** (mockup option 2, user's ask after 0.8.229): a **Lyrics** pill right of the speaker
  button on the Now playing card (`data-lyrics-button`, only when the song has synced lyrics; the chip is capped at
  `max-w-[19rem]` to leave room) opens `LyricsScreen` (KioskOverlays, `data-lyrics-screen`, fixed z-[3] inside the
  screensaver, dark blurred backdrop): song + artist · speaker top-left, ✕ top-right (`data-lyrics-close`), two sung lines
  faint (44px), the line being sung 64px white, three to come (44px, white/50) — `screenLines` in shared/lyrics.ts
  (`data-lyrics-row`=past|now|next; gaps left out, ♪ in a gap); progress + time at the bottom; 250 ms tick. Tap anywhere
  closes it (pointerdown stopped + `kiosk:controlTap`, so the screensaver stays). Open state in `ScreensaverNowPlaying`:
  follows the next song if it has lyrics, disappears when one doesn't. The two lines on the card stay (0.8.229). Check
  script verify-lyrics-screen.mjs (9, CDP touch) in session 150949820209's scratchpad.
- v0.8.231: screensaver bottom-left order swapped (user's ask): **Meals today on top, the Spotify Now playing card
  under it**, the card's bottom 10px from the edge (`ScreensaverBottomCards`; supersedes v0.8.226's "above Meals"). The
  speaker list still opens upward, so it now covers Meals while open. verify-nowplaying.mjs updated to the new order.
- v0.8.232: screensaver cards more opaque (user's ask): `GLANCE_CARD` background `bg-black/34` → `bg-black/55`
  (Next up, Meals today, Countdowns, Now playing; the speaker list keeps its own `!bg` override).
- v0.8.233: wrong direction in 0.8.232 — the user wanted the cards easier to see THROUGH: `GLANCE_CARD` now
  `bg-black/20` (lighter than the original 34%; blur unchanged).
- v0.8.234: **clear the chat history from a parent's phone.** Phone Chat tab: a trash icon in the header
  (`data-clear-chat`, Chat tab only) opens `ClearChatSheet` (companion pages/NotesPage.tsx, `data-clear-chat-sheet`):
  "This deletes all N messages for everyone: the tablet and every phone. It can't be undone." Cancel / Delete all →
  `data-clear-chat-done`; empty chat → "There's nothing to clear." Channel `chat:clear` → `notesService.clearAll()`
  (hard-deletes every `notes` and `note_replies` row in one transaction, returns {deleted}); companion channel (any
  full-scope phone; calls-only phones get 403 like every rpc), PIN-gated on the tablet (no tablet button), push domain
  'notes' so the tablet and other phones empty at once. Older nightly backups still hold the messages. The Android app
  carries the phone page, so it needs the 0.8.234 app update (the ⬆ Update chip) for the button. Tests chat.test.ts;
  check script verify-clearchat.mjs (10, phone web app + real tablet) in session 150949820209's scratchpad.
- v0.8.235: **a new song shows sooner** (user: up to 10 s, lyrics later still, so the start of a song was missed).
  The card asks every 3 s (`NOW_PLAYING_POLL_MS`, was 5) and, while playing, just after the song should end
  (`nextAskIn`: time left + `SONG_END_SLACK_MS` 0.6 s, never under 1 s); main reuses an answer for 1 s (`REUSE_MS`, was
  4). The album picture no longer holds up the answer (`artNow`: cached or null, fetched in the background, cache of 4).
  LRCLIB get + search run together (4 s timeout each). When the picture or the current song's lyrics land, main
  broadcasts `push:dataChanged` {domain:'spotify'} (`onChange` dep) and the card asks at once. In the last 40 s of a
  song (`PREFETCH_BEFORE_END_MS`) main reads GET /me/player/queue once and fetches the next song's lyrics and picture,
  so they're in its very first answer. Settings → Spotify shows "Last song changes, shown at: X s (lyrics Y s) into
  the song" (`SpotifyStatus.recentChanges`, last 5, only when the previous song was seen < 15 s before;
  `data-spotify-timings`). Tests spotify.test.ts (33); check script verify-songchange.mjs (5, real time: B shown ~0 s
  after A ends) in session 150949820209's scratchpad.
- v0.8.236: **tablet mic static + tablet camera diagnostics** (user 2026-12-04: static back on the phone, the tablet's
  front camera "not working", kids may have changed settings). Reports of the 14:01 call: phone received cleanly (1 lost),
  tablet mic avg 0.22 = the 0.8.220 crackle again; tablet 1:1 videoOut 0 fps 0×0 = its camera never opened (capture()
  fell back to sound only, silently). Fixes: main `app.commandLine.appendSwitch('disable-features',
  'WebRtcAllowInputVolumeAdjustment')` (Chromium no longer raises the Windows mic slider; the in-call digital gain
  stays), and callPeer `describeCamError` → report `camError?` ("NotReadableError: … (cameras listed: N)"; zod ≤200;
  logged on final reports). Read it at `/api/call-quality` after a video call: NotReadableError with cameras listed =
  Windows Privacy → Camera off or another app holds it; NotFoundError / 0 = camera disabled in Device Manager.
- v0.8.237: **the tablet warns when its mic sends constant noise** (the static came back twice: kids turning the Surface's
  mic level up; the user fixed it by lowering the Windows input level). `QualityMeter` keeps each 2 s window's mic RMS
  (media-source energy delta / duration delta) for the last `MIC_FLOOR_WINDOWS` = 15 (30 s); report `mic.floor?` = the
  quietest of them (absent until 30 s in; zod optional, so older phone apps still pass). `micIsNoisy` = floor ≥
  `MIC_NOISE_FLOOR` 0.05 (a conversation always has a quiet 2 s while the other side talks: ≈0.0005–0.005 there; the
  Surface's static ran 0.2–0.3 all call). Tablet (Calls.tsx): its own non-final reports (every 10 s) set a `micNoise`
  store → `MicNoiseWarning`, an amber tap-to-hide banner top-centre over any call screen (`data-mic-noise`, z-[96]):
  "The tablet's microphone is picking up a lot of noise. Turn its level down: Windows Settings → Sound → Input → Input
  volume." Hidden for the rest of that call when tapped; reset when the last leg ends. Final-report log line adds
  `mic=<avg> floor=<floor>`. Check script verify-micnoise.mjs (fake mic from a WAV: white noise → shown, tap hides,
  call stays; talk 5 s / listen 4 s → not shown) in session 432724675626's scratchpad. Note: Chromium's noise
  suppressor pulls steady white noise down to ≈0.07 within a minute, so a synthetic test needs the low threshold.
- v0.8.238: **no automatic gain on the tablet's mic.** Troubleshooting 2026-12-04 found the Surface's crackle in plain
  Windows recordings (Voice Recorder; Audacity MME/DirectSound) but not via Audacity WASAPI: a sample-rate conversion. The
  user set Recording → Microphone Array → Advanced → Default Format to 48000 Hz, which cleared it in Audacity; calls then
  crackled only for the first ~15 s: the phone received the tablet at 0.27–0.35 RMS at first, 0.03–0.16 after (Chromium's
  AGC starting with a big boost and settling), plus ~0.3 s concealed both ways in the first 4 s while Wi-Fi woke (RTT
  488 ms). callPeer.ts `setAutoGain(on)` + `micConstraints()` (also used by room.ts's group-call mixer); Calls.tsx calls
  `setAutoGain(false)` at load, so the TABLET opens its mic with `autoGainControl: false` (echo cancellation + noise
  suppression stay); phones keep AGC. The tablet's level now comes from the Windows input slider alone (≈25–50).
  verify-micnoise.mjs checks the constraint asked AND applied (getSettings) on both ends.
- v0.8.239: **diagnostic call recording** (the crackle stayed for the first ~20 s of calls with AGC off; 15:19 call had a
  clean network — 0 ms concealed at the phone — so it's in the sound). Off unless a file named `record-next-call` (any
  extension) is in the folder the portable exe runs from (= the deploy share `\\<tablet>\dist`; userData when not
  portable). main `calls/callRecording.ts`: `take()` deletes the flag (can't delete → don't record) → {seconds: 45};
  `save()` writes `call-recordings/call-<ISO>.wav` + `.json`, keeps the newest 5. IPC `call:recordTake` / `call:recordSave`
  {wav: Uint8Array ≤20 MB, meta} (tablet only). Renderer `features/calls/callRecorder.ts`: room.ts calls
  `maybeRecordCall(media.mic)` when a leg's mic appears (NEW `PeerMedia.mic` = our mic track, voice calls too — `local`
  is only set with a camera) and `markRecording` on every leg view change. Records 2 channels at 48 kHz via a
  ScriptProcessor (16384-frame blocks; CSP has no blob: for an AudioWorklet): L = the sent mic track (EC + NS), R = a
  second getUserMedia with all processing off (raw). JSON notes: marks (connected …), `gaps` (clock jumps > 50 ms = audio
  the recorder missed; 128-frame clock steps wobble 3–8 ms), `clockS` vs `seconds`, both tracks' getSettings().
  Read: copy from `\\<tablet>\dist\call-recordings`, scratchpad analyze-wav.mjs = per-second rms / clicks (2nd
  difference ≫ local median) / clipped / zero runs per channel. Check script verify-record.mjs (10: no flag → nothing;
  flag → one 45 s 2-ch WAV, both channels with sound, notes; next call → nothing) in session 432724675626's scratchpad.
- v0.8.240: **the tablet keeps its microphone switched on** (user's choice; Windows shows the mic in use all the time).
  The v0.8.239 recording (call 15:51) showed the cause of the "first ~20 s crackle": the RAW mic carries a 10–20 Hz swing
  (DC-ish, inaudible) from the moment it opens, big enough to clip at −0.51 (2–4 k clipped samples a second), fading out
  and gone at ~19–20 s — the Surface's mic settling after switch-on (also the 0.8.220 "Windows input meter starts maxed
  and sinks"). Chromium high-passes the swing away but can't restore the voice chopped by the clipping → crackle bursts
  that change with the swing. Not the app, Wi-Fi or phone. NEW renderer `features/calls/micWarmer.ts` `keepMicWarm()`
  (Calls.tsx, at load): one getUserMedia with all processing off, never connected to anything; re-opened 5 s after
  Windows ends it (sleep / unplug), 60 s after a refusal, and when `devicechange` shows the default mic is another device
  (groupId). `<html data-mic-warm="on|off">`. Each call still opens its own processed capture — on an already-running
  endpoint. verify-record.mjs checks it's on from start-up and after calls. Confirm on the Surface with a recorded call
  (record-next-call): raw channel should have no −0.51 clipping in the first 20 s.
- v0.8.241: **saving up for a coin reward** (OPE-26; user's rules: kids set it themselves, coins only — stars stay for
  screen time, nothing locked away). DB v19 `reward_goals` (person_id PK, reward_id, set_at; next migration v20): one goal
  per kid. rewardsService `goals()` (only rewards still in the Shop, static + coins, kid not deleted — a reward switched
  to stars or deleted just drops out), `setGoal` (replaces; refuses star/timer rewards), `clearGoal`, `goalsReached()`;
  `grant()` deletes the goal when a parent OKs that reward (a "No" keeps it). Coins are NOT held: other buys still work
  and the bar drops. Channels `rewards:goals|setGoal|clearGoal` (companion too, for OPE-27's phone card; not PIN-gated;
  'chores' domain; renderer query key `goals`). Shop (ShopView.tsx): every kid column is a fixed `w-24` so a `GoalBar`
  (`data-goal-bar`, kid-colour fill, "🎯 14 / 40" / "🎉 Saved up!") under one badge doesn't shift it; BuyDialog when short
  on a coin reward: OK + "🎯 Save up for this" (`data-save-up`, flex-[2] nowrap; "Saving up for X now" above it when
  they have another goal); on the goal: big bar, "N coins more to go!", Stop saving / OK; enough coins: "🎉 You saved up
  for it!" over the usual Ask a parent. `GoalWatcher` (features/shop, mounted in App.tsx): toast "🎉 Emma saved up for
  Lego set! Ask a parent in the Shop." + `goalReachedChime` (MAX_RINGS, quiet while sleeping) once per goal; goals
  already reached at start-up are taken as known. Parents' push: `goals` in PushState → "🎯 Emma saved up for Lego set"
  under approvals, Android channel shop, opens Chores, key `goal:<kid>:<reward>:<setAt>` (once per goal; picking it again
  is new). Shared `src/shared/savingGoal.ts` (`goalProgress`, `goalKey`). Tests savingGoals.test.ts (10); routines
  v18 test pinned to `runMigrations(sqlite, 18)`. Check script verify-savegoal.cjs (14, 1440×960) in session
  555818109740's scratchpad.
- v0.8.242: **coins are now gems** (OPE-28; user's three currencies: ⭐ stars = screen time, 💎 gems = perks like
  choosing dinner, 💵 dollars = real money owed, coming next). ON SCREEN ONLY: every stored name stays `coins`
  (`Currency` 'coins', `star_ledger.currency`, `coinsValue`, `routine.coins`, `bins.coins`, `data-coin-*` attributes), so no
  data moves. `GemIcon` (blue faceted gem SVG, renderer icons.tsx + companion ui.tsx; was CoinIcon; `GemStepper` in
  TodoCard) and `CurrencyIcon` 'coins' → gem; `amountLabel` says "1 gem" / "3 gems"; every label, aria-label, toast,
  error ("Not enough gems yet", "Only gem rewards can be saved up for") and push (💎 — Windows 10 has this emoji, unlike
  🪙) says gems; phone card "Stars & Gems". Check script verify-gems.cjs (5: no visible "coin" in Shop/header/phone
  Chores/balance sheet) in session 555818109740's scratchpad.
- v0.8.243: **dollars, real money owed to each kid** (OPE-29; user's rules: earned from a weekly allowance, chores that
  pay dollars and parents adding by hand; shown on the tablet and the phones; "paid out" is enough, no savings jar).
  Stored in CENTS in `star_ledger` with `currency` 'dollars' (reasons + 'allowance', 'payout'); DB v20:
  `chores.dollars_cents` + `allowances` (person_id PK, cents, weekday 1=Mon…7=Sun, last_paid_on); next migration v21.
  `LedgerCurrency` = Currency | 'dollars' (rewards/Shop stay stars/gems only); `StarBalanceDto.dollars`; chores pay it on
  complete and reverse on un-tick (0 for Video Games tasks). shared/money.ts `formatDollars` ("$12.50", "−$3.00"),
  `parseDollars`, `weekdayName`, `MAX_DOLLAR_CENTS`. main services/moneyService.ts: `add` (manual_adjust + note),
  `payOut` (refuses more than owed; note "Paid out (Cash|E-transfer)"), `setAllowance` (0 = off; starts at the NEXT
  matching weekday, never today), `payAllowances()` at start + every 15 min (catches up missed days, refId
  `allowance:<kid>:<date>`, broadcasts 'chores'), `log` (dollars only; stars:log leaves dollars out). Channels
  `dollars:add|payOut|allowances|setAllowance|log` (companion too; the three changes PIN-gated on the tablet; preload
  'dollars:'). Token `--color-money`; `DollarIcon`. Phone: Chores → "Dollars owed" card under Stars & Gems
  (pages/DollarsCard.tsx: Pay out prefilled with the full amount / Add / Take off, Cash / E-transfer, weekly allowance
  editor, History), chore editor Dollars stepper (25¢ steps, ≤$20), green $ on chore rows. Tablet: Shop "Money · owed to
  you" card (`data-money-card`, read-only), $ on Chores rows + claim toast, Settings chore editor Dollars stepper. Not
  built: tablet pay-out / allowance editing (phone only), dollars on the header badge, dollars on To-do items. Tests
  dollars.test.ts (12); check script verify-dollars.cjs (12) in session 555818109740's scratchpad.
- v0.8.244: **phone Chores tab rebuilt** (user picked mockup "B · One card per kid", https://claude.ai/artifact/TAviD7PPYwssQhda3RmoWg;
  parents only use the phone). ChoresPage.tsx: a `KidCard` per kid (`data-kid-card`: name + allowance line, three tiles
  ★ stars / 💎 gems / $ owed, "Done today: …" (`data-done-today`), a row + progress bar per checklist or Video Games set
  that OPENS ON TAP to tick that kid's steps (`data-kid-checklist`)); "Stars & gems for everyone at once" (2+ kids); ONE
  "Still to do today" card (`data-still-to-do`: To dos, then chores A–Z, only what's not done; "Done today (N)" fold to
  un-tick; dashed "+ Add a chore or to do" → `AddSheet`: a To do (name + gems) or "A regular chore" → ChoreSheet); then
  "Set up chores, rewards & more" (`data-manage-section`) → NEW pages/SetupPage.tsx, full screen sliding up (z-40,
  `animate-slide-up`, `data-no-swipe`; Android back = sub-screen → list → closed): Chores, Checklists, Morning & evening
  routines, Shop rewards, Allowances, Bin day (`data-setup-row`). Tapping a kid → NEW pages/KidSheet.tsx: stars/gems
  − / + and "Type a new total…", `DollarsBox` (Pay out / Add / Take off open their form; allowance line + Change), and one
  history of all three (All / Stars / Gems / Dollars chips; merges stars:log + dollars:log). Files: editors + setup lists
  moved to NEW pages/choreSetup.tsx (Sheet, Segmented, ChoreSheet, ChecklistSheet, ChoreList, ChecklistList, RewardsCard);
  DollarsCard.tsx → MoneyPanel.tsx (DollarsBox, AllowanceEditor, allowanceLine); TodoCard.tsx → todos.tsx (TodoRow,
  GemStepper, useNowTick). Gone: the Stars & Gems card, the Dollars owed card, the separate histories, the To do card,
  the nested Manage toggle. The phone has no Video Games reward editor (tablet Settings only). Check script
  verify-chores-b.cjs (23, 412×915) in session 555818109740's scratchpad.
- v0.8.245: **stars are now bones** (user's ask), ON SCREEN ONLY like gems (v0.8.242): every stored name stays `stars`
  (`Currency` 'stars', `starsValue`, `costStars`, `star_ledger`, `stars:*` channels, `data-*` test hooks), so no data moves.
  `BoneIcon` (renderer icons.tsx + companion ui.tsx; was StarIcon, same currentColor fill) and `CurrencyIcon` 'stars' → bone;
  phone Chores tab icon `TabBoneIcon`; `amountLabel` says "1 bone" / "5 bones"; labels, aria-labels, errors ("Not enough
  bones yet"), toasts and pushes say bones. The ⭐ currency mark in text is 🦴 (Video Games, checklist titles, "finished",
  push titles; Windows 10 has the glyph, checked); old ledger notes with ⭐ or 🎮 show as 🦴 (rewardsService.log). Routine
  step icons and the reward-icon default keep ⭐ (pictures, not the currency). Check script verify-bones.cjs in session
  555818109740's scratchpad.
- v0.8.246: **more apps for phones** (user: get their own Oil Country app onto a relative's phone at Christmas via a
  QR on the tablet). Any `<file>.apk` + `<file>.json` (`{"name": "Oil Country", "version": "0.2.0"}`) in a
  `phone-apps` folder next to the portable exe (= the deploy share `\\<tablet>\dist\phone-apps`; dev run:
  `build/phone-apps`) is listed in Settings → phones under "📲 More apps for phones", each with "Get it on a phone"
  (QR of `http://<lan>:8420/app/more/<file>.apk`, same dialog as Family Skyview: `DownloadQrDialog`). Served without a
  token (needed before any pairing); only listed bare names (`phoneApps.ts` `findPhoneApp`), re-read on every request,
  so copying a new APK + JSON onto the share updates it with no kiosk deploy. `companion:status.phoneApps`.
  Tests `tests/unit/phoneApps.test.ts`. Oil Country lives in `C:\Development\OilersApp` (`tools/share-to-tablet.mjs`
  copies its release APK there).
- v0.8.247: **those apps can update themselves** like Family Skyview: `GET /api/phone-apps` (no token: such apps are
  never paired) → `{apps: [{file, name, version, sizeBytes, path}]}`; the app finds its own `file`, compares versions
  and downloads `path`. Oil Country/"Grandpa's Oilers" (`update/Updater.kt`) checks it on every resume from the LAN
  address baked in at build time and shows an orange "A new version is ready" banner. Older tablets 404 it (app says
  it can't reach the tablet). Tests in `phoneApps.test.ts`.
- v0.8.248: **pictures in the family chat** (phone → tablet; the other phones see them too). Phone Chat: picture button
  beside Quiet/Ring → up to 10 from the gallery, shrunk by `shrinkPhoto` on picking, previewed with ✕; each goes as its
  own message (words with the first), and whatever didn't send stays in the box. `POST /api/chat-photos` (full pairing
  only) → `chat:send {text, photo}`; `text` may be empty only with a photo. Files: `userData/chat-photos`
  (`src/main/companion/chatPhotos.ts`), never the slideshow's folder. DB v21 `notes.photo` + `photo_ratio` (keeps the
  space while it loads). Tablet: `features/notes/ChatPhoto.tsx` via `osl-photo://chat/<name>`, tap = full screen. The
  pop-up now scrolls only its messages, so the answers and ✓ Seen stay on screen. Notifications say "📷 Photo" (no
  picture in them). Clear chat deletes the files; uploads never sent are swept after 24 h. **Backups hold the words, not
  the pictures.** Tests `chatPhotos.test.ts`, `scripts/e2e-chat-photos.mjs` (after `npm run build`). The tablet can't send any.
- v0.8.249: **Oilers game day on the screensaver** (user: just the Oilers, not the Seahawks/Elks). A card under
  Countdowns, top-right (both now in one `absolute top-2.5 right-6` flex column in the Screensaver; Countdowns lost its
  own wrapper), only on game days: before = "Oilers game tonight/today", EDM logo vs/@ opponent logo + name, start time,
  Canadian TV; live = red dot "Oilers · Live", score (Oilers always left), "2nd · 8:21" / "1st intermission"; final =
  "Oilers · Final", score, Win / Loss / "Win in OT" / "SO loss" (a win in amber with 🎉). Stays up until 4 am
  (`hockeyDay` = the date 4 h ago). Data: keyless NHL `api-web.nhle.com/v1/score/<date>` (same API family as the Oil
  Country app), parsed by `parseOilersGame` in NEW `src/shared/oilers.ts` (postponed/cancelled/unknown states = no card).
  NEW `main/services/oilersService.ts`: answer reused 20 s around/during a game, 15 min otherwise (`reuseFor`); NHL
  failure keeps that day's last answer and retries in a minute; team logos = `<ABBR>_dark.svg` (3:2 frame) fetched once
  and sent as data: URLs (CSP), `push:dataChanged` {domain:'oilers'} when one lands. Channel `oilers:today` (preload
  prefix 'oilers:'; not a companion channel); renderer `useOilersToday(enabled)` asks every 20 s, only while the
  screensaver is up (`ScreensaverOilers`, `data-oilers-card` + `data-oilers-state`). No setting to turn it off yet.
  Tests oilers.test.ts (13); check script verify-oilers.mjs (14, 1440×960, fake games via a replaced ipcMain handler)
  in session 638144322154's scratchpad.
- v0.8.90: header — kids' controller badges moved left (after the weather); the free space to their right is an
  issue line (`features/shell/IssueLine.tsx`, rules in `src/shared/kioskIssues.ts`): Google sign-in expired → calendar
  sync errors → calendars not updated for 30 min (Wi-Fi?) → backup failed/folder/no backup; first issue + "+N more",
  tap opens Settings on the right tab (`setSettingsOpen(true, tab)`). Replaces the gear's backup dot. Sign-in warning
  now set on 401 or `invalid_grant` (`isSignInRefused`) and cleared whenever that account's calendar pulls OK.
- v0.8.91: kids' controller badges back on the right — directly before the screen selector (after the Week/Month
  date controls) and now on every screen; gap-3 between them on Week/Month. The issue line is a container: under
  11rem (Week/Month with 3 kids) it shrinks to a ⚠ button (+count), still tappable. Measured at 1440px: header never overflows.
- v0.8.92: "Tmrw" shown as written (not TMRW) on the This week tile and the screensaver Next up card; other weekdays stay in capitals.
- v0.8.93: family notes. DB migration v4 `notes` (author_id plain id, expires_at for "until tonight" = end of the
  posting day in the device zone, done_at). `notesService` list/add/done; IPC `notes:*` (in the phone allowlist, not
  PIN-gated; push domain 'notes'). Kiosk: `features/notes/NotesStrip.tsx` sticky cards above the home tiles (two-tap
  Done; theme colours so dark mode reads), screensaver card lists up to 2 under Next up. Phone: Notes tab (text ≤280,
  From chips remembered in localStorage, Until tonight). The v2→v3 migration test is pinned with runMigrations(sqlite, 3).
- v0.8.94: notes are a centred pop-up instead (`features/notes/NoteOverlay.tsx`, z-[85]: over every screen and the
  screensaver, under the sleep screen; stops pointer events reaching the screensaver). Oldest first (also the phone
  list — `notesService.list` sorts ascending), "1 of N", two-tap Done moves to the next. The home strip and the screensaver card's note list were removed.
- v0.8.87: phone → slideshow photos. Companion "Photos" tab (`src/companion/src/pages/PhotosPage.tsx`, `api/photos.ts`):
- v0.8.95: a waiting note dings every 10 s (`lib/alarm.ts` now has per-purpose chime loops: timers 1.5 s, notes
  `NOTE_CHIME_MS`), silent while the sleep screen is up (`kioskStore.sleeping`, set by KioskOverlays). The window has
  `autoplayPolicy: 'no-user-gesture-required'` so it sounds with no tap since start.
- v0.8.96: **Video Games chores** — chore mode 'videogames' (like 'each': every picked kid does each task; tasks
  forced to 0 stars and left out of `getDay`). The day's Video Games tasks form a set per kid; rounds = the fewest
  times any of their tasks was done (repeatable via "Times that day"). DB migration v5 `video_game_rounds` (one row
  per kid/day/round, pending → approved). `syncRounds` runs on every complete/uncomplete: adds pending rounds, removes
  ones that no longer hold (taking back paid controllers). Approval (`chores:approveUnlock` with checklistId =
  `VIDEO_GAMES_SET_ID` + round) pays the reward, stored as settings key `chores.videoGamesStars` (default 60;
  `chores:videoGamesStars` / `setVideoGamesStars`, Settings → Chores "🎮 Video Games reward"). The set appears in
  `checklistsDay` as kind 'videogames' (ticks = done this round), status text via `src/shared/setProgress.ts`.
  Phone: editor option "🎮 Games", and the "Waiting for you" approvals card shows at the top of every tab.
  UI branches on `mode !== 'anyone'` (not `=== 'each'`) for per-kid behaviour.
- v0.8.97: Video Games set reward defaults to 60 (was 5).
- v0.8.98: "Everyone" is no longer offered in either chore editor (Whoever / 🎮 Video Games); an existing 'each'
  chore still shows it when edited so it isn't converted by accident. 'each' itself is unchanged (checklist items use it).
- v0.8.99: the kiosk "Who did it?" popup now finds a Video Games task / checklist item in `checklistsDay` (it only
  looked in `getDay`, which leaves them out), so its count updates live; same lookup on the phone. Home tile: Video
  Games shows only this set's x/y per kid, never "+N" (Chores tab and phone still show controllers earned).
- v0.8.100: home tile, Video Games task circles: part-way (1/2) = outline + initial in the kid's colour; complete
  (count ≥ times, e.g. 2/2) = filled in their colour with a white initial (`circle(..., white)`). Everyone chores unchanged.
- v0.8.101: header kid badges are buttons → `features/shell/UseTimeDialog.tsx` "Do you want to use your time?" Yes/No;
  Yes = `stars:useTime` (rewardsService.useTime: ledger entry −balance, reason 'redemption'; NOT PIN-gated since it only
  lowers a balance; no-op at 0). Toast "Enjoy your time, …". With 0 saved it just says so.
- v0.8.102: on-screen "Stars" → "Game time" (home tile + tile picker, Settings chore/reward/Video Games fields and help,
  backup text, phone card/editor, aria labels). Code identifiers (starsValue, stars:*, star_ledger) unchanged.
  the phone redraws each photo to ≤2560px JPEG on a canvas (drops EXIF/GPS, turns HEIC into JPEG) and POSTs raw bytes to
  `/api/photos` (bearer token; not the 64 KB JSON rpc). Server routes in companionServer.ts (`authorize()` shared with rpc):
  GET/POST /api/photos, GET /api/photos/:name/thumb (nativeImage thumbnail; phone shows it via blob: URL — CSP img-src
  allows blob:), DELETE /api/photos/:name. Store `src/main/companion/phonePhotos.ts` saves `phone-YYYYMMDD-HHmmss-xxxxxx.jpg`
  into "From phones" inside the screensaver folder (creates Pictures\OpenSkyLight as the folder if none); only those names
  can be fetched/deleted (`photoUpload.ts`: byte sniffing, 10 MB cap). Kiosk listPhotos includes the subfolder; ShuffleDeck
  puts photos new since the last list at the front of the next pass. `npm run build` also builds the companion
  (`build:companion`) — a bare `electron-vite build` leaves the phone app stale.
- v0.8.88: phone Photos tab deletes several at once — Select (or tap any photo) → tick → Select all/Cancel → bottom bar
  "Delete N photos" → "Tap again to delete N"; deletes one by one with progress.
- v0.8.65: chores done more than once a day — `chores.times` (DB migration v3: 0 = no limit; completions lose
  UNIQUE(chore,date,person)). Only Weekly/One time chores get "Times that day" (1–10 or No limit; Every day saves 1);
  it resets on each due day. `DayChoreDto.times` + `claims` (every tick, oldest first); done = reached times (≥1
  for no limit); `uncomplete` takes back the newest tick. Counted chores always open "Who did it?", which stays
  open (count, Undo last / per-person −, Done). Tile: one circle per time up to 5, else latest + open; `2/3`/`×6`.
  Shared helpers `src/shared/choreCount.ts`.
- v0.8.50: sleep (dark) screen clock + weather 1.5× bigger — 90px text, 108px icon, 50px high/low.

## Wishlist (not started)

Empty (the 2026-11-05 items are done or dropped).

## Release checklist

1. On the feature branch, bump the version first (`npm version X.Y.Z --no-git-tag-version`,
   above upstream's latest and our last release) so the tested exe reports it.
2. Green: `npm test`, `npm run typecheck`.
3. `npm run dist` → hand me `dist\OpenSkyLight 0.8.0.exe` to test on the Surface.
   **Wait for my approval.**
4. Merge to `main`, tag `vX.Y.Z`, push `main` and **only that tag**
   (`git push origin main vX.Y.Z` — never `--tags`, which would push upstream's tags).
5. Watch the Release workflow on the fork; confirm the release has both exes and `latest.yml`.

# RaceView

A zero-backend Formula 1 race replay and telemetry visualiser. Pre-processed race data is shipped as static JSON, so the whole app runs on GitHub Pages.

![RaceView following Max Verstappen through the first corners at Suzuka](docs/raceview.png)

![Las Vegas and its buildings from above, with both sidebars collapsed](docs/raceview-collapsed.png)

## What it does

- 3D circuit ribbon with real elevation (3× exaggeration), white track edge lines, an elevation curtain down to the ground, start/finish gantry, turn markers, and every car smoothly interpolated between one-second frames.
- The real surroundings of every circuit: grandstands, buildings, trees and gravel traps from OpenStreetMap, with barriers, kerbs, runoff, the pit lane and garages. Barriers, buildings, grandstands, garages and trees fade where they would hide the track. A loading screen stays up until the whole scene is drawn.
- Three-column desktop layout: live timing on the left, 3D track in the centre, events on the right; both sidebars stay visible and each collapses to a narrow rail.
- Phones use a bottom accordion: the track fills the screen, the timer and event headers dock above the playback bar, and only one panel expands at a time. The playback bar puts the timeline above every button.
- A **Scenic | Simple | Lap chart | Tyres** switch above the centre view. **Simple** shows the bare track; the browser remembers the choice between the two. The lap chart draws each driver's race position at the end of every lap completed so far, in team colours with a dashed line for a team's second driver. Click a line to select its driver, or a lap number (every fifth lap, or every tenth on a narrow screen) to seek to the leader's start of that lap. Click a selected line again to clear it. A camera button returns to the track.
- **Tyres** opens the tyre chart: one row per driver in race position order, with one bar for each stint so far, in the compound's colour and with its letter. Drivers who are out are dimmed at the bottom. Hover over a bar to read its compound, laps and the age of a used set, or select a driver to read all their stints in the line below the chart. Rows and lap numbers work like in the lap chart.
- Free, top-down, and selected-driver follow cameras. The free and top-down views work like a map: drag to move the track, scroll or pinch to zoom in on the place under the cursor or fingers, and right-drag, Ctrl- or Shift-drag, or drag two fingers to turn. Click a turn marker to go to that turn, and click the active camera button to see the whole circuit again. A compass beside the track card shows where north is in every camera view; in the free and top-down views, click it to turn north up without leaving the place. Selecting an event moves the camera only when its place is out of view. A short splash over the track shows the controls on each page load.
- Follow mode shows a compact car-telemetry panel with speed, gear, throttle, brake, DRS, lap, tyre, and pit count for the followed car.
- Live classification tower with the interval to the car ahead or the gap to the leader, position changes, team colours, tyre compound, pit count, and lap. Intervals under one second are highlighted.
- Overtake, pit-stop, and retirement feed with driver search, filters with race totals, selected-driver filtering, and click-to-seek to 15 seconds before an overtake, or three seconds before a pit stop or retirement.
- Larger playback bar with a 48 px play target, 44 px step targets, and a thicker timeline with a 20 px thumb.
- Shareable links: **Copy link** copies the race, playback time, and selected driver, as `?race=austin-2025&t=1834&driver=VER`. The address bar keeps the race and driver; unknown values are ignored.
- The local time at the circuit, such as `20:04 local time` in Las Vegas, in every camera view and never in the viewer's own time zone.
- The weather of the race: air and track temperature and wind below the track status, and in the Scenic style a grey sky, falling rain and a wet track that dries. Rain falls only while the replay plays, and not at all for viewers who ask their system for less motion. OpenF1 has no cloud cover, so a dry race always has a clear sky.
- Track status badge and timeline bands for green, yellow, safety car, VSC, and red flag intervals.
- Playback speed from 1× to 20×, −5 s / +5 s stepping, and a full-width scrubber with event ticks.
- Full keyboard control: Space play/pause, arrow-key driver and event navigation, focus-visible rings, a skip link, and live status announcements.
- Every race of the 2025 and 2026 seasons, plus Bahrain, Monaco, and Spa from 2024, in one season-grouped selector. A race whose source data is too incomplete to play back is listed with the reason. The search field in the selector finds a race by name, circuit, city, country, year, or round, such as `monza 2025`, `sao paulo`, `COTA`, or `2026 round 6`.

## Stack

React 19 · TypeScript · Vite · Tailwind CSS v4 · shadcn/ui (Base UI) · Three.js · React Three Fiber · drei

## Run locally

```bash
npm install
npm run dev
```

Race JSON is committed in `public/data/`, so no Python step is needed to run the app.

## Keyboard

- **Space** — play or pause. This is global, except while a select, slider, switch, tab, link, or text field is focused, where the control keeps its native Space behaviour.
- **↑ / ↓** — previous or next driver in the running order. Inside the timing tower the focus moves with the selection.
- **← / →** — previous or next overtake, pit, or retirement event. The replay seeks to 15 seconds before an overtake, or three seconds before a pit stop or retirement, and focuses the event card in the right sidebar.
- **Enter** — activate the focused button, tab, or link. Anywhere else (the 3D viewport, page background, or the main region) it toggles the follow view: follow the selected driver (or the leader if none is selected), then press Enter again to return to the previous camera.
- **T / Shift+T** — go to the next or previous turn, in the free and top-down views. A circuit without turn markers (Kuala Lumpur, Madring) has none to go to.
- **+ / −** — zoom in or out, in the free and top-down views.
- **N** — turn the view until north is up, in the same place, in the free and top-down views.
- **Home** — show the whole circuit again, in the free and top-down views.
- **Escape** — clear the selected driver and pinned event.
- **Sidebar collapse** — Tab to the collapse button in a sidebar header and press Enter; Tab to the rail button and press Enter to reopen it.
- **Tab** — move through the skip link, race selector, camera presets, view switch, 3D viewport and its compass (or the drivers and lap numbers of the lap chart or the tyre chart), timing tower, event feed, and playback controls.

The 3D viewport is focusable and labelled, the timing tower and event feed use focus-visible rings, and a polite live region announces the track status, selected driver, and pinned event.

## Data pipeline

The catalog currently covers **2023 and newer**, because telemetry comes from [OpenF1](https://openf1.org), which has no authentication and the same 3.7 Hz position feed. FastF1 supplies circuit corners through its anonymous MultiViewer integration. FastF1 telemetry itself is not used: current FastF1 versions require an F1TV login for the timing endpoints, and the project stays credential-free.

```bash
python3 -m venv scripts/.venv
scripts/.venv/bin/pip install -r scripts/requirements.txt
scripts/.venv/bin/python scripts/export_race_data.py --year 2024 --races "Bahrain,Monaco,Spa"
scripts/.venv/bin/python scripts/export_race_data.py --year 2025 --races all
```

Output goes to `public/data/`:

- `races.json` — the selector catalog, merged with existing entries so adding one race does not remove the others.
- `<race>-<year>.json` — metadata, track geometry and corners, one-second driver frames, each driver's stints, pits, overtakes, steward decisions, fastest laps, and track-status intervals. Its time data has the start of the race window in UTC and `gmtOffset`, the seconds the circuit's clock is ahead of UTC, from OpenF1's session. Its `weather` has about one sample a minute from OpenF1, from an hour before the start to 15 minutes after the finish: rain or none, air and track temperature in °C, and the wind in m/s with the direction it comes from.

A race whose source position feed is faulty still ships, with a **data warning** in its metadata: `track-shape` when over 20% of the track's steps don't move, or `car-positions` when a car's position freezes on over 10% of the frames where it reports speed. The replay shows a dismissible banner, the selector marks the race with ⚠, and `npm run validate:data` lists these races as warnings instead of failing. Hungaroring 2026 and Sakhir 2025 carry one today.

A completed race whose source data is too incomplete to play back has **no replay**. It has no race file; its entry in `races.json` gives the reason as `noReplay`: `positions-early` when the car positions stop within the first 15 minutes, `positions-late` when they stop later but before the flag, or `lap-times`. The selector shows the race disabled with that reason, and a link to it opens the latest race with a notice. Monaco 2026 is the only one today.

Caches live in `.cache/openf1/` and `.cache/fastf1/` and are ignored by git. Adding another race is the same command with another name, or `--races all` to add every completed race of a season; commit the regenerated JSON. `--missing` exports only races that have no replay yet and ignores the OpenF1 cache, and `--dry-run` lists what would be exported.

In CI, the **Refresh race data** workflow runs on a daily schedule. It reads the OpenF1 calendar of this season and the previous one, skips races that have not finished or were cancelled, exports only the ones without a replay, validates the JSON, and commits to `main`. Because a push made with the default `GITHUB_TOKEN` does not trigger other workflows, the job then dispatches the Pages deploy itself, so the site updates without a manual step. A race with incomplete source data is listed without a replay and retried every day. When a race fails for any other reason, the others are still published and the run fails, so the gap is visible on GitHub. To force a specific race to be re-exported, run **Actions → Refresh race data** with the year and a race name. Nothing runs locally: GitHub's scheduler starts the job on GitHub's runners. GitHub disables scheduled workflows after 60 days without repository activity, so after the winter break, run the workflow once manually.

### Scenery

`public/scenery/` has one file per circuit, shared by all of its races, and an `index.json` that lists them. A circuit without a file still works, with only the Simple view. To add one, put its rough location in `CIRCUITS` in the script and run:

```bash
scripts/.venv/bin/python scripts/export_scenery.py --circuits "Monza"
```

The script needs an exported race of that circuit. It lays the track on the mapped roads and stops if they do not match. Map data is cached in `.cache/osm/`; the public map server is often busy, so the script waits and tries again. This is not part of the daily refresh ([ADR 0008](docs/adr/0008-scenery-from-openstreetmap.md)).

### Payload shape

- Coordinates are decimetres; `z` is elevation. The frontend scales the track to a 100-unit scene and applies 3× vertical exaggeration. It also smooths the track height by distance and places cars on that smoothed surface. The track is drawn wider than it really is, so where two parts of the lap run side by side (Baku, Jeddah, Monaco) each one is trimmed on its inner side.
- Frames are one-second keyframes from the winner's start to the winner's chequered flag. The client interpolates positions, so playback stays smooth without shipping 3.7 Hz samples.
- Car telemetry uses the same one-second frames: speed in km/h, gear, throttle and brake from 0 to 100, and DRS. Missing, sentinel, and corrupt samples are `null`; a driver with no usable running telemetry omits the arrays entirely.
- Tyres use integer codes: `0` unknown, `1` soft, `2` medium, `3` hard, `4` intermediate, `5` wet.
- Each driver has a list of stints: the tyre code, the first and last lap, the race clock time at which the set was fitted, and its tyre age then (`null` if unknown). The frames' tyre values are filled from the stints, and a pit stop's `sameSet` says whether the car left on the set it came in on (`null` if unknown).
- Each race is roughly 3.2–7.5 MB raw (up to about 1.8 MB gzipped) and under the 8 MB validation limit; the 2026 season's 22-car grid and longer races produce the largest files.

## Verify

```bash
npm test                                              # unit tests, no build needed
scripts/.venv/bin/python -m unittest discover scripts # exporter unit tests
npm run build
npm run validate:data
npx playwright install chromium   # once
npm run test:e2e
```

`npm test` runs `tests/unit/` with Node's built-in `node:test`: intervals, gaps, laps behind and frozen feeds on small made-up circuits and on real races, plus lap chart positions, the tyre chart's rows and bars, track smoothing, bridges, side-by-side sections, the overview's framing, the map camera's drags, zooms, limits and turn to north, the chase camera's direction, the sun's position against values of the US Naval Observatory, the local time at the circuit, rain, clouds and the wet track over time, and scenery that stays off the road and out of the pit lane on every circuit. The Python tests cover overtake events, pit windows, pit durations, stints and the tyres of a pit stop (on real cases from the feed), data warnings, the steward message parser (on real race control strings) and fastest laps with hand-built inputs, the weather samples, the circuit's offset from GMT, and how the scenery is matched to the map. Both run in the **Unit tests** workflow on every pull request and push to `main`.

`test:e2e` builds the app, starts `vite preview`, checks playback, keyboard shortcuts, list navigation, driver search, sidebar collapse, larger control targets, camera switching, dragging, pinching and zooming the track, going to a turn, the compass, follow telemetry, event seeking, the scenery, its light by day and by night, its rain, its loading screen, the local time, the weather numbers, the lap chart, the tyre chart, shareable links, race switching, responsive layout, and fails on console or page errors.

## Deploy to GitHub Pages

1. Push the repository to GitHub with `main` as the default branch.
2. In **Settings → Pages**, set the source to **GitHub Actions**.
3. Push to `main`, or run **Actions → Deploy to GitHub Pages**.

`vite.config.ts` derives the base path from `GITHUB_REPOSITORY`, so the project site works under `https://<user>.github.io/<repo>/`. The deploy workflow only runs Node: it validates the committed JSON, builds, uploads `dist/`, and deploys. Python runs only in the refresh and unit test workflows.

## Architecture

- **Playback store**: a single requestAnimationFrame clock publishes a React snapshot at 20 Hz for the UI; the 3D scene reads the mutable clock directly and interpolates each driver's one-second keyframes, so the Canvas does not re-render at 60 Hz.
- **Position and events**: the exporter uses the official position feed, pairs one-place gains with the displaced driver, and filters pit windows, non-green status, lapped traffic, and duplicates. Corners come from FastF1's circuit metadata.
- **Map camera**: `src/lib/camera.ts` holds the geometry of the free and top-down views as plain functions without three.js, so Node can test it; `MapCamera.tsx` connects it to the pointer, wheel and keys. three's own orbit controls are not used: at a low tilt their zoom does not stay on the place under the cursor.
- **Sunlight**: `src/lib/sunlight.ts` calculates the sun's position and the light that belongs to its height, as plain functions that Node can test; `Sunlight.tsx` applies them to the scene. Shadows are drawn again only when the sun has moved. The Simple view uses the same lights at fixed strengths, so switching never prepares the materials again.
- **Weather**: `src/lib/weather.ts` turns the samples and the cars' tyres into clouds, rain and a wet track at any playback time, as plain functions. `overcast` in `sunlight.ts` greys the light, `Rain.tsx` draws the drops around the camera, and `wetTrack.ts` changes the material of the track and the pit lane.
- **Static data**: no API is called at runtime. The selected race JSON is lazy-loaded; with a full-season catalogue, other races are not prefetched.

Decisions are recorded in [docs/adr](docs/adr), and the domain vocabulary is in [GLOSSARY.md](GLOSSARY.md).

## Notes and limits

- **Intervals and gaps are calculated, not official.** The browser works them out from car positions: how long ago the other car passed the same point. They are usually within 0.2 s of the official feed, so they show one decimal. `—` means the time cannot be known: the opening seconds, a red flag, a broken or frozen position feed (most of Hungaroring 2026), or a moment when the order on track does not match the official order.
- **Overtakes are heuristic.** There is no official overtake feed. Position changes are paired with the displaced driver, then filtered for pit windows, non-green track status, lapped traffic, and duplicates. Expect occasional missed or extra events at race starts and restarts.
- **A pit stop's time is the pit exit.** OpenF1 dates each stop when the car leaves the pit lane, so the pit entry is one pit lane duration earlier. The pit window runs from 2 seconds before the entry to 14 seconds after the exit, where lost places return to their normal rate. A real overtake inside it is left out.
- **The pit stop's clock time decides when a tyre changes.** OpenF1's stints say which sets a driver used, but their lap numbers are often a lap off, and up to ten at Miami 2025. The pit stops' lap numbers can be wrong too, while their clock times are right. So the exporter matches each change of set to a pit stop on about the same lap, and changes the tyre at that stop's pit exit. If the laps are too far apart but as many changes as stops are left over, they pair in order, unless that would put a stop before an earlier one. A change without a recorded stop happens at the start of the feed's lap, which can be about one lap off, and no stop is invented for it.
- **A visit to the pit lane is not always a tyre change.** When the compound stays the same and the tyre age carries on within one lap, the car left on the same set: the event feed says "same tyres", and the stint goes on. The visit still counts as a pit. A visit that matches neither a change nor such a boundary shows no compounds, as most of the late stops at Kuala Lumpur 2026.
- **A tyre change on the first lap can be missing.** OpenF1 gives the first set of some drivers no laps (Monaco 2024 and 2025, Piastri at Montreal 2026). That set is left out, so the driver starts on the second one.
- **2025 Spa changes to slicks too early.** OpenF1 ends every driver's intermediate stint after lap 1, long before the first pit stops, and the replay follows it.
- **Stop durations are often missing.** Each pit stop carries a stop duration (stationary in the box) and a pit lane duration (entry to exit); OpenF1 frequently has no `stop_duration`, notably for all of 2024. A missing value is `null` and shows as `—`; the pit lane duration is never shown in its place.
- **Monaco 2024 has no red interval in the replay.** The red flag happened during the aborted start, before the classified race restarted; OpenF1's lap timeline starts at the restart. The status parser supports red flags for races where they fall inside the replay window.
- **Restart position feeds can glitch.** OpenF1's Monaco restart leaves one driver's location stale for roughly the first 30 seconds; the timing tower and event locations are unaffected.
- **Post-race penalties are not applied.** The replay shows on-track order, so Spa 2024 ends with Russell crossing first even though he was later disqualified.
- **Penalties and investigations are parsed from steward messages** ([ADR 0007](docs/adr/0007-penalties-parsed-from-steward-messages.md)). OpenF1 has no structured penalty feed, so the exporter reads the `FIA STEWARDS:` text. Noted incidents, reprimands, warnings and black-and-white flags are left out, and a message in an unfamiliar wording is skipped rather than guessed at. Decisions after the chequered flag sit on the last second of the replay.
- **Sector labels are approximate.** "Sector N Straight" is derived from thirds of the lap when an overtake is not near a mapped corner.
- **On most phones an open panel hides the local time in the follow view.** The track view is then too low for both the track card and the telemetry, so the telemetry covers the card. Closing the panel shows it again.
- **Collapsing a sidebar resets its local state.** The panel is unmounted, so its search, filters, and scroll position are fresh when reopened.
- **Car telemetry has gaps.** OpenF1 sends sentinel values for retired cars and occasionally drops samples. The exporter stores nulls, and the follow panel shows "No telemetry" or "Out" rather than inventing data. A 5-second feed outage is held at its last sample.
- **The lap chart ends at the winner's flag.** Only the winner completes the last lap inside the race window, so every other line stops at the driver's last completed lap before it.
- **The tyre chart leaves out a car that never moved.** The feed often gives such a driver a set of tyres for lap 1; the timing tower shows it, but the tyre chart's row stays empty.
- **Pre-start retirements.** A DNS or formation-lap retirement has no in-window location samples; the exporter holds the last known position. The car is removed at the green flag and its event reads "OUT at the start", because the data does not separate the two.
- **Retirements are derived.** The browser finds where each DNF's car stopped for good from the position and car feeds. If no stop is found, the event falls back to the end of the last completed lap. OpenF1 gives no reason for a retirement, so none is shown.
- **2025 Miami's lap feed starts at lap 26.** OpenF1 omits laps 2–25 and some lap start times. The exporter recovers the race start from the winner's official duration and interpolates the lap counter across the gap; positions and telemetry are unaffected. The lap chart's laps 2–25 are therefore estimates, and two drivers can share a position there.
- **2025 Spain has 19 starters.** Lance Stroll withdrew after qualifying, so that race file has 19 drivers; the validator accepts 19 to 22.
- **2026 has 22 drivers.** Eleven teams race, so the timing tower, validator, and position ranges cover 19 to 22 cars.
- **2026 Madring and Kuala Lumpur have no circuit metadata.** FastF1 does not publish corners for them yet, so those replays have no corner markers and overtake locations fall back to sector straights.
- **The 2026 Bahrain Grand Prix was held in Malaysia.** The April race at Sakhir was cancelled, and round 16 at Sepang was the "Bahrain Grand Prix in Malaysia". OpenF1 gives it the short name and the country Bahrain, so the exporter corrects both (`CORRECTIONS`).
- **Monaco 2026 has no replay yet.** OpenF1's car positions for that race end about six and a half minutes in (later samples are empty), and the exporter refuses a replay whose cars would freeze before the flag. The daily refresh retries it, so the replay appears if upstream fills the gap.
- **Scenery is as complete as the map.** Austin and Jeddah have no mapped trees, for example. Barriers, kerbs, runoff and the land are estimated, and so is the height of a building that has none on the map. Buildings over the road are left out ([ADR 0008](docs/adr/0008-scenery-from-openstreetmap.md)).
- **The clouds are an estimate.** The Scenic view places the sun from the race's start time and the circuit's location, so Las Vegas is dark and Abu Dhabi runs through sunset. The race data says when it rained but not when it was cloudy, so the sky is grey around the rain, and a dry race looks sunny even when it was overcast. The wet track is an estimate from the rain and the tyres.
- **Night lighting is not based on data.** The floodlighting is an even glow along the track without lamps, and which windows are lit means nothing. Shadows are longer than real ones, because heights are exaggerated.
- **The Scenic view needs a graphics chip.** Without one it runs at about 15 frames per second; the Simple view stays smooth.
- Only races where OpenF1 has telemetry (2023+) can be exported.

## Attribution

Telemetry: [OpenF1](https://openf1.org). Circuit metadata: [FastF1](https://docs.fastf1.dev) / [MultiViewer](https://multiviewer.app). Scenery: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the ODbL. This is an unofficial, non-commercial project and is not associated with Formula 1, the FIA, or any team. No official logos or broadcast material are included. Check the upstream data terms before redistributing derived data.

# R4N's desk, v0.2.0: what changed, sources, budgets and open questions

v0.1.0 (the first desk) is described in git history (`DESK-PLAN.md` before this version). This file
covers the v0.2.0 redesign: a real-scale desk seen from above, two song groups, closed jewel cases
only, one centred detail column, no interface sounds and no links to the archived pages.

## What changed

- **Catalog first.** `scripts/build-releases.mjs` writes `releases/catalog.json` (every published
  release with its cover size) and pre-renders the index into `index.html` between the
  `catalog:start` / `catalog:end` markers, with the same functions the page uses
  (`js/desk/markup.js`). The list, the two groups, each song's address and its links work before
  any 3D code loads, without WebGL and without JavaScript.
- **Two groups.** *R4N releases* / *Worked on* (NO: *R4N-utgivelser* / *Medvirket på*), from
  `category` in each `info.json` (`/^worked/i` → Worked on). Newest first. Shareable as `/` and
  `/?category=worked-on`. Switching is announced (`#announce`); an empty group says so and offers
  the way back.
- **Addresses and Back** (`js/desk/router.js`, `openSong`/`closeSong` in `js/desk/app.js`), following
  the data pack's history pseudocode. A detail entry carries `{r4n:"detail", hasDeskParent,
  returnGroup}`. Opened from the desk: one history entry, Back pops it. Opened from a link in a new
  tab (`cold`): the entry is replaced, `hasDeskParent:false`, so BACK / Escape lead to that group's
  desk on the site (replaceState), never off the site. Previous/Next replace (history doesn't grow)
  and stay in the group, wrapping. Malformed fragments (`#%`, broken UTF-8) and unknown slugs fall
  back to the desk; `decodeURIComponent` is guarded.
- **Removed from the desk:** every link to `/booking/` and `/tunnel/` (header, contact card,
  passport), the passport's link role (it is a passive prop now), every interface sound
  (`js/sound.js` is no longer imported by the desk; the mute button is gone), discs, open cases and
  the spill pile. `/tunnel/`, `/booking/`, `/new/`, `/projects/` still answer for old bookmarks.
- **Scene** (`js/desk/scene.js`, `js/desk/gear.js`): metres, desk 1.35 × 0.75 m. Camera 78° above
  the desk (12° from vertical), vertical FOV 30°, no roll, no drift. The corner-projection fitter
  takes the active footprints (LANDSCAPE box x ±0.69, z −0.39…0.38 plus speaker and mic heights;
  PORTRAIT box x −0.315…0.335, z ±0.30 when aspect < 0.95) and the measured header and dock insets
  (`setViewOffset`). Renders on demand only; one static shadow map; contact shadows instanced.
- **Cases.** One closed 142 × 125 × 10 mm jewel case per release (`caseGeometry`, `CASE`). The
  cover is contain-fitted onto the 120 mm insert on warm paper, never cropped (`coverCanvas`).
  Three places, per the data pack: a (−0.23, 0.06, −9°), b (0.02, 0.13, +5°), c (0.25, 0.04,
  +11°). More than three songs in a group: pages of three (bottom bar arrows).
- **Detail.** One centred column: the closed hero case, then a translucent card 12 px below it.
  Hero width `clamp(190px, …, 330px)` on phones, up to 390 px on desktop. In 3D, the real case flies
  to the DOM slot (`#sHero`): its pose is solved from the slot's screen rectangle at 0.24 m, so the
  drawn case and the HTML layout agree to about a pixel (checked); the room dims behind it. In the
  light view the HTML case (`.jcase`) is the hero.

## Gear: sources and confidence

| Object | Place (x, z, yaw) | Dimensions used | Source | Confidence |
|---|---|---|---|---|
| ADAM Audio D3V, pair | (∓0.52, −0.25, ±10° toe-in) | 115 W × 150 D × 200 H mm cabinet, ~240 mm on its stand | ADAM product page, reference photo | Box: published. Stand pitch, recess and control positions: estimated from the photo. Only the left (primary) speaker carries controls. |
| SSL 2 MKII | (0.27, −0.21, 4°) | 234 × 159 × 70 mm incl. knobs | SSL user guide | Box: published. Top-plate layout traced from the guide's top view; front/rear heights and slope estimated. |
| Razer Huntsman Mini | (−0.10, −0.22, 1.5°) | 293.6 × 103.5 × 36.8 mm; 60 % ANSI at 19.05 mm pitch | Recalled spec, standard pitch | **Re-check the outer dimensions**; row profile estimated. |
| RØDE PSA1+ with Shure SM7dB | clamp at the back left | arm reach 940 mm / 860 mm are limits, not link lengths; mic ≈ 205 mm with windscreen | RØDE data sheet; Shure product photo | Link lengths, pose and mic proportions estimated. |
| Audio-Technica M40x | (0.51, 0.13, −14°) | cup and band proportions | A-T catalogue drawings, reference photo | Estimated. |
| Passport | (−0.535, 0.20, 8°) | 88 × 125 × 5.5 mm | `assets/passport/` maps | Maps exact; a passive prop (its printed "BOOKING" is part of the existing artwork, not a link). |
| Jewel case | slots a/b/c | 142 × 125 × 10 mm, 120 mm insert, 21.5 mm hinge band | Data pack | Exact to the data pack. |

The reference photographs in the handoff were used for proportions only; none is in the
repository or the public build. Additional reference angles could not be fetched in this session.

## Camera review (74° / 78° / 82°)

Same desk, same fitter, desktop 1440 × 900 and phone 390 × 844 (SwiftShader):

| Elevation | Case widths, desktop (px) | Case widths, phone (px) | Notes |
|---|---|---|---|
| 74° | 160 / 151 / 163 | 94 / 88 / 95 | Most of the speaker fronts and mic body; cases visibly foreshortened. |
| **78° (kept)** | 162 / 152 / 165 | 94 / 89 / 96 | Speaker baffles and mic still read; covers near-square. |
| 82° | 162 / 153 / 165 | 94 / 89 / 96 | Speakers and mic flatten into boxes; no gain in cover size. |

Cover readability is the same within 1–2 px across the range, so the angle is chosen for product
identity: 78°, as the data pack starts from.

## Budgets and measurements

Lab only: headless Chromium, SwiftShader software WebGL, Linux container, `python3 -m http.server`
(no compression). Phone rows are viewport/touch emulation. Nothing here is GPU or device evidence.
Regenerate: `node scripts/desk-profile.mjs <url> out.json`.

| Load (5 cold / 3 warm, medians, range) | Transferred kB | FCP ms | LCP ms (element) | CLS | catalog-ready ms | first 3D frame ms |
|---|---|---|---|---|---|---|
| v0.1.0 desktop cold | 1287 (1287–1287) | 708 (676–728) | 1724 (1724–1740) (IMG.) | 0 | — | 10681.8 (10317.9–10806.9) |
| v0.1.0 desktop warm | 1 (1–1) | 136 (116–156) | 136 (116–156) (IMG.) | 0 | — | 3579.8 (3403.1–3709.7) |
| v0.1.0 phone cold | 1266 (1266–1266) | 704 (692–720) | 10100 (9888–10184) (zHere) | 0 | — | 10294.8 (10057.9–10420.1) |
| v0.1.0 phone warm | 1 (1–1) | 128 (112–132) | 3196 (2932–3356) (zHere) | 0 | — | 3390.1 (3089.3–3567.3) |
| v0.2.0 desktop cold | 1694 (1694–1694) | 736 (728–752) | 736 (728–752) (BUTTON.groups__btn) | 0 | 1940.4 (1916.1–2144) | 9365.5 (9293.6–9823.8) |
| v0.2.0 desktop warm | 0 (0–0) | 132 (120–144) | 132 (120–144) (BUTTON.groups__btn) | 0 | 364.6 (351.9–387.9) | 3802.5 (3629.3–3817.4) |
| v0.2.0 phone cold | 1371 (1371–1371) | 752 (736–764) | 752 (736–764) (BUTTON.groups__btn) | 0 | 1889.7 (1860.3–1918.7) | 8762.2 (8510.4–9219.6) |
| v0.2.0 phone warm | 0 (0–0) | 116 (116–140) | 116 (116–140) (BUTTON.groups__btn) | 0 | 356 (308.7–372) | 3017.5 (2730.7–3176.9) |

| v0.2.0 runtime | Desktop 1440 × 900 | Phone 390 × 844 (emulated) | Limit checked |
|---|---|---|---|
| Draw calls (main pass; shadow map drawn once) | 70 | 29 | ≤ 100 |
| Triangles | 43348 | 24540 | ≤ 220k |
| Estimated texture memory (MiB) | 61.9 | 51.3 | report |
| Textures before → after 30 open/close/switch cycles | 21 → 24 | 12 → 15 | no growth beyond the other group’s covers |
| Frames drawn in 15 s idle / after hide-show | 0 / 0 | 0 / 0 | 0 |
| Click → detail visible (ms, median, range) | 203 (136–1217) | 39 (35–572) | lab only |
| rAF intervals during the 30 cycles, SwiftShader (p50 / p95 / worst ms) | 16.7 / 516.6 / 616.7 | 16.7 / 116.7 / 183.4 | not GPU evidence |

Transferred bytes are uncompressed (the local server does not gzip; GitHub Pages does). v0.2.0
transfers more on a cold desktop load (+407 kB): the passport's cover maps (`assets/passport/`,
≈ 370 kB, of which the normal map is 288 kB and is skipped on low-power devices, hence the smaller
phone figure) load after the first 3D frame, plus `js/desk/gear.js` (45 kB). (The list's small
cases use `thumb.jpg` where the build made one; the 3D case still loads SVIKT's 176 kB cover.)
Its its largest paint is now the group switch in the HTML (≈ 0.74 s) instead of a cover
image or, on phones, the 3D zone label (≈ 10 s), because the catalog no longer waits for 3D.
Phone rows run at pixel ratio 1 because the renderer caps software rendering at 1; on a real phone
the cap is 1.25 (low-power) or 1.75.

## Verification

`node scripts/desk-check.mjs http://127.0.0.1:8123/`: 135 checks, all passing on this checkout.
Covered: group membership and order against the release folders; every listening link against its
`info.json`; the data pack's functional sequence on desktop and emulated phone (SVIKT → Next →
BACK; index → Escape focus; Worked on → AIYO MONTANA → Next ×2 → wrap; browser Back/Forward; group
switch from a detail; Norwegian); cold `/#aiyo-montana` → Next → Escape stays on the site; `#%`,
broken UTF-8, unknown slug, unknown category; `?light#svikt`; no legacy links; no AudioContext and no
sound files on any journey; no horizontal overflow at 1440, 390, 320 × 568 and 844 × 390; controls
clickable at their centre and ≥ 44 px; hero/card gap 8–16 px and centres within 4 px, for the HTML
slot and the drawn 3D case, also while the column scrolls; cover fit with corner-marker images
(square, landscape, portrait) and every real cover on the held case (correlation vs. its file,
not mirrored or flipped); no WebGL; context loss and restore; idle frames; player fixtures (play,
keep playing across a group switch, broken file with TRY AGAIN, title reopens the song); a failing
cover; 0, 1 and 7-release groups and a non-square cover; the page without JavaScript.

## Not tested (needs real hardware)

- Frame times, thermal behaviour and memory recovery on a real GPU, iPhone Safari or a mid-range
  Android phone (the data pack's device list). SwiftShader frame times say nothing about them.
- VoiceOver / TalkBack (roles, names, focus order and announcements were checked in the DOM only).
- First audio play after a cold load and audio interruption on a device (fixtures only; no song
  has a recording in the repository).
- Field metrics (INP, real LCP) need real-user data after release.

## Open fidelity questions

- Phone portrait: the desk is 0.75 m deep and the three cases need its full width, so a tall
  screen shows dark room above and below the desk. Keeping the data pack's slot positions, that
  space can only be filled by a different crop rule or by more desk (e.g. letting the notebook and
  passport reach into it) — a design decision.
- The PSA1+ arm reads as a near-horizontal bar from above; a real photo of R4N's clamp position and
  elbow would settle its pose.
- Huntsman Mini outer dimensions are from memory; SM7dB and M40x proportions are estimated.
- In the detail view, a case on the desk right next to the card is lit by the hero light as well
  and reads slightly brighter than the dimmed room.

# 3D: landing page, viewer and editor plan

Status: proposal plus a first shipped piece. Mock-up: `docs/mockups/3d-hero.html` (with `live-tour-card.mp4`).

## Already built in this branch

The exported 3D tour (`src/features/tour3d/tour-template.html`) now has:

- **Drill-down reveal.** Holes drill from their collars as the ground turns to glass (11 s to 18.5 s of the 32 s loop), rippling out from the middle of the program. Grade runs grow with their hole. Paused, scrolled or reduced-motion viewers see every hole at once. On by default; `config.drillReveal: false` turns it off. `S3D.holdGrow(v)` freezes it for frame-by-frame renders.
- **Night look** (`config.theme: 'night'`): the mock-up's style on real data. Dark ground, dimmed satellite or a stylised contour surface, glowing claim lines, emissive grade runs with an additive halo, fresnel-glow envelopes, block edges, floor grid, dark UI panels.
- Export dialog: **Look** (Light / Night) and **Drill the holes down during the tour** checkbox.
- Package validation accepts the two new config keys; CSP hashes regenerated. All 4,317 tests pass.

So yes, the mock-up is buildable: the same Three version, the same techniques, now running on a real issuer's tour.

## 1. /3d landing page

**Problem:** `/3d` opens straight into the editor (4 tabs, 112 controls). First-time visitors see a form, not what they get.

**Page:** one full-screen live tour of the fictional Example Ridge project, one headline, one button.

- Headline: "Put investors inside your drill program."
- Line: "Upload collars, surveys and assays. Get a 3D tour you can embed on your site, plus figures sized for your news release and deck."
- Button: **Create your 3D map →** (the only filled button)
- Under it: "Free to build and export. Runs in your browser, no install."

Loop (23 s): District (claims glow, 0–2.5 s) → Drilling (holes drill down, done by 5.5 s) → Below surface (shell, three intercept callouts) → back. Drag to look around; chapter labels jump.

Below the fold: "One upload, three things to publish": live tour (looping clip), release figures, cross-section A–A′. Then the button again.

**Routing:** a landing layer on the same page. Show it only to visitors with no `?property=`, share/embed mode, local backup or signed-in recent figure. The button reveals the editor with the sample loaded (`/3d#start`). Every existing link keeps working.

**Scene source:** render Example Ridge through the real tour engine in night look with a hero mode (no chrome, hero keyframes), not the hand-built mock-up geometry.

**Data:** fictional only. Never put a client's tour (Apex/Rift, Miata) on a marketing page without written permission.

## 2. Homepage motion (fast)

- Replace the static "3D drilling figures" card image with a **muted looping MP4/WebM**, about 4 s, rendered frame by frame from the tour (`holdGrow` + `seek`), top-down start, dive in, holes drill down. The mock-up clip is 131 KB at 640 px.
- `preload="metadata"`, poster JPEG first (17 KB), `playsinline muted loop`. Start playback only when the card scrolls into view (IntersectionObserver). Paused for reduced motion.
- No GIF: an equivalent GIF is 10–20× larger and has 256 colours.
- Optional later: the same clip at 1280 px as a homepage hero strip.

## 3. What to add to the viewer (from Miata Metals' exploration.site tour)

Their viewer opens on a cover ("Sela Creek · 14 scenes · about 2 min", **Play the story** / **Explore the model**), then plays scenes with captions and voice narration. Features found in their viewer:

| Their feature | Add? | Why |
|---|---|---|
| Story cover with two buttons (play / explore) | **Yes** | Clear first choice for investors. Our tour autoplays with no entry point. |
| Scenes with a caption per scene | **Yes, captions only** | Our 3 tabs become editable chapters. No narration. |
| Voice narration | **No** | Not wanted. |
| Callouts with leader lines kept across scenes | **Yes** | Our intercept callouts exist in figures but not in the tour. Biggest gap. |
| Slice / section cut through the model | **Yes, simple** | One "Section A–A′" chapter that cuts the block, using our existing section. |
| Measure tool | Later | Useful for geologists, not investors. |
| Photo or video on a scene (core photos, rig) | **Yes** | Core photos next to an intercept are persuasive and easy to add. |
| Lithology columns, geophysics, rock samples | Later | Editor already has geology/geophysics; bring to tour after callouts. |
| Export movie / export deck | **Movie yes** | Same frame renderer as the homepage clip. Deck later. |
| North-up reset, double-click recentre | **Yes** | Small, fixes "I'm lost" moments. |
| Kriging / grade shell options | No | Ours already labels the shell as exploratory; keep it simple. |

Their weak spots to avoid: many small edit pencils and controls on the public view, a long 14-scene story, narration on by default.

## 4. Simpler editor (same feel as the landing)

**Phase 1 shipped:** Simple mode (`src/three-d/simple-run.js`), on by default for people. Three steps (Add data, Look, Publish); Look is the Brand step with the terrain palette on top and a Fine-tune link to the full Layout step; Publish opens with Live tour / Release figure / Cross-section cards that press the editor's own export buttons. "All settings" in the header restores the four-step editor and is remembered. Points 4–6 below are next.

Today: 4 tabs (Data, Brand, Layout, Export), 112 inputs, 15 collapsible sections. Plan:

1. **Big preview, small panel.** The 3D view takes the screen; the panel is a slim column with one primary button at a time.
2. **Three steps, plain words:** *Add your data* → *Pick a look* → *Publish*.
   - *Add your data:* one drop zone. Auto-detect collars, surveys, assays and CRS; show a green check per file and one line for anything missing. Column mapping only when detection fails.
   - *Pick a look:* three large visual presets (Light, Night, Satellite) plus logo and colour. Nothing else on screen.
   - *Publish:* three cards matching the homepage: Live tour link, Release figure (PNG sizes), Cross-section.
3. **Everything else moves to "Fine-tune"**, one drawer grouped as Terrain, Grades, Labels, Sections, Advanced. Same controls, out of the first path.
4. **Smart defaults** so most users never open Fine-tune: grade bins from the data, callouts on the top 3 intercepts, drill-down on, north arrow and scale on.
5. **Edit on the model:** click a callout to edit its text; drag it to move. Fewer form fields.
6. **Plain labels:** no jargon on the first path ("Grade shell" → "Show the higher-grade zone").

Test with 3 people who haven't used it: time to first tour link, and where they hesitate.

## 5. Build order

1. ✅ Drill-down reveal + night look in the tour engine.
2. ✅ /3d landing layer (`src/three-d/landing*.js`, decision in `public/3d/mode.js`), lazy scene, poster, analytics (`three_d_landing` with action viewed / cta / chapter / drag).
3. ✅ Homepage card clip, 6 s, holes drilling from 0.8 s and all down by 2.6 s (`scripts/render-3d-landing-clip.mjs`).
4. Swap the landing's procedural Example Ridge for the real tour engine in hero mode.
5. Tour: cover screen (Play / Explore), intercept callouts, captions per chapter, north-up reset.
6. Editor simplification (steps 1–6 above), behind a flag, then usability test.
7. Section chapter, scene photos, movie export.

## Performance rules (landing and homepage)

- Headline and button are HTML and paint first (LCP). Poster image behind them; 3D fades in after first paint.
- Pixel ratio cap 2 (1.5 on phones); pause off screen and in hidden tabs.
- Reduced motion: still frame, no autoplay. No WebGL: poster stays.
- Drop the halo pass if frame rate stays under 40 fps.
- Add the landing to `scripts/check-budgets.mjs`.

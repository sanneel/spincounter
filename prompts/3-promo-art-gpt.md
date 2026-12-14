# Prompt for GPT image generation: SpinCounter promotion art

Paste the "Direction" block first, then ask for one asset at a time from the list. Generate each asset as its own image. Give the size exactly as written: GPT makes 1536×1024, 1024×1536 or 1024×1024, and we crop afterwards.

---

## Direction (paste this first)

You are making illustrations for SpinCounter, a dark, bold website where adults play Counter-Strike 2 matches. Every image is pure illustration. Headings, numbers and buttons are added later in HTML.

Look:
- Cinematic digital painting with a hard edge. The finish is semi-real, not cartoon or anime.
- Gritty film grain, rim light, smoke and ember sparks.
- Background: near-black (#050505 to #141210), fading to pure black at the left edge.
- One strong accent colour per image (given with each asset), plus warm white highlights (#fff4e6). No rainbow palettes.
- Lighting comes from the right side and from behind the subject. The left 40% of the frame stays dark and empty, because text sits there.
- Subjects are original tactical operators: adults clearly 25 or older, in modern counter-terrorist or terrorist gear (plate carriers, gloves, balaclavas or headsets). Faces are serious, focused or confident.
- Props come from our world: casino chips with a plain rim and no numbers, a segmented prize wheel, crates, metal, concrete, a muzzle glow kept out of frame.

Never include:
- Any text, letters, numbers, logos, watermarks, signatures or UI.
- Counter-Strike, Valve, FACEIT or Steam logos, or copies of real CS2 agent skins and named characters.
- Real people or streamers' faces.
- Anyone who looks under 25, school or youth themes, or a cute or toy-like style.
- Piles of cash, banknotes, gold bars, champagne, luxury cars, or anything that says "get rich".
- Blood or gore. Weapons pointed at the viewer.
- Slot machines, roulette tables or playing cards: we are not a casino.

---

## Assets

### A. Lobby banner slides (the promotions carousel on the home page)

The slide shows the art on the right half at a 2:1 ratio, up to 770 px tall on sharp screens. The left edge of the art fades into black.

- **Generate at:** 1536×1024. Keep everything important inside the middle band (rows 128 to 896), so we can crop to 1536×768.
- **Composition:** the subject sits in the right 60% and nothing important is in the left 25%.
- **Deliver as:** PNG. We convert to WebP 1540×770 and save it to `public/assets/banners/<name>.webp`.

1. **Invite** (referral program), accent cyan #3fd2ff. Two operators from different teams stand shoulder to shoulder. One flicks a glowing chip toward the other, and the chip leaves a light trail. The mood is mutual respect, not celebration.
2. **Cup** (weekly 5v5 cup), accent gold #ffbf48. A five-person squad as a low-angle silhouette in a smoky arena tunnel, backlit. A large original trophy floats behind them: a faceted metal cup with a wheel motif in its base, not a real-world trophy.
3. **Creators** (streamer codes), accent magenta #ff3fa4. One operator in a gaming headset is lit by monitor glow and a ring light out of frame. Blurred stream-room lights are behind them, and there is no visible screen content.
4. **Rakeback** (a share of the house edge returned weekly), accent orange #ff681d. A prize wheel shown edge-on, throwing a spiral of chips back toward the viewer's side. The chips are motion-blurred, with ember sparks.
5. **Missions** (optional; only if we build daily missions), accent green #6dff8a. A gloved hand turns a metal dial or token with three lit notches. Close-up, shallow depth of field.

### B. Cut-outs for panels (profile, wallet, cups page)

- **Generate at:** 1024×1024 on a **transparent background**. If transparency isn't available, use a flat #000000 background and we remove it.
- **Deliver as:** PNG with transparency. We save it at 512×512 to `public/assets/promo/<name>.png`.

6. **chip-invite**: one casino chip at three-quarter view, cyan rim inlays, no numbers.
7. **chip-bonus**: the same chip design with an orange rim and a faint heat glow. This is the bonus balance marker.
8. **cup-trophy**: the trophy from asset 2 on its own, front three-quarter view.
9. **creator-badge-frame**: an empty, angular metal frame with a magenta edge light. A creator's own avatar goes inside, so the centre must be empty and transparent.

### C. Cup page header

10. **cup-header**, accent gold #ffbf48.
    - **Generate at:** 1536×1024. We crop to 1536×512 (3:1), so keep the subject in rows 256 to 768.
    - **Subject:** two five-person squads facing each other across a dark arena floor, in silhouette with rim light. The trophy glows faintly between them, high in the frame.
    - **Deliver as:** WebP 1920×640, saved as `public/assets/banners/cup-header.webp`.

### C2. Promotions page header

11. **promo-hero**, accent orange #ff681d.
    - **Generate at:** 1536×1024. We crop to 3:1, so keep the subject in rows 256 to 768 and in the right 60%.
    - **Subject:** four operators from both sides stand in a loose line, backlit, with a giant segmented prize wheel glowing behind them like a sunset. Smoke, embers, low camera.
    - **Deliver as:** WebP 1920×640, saved as `public/assets/promo/promo-hero.webp`.

### D. Animation (optional)

Our banners also play as short loops (`public/assets/clips/banner-<name>.mp4`; see CLIPS.md). For any banner above, make a second image the same in every way except one small change: chip trail further along, smoke shifted, or a light flickering. That gives the video tool two keyframes. The loop is 1540×770, 6 to 8 seconds, with no camera move.

---

## No art, on purpose

- **Responsible play, age check, limits, self-exclusion:** these stay plain text and controls on a dark card. No illustrations, so nothing on them looks like a promotion.
- **Partner offer (jack.com):** use only the banners jack.com supplies, or ours after their written approval (clause 2.10 of their affiliate terms). Don't generate jack.com art.
- **Icons:** the sidebar and button icons stay as our own SVG in `public/app.js`. Don't use GPT for icons.

## Checklist before an image goes on the site

- No text, numbers or logos have crept in. Look closely at chips and gear patches.
- Everyone looks clearly adult (25+).
- The left 25% is dark enough for white headings.
- It reads at 320 px wide (phone) as well as at full width.

# Lobby clips

The active banner loops silently while visible, including on desktop. Switching slides stops the previous clip. Leaving the tab or opening the mobile drawer pauses playback. Reduced motion keeps still pictures throughout.

The 18 local MP4 files are included in public/assets/clips/. The 5v5 host map picker shares its six clips with the match cards. If a clip is missing, its card keeps the still picture.

## Adding a clip

1. Name the file exactly as in the tables below, for example `card-1v1.mp4`.
2. Put it in `public/assets/clips/`.
3. Commit, push and deploy. The server reads that folder when it starts, so a new clip shows up after the next deploy (or a local restart).

Desktop mode and match clips load on hover or keyboard focus. On touch screens they load when the card is at least 60% visible.

## File format

| | |
|---|---|
| Container | `.mp4`: H.264 video, **no audio track**. `.webm` (VP9) also works, but not on older iPhones, so use `.mp4`. |
| Length | 3 to 5 seconds for cards or 8 to 10 seconds for banners, made to **loop seamlessly**: the last frame flows into the first. |
| Frame rate | 24 or 30 fps |
| First frame | Close to the still picture the card already shows, so the switch is invisible. Image-to-video tools do this when you give them the still as the start frame. |
| Web-ready | "Fast start" (the index at the front of the file). HandBrake: tick *Web Optimized*. |

If you have ffmpeg, this turns any export into a ready file (change the size per slot):

```
ffmpeg -i input.mov -an -vf "scale=640:360:force_original_aspect_ratio=increase,crop=640:360,fps=30" -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 26 -preset slow -movflags +faststart card-1v1.mp4
```

## The clips

The text, badges and buttons are drawn on top of the video by the site. Leave the bottom-left of mode cards and the top-left corner of match cards calm, and never put text in the video.

### Banner: 1280 × 640 (2:1), up to about 2.5 MB

The video sits in the right half of the banner, behind a soft fade on its left edge. Keep the subject in the right two-thirds of the frame.

| File | Still it starts from | Idea |
|---|---|---|
| `banner-ignition.mp4` | `public/assets/banners/Pack.png` | The operator turns his head slightly, embers drift up, light flickers across the skin pack, which glints as it rotates a few degrees. |
| `banner-tiger.mp4` | top half of `duo1.png` | Slow push-in, breathing, warm orange rim light pulsing. |
| `banner-frost.mp4` | bottom half of `duo1.png` | Cold breath, frost particles, blue rim light. |
| `banner-phantom.mp4` | top half of `duo2.png` | Purple smoke curling past, a slow head turn. |
| `banner-champion.mp4` | bottom half of `duo2.png` | Gold sparks, confident small nod. |
| `banner-inferno.mp4` | top half of `duo3.png` | Heat haze, flames flickering in the background. |
| `banner-arctic.mp4` | bottom half of `duo3.png` | Snow drifting, light wind on the gear. |

These clips belong to the deposit bonus slides, which are kept in `public/promo.js` but not shown now. The lobby shows the 1v1 and 5v5 slides (`matches`). The slide names in `public/promo.js` decide the clip names: a new offer called "Night Ops" would use `banner-night-ops.mp4`.

### Game-mode cards: 640 × 360 (16:9), up to about 600 KB

The card is a bit wider than 16:9, so a little of the top and bottom is cropped. Keep the subject in the middle-right, with a dark background (the site darkens the bottom for the text).

| File | Still it starts from | Idea |
|---|---|---|
| `mode-spincounter.mp4` | `public/assets/agents/darryl_royale.png` | The SpinCounter agent steps forward and the camera slowly circles; orange light. |
| `mode-1v1.mp4` | `public/assets/agents/ava.png` | The operator raises her rifle and aims; a quick muzzle flash at the end, then back to the start. |
| `mode-5v5.mp4` | the five agents in `public/assets/agents/` | The squad walks toward the camera in slow motion, smoke behind them. |

### Match cards: 640 × 360 (16:9), up to about 600 KB

The card picture is wider still (about 2.2:1): keep the action in the middle band of the frame.

| File | Shows on | Idea |
|---|---|---|
| `card-spincounter.mp4` | every SpinCounter card | The SpinCounter mark (the four-part disc) spins on an orange background and settles back to the still position. |
| `card-1v1.mp4` | every 1v1 card (aim_map) | Two players face off in a bare aim-training arena: flat grey floor, crates, a single flash as one fires. There is no aim_map picture yet, so this one is new artwork. |
| `map-dust2.mp4` | 5v5 on Dust II | Slow drift across the map's famous corridor or Long A. |
| `map-mirage.mp4` | 5v5 on Mirage | Drift across A site or the palace. |
| `map-inferno.mp4` | 5v5 on Inferno | Banana or the church square. |
| `map-nuke.mp4` | 5v5 on Nuke | The silos outside, slow pan. |
| `map-ancient.mp4` | 5v5 on Ancient | The temple courtyard. |
| `map-anubis.mp4` | 5v5 on Anubis | Sunlit sandstone passage. The matching still is in public/assets/maps/anubis.jpg. |

A new 5v5 map in `maps.json` uses `map-` and its name in lower case, letters and digits only ("Dust II" is `dust2`).

## Making them

- **AI image-to-video** (Runway, Kling, Veo and similar): give the tool the still as the first frame and a short prompt from the tables above, then ask for a seamless loop. Generate a few and keep the one that loops cleanly.
- **Your own recording in CS2**, for the map cards: record a slow camera move with the demo viewer or spectator mode. Map art belongs to Valve, and aim_map to its workshop author, so check the terms before using it on a site with deposits.
- **A motion designer**: the cleanest result and clear rights.

Do not cut clips from Valve's trailers. The agent and map stills are already Valve artwork, and their commercial use has not been cleared (see the handoff kit's notes).

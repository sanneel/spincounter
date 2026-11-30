Dr. Unslopovich's diagnosis
Verdict: On a phone the player cannot see their own seat or their own name in the bracket, because a header rule hides everything with the class `me`.
Stack: Plain HTML, CSS and JavaScript (public/), Node server; web app, phone and desktop.
Reviewed: Lobby (pick mode, format, entry, sign in or play) and the table room (seats, ready, bots). Running app on the local mock server, 375 wide light and dark, 1280 wide dark. Not checked at 768, 1920 or 200% zoom.
Score: 17/24 Outpatient  Task path 2 · Truth 3 · Native fit 3 · States 3 · Access 2 · Specificity 4
Performance: Not profiled. Static leads: every open tab polls /api/state every 2 seconds (app.js), which adds up with many viewers; assets are small (app.js 35 KB, style.css 25 KB, hero images 48 KB and 34 KB).

Critical
- public/style.css:393 `.brand span,.me,#faceitBox{display:none}` under 560px hides every element with class `me`, not only the header chip: the player's own seat (`.rseat.me`, with its Ready or Waiting state) and their name in the bracket (`.bm-side.me`) disappear on phones. Seen at 375 wide: Semifinal A shows only "+ Add bot" while the player is seated there. -> Target the header chip only: `#meChip` (or `a.me`) instead of `.me`.
- public/style.css:368 `.me strong{display:none}` under 960px hides the `<strong>` name inside the player's own seat (`.rseat.me .rname`) on tablets and phones. -> `#meChip strong{display:none}`.

Noticeable
- public/style.css (primary button) White text on the orange primary buttons measures 3.97:1 at 14 to 15px ("Sign in with Steam", "Sign in with Steam to play"); body-size text needs 4.5:1. -> Darken the button orange a step or make the label 18.66px bold or larger.

Minor
- Mode switch buttons (SpinCounter / Classic) are 36px tall; the other choices are 44px or more. -> Make them 44px.
- On phones, signed out, "Sign in with Steam" appears twice on the first screen (header and the play panel). -> Drop the header one under 560px.
- Table room: "Waiting" badge, "Waiting for players" heading and the step bar's "Lobby" all say the same thing; on a phone the seats start at the fold. -> Keep the step bar and the panel heading, drop the badge, so the seats come up.
- Table facts ("$10 entry", "2 of 4 players", "Map: aim_map") are pills although none is a status. -> Plain text separated by dots.

Ask first
- The table room has no URL of its own (location.hash is empty), so a table link cannot be shared with a friend and the browser back button does not mean "back to tables". -> Give the room a route such as `#/table/<id>`; this changes navigation.

Waived
- Prices in dollars while the site runs on test points: the user chose dollars, and the footer states that test points have no cash value.
- Real CS2 agent images in the play panel: supplied and chosen by the user.

Worth keeping
- Real controls throughout: buttons with aria-pressed for every choice, a theme switch with a spoken label, hash routes for Play, Matches and Profile, a status live region, a visible focus ring in the brand orange, and a reduced-motion fallback.
- Honest states: "No one is waiting right now", the queue position, the server-starting line, and errors that say what happened and that entries were refunded.
- It looks like this product: orange on black, condensed display type, CS2 agents, the four-step match bar.
- No horizontal scroll at 375; the detector found no code-level tells in public/.

Not checked
- Performance (not profiled).
- 768 and 1920 wide, 200% zoom, and a screen reader pass.
- Keyboard-only walk through the create, ready and connect steps.
- The live site (this ran on the local mock server with test logins).

Treatment (same day)
- style.css: the header rules now target `#meChip` only, so the player's own seat and bracket name show on phones and tablets (checked at 375: own seat and name visible).
- style.css: filled orange controls use a darker fill `--accent-fill` #c93a07 (white text 5.13:1 in light and dark, was 3.97:1); the brand orange stays on lines and accents.
- style.css: mode switch buttons 44px tall; header "Sign in with Steam" hidden under 560px (the play panel keeps its own); table facts are plain text with dots.
- app.js: the "Waiting" badge is hidden while seats fill.
- Table link: the room lives at `#/table/<id>`; "Copy table link" in the room; a shared link shows that table first with Join; browser back from a table asks "Leave this table? Your entry comes back." before giving up a seat; a running match cannot be left. New route GET /api/table/<id> (open tables only).
- Detector re-run on public/: no findings. Test suite: 43 of 43 pass.
New score: 21/24 Discharged  Task path 3 · Truth 3 · Native fit 4 · States 3 · Access 4 · Specificity 4
Still not checked: 768 and 1920 wide, 200% zoom, screen reader, keyboard-only walk, live site.

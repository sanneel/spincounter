# SpinBracket plugin (one-server Spin Counter bracket)

Runs a 4-player Spin Counter 1v1 bracket on **one** CS2 server, without reloading:

1. All 4 players join the same server. Semifinal A is player 1 vs 2, semifinal B is 3 vs 4.
2. On the two-arena map (`aim_spin_switch`) both semifinals run at the same time. On any other map B plays after A.
3. A semifinal loser is kicked and cannot rejoin. The two winners play the final (arena 1). Every match is first to N round wins; the site sends N (SPIN_FIRST_TO, default 13).

The website boots the server, then sends `spin_bracket_load_url "<config url>" "Authorization" "Bearer <token>"` to the
console. The plugin fetches the bracket (players, map, rules), changes to the table's map (e.g. aim_map,
workshop 3084291314), kicks anyone not in the bracket, and reports every match start and result back to the website,
which keeps the bracket and pays the prize. While a bracket runs the plugin unloads MatchZy and loads it back after.

## Install on DatHost
1. DatHost panel → your CS2 server → **Files**.
2. Open `game/csgo/addons/counterstrikesharp/plugins/` (MatchZy is already in there).
3. Create a folder **`SpinBracket`** and upload `dist/SpinBracket/SpinBracket.dll` into it.
4. Restart the server once. In the console you should see `[SpinBracket] loaded`. When updating, replace the DLL and restart again.

## Turn it on in the website
Render → Environment → add `SPIN_BRACKET_ONE_SERVER` = `yes` → Save, rebuild and deploy.
Spin Counter 1v1 / 1v1 AWP tables then run the whole bracket on one server. Other tables still use MatchZy.

## The two-arena map (0.6.0)
The plugin recognizes the map by its file name, `aim_spin_switch`; do not rename it. Arena 1 is at y = -6144, arena 2 at y = 6144,
T spawns at x = -704 and CT at x = 704 in both (constants at the top of `TwinCourts.cs`).

- CS2's own rounds are switched off. Each arena runs its own duels: 2 s freeze, fight, point, 2 s after the kill both are placed again.
- Both dead: the duel is played again. After 60 seconds more health wins the duel; equal health plays it again.
- The CS2 scoreboard mixes both arenas, so each player gets their own score on screen and in chat before every duel.
- Both semifinals start once all four players are on the server, or after 5 minutes with whoever is there: a missing player forfeits. Players cannot see or hear the other pair.
- The final starts 5 seconds after the second semifinal ends. A finalist who is not on the server has 2 minutes to come back.
- A missing rifle or AWP is given again during the freeze and once more when the duel starts. It never cancels the bracket: a player who drops the gun on purpose must not get a refund.
- Test bots are not supported on this map: the bracket is canceled and refunded.

**Order of installing:** deploy the website first, then the plugin right after, with no SpinCounter table open in between. An older website refuses the result of overlapping semifinals, and an older plugin cannot run this map. `SPIN_BRACKET_ONE_SERVER=yes` must be on: without it MatchZy runs the matches and puts the two players in different arenas. Use 0.6.0 for this map, not 0.5.0: the website takes two semifinals at once only from a plugin that reports two arenas.
**Map setting:** give SpinCounter the map with its own entry in `maps.json`, and keep the one-arena map for normal 1v1 tables
(MatchZy would spawn the two players in different arenas):
`{ "name": "Two arenas", "map": "3866356163", "formats": ["1v1", "1v1awp"], "kinds": ["spin"] }`

## During a match
- If a player of a running match leaves, that match pauses (on the two-arena map the other arena plays on); they have 90 seconds to come back (3 minutes in total per match), then the opponent wins it.
- Players have 5 minutes to join for the first match and 2 minutes for each later one. Whoever is not on the server by then forfeits.
- If neither player of a semifinal is there, the winner of the other semifinal takes the prize. If nobody is left, the site splits the prize between the players who were still in. Nothing is refunded, so nobody gains by skipping a bad spin.
- The loser of a semifinal is removed from the server and cannot rejoin until the bracket ends.
- Players cannot choose a team themselves while a bracket runs.

## 1v1 matches run by MatchZy (0.4.0)
MatchZy waits forever for a missing player. So the site also sends `spin_watch_url` for 1v1 matches: after 5 minutes the plugin reports who is on the server, and the missing player forfeits. If nobody is there, both entries go back. The server then restarts to clear MatchZy. This needs SpinBracket on every server that hosts 1v1. 5v5 has no automatic forfeit.

## Test bots (0.3.0)
The site host can press "+ Add bot" on an empty seat of a Spin Counter 1v1 / 1v1 AWP table. Bots pay no entry, and a prize a bot wins is not paid.
On the server the plugin adds a CS2 bot (`bot_add_t` / `bot_add_ct`) for each bot seat of the match being played, and removes them after it.
Two bots in one match play it out by themselves while the humans watch.

## Console commands (server console only)
- `spin_bracket_status` shows the current bracket and scores
- `spin_bracket_cancel` stops the bracket (the website refunds everyone)

## Build
`dotnet build -c Release` in `plugin/SpinBracket` (needs the .NET 10 SDK). On Ubuntu 24.04: `apt-get install dotnet-sdk-10.0`. Build a copy outside the repository and put the dll in `plugin/dist/SpinBracket`. It uses CounterStrikeSharp.API 1.0.376,
the same version as the MatchZy build on the server. Not yet tested on a live server.

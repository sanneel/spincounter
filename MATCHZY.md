# MatchZy test integration
No real payments. Requires explicit operator control of one or two dedicated DatHost CS2 test servers. Using this adapter can start an already-rented server and incur usage. Do not turn it on without approval.

## Environment
- `PROVIDER_MODE=matchzy` (default remains mock)
- `MATCHZY_ACK_DEDICATED_TEST=yes`
- `MATCHZY_SMOKE_TWO_PLAYERS=yes`: one 1v1, requires only slot 1; unset for four seats, two parallel semis, and final.
- `DATHOST_EMAIL`, `DATHOST_PASSWORD`, `DATHOST_SERVER_1_ID`, plus `DATHOST_SERVER_2_ID` in four-player mode.
- `MATCHZY_MAP` optional, default de_dust2. Steam access list and canonical public HTTPS Render origin follow README.
- Turn on MetaMod, CounterStrikeSharp, and MatchZy on those specific servers; keep native DatHost Match API and Retakes disabled. Confirm the installed MatchZy release against this protocol before starting both servers. Follow the host's terms and configure the dedicated game servers appropriately, including restricting access.

## Server flow
The adapter starts the configured CS2 instances and does not order new services. It uses the console API to load a redeemable per-match JSON over HTTPS. The config is not public: it requires its own per-match authorization header. The result callback uses a different per-match authorization header. No passwords are returned to the browser. Share the game address only after the configured instance boots and MatchZy reports series_start. For match completion the adapter checks going_live, an authenticated map_result with the exact roster and consistent score, and series_end. The website rejects duplicate settlements. A no-winner event or unresolved match does not settle any award. If setup times out or an API POST outcome is ambiguous, inspect the DatHost panel and verify stopped state before retrying.
All state is in RAM; Render restart loses matchmaking state and can leave rented instances running. Use autostop as a backstop and check off status in the panel after every first test. Before any broader launch use durable state, explicit operator oversight and environment-appropriate secrets. This build was fixture-tested, not verified against live DatHost or MatchZy.

## Sources
https://dathost.com/docs/cs2-platform-onboarding
https://dathost.com/reference/cs2-servers-rest-api
https://help.dathost.net/article/133-cs2-practice-and-scrims
https://shobhit-pathak.github.io/MatchZy/match_setup/
https://shobhit-pathak.github.io/MatchZy/configuration/

# Cups

Free 1v1 cups on aim maps. The house pays the prizes. Code: `cups.mjs`, tests: `cups.test.mjs`, pages: `public/cups.js` (player) and `public/admin-cups.js` (back office, tab Cups).

See it on this computer with fake players and fake servers: `node cups-demo.mjs`, then open http://127.0.0.1:4101.

## Two kinds
| | Code cup | Daily Champion |
| --- | --- | --- |
| Who finds it | Only with `/cup/<code>` or the Cup code field on Promotions | Everybody: lobby and Promotions |
| Made by | The host, one by one | One template, a cup every day |
| Size | 8, 16 or 32 | The same, 16 by default |
| Prizes | Every match won, champion, boss | Winner of the day, winner of the title match |
| Smallest number | 2 checked in | 8 by default, changed in the template |

## How a cup runs
- Times are Europe/Berlin in the back office and the visitor's own on the cup page. Check-in opens 20 minutes before the start and closes 5 minutes before. Free seats go to the waiting list in order.
- A full group of four runs on one server as one SpinBracket run on the two-arena map: semi A, semi B, then the winners. 8 players are 2 groups and a final, 16 are 4 groups and one group of the winners, 32 are 8 groups, 2 groups and a final. A group with an empty seat runs as single matches on `aim_map`. Without `SPIN_BRACKET_ONE_SERVER=yes` everything runs as single matches.
- "First to" belongs to the cup. It replaces `SPIN_FIRST_TO` for its matches only, and `MATCHZY_CVARS` cannot change it.
- Cup matches use the same server queue as tables. They are not in the lobby list, Quick Play, the leaderboards, wagering, partner shares or commission. Somebody who is checked in cannot sit at a table until they are out.
- Everything is in the database. After a restart finished matches stay and an interrupted one is played again.

## Money
- Each prize is one ledger row with its own kind (`cup_bounty`, `cup_crown`, `cup_boss`, `cup_day`, `cup_title`) and the same amount as a cost on `#house`, in one `store.tx()`. `cup_prizes` has one row per prize, so a repeated webhook or a restart cannot pay twice.
- A match prize is paid when the winner's next match starts, or when the cup ends. Until then the host can replay the match or set its result; afterwards not.
- A match prize is for a win over somebody who played. Prizes nobody earned (empty seat, no-show) go to the champion.
- The champion plays the boss at the end. If the boss wins, the boss money is carried and the host picks it for a later cup. Without a boss, or if the boss does not come, the champion gets it.
- Paid plus carried is always the budget plus what was carried in. If nobody comes to the final, the rest is carried.
- Canceling pays the match prizes already won and nothing else.
- One seat per person: banned accounts, and accounts linked to another player of the cup, are refused.

## Daily Champion
- Half of the seats are for anyone, half for players who finished a paid match in the last 24 hours. Seats still free when check-in closes go to whoever is waiting.
- With fewer players than the smallest number the cup does not run: the champion keeps the title and nothing is paid.
- The winner of the day plays the champion, who does not play in that day's cup. A champion who does not join in 5 minutes, or is banned, loses the title. Without a champion the winner takes the title and both prizes.
- The next cup opens when the last one ends. A new time in the template does not move a cup that is already open for today.
- If the site was down at the start, the cup starts up to 30 minutes late, otherwise that day is skipped. If it was down when check-in closed, check-in opens once more for 5 minutes. A day never runs twice.

## For the host
- Draft, sign-up, check-in, running, finished or canceled. While it runs: pause, remove a player, move someone up, replay a match, set a result with a reason, cancel. Each one is in the admin log.
- Replay or a set result inside a group of four stops that server; the other open matches of the group are played again as single matches.
- A code cup that is more than 30 minutes late after a restart is paused and waits for the host.
- A match that could not be played three times says "Needs you".
- Wrong codes are limited to 10 per account and 30 per IP in 15 minutes, for the link and the field.
- After a cup, a knocked-out player can challenge the one who beat them to a paid private 1v1, from 2 SD. Matches of cups get servers first.

// SpinBracket: runs a 4-player Spin Counter bracket (semifinal A, semifinal B, final) on ONE CS2 server,
// both semifinals at once on the two-arena map (TwinCourts.cs), one after the other on any other map.
// Matches are first to N rounds (default 3).
//
// The website loads a bracket through the server console (like MatchZy's matchzy_loadmatch_url):
//   spin_bracket_load_url "<https url>" "<Authorization header value>"
// The JSON it gets back:
//   { "bracketid": 1234567890, "map": "3084291314", "first_to": 3, "loser_action": "kick",
//     "players": ["<semi A p1>", "<semi A p2>", "<semi B p1>", "<semi B p2>"],
//     "events_url": "https://.../api/matchzy/webhook", "events_auth": "Bearer ..." , "cvars": { "mp_freezetime": "2" } }
// Events are POSTed to events_url with that Authorization header:
//   spin_bracket_loaded, spin_match_wait, spin_match_start, spin_round_end, spin_match_end, spin_match_void,
//   spin_bracket_end, spin_bracket_error
//
// No-shows: a match waits 5 minutes for its players (2 minutes after the first match). Whoever is not on the server
// by then forfeits. If neither player is there, nobody goes through (spin_match_void).
//
// 1v1 matches run by MatchZy can be watched for no-shows too, with the match's own MatchZy config:
//   spin_watch_url "<https url>" "<Authorization header value>"
// After 5 minutes it reports who is on the server (spin_no_show) and the website decides the match.
//
// "bots": [ids] (optional) marks seats played by CS2 bots, for tests. Bot IDs are not Steam accounts.
// Only the listed SteamIDs may join; everyone else is kicked. Losing a semifinal removes that seat until the bracket ends.
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CounterStrikeSharp.API.Modules.Timers;
using Timer = CounterStrikeSharp.API.Modules.Timers.Timer;

namespace SpinBracket;

public class BracketConfig
{
    [JsonPropertyName("bracketid")] public long BracketId { get; set; }
    [JsonPropertyName("map")] public string? Map { get; set; }
    [JsonPropertyName("first_to")] public int FirstTo { get; set; } = 3;
    [JsonPropertyName("loser_action")] public string LoserAction { get; set; } = "kick";
    [JsonPropertyName("players")] public List<string> Players { get; set; } = new();
    [JsonPropertyName("events_url")] public string EventsUrl { get; set; } = "";
    [JsonPropertyName("events_auth")] public string EventsAuth { get; set; } = "";
    [JsonPropertyName("cvars")] public Dictionary<string, string> Cvars { get; set; } = new();
    [JsonPropertyName("bots")] public List<string> Bots { get; set; } = new();
}

public class WatchTeam
{
    [JsonPropertyName("players")] public Dictionary<string, string> Players { get; set; } = new();
}

// The parts of a MatchZy match config the no-show watch needs.
public class WatchConfig
{
    [JsonPropertyName("matchid")] public long MatchId { get; set; }
    [JsonPropertyName("team1")] public WatchTeam Team1 { get; set; } = new();
    [JsonPropertyName("team2")] public WatchTeam Team2 { get; set; } = new();
    [JsonPropertyName("cvars")] public Dictionary<string, string> Cvars { get; set; } = new();
}

class Match
{
    public required string Name;          // semi_a, semi_b, final
    public required ulong A, B;           // A plays T, B plays CT
    public int WinsA, WinsB;
    public ulong Winner, Loser;
    public bool Void;                     // nobody was left in it, so nobody goes through
    // two-arena map only: where this arena is in its duel (TwinCourts.cs)
    public Phase Phase;
    public DateTime At;                   // when the phase ends
    public int Tries;
    public bool FraggedA, FraggedB;       // killed by the opponent in this duel
    public bool Checked;                  // the weapon check of this duel is done
}

public partial class SpinBracket : BasePlugin
{
    public override string ModuleName => "SpinBracket";
    public override string ModuleVersion => "0.6.0";
    public override string ModuleAuthor => "SpinCounter";
    public override string ModuleDescription => "4-player bracket (two semifinals and a final) on one server";

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    static readonly JsonSerializerOptions Json = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    const int JoinSeconds = 300, RejoinSeconds = 120;   // before the first match, before the later ones
    const double AwaySeconds = 90, AwayTotal = 180;     // per disconnect, and for one player over a whole match

    BracketConfig? cfg;
    readonly List<Match> matches = new();
    int current = -1;                     // index into matches
    bool live;                            // the current match is being played
    bool paused;                          // a player of the current match is away
    bool waitingForMap;                   // a map change was requested; resume on map start
    DateTime roundStartedAt = DateTime.UtcNow;
    bool stallBroken;                     // a stalled bot-vs-bot round was already ended this round
    static readonly Random Coin = new();
    bool awaitRoundStart;                 // after a (re)start, the round that ends before the next round start is not a real one
    readonly Dictionary<ulong, Timer> disconnectTimers = new();
    readonly Dictionary<ulong, DateTime> awaySince = new();
    readonly Dictionary<ulong, double> awayUsed = new();
    // Rifle each player spawns with; chosen in chat with !ak, !m4 (M4A4) or !m4s (M4A1-S). AK until they choose.
    readonly Dictionary<ulong, string> rifles = new();
    static readonly Dictionary<string, (string Item, string Name)> RifleCommands = new()
    {
        ["ak"] = ("weapon_ak47", "AK-47"), ["m4"] = ("weapon_m4a1", "M4A4"), ["m4s"] = ("weapon_m4a1_silencer", "M4A1-S"),
    };
    HashSet<ulong> roster = new();
    HashSet<ulong> botIds = new();        // seats played by CS2 bots
    DateTime botsRequestedAt = DateTime.MinValue;
    int botTries;                         // bot requests for the current match that brought no bot
    // workshop ID -> map name, learned when the map starts; used to skip reloading a map that is already running
    readonly Dictionary<string, string> workshopNames = new();
    string? pendingWorkshop;              // the workshop map whose start comes next
    string? bootWorkshop; int mapStarts;  // +host_workshop_map from the command line: the second map start after boot
    Task sendChain = Task.CompletedTask;  // events leave one at a time, in order
    Timer? noShowTimer;
    Timer? watchTimer;

    // Settings that make a duel: short waits, no halftime/overtime, no bots, teams not auto-balanced.
    static readonly Dictionary<string, string> BaseCvars = new()
    {
        ["mp_halftime"] = "0", ["mp_overtime_enable"] = "0", ["mp_ignore_round_win_conditions"] = "0",
        ["mp_autoteambalance"] = "0", ["mp_limitteams"] = "0", ["bot_quota"] = "0", ["bot_kick"] = "",
        ["mp_freezetime"] = "2", ["mp_round_restart_delay"] = "2", ["mp_team_intro_time"] = "0",
        ["mp_respawn_on_death_t"] = "0", ["mp_respawn_on_death_ct"] = "0", ["mp_death_drop_gun"] = "0",
        ["mp_match_end_restart"] = "0", ["mp_warmup_pausetimer"] = "1",
        // the plugin hands out the loadout every spawn: no floor guns from the map, no buying (bots bought M4s)
        ["mp_weapons_allow_map_placed"] = "0", ["mp_buytime"] = "0", ["mp_free_armor"] = "2",
        // bots only when the plugin adds them for a bot seat, and then they play even with humans watching
        ["bot_quota_mode"] = "normal", ["bot_join_after_player"] = "0", ["bot_auto_vacate"] = "0", ["bot_chatter"] = "off",
    };

    public override void Load(bool hotReload)
    {
        AddCommand("spin_bracket_load_url", "Load a SpinCounter bracket: spin_bracket_load_url <url> <auth header value>", OnLoadUrl);
        AddCommand("spin_watch_url", "Report no-shows of a MatchZy match: spin_watch_url <url> <auth header value>", OnWatchUrl);
        AddCommand("spin_bracket_cancel", "Cancel the running bracket", (caller, info) => { if (caller == null) Cancel("canceled from console"); });
        AddCommandListener("jointeam", OnJoinTeam);
        foreach (var command in new[]{"spec_next","spec_prev","spec_mode","spec_player","spec_goto","spec_pos","kill","explode"})   // a player who keeps dying at the spawn would get the bracket canceled
            AddCommandListener(command, (p, cmd) => twin && p != null ? HookResult.Handled : HookResult.Continue);
        AddCommand("spin_bracket_status", "Show the bracket state", (caller, info) => { if (caller == null) Console.WriteLine(StatusLine()); });
        RegisterEventHandler<EventPlayerConnectFull>(OnConnectFull);
        RegisterEventHandler<EventPlayerSpawn>(OnSpawn);
        foreach (var (cmd, rifle) in RifleCommands)
            AddCommand("css_" + cmd, "Spawn with the " + rifle.Name, (caller, info) => ChooseRifle(caller, rifle.Item, rifle.Name));
        RegisterEventHandler<EventPlayerDisconnect>(OnDisconnect);
        RegisterEventHandler<EventPlayerDeath>(OnCourtDeath);
        RegisterListener<Listeners.CheckTransmit>(FilterCourts);
        RegisterEventHandler<EventRoundEnd>(OnRoundEnd);
        RegisterEventHandler<EventRoundStart>((ev, info) => { awaitRoundStart = false; roundStartedAt = DateTime.UtcNow; stallBroken = false; OnCourtRoundStart(); return HookResult.Continue; });
        RegisterEventHandler<EventCsWinPanelMatch>(OnGameOver);
        AddTimer(2f, Enforce, TimerFlags.REPEAT);
        RegisterListener<Listeners.OnMapStart>(OnMapStart);
        if (!hotReload)
        {
            var args = Environment.GetCommandLineArgs();
            var i = Array.IndexOf(args, "+host_workshop_map");
            if (i >= 0 && i + 1 < args.Length && args[i + 1].All(char.IsDigit)) bootWorkshop = args[i + 1];
        }
        Log($"loaded v{ModuleVersion}");
    }

    void Log(string msg) => Console.WriteLine($"[SpinBracket] {msg}");

    // AWP tables keep the AWP the bracket config sets; every other table gets the player's rifle.
    bool AwpMode => cfg != null && cfg.Cvars.TryGetValue("mp_t_default_primary", out var w) && w == "weapon_awp";

    void ChooseRifle(CCSPlayerController? p, string item, string name)
    {
        if (p == null || !p.IsValid || cfg == null) return;
        if (AwpMode) { p.PrintToChat(" \x04[SpinCounter]\x01 This table is AWP only."); return; }
        rifles[p.SteamID] = item;
        p.PrintToChat($" \x04[SpinCounter]\x01 You now spawn with the {name}.");
        if (!twin && p.PawnIsAlive) Equip(p);
    }

    HookResult OnSpawn(EventPlayerSpawn ev, GameEventInfo info)
    {
        var p = ev.Userid;
        if (cfg == null || p == null || !p.IsValid) return HookResult.Continue;
        // On the two-arena map players are equipped when they are placed; a late spawn event must not strip their weapons.
        var run = cfg;
        if (!twin) AddTimer(0.1f, () => { if (!twin && cfg == run && p.IsValid && p.PawnIsAlive) Equip(p); });
        return HookResult.Continue;
    }

    // Knife, the side's pistol, kevlar and helmet, and the chosen rifle (or the AWP), the same every round.
    string Primary(CCSPlayerController p) =>
        AwpMode ? "weapon_awp" : !p.IsBot && rifles.TryGetValue(p.SteamID, out var r) ? r : "weapon_ak47";

    void Equip(CCSPlayerController p)
    {
        if (p.Team != CsTeam.Terrorist && p.Team != CsTeam.CounterTerrorist) return;
        var rifle = Primary(p);
        p.RemoveWeapons();
        p.GiveNamedItem("weapon_knife");
        p.GiveNamedItem(p.Team == CsTeam.Terrorist ? "weapon_glock" : "weapon_hkp2000");
        p.GiveNamedItem("item_assaultsuit");
        p.GiveNamedItem(rifle);
    }

    void Eliminate(ulong id)
    {
        roster.Remove(id); // Reject reconnects until the next bracket loads its own roster.
        if (Find(id) is { } p) Kick(p, "Eliminated in semifinal");
    }

    void OnMapStart(string name)
    {
        mapStarts++;
        if (pendingWorkshop != null) { workshopNames[pendingWorkshop] = name; pendingWorkshop = null; }
        else if (bootWorkshop != null && mapStarts == 2) workshopNames[bootWorkshop] = name;   // boot: +map first, then the workshop map
        if (waitingForMap) { waitingForMap = false; AddTimer(5f, Setup); }
    }

    string StatusLine() => cfg == null ? "idle" :
        $"bracket {cfg.BracketId}, match {(current >= 0 && current < matches.Count ? matches[current].Name : "-")}, live={live}, " +
        string.Join(" | ", matches.Select(m => $"{m.Name} {m.A} {m.WinsA}:{m.WinsB} {m.B}"));

    // ---- loading ----
    void OnLoadUrl(CCSPlayerController? caller, CommandInfo info) => Fetch<BracketConfig>(caller, info, Start);
    void OnWatchUrl(CCSPlayerController? caller, CommandInfo info) => Fetch<WatchConfig>(caller, info, StartWatch);

    void Fetch<T>(CCSPlayerController? caller, CommandInfo info, Action<T?> then) where T : class
    {
        if (caller != null) return;                          // server console only
        if (info.ArgCount < 2) { Log($"usage: {info.GetArg(0)} <url> [auth header value]"); return; }
        var url = info.GetArg(1);
        var auth = info.ArgCount >= 4 ? info.GetArg(3) : info.ArgCount >= 3 ? info.GetArg(2) : "";
        if (!url.StartsWith("https://")) { Log("refusing non-https url"); return; }
        Task.Run(async () =>
        {
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                if (!string.IsNullOrEmpty(auth)) req.Headers.TryAddWithoutValidation("Authorization", auth);
                using var res = await Http.SendAsync(req);
                var body = await res.Content.ReadAsStringAsync();
                if (!res.IsSuccessStatusCode) { Log($"config request failed: HTTP {(int)res.StatusCode}"); return; }
                var parsed = JsonSerializer.Deserialize<T>(body);
                Server.NextFrame(() => then(parsed));
            }
            catch (Exception e) { Log($"config request failed: {e.Message}"); }
        });
    }

    void Start(BracketConfig? c)
    {
        if (c == null || c.Players.Count != 4 || c.Players.Distinct().Count() != 4 || !c.EventsUrl.StartsWith("https://") ||
            c.FirstTo < 1 || c.FirstTo > 16 || !c.Players.All(p => ulong.TryParse(p, out _)) || !c.Bots.All(c.Players.Contains))
        { Log("invalid bracket config"); return; }
        if (cfg != null) { Log("a bracket is already running; cancel it first"); return; }
        watchTimer?.Kill(); watchTimer = null;
        cfg = c;
        roster = c.Players.Select(ulong.Parse).ToHashSet();
        botIds = c.Bots.Select(ulong.Parse).ToHashSet();
        if (botIds.Count > 0) Log($"{botIds.Count} seat(s) played by bots");
        var ids = c.Players.Select(ulong.Parse).ToList();
        matches.Clear();
        matches.Add(new Match { Name = "semi_a", A = ids[0], B = ids[1] });
        matches.Add(new Match { Name = "semi_b", A = ids[2], B = ids[3] });
        current = 0; live = false;
        // MatchZy would fight over warmup, teams and kicks while the bracket runs; it is loaded back at the end.
        Server.ExecuteCommand("css_plugins unload MatchZy");
        var workshop = !string.IsNullOrEmpty(c.Map) && c.Map.All(char.IsDigit);
        var already = string.IsNullOrEmpty(c.Map) || (workshop ? workshopNames.TryGetValue(c.Map!, out var n) && n == Server.MapName : c.Map == Server.MapName);
        if (already)
        {
            Log($"map {c.Map} is already running, no reload");
            AddTimer(1f, Setup);
        }
        else
        {
            waitingForMap = true;
            if (workshop) pendingWorkshop = c.Map;
            Server.ExecuteCommand(workshop ? $"host_workshop_map {c.Map}" : $"changelevel {c.Map}");
        }
    }

    void Setup()
    {
        if (cfg == null) return;
        foreach (var (k, v) in BaseCvars) if (v != "") Server.ExecuteCommand($"{k} {v}"); else Server.ExecuteCommand(k);
        foreach (var (k, v) in cfg.Cvars)
            if (System.Text.RegularExpressions.Regex.IsMatch(k, "^[a-z][a-z0-9_]{1,63}$") && System.Text.RegularExpressions.Regex.IsMatch(v, "^[\\w.\\- ]{0,64}$")
                && !k.Contains("password") && !k.StartsWith("rcon") && k != "exec" && k != "quit")
                Server.ExecuteCommand($"{k} {v}");
        // After any extra cvars: a round limit that is never reached (CS2 ends the game after ONE round when it is 0),
        // so it never ends the game or changes map between matches. Every match starts with a restart, which resets the count.
        Server.ExecuteCommand("mp_maxrounds 99; mp_winlimit 0; mp_timelimit 0; mp_match_can_clinch 0; mp_match_end_changelevel 0");
        Server.ExecuteCommand("mp_warmuptime 9999; mp_warmup_start");
        foreach (var p in Players())
            if (!roster.Contains(p.SteamID)) Kick(p, "Not in this bracket");
            else p.ChangeTeam(CsTeam.Spectator);
        if (SetupCourts()) return;
        Send(new { @event = "spin_bracket_loaded", players = cfg.Players });
        TryStartCurrent();
    }

    // ---- players ----
    static IEnumerable<CCSPlayerController> Players() =>
        Utilities.GetPlayers().Where(p => p is { IsValid: true, IsBot: false, IsHLTV: false });

    CCSPlayerController? Find(ulong id) => Players().FirstOrDefault(p => p.SteamID == id && p.Connected == PlayerConnectedState.Connected);

    // A seat in a match: a bot seat is whichever bot stands on that seat's side (A = T, B = CT).
    CCSPlayerController? FindIn(Match m, ulong id)
    {
        if (!botIds.Contains(id)) return Find(id);
        var team = id == m.A ? CsTeam.Terrorist : CsTeam.CounterTerrorist;
        return Utilities.GetPlayers().FirstOrDefault(p => p is { IsValid: true, IsBot: true } && p.Team == team);
    }

    // Exactly the bots this match needs: one on T if A is a bot, one on CT if B is. False while they are being added.
    bool EnsureBots(Match m)
    {
        int wantT = botIds.Contains(m.A) ? 1 : 0, wantCt = botIds.Contains(m.B) ? 1 : 0;
        var bots = Utilities.GetPlayers().Where(p => p is { IsValid: true, IsBot: true }).ToList();
        int t = bots.Count(p => p.Team == CsTeam.Terrorist), ct = bots.Count(p => p.Team == CsTeam.CounterTerrorist);
        if (t == wantT && ct == wantCt && bots.Count == wantT + wantCt) { botTries = 0; return true; }
        if (DateTime.UtcNow - botsRequestedAt < TimeSpan.FromSeconds(8)) return false;   // still joining
        if (wantT + wantCt > 0 && ++botTries > 4)
        {
            Log("bots did not join; the map most likely has no navigation mesh (bots need one)");
            Cancel("bots cannot play on this map: it has no navigation mesh");
            return false;
        }
        botsRequestedAt = DateTime.UtcNow;
        Server.ExecuteCommand("bot_kick");
        if (wantT == 1) Server.ExecuteCommand("bot_add_t");
        if (wantCt == 1) Server.ExecuteCommand("bot_add_ct");
        Log($"bots for {m.Name}: {wantT} on T, {wantCt} on CT");
        return false;
    }

    static void Kick(CCSPlayerController p, string why)
    {
        if (p.UserId is int uid) Server.ExecuteCommand($"kickid {uid} \"{why}\"");
    }

    // If CS2 still ends the game, restart it; the plugin keeps the score.
    HookResult OnGameOver(EventCsWinPanelMatch ev, GameEventInfo info)
    {
        if (cfg == null) return HookResult.Continue;
        Log("CS2 ended the game; restarting it, the score is kept");
        awaitRoundStart = true;
        AddTimer(1f, () => { if (cfg != null) Server.ExecuteCommand("mp_restartgame 1"); });
        return HookResult.Continue;
    }

    // Every 2 seconds: the two players of the running match on T and CT, everyone else watching, and the right bots.
    // Players cannot pick a team themselves, so this also gets anyone out of the team menu.
    void Enforce()
    {
        if (cfg == null || waitingForMap) return;
        if (twin) { SeatWaiting(); return; }
        var m = Current();
        foreach (var p in Players())
        {
            if (!roster.Contains(p.SteamID) || p.Connected != PlayerConnectedState.Connected) continue;
            var want = live && m != null && p.SteamID == m.A ? CsTeam.Terrorist
                     : live && m != null && p.SteamID == m.B ? CsTeam.CounterTerrorist : CsTeam.Spectator;
            if (p.Team != want) { p.ChangeTeam(want); Log($"{p.SteamID} moved to {want}"); }
        }
        if (live && !paused && m != null) EnsureBots(m);
        if (live && !paused && m != null) BreakBotStall(m);
    }

    // Two bots can stand and wait for each other forever (they hold positions they cannot path out of).
    // When both seats of the running match are bots and a round passes 30 seconds, one of them, picked by a
    // coin flip, dies and the other side takes the round. A human player is never touched.
    void BreakBotStall(Match m)
    {
        if (awaitRoundStart || stallBroken || !botIds.Contains(m.A) || !botIds.Contains(m.B)) return;
        if (DateTime.UtcNow - roundStartedAt < TimeSpan.FromSeconds(30)) return;
        var loser = FindIn(m, Coin.Next(2) == 0 ? m.A : m.B);
        var pawn = loser?.PlayerPawn.Value;
        if (pawn == null || !pawn.IsValid || pawn.LifeState != (byte)LifeState_t.LIFE_ALIVE) return;
        stallBroken = true;
        Log($"{m.Name}: bots stalled for 30 s, ending the round with a coin flip");
        pawn.CommitSuicide(false, true);
    }

    HookResult OnJoinTeam(CCSPlayerController? p, CommandInfo info) =>
        cfg != null && p != null && !p.IsBot ? HookResult.Handled : HookResult.Continue;

    HookResult OnConnectFull(EventPlayerConnectFull ev, GameEventInfo info)
    {
        var p = ev.Userid;
        if (cfg == null || p == null || !p.IsValid || p.IsBot) return HookResult.Continue;
        if (!roster.Contains(p.SteamID)) { Kick(p, "Not in this bracket"); return HookResult.Continue; }
        if (twin) return HookResult.Continue;
        var id = p.SteamID;
        if (disconnectTimers.Remove(id, out var t)) t.Kill();
        if (awaySince.Remove(id, out var since)) awayUsed[id] = awayUsed.GetValueOrDefault(id) + (DateTime.UtcNow - since).TotalSeconds;
        AddTimer(1f, () =>
        {
            var player = Find(id);
            if (cfg == null || player == null) return;
            var m = Current();
            if (live && m != null && (id == m.A || id == m.B))
            {
                player.ChangeTeam(id == m.A ? CsTeam.Terrorist : CsTeam.CounterTerrorist);
                if (paused && Find(m.A) != null && Find(m.B) != null) Resume();
            }
            else player.ChangeTeam(CsTeam.Spectator);
            if (!live) TryStartCurrent();
        });
        return HookResult.Continue;
    }

    HookResult OnDisconnect(EventPlayerDisconnect ev, GameEventInfo info)
    {
        var p = ev.Userid;
        var id = ev.Xuid != 0 ? ev.Xuid : p?.SteamID ?? 0;
        if (twin || cfg == null || !roster.Contains(id)) return HookResult.Continue;
        var m = Current();
        if (live && m != null && (id == m.A || id == m.B))
        {
            if (disconnectTimers.ContainsKey(id)) return HookResult.Continue;   // gave up while reconnecting: the first countdown goes on
            var left = (float)Math.Max(1, Math.Min(AwaySeconds, AwayTotal - awayUsed.GetValueOrDefault(id)));
            Log($"{id} left during {m.Name}: paused, {left:0} s to return");
            awaySince[id] = DateTime.UtcNow;
            paused = true;
            Server.NextFrame(() => Server.ExecuteCommand("mp_warmup_start"));
            Server.PrintToChatAll($" \x04[SpinCounter]\x01 A player left. {left:0} seconds to come back, then the opponent wins.");
            disconnectTimers[id] = AddTimer(left, () =>
            {
                disconnectTimers.Remove(id);
                var cur = Current();
                if (cfg != null && live && cur != null && (id == cur.A || id == cur.B)) EndMatch(cur, id == cur.A ? cur.B : cur.A, forfeit: true);
            });
        }
        return HookResult.Continue;
    }

    Match? Current() => current >= 0 && current < matches.Count ? matches[current] : null;

    void Resume()
    {
        paused = false;
        awaitRoundStart = true;
        Server.ExecuteCommand("mp_warmup_end");   // the score is kept by the plugin
    }

    // ---- matches ----
    void TryStartCurrent()
    {
        var m = Current();
        if (twin || cfg == null || m == null || live || waitingForMap) return;
        if (!EnsureBots(m)) { AddTimer(3f, TryStartCurrent); return; }
        var a = FindIn(m, m.A); var b = FindIn(m, m.B);
        if (a == null || b == null)                   // wait until both players are on the server
        {
            if (noShowTimer != null) return;
            var seconds = current == 0 ? JoinSeconds : RejoinSeconds;
            Log($"{m.Name}: waiting {seconds} s for its players");
            Send(new { @event = "spin_match_wait", match = m.Name, seconds });
            Server.PrintToChatAll($" \x04[SpinCounter]\x01 {Label(m)}: waiting for a player. Not here in {seconds / 60} minutes means a forfeit.");
            noShowTimer = AddTimer(seconds, () => { noShowTimer = null; NoShow(m); });
            return;
        }
        noShowTimer?.Kill(); noShowTimer = null; paused = false;
        foreach (var p in Players())
            if (p.SteamID == m.A) p.ChangeTeam(CsTeam.Terrorist);
            else if (p.SteamID == m.B) p.ChangeTeam(CsTeam.CounterTerrorist);
            else p.ChangeTeam(CsTeam.Spectator);
        m.WinsA = m.WinsB = 0;
        live = true;
        Log($"{m.Name} starts: {m.A} vs {m.B}, first to {cfg.FirstTo}");
        awaitRoundStart = true;   // ending warmup ends a round; only rounds after the next round start count
        Server.ExecuteCommand("mp_warmup_end");
        Server.PrintToChatAll($" \x04[SpinCounter]\x01 {Label(m)}: {a.PlayerName} vs {b.PlayerName}, first to {cfg.FirstTo}");
        if (!AwpMode) Server.PrintToChatAll(" \x04[SpinCounter]\x01 Rifle: type !ak, !m4 (M4A4) or !m4s (M4A1-S) in chat.");
        Send(new { @event = "spin_match_start", match = m.Name, players = new[] { m.A.ToString(), m.B.ToString() } });
    }

    void NoShow(Match m)
    {
        if (cfg == null || live || Current() != m) return;
        bool a = botIds.Contains(m.A) || Find(m.A) != null, b = botIds.Contains(m.B) || Find(m.B) != null;
        if (a && b) { TryStartCurrent(); return; }
        if (a || b)
        {
            Server.PrintToChatAll($" \x04[SpinCounter]\x01 {Label(m)}: a player did not show up, the opponent wins.");
            EndMatch(m, a ? m.A : m.B, forfeit: true);
            return;
        }
        Log($"{m.Name}: neither player showed up");
        Send(new { @event = "spin_match_void", match = m.Name });
        if (m.Name == "final") Finish(); else Advance();
    }

    static string Label(Match m) => m.Name switch { "semi_a" => "Semifinal A", "semi_b" => "Semifinal B", _ => "Final" };

    HookResult OnRoundEnd(EventRoundEnd ev, GameEventInfo info)
    {
        var m = Current();
        if (twin || cfg == null || m == null || !live || paused || awaitRoundStart) return HookResult.Continue;
        if (FindIn(m, m.A) == null || FindIn(m, m.B) == null) return HookResult.Continue;
        // A leaving player "dies" and ends the round before we hear about the disconnect, so decide one second later.
        var winnerSide = ev.Winner;
        AddTimer(1f, () => CountRound(m, winnerSide));
        return HookResult.Continue;
    }

    void CountRound(Match m, int winnerSide)
    {
        if (cfg == null || !live || paused || Current() != m) return;
        if (FindIn(m, m.A) == null || FindIn(m, m.B) == null) { Log("round not counted: a player is not on the server"); return; }
        // 2 = T (player A), 3 = CT (player B); anything else (draw) does not count
        if (winnerSide == 2) m.WinsA++;
        else if (winnerSide == 3) m.WinsB++;
        else return;
        Log($"{m.Name} score {m.WinsA}:{m.WinsB}");
        Send(new { @event = "spin_round_end", match = m.Name, score = new[] { m.WinsA, m.WinsB } });
        if (m.WinsA >= cfg.FirstTo) EndMatch(m, m.A, forfeit: false);
        else if (m.WinsB >= cfg.FirstTo) EndMatch(m, m.B, forfeit: false);
    }

    void EndMatch(Match m, ulong winner, bool forfeit)
    {
        if (cfg == null) return;
        live = false; paused = false;
        foreach (var timer in disconnectTimers.Values) timer.Kill();
        disconnectTimers.Clear(); awaySince.Clear(); awayUsed.Clear();
        m.Winner = winner; m.Loser = winner == m.A ? m.B : m.A;
        Log($"{m.Name} won by {winner} {m.WinsA}:{m.WinsB}{(forfeit ? " (forfeit)" : "")}");
        Send(new { @event = "spin_match_end", match = m.Name, winner = m.Winner.ToString(), loser = m.Loser.ToString(), score = new[] { m.WinsA, m.WinsB }, forfeit });
        var kickLoser = cfg.LoserAction == "kick" && m.Name != "final";
        var loserId = m.Loser; var winnerId = m.Winner;
        if (kickLoser) Eliminate(loserId);
        var run = cfg;
        AddTimer(2f, () =>
        {
            if (cfg != run) return;
            if (!kickLoser) Find(loserId)?.ChangeTeam(CsTeam.Spectator);
            Find(winnerId)?.ChangeTeam(CsTeam.Spectator);
            if (cfg != null) Server.ExecuteCommand("mp_warmuptime 9999; mp_warmup_start");
        });
        if (m.Name == "final")
        {
            Champion(m.Winner);
            return;
        }
        Advance();
    }

    void Champion(ulong id)
    {
        Send(new { @event = "spin_bracket_end", winner = id.ToString() });
        Server.PrintToChatAll($" \x04[SpinCounter]\x01 Winner: {(botIds.Contains(id) ? "BOT" : Find(id)?.PlayerName ?? id.ToString())}");
        Finish();   // at once: the site may load the next match on this server within seconds
    }

    // After a semifinal: the next match, or the end if a semifinal had nobody in it.
    void Advance()
    {
        if (current == 1)
        {
            var through = matches.Where(x => x.Winner != 0).Select(x => x.Winner).ToList();
            if (through.Count == 1) { Champion(through[0]); return; }
            if (through.Count == 0) { Finish(); return; }
            matches.Add(new Match { Name = "final", A = through[0], B = through[1] });
        }
        current++;
        AddTimer(5f, TryStartCurrent);
    }

    void Cancel(string why)
    {
        if (cfg == null) return;
        Send(new { @event = "spin_bracket_error", reason = why });
        Finish();
    }

    void Finish()
    {
        StopCourts();
        foreach (var t in disconnectTimers.Values) t.Kill();
        disconnectTimers.Clear(); awaySince.Clear(); awayUsed.Clear();
        noShowTimer?.Kill(); noShowTimer = null;
        cfg = null; matches.Clear(); current = -1; live = false; paused = false; waitingForMap = false; roster.Clear();
        if (botIds.Count > 0) Server.ExecuteCommand("bot_kick");
        botIds.Clear(); botsRequestedAt = DateTime.MinValue; botTries = 0; rifles.Clear();
        Server.ExecuteCommand("css_plugins load MatchZy");
        Log("bracket finished");
    }

    // ---- no-shows in a MatchZy match ----
    void StartWatch(WatchConfig? w)
    {
        if (w == null || cfg != null) return;
        var url = w.Cvars.GetValueOrDefault("matchzy_remote_log_url", "");
        var auth = w.Cvars.GetValueOrDefault("matchzy_remote_log_header_value", "");
        var ids = w.Team1.Players.Keys.Concat(w.Team2.Players.Keys).ToList();
        if (!url.StartsWith("https://") || ids.Count < 2 || !ids.All(p => ulong.TryParse(p, out _))) { Log("invalid match config to watch"); return; }
        watchTimer?.Kill();
        Log($"watching match {w.MatchId}: {JoinSeconds} s for its players to join");
        Post(url, auth, w.MatchId, new { @event = "spin_match_wait", seconds = JoinSeconds });
        watchTimer = AddTimer(JoinSeconds, () =>
        {
            watchTimer = null;
            var present = ids.Where(p => Find(ulong.Parse(p)) != null).ToArray();
            if (present.Length < ids.Count) Post(url, auth, w.MatchId, new { @event = "spin_no_show", present });
        });
    }

    // ---- events to the website ----
    void Send(object payload)
    {
        if (cfg != null) Post(cfg.EventsUrl, cfg.EventsAuth, cfg.BracketId, payload);
    }

    void Post(string url, string auth, long matchId, object payload)
    {
        // matchid first so the website can find the bracket; payload fields are merged in
        var doc = JsonSerializer.SerializeToNode(payload, Json)!.AsObject();
        doc["matchid"] = matchId;
        var body = doc.ToJsonString();
        sendChain = sendChain.ContinueWith(async _ =>
        {
            for (var attempt = 0; attempt < 6; attempt++)
            {
                try
                {
                    using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
                    if (!string.IsNullOrEmpty(auth)) req.Headers.TryAddWithoutValidation("Authorization", auth);
                    using var res = await Http.SendAsync(req);
                    if (res.IsSuccessStatusCode) return;
                    Console.WriteLine($"[SpinBracket] event rejected: HTTP {(int)res.StatusCode}");
                    if ((int)res.StatusCode < 500) return;
                }
                catch (Exception e) { Console.WriteLine($"[SpinBracket] event failed: {e.Message}"); }
                await Task.Delay(1500 * (attempt + 1));
            }
        }, TaskScheduler.Default).Unwrap();
    }
}

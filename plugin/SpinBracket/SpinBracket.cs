// SpinBracket: runs a 4-player Spin Counter bracket (semifinal A, semifinal B, final) on ONE CS2 server,
// back to back, without reloading. Matches are first to N rounds (default 3).
//
// The website loads a bracket through the server console (like MatchZy's matchzy_loadmatch_url):
//   spin_bracket_load_url "<https url>" "<Authorization header value>"
// The JSON it gets back:
//   { "bracketid": 1234567890, "map": "3084291314", "first_to": 3, "loser_action": "spectate",
//     "players": ["<semi A p1>", "<semi A p2>", "<semi B p1>", "<semi B p2>"],
//     "events_url": "https://.../api/matchzy/webhook", "events_auth": "Bearer ..." , "cvars": { "mp_freezetime": "2" } }
// Events are POSTed to events_url with that Authorization header:
//   spin_bracket_loaded, spin_match_start, spin_round_end, spin_match_end, spin_bracket_end, spin_bracket_error
//
// Only the 4 listed SteamIDs may join; everyone else is kicked. The two players of the current match are put on
// T and CT, everyone else watches as a spectator. The semifinal loser is moved to spectators (or kicked).
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using Timer = CounterStrikeSharp.API.Modules.Timers.Timer;

namespace SpinBracket;

public class BracketConfig
{
    [JsonPropertyName("bracketid")] public long BracketId { get; set; }
    [JsonPropertyName("map")] public string? Map { get; set; }
    [JsonPropertyName("first_to")] public int FirstTo { get; set; } = 3;
    [JsonPropertyName("loser_action")] public string LoserAction { get; set; } = "spectate";
    [JsonPropertyName("players")] public List<string> Players { get; set; } = new();
    [JsonPropertyName("events_url")] public string EventsUrl { get; set; } = "";
    [JsonPropertyName("events_auth")] public string EventsAuth { get; set; } = "";
    [JsonPropertyName("cvars")] public Dictionary<string, string> Cvars { get; set; } = new();
}

class Match
{
    public required string Name;          // semi_a, semi_b, final
    public required ulong A, B;           // A plays T, B plays CT
    public int WinsA, WinsB;
    public ulong Winner, Loser;
}

public class SpinBracket : BasePlugin
{
    public override string ModuleName => "SpinBracket";
    public override string ModuleVersion => "0.1.0";
    public override string ModuleAuthor => "SpinCounter";
    public override string ModuleDescription => "4-player bracket (two semifinals and a final) on one server";

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };
    static readonly JsonSerializerOptions Json = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    BracketConfig? cfg;
    readonly List<Match> matches = new();
    int current = -1;                     // index into matches
    bool live;                            // the current match is being played
    bool waitingForMap;                   // a map change was requested; resume on map start
    DateTime ignoreRoundsUntil = DateTime.MinValue;
    readonly Dictionary<ulong, Timer> disconnectTimers = new();
    HashSet<ulong> roster = new();

    // Settings that make a duel: short waits, no halftime/overtime, no bots, teams not auto-balanced.
    static readonly Dictionary<string, string> BaseCvars = new()
    {
        ["mp_halftime"] = "0", ["mp_overtime_enable"] = "0", ["mp_match_can_clinch"] = "1",
        ["mp_autoteambalance"] = "0", ["mp_limitteams"] = "0", ["bot_quota"] = "0", ["bot_kick"] = "",
        ["mp_freezetime"] = "2", ["mp_round_restart_delay"] = "2", ["mp_team_intro_time"] = "0",
        ["mp_respawn_on_death_t"] = "0", ["mp_respawn_on_death_ct"] = "0", ["mp_death_drop_gun"] = "0",
        ["mp_match_end_restart"] = "0", ["mp_warmup_pausetimer"] = "1",
    };

    public override void Load(bool hotReload)
    {
        AddCommand("spin_bracket_load_url", "Load a SpinCounter bracket: spin_bracket_load_url <url> <auth header value>", OnLoadUrl);
        AddCommand("spin_bracket_cancel", "Cancel the running bracket", (caller, info) => { if (caller == null) Cancel("canceled from console"); });
        AddCommand("spin_bracket_status", "Show the bracket state", (caller, info) => { if (caller == null) Console.WriteLine(StatusLine()); });
        RegisterEventHandler<EventPlayerConnectFull>(OnConnectFull);
        RegisterEventHandler<EventPlayerDisconnect>(OnDisconnect);
        RegisterEventHandler<EventRoundEnd>(OnRoundEnd);
        RegisterListener<Listeners.OnMapStart>(_ => { if (waitingForMap) { waitingForMap = false; AddTimer(5f, Setup); } });
        Log("loaded");
    }

    void Log(string msg) => Console.WriteLine($"[SpinBracket] {msg}");

    string StatusLine() => cfg == null ? "idle" :
        $"bracket {cfg.BracketId}, match {(current >= 0 && current < matches.Count ? matches[current].Name : "-")}, live={live}, " +
        string.Join(" | ", matches.Select(m => $"{m.Name} {m.A} {m.WinsA}:{m.WinsB} {m.B}"));

    // ---- loading ----
    void OnLoadUrl(CCSPlayerController? caller, CommandInfo info)
    {
        if (caller != null) return;                          // server console only
        if (info.ArgCount < 2) { Log("usage: spin_bracket_load_url <url> [auth header value]"); return; }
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
                var parsed = JsonSerializer.Deserialize<BracketConfig>(body);
                Server.NextFrame(() => Start(parsed));
            }
            catch (Exception e) { Log($"config request failed: {e.Message}"); }
        });
    }

    void Start(BracketConfig? c)
    {
        if (c == null || c.Players.Count != 4 || c.Players.Distinct().Count() != 4 || !c.EventsUrl.StartsWith("https://") ||
            c.FirstTo < 1 || c.FirstTo > 16 || !c.Players.All(p => ulong.TryParse(p, out _)))
        { Log("invalid bracket config"); return; }
        if (cfg != null) { Log("a bracket is already running; cancel it first"); return; }
        cfg = c;
        roster = c.Players.Select(ulong.Parse).ToHashSet();
        var ids = c.Players.Select(ulong.Parse).ToList();
        matches.Clear();
        matches.Add(new Match { Name = "semi_a", A = ids[0], B = ids[1] });
        matches.Add(new Match { Name = "semi_b", A = ids[2], B = ids[3] });
        current = 0; live = false;
        // MatchZy would fight over warmup, teams and kicks while the bracket runs; it is loaded back at the end.
        Server.ExecuteCommand("css_plugins unload MatchZy");
        if (!string.IsNullOrEmpty(c.Map))
        {
            waitingForMap = true;
            Server.ExecuteCommand(c.Map.All(char.IsDigit) ? $"host_workshop_map {c.Map}" : $"changelevel {c.Map}");
        }
        else AddTimer(1f, Setup);
    }

    void Setup()
    {
        if (cfg == null) return;
        foreach (var (k, v) in BaseCvars) if (v != "") Server.ExecuteCommand($"{k} {v}"); else Server.ExecuteCommand(k);
        Server.ExecuteCommand($"mp_maxrounds {cfg.FirstTo * 2 - 1}");
        foreach (var (k, v) in cfg.Cvars)
            if (System.Text.RegularExpressions.Regex.IsMatch(k, "^[a-z][a-z0-9_]{1,63}$") && System.Text.RegularExpressions.Regex.IsMatch(v, "^[\\w.\\- ]{0,64}$")
                && !k.Contains("password") && !k.StartsWith("rcon") && k != "exec" && k != "quit")
                Server.ExecuteCommand($"{k} {v}");
        Server.ExecuteCommand("mp_warmuptime 9999; mp_warmup_start");
        foreach (var p in Players())
            if (!roster.Contains(p.SteamID)) Kick(p, "Not in this bracket");
            else p.ChangeTeam(CsTeam.Spectator);
        Send(new { @event = "spin_bracket_loaded", players = cfg.Players });
        TryStartCurrent();
    }

    // ---- players ----
    static IEnumerable<CCSPlayerController> Players() =>
        Utilities.GetPlayers().Where(p => p is { IsValid: true, IsBot: false, IsHLTV: false });

    CCSPlayerController? Find(ulong id) => Players().FirstOrDefault(p => p.SteamID == id && p.Connected == PlayerConnectedState.Connected);

    static void Kick(CCSPlayerController p, string why)
    {
        if (p.UserId is int uid) Server.ExecuteCommand($"kickid {uid} \"{why}\"");
    }

    HookResult OnConnectFull(EventPlayerConnectFull ev, GameEventInfo info)
    {
        var p = ev.Userid;
        if (cfg == null || p == null || !p.IsValid || p.IsBot) return HookResult.Continue;
        if (!roster.Contains(p.SteamID)) { Kick(p, "Not in this bracket"); return HookResult.Continue; }
        if (disconnectTimers.Remove(p.SteamID, out var t)) t.Kill();
        AddTimer(1f, () =>
        {
            var m = Current();
            if (live && m != null && (p.SteamID == m.A || p.SteamID == m.B)) p.ChangeTeam(p.SteamID == m.A ? CsTeam.Terrorist : CsTeam.CounterTerrorist);
            else p.ChangeTeam(CsTeam.Spectator);
            if (!live) TryStartCurrent();
        });
        return HookResult.Continue;
    }

    HookResult OnDisconnect(EventPlayerDisconnect ev, GameEventInfo info)
    {
        var p = ev.Userid;
        if (cfg == null || p == null || !roster.Contains(p.SteamID)) return HookResult.Continue;
        var m = Current();
        if (live && m != null && (p.SteamID == m.A || p.SteamID == m.B))
        {
            var id = p.SteamID;
            // 90 seconds to come back, then the opponent wins the match
            disconnectTimers[id] = AddTimer(90f, () =>
            {
                disconnectTimers.Remove(id);
                var cur = Current();
                if (cfg != null && live && cur != null && (id == cur.A || id == cur.B)) EndMatch(cur, id == cur.A ? cur.B : cur.A, forfeit: true);
            });
        }
        return HookResult.Continue;
    }

    Match? Current() => current >= 0 && current < matches.Count ? matches[current] : null;

    // ---- matches ----
    void TryStartCurrent()
    {
        var m = Current();
        if (cfg == null || m == null || live || waitingForMap) return;
        var a = Find(m.A); var b = Find(m.B);
        if (a == null || b == null) return;           // wait until both players are on the server
        foreach (var p in Players())
            if (p.SteamID == m.A) p.ChangeTeam(CsTeam.Terrorist);
            else if (p.SteamID == m.B) p.ChangeTeam(CsTeam.CounterTerrorist);
            else p.ChangeTeam(CsTeam.Spectator);
        m.WinsA = m.WinsB = 0;
        live = true;
        ignoreRoundsUntil = DateTime.UtcNow.AddSeconds(4);   // the restart itself ends a round; do not count it
        Server.ExecuteCommand("mp_warmup_end; mp_restartgame 1");
        Server.PrintToChatAll($" \x04[SpinCounter]\x01 {Label(m)}: {a.PlayerName} vs {b.PlayerName}, first to {cfg.FirstTo}");
        Send(new { @event = "spin_match_start", match = m.Name, players = new[] { m.A.ToString(), m.B.ToString() } });
    }

    static string Label(Match m) => m.Name switch { "semi_a" => "Semifinal A", "semi_b" => "Semifinal B", _ => "Final" };

    HookResult OnRoundEnd(EventRoundEnd ev, GameEventInfo info)
    {
        var m = Current();
        if (cfg == null || m == null || !live || DateTime.UtcNow < ignoreRoundsUntil) return HookResult.Continue;
        // 2 = T (player A), 3 = CT (player B); anything else (draw) does not count
        if (ev.Winner == 2) m.WinsA++;
        else if (ev.Winner == 3) m.WinsB++;
        else return HookResult.Continue;
        Send(new { @event = "spin_round_end", match = m.Name, score = new[] { m.WinsA, m.WinsB } });
        if (m.WinsA >= cfg.FirstTo) EndMatch(m, m.A, forfeit: false);
        else if (m.WinsB >= cfg.FirstTo) EndMatch(m, m.B, forfeit: false);
        return HookResult.Continue;
    }

    void EndMatch(Match m, ulong winner, bool forfeit)
    {
        if (cfg == null) return;
        live = false;
        m.Winner = winner; m.Loser = winner == m.A ? m.B : m.A;
        Send(new { @event = "spin_match_end", match = m.Name, winner = m.Winner.ToString(), loser = m.Loser.ToString(), score = new[] { m.WinsA, m.WinsB }, forfeit });
        var loser = Find(m.Loser);
        if (loser != null) { if (cfg.LoserAction == "kick" && m.Name != "final") Kick(loser, "Eliminated"); else loser.ChangeTeam(CsTeam.Spectator); }
        var win = Find(m.Winner);
        win?.ChangeTeam(CsTeam.Spectator);
        Server.ExecuteCommand("mp_warmuptime 9999; mp_warmup_start");
        if (m.Name == "final")
        {
            Send(new { @event = "spin_bracket_end", winner = m.Winner.ToString() });
            Server.PrintToChatAll($" \x04[SpinCounter]\x01 Winner: {win?.PlayerName ?? m.Winner.ToString()}");
            AddTimer(10f, Finish);
            return;
        }
        if (matches.Count == 2 && matches.All(x => x.Winner != 0))
            matches.Add(new Match { Name = "final", A = matches[0].Winner, B = matches[1].Winner });
        current++;
        AddTimer(4f, TryStartCurrent);
    }

    void Cancel(string why)
    {
        if (cfg == null) return;
        Send(new { @event = "spin_bracket_error", reason = why });
        Finish();
    }

    void Finish()
    {
        foreach (var t in disconnectTimers.Values) t.Kill();
        disconnectTimers.Clear();
        cfg = null; matches.Clear(); current = -1; live = false; waitingForMap = false; roster.Clear();
        Server.ExecuteCommand("css_plugins load MatchZy");
        Log("bracket finished");
    }

    // ---- events to the website ----
    void Send(object payload)
    {
        if (cfg == null) return;
        var url = cfg.EventsUrl; var auth = cfg.EventsAuth;
        // matchid first so the website can find the bracket; payload fields are merged in
        var doc = JsonSerializer.SerializeToNode(payload, Json)!.AsObject();
        doc["matchid"] = cfg.BracketId;
        var body = doc.ToJsonString();
        Task.Run(async () =>
        {
            for (var attempt = 0; attempt < 3; attempt++)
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
        });
    }
}

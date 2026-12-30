// The two-arena map (aim_spin_switch): both semifinals run at the same time, each in its own arena, and the final
// in arena 1. CS2 has one round and one T/CT score per server, so here its rounds are switched off and every arena
// runs its own duels: place both players, 2 s freeze, fight, score, place them again. A kill, a time limit or a
// disconnect in one arena never touches the other.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Cvars;
using CounterStrikeSharp.API.Modules.Entities.Constants;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using Timer = CounterStrikeSharp.API.Modules.Timers.Timer;

namespace SpinBracket;

enum Phase
{
    Waiting,    // the final: a finalist is not on the server yet
    Reset,      // put both players on their side
    Spawn,      // bring back whoever is dead
    Place,      // spawn point, full health, weapons
    Freeze,     // 2 s standing still; the weapon check runs here
    Duel,
    Settle,     // someone died: wait a second for a trade kill or a disconnect, then score
    Paused,     // a player of this arena is away
}

public partial class SpinBracket
{
    const string TwinMap = "aim_spin_switch";
    const float SpawnX = 704, ArenaY = 6144, SpawnZ = 8;     // T at -X, CT at +X; arena 1 at -Y, arena 2 at +Y
    static readonly TimeSpan FreezeTime = TimeSpan.FromSeconds(2), DuelTime = TimeSpan.FromSeconds(60),
        SettleTime = TimeSpan.FromSeconds(1), NextDuel = TimeSpan.FromSeconds(1), Step = TimeSpan.FromSeconds(0.2);
    const int SpawnTries = 20;

    static readonly Dictionary<string, string> TwinCvars = new()
    {
        // no CS2 rounds: the plugin decides when a duel ends and respawns the players itself
        ["mp_ignore_round_win_conditions"] = "1", ["mp_roundtime"] = "60", ["mp_roundtime_defuse"] = "60",
        ["mp_freezetime"] = "0", ["mp_respawn_on_death_t"] = "0", ["mp_respawn_on_death_ct"] = "0",
        // nothing about the other arena: no free camera, radar or voice. No fade to black: it could outlast a respawn.
        ["mp_forcecamera"] = "2", ["mp_fadetoblack"] = "0", ["sv_disable_radar"] = "1",
        ["sv_deadtalk"] = "0", ["sv_alltalk"] = "0", ["sv_full_alltalk"] = "0",
    };

    bool twin;
    bool roundOpen;                       // warmup is over and CS2 started its one long round
    DateTime courtDeadline;               // everyone on the server by then; after that, the CS2 round start by then
    Timer? courtTimer;
    readonly Dictionary<string, string> savedRules = new();
    readonly Dictionary<ulong, DateTime> away = new();

    static bool Includes(Match m, ulong id) => m.A == id || m.B == id;
    static ulong Other(Match m, ulong id) => id == m.A ? m.B : m.A;
    IEnumerable<Match> Courts() => matches.Where(m => m.Winner == 0 && !m.Void);
    Match? CourtOf(ulong id) => Courts().FirstOrDefault(m => Includes(m, id));

    // ---- start and stop ----
    bool SetupCourts()
    {
        if (Path.GetFileNameWithoutExtension(Server.MapName) != TwinMap) return false;
        if (botIds.Count != 0) { Cancel("the two-arena map needs four human players"); return true; }
        twin = true; roundOpen = false;
        savedRules.Clear(); away.Clear(); awayUsed.Clear();
        foreach (var (name, value) in TwinCvars)
        {
            var rule = ConVar.Find(name);
            var old = rule?.Type switch
            {
                ConVarType.Bool => rule.GetPrimitiveValue<bool>() ? "1" : "0",
                ConVarType.Int32 => rule.GetPrimitiveValue<int>().ToString(),
                ConVarType.Float32 => rule.GetPrimitiveValue<float>().ToString(System.Globalization.CultureInfo.InvariantCulture),
                _ => null,
            };
            if (old != null) savedRules[name] = old;
            Server.ExecuteCommand($"{name} {value}");
        }
        courtDeadline = DateTime.UtcNow.AddSeconds(JoinSeconds);
        Send(new { @event = "spin_bracket_loaded", players = cfg!.Players, arenas = 2 });
        foreach (var m in Courts()) Send(new { @event = "spin_match_wait", match = m.Name, seconds = JoinSeconds });
        courtTimer = AddTimer(0.1f, TickCourts, TimerFlags.REPEAT);
        return true;
    }

    void StopCourts()
    {
        if (!twin) return;
        twin = roundOpen = false;
        courtTimer?.Kill(); courtTimer = null;
        SeparateVoice(false);
        foreach (var p in Players()) Hold(p, false);
        away.Clear();
        foreach (var (name, value) in savedRules) Server.ExecuteCommand($"{name} {value}");
        savedRules.Clear();
    }

    // All four are here, or the time to join is up: open one long CS2 round for the whole bracket. The duels start when
    // it does. Whoever is not here forfeits.
    void OpenRound()
    {
        live = true;
        courtDeadline = DateTime.UtcNow.AddSeconds(10);
        SeparateVoice(true);
        Server.ExecuteCommand("mp_warmup_end");
        if (!AwpMode) Server.PrintToChatAll(" \x04[SpinCounter]\x01 Rifle: type !ak, !m4 (M4A4) or !m4s (M4A1-S) in chat.");
        foreach (var m in Courts().ToArray())
        {
            if (!BothHere(m)) { CourtNoShow(m); if (!twin) return; continue; }
            Announce(m);
            Go(m, Phase.Reset, Step);
            foreach (var id in new[] { m.A, m.B }) Seat(m, id);
        }
    }

    bool BothHere(Match m) => Find(m.A) != null && Find(m.B) != null;

    void CourtNoShow(Match m)
    {
        bool a = Find(m.A) != null, b = Find(m.B) != null;
        if (!a && !b) { VoidCourt(m, "neither player showed up"); return; }
        Server.PrintToChatAll($" \x04[SpinCounter]\x01 {Label(m)}: a player did not show up, the opponent wins.");
        CompleteCourt(m, a ? m.A : m.B, forfeit: true);
    }

    // CS2 started a round: the first one, or one it forced (it respawns everybody). Duels in progress are replayed.
    void OnCourtRoundStart()
    {
        if (!twin || !live) return;
        roundOpen = true;
        foreach (var m in Courts()) if (m.Phase is not (Phase.Paused or Phase.Waiting)) Go(m, Phase.Reset, Step);
    }

    // Both semifinals are decided: the final, or the end if one of them had nobody left in it. Decided at once, because
    // the site may load the next match on this server within seconds.
    void AfterSemifinals()
    {
        var through = matches.Where(m => m.Winner != 0).Select(m => m.Winner).ToList();
        if (through.Count == 1) { Champion(through[0]); return; }
        if (through.Count == 0) { Finish(); return; }
        var final = new Match { Name = "final", A = through[0], B = through[1] };
        matches.Add(final);
        current = 2;
        away.Clear(); awayUsed.Clear();
        SeparateVoice(true);
        if (BothHere(final)) { StartFinal(final); return; }
        Go(final, Phase.Waiting, TimeSpan.FromSeconds(RejoinSeconds));
        Log($"final: waiting {RejoinSeconds} s for its players");
        Send(new { @event = "spin_match_wait", match = final.Name, seconds = RejoinSeconds });
        Server.PrintToChatAll($" \x04[SpinCounter]\x01 The final: waiting for a player. Not here in {RejoinSeconds / 60} minutes means a forfeit.");
    }

    void StartFinal(Match final)
    {
        Go(final, Phase.Reset, TimeSpan.FromSeconds(5));
        SeparateVoice(true);
        Announce(final);
        Server.PrintToChatAll(" \x04[SpinCounter]\x01 The final starts in 5 seconds.");
    }

    void Announce(Match m)
    {
        Log($"{m.Name} starts: {m.A} vs {m.B}, first to {cfg!.FirstTo}");
        Send(new { @event = "spin_match_start", match = m.Name, players = new[] { m.A.ToString(), m.B.ToString() } });
    }

    // ---- the clock: ten times a second ----
    void TickCourts()
    {
        if (!twin || cfg == null) return;
        var now = DateTime.UtcNow;
        if (!live)
        {
            if (roster.All(id => Find(id) != null) || now >= courtDeadline) OpenRound();
            return;
        }
        if (!roundOpen)
        {
            if (now < courtDeadline) return;
            Log("CS2 did not report a round start; starting the duels anyway");
            OnCourtRoundStart();
        }
        foreach (var m in Courts().ToArray())
        {
            TickCourt(m, now);
            if (!twin) return;            // canceled, or the bracket is over
        }
    }

    static void Go(Match m, Phase phase, TimeSpan wait) { m.Phase = phase; m.At = DateTime.UtcNow + wait; }

    void TickCourt(Match m, DateTime now)
    {
        if (m.Phase == Phase.Waiting)
        {
            if (BothHere(m)) StartFinal(m); else if (now >= m.At) CourtNoShow(m);
            return;
        }
        if (IsAway(m, now)) return;
        if (m.Phase == Phase.Duel ? Alive(m.A) && Alive(m.B) && now < m.At : now < m.At) return;
        switch (m.Phase)
        {
            case Phase.Reset:
                m.Tries = 0;
                foreach (var id in new[] { m.A, m.B }) Seat(m, id);
                Go(m, Phase.Spawn, Step);
                break;
            case Phase.Spawn:
                foreach (var id in new[] { m.A, m.B }) if (!Alive(id)) Find(id)?.Respawn();
                Go(m, Phase.Place, Step);
                break;
            case Phase.Place:
                if (!Alive(m.A) || !Alive(m.B))
                {
                    if (++m.Tries >= SpawnTries) { Cancel("a player could not spawn"); return; }
                    foreach (var id in new[] { m.A, m.B }) Seat(m, id);
                    Go(m, Phase.Spawn, Step);
                    break;
                }
                m.FraggedA = m.FraggedB = m.Checked = false;
                foreach (var id in new[] { m.A, m.B }) PlaceInArena(m, Find(id)!);
                Go(m, Phase.Freeze, FreezeTime / 2);
                break;
            case Phase.Freeze:
                // halfway: hand out a missing primary weapon again; at the end: fight
                if (!m.Checked)
                {
                    m.Checked = true;
                    foreach (var id in new[] { m.A, m.B })
                        if (Find(id) is { } p && !HasPrimary(p)) { Log($"{id} has no {Primary(p)}, giving it again"); p.GiveNamedItem(Primary(p)); }
                    Go(m, Phase.Freeze, FreezeTime / 2);
                    break;
                }
                // Never a reason to cancel: the wheel has been spun, and a player who got rid of the weapon would get a refund.
                foreach (var id in new[] { m.A, m.B })
                    if (Find(id) is { PawnIsAlive: true } p)
                    {
                        if (!HasPrimary(p)) { Log($"{id} still has no {Primary(p)}, giving it once more"); p.GiveNamedItem(Primary(p)); }
                        Hold(p, false);
                    }
                Go(m, Phase.Duel, DuelTime);
                break;
            case Phase.Duel:
                if (!Alive(m.A) || !Alive(m.B)) { Go(m, Phase.Settle, SettleTime); break; }
                // time is up: more health wins the duel, equal health plays it again
                int healthA = Health(m.A), healthB = Health(m.B);
                Tell(m, $"Time is up, health {healthA} : {healthB}." + (healthA == healthB ? " The duel is played again." : ""));
                Score(m, healthA == healthB ? 0 : healthA > healthB ? m.A : m.B);
                break;
            case Phase.Settle:
                // a player who was killed and then left still lost the duel
                bool downA = m.FraggedA || Find(m.A) != null && !Alive(m.A), downB = m.FraggedB || Find(m.B) != null && !Alive(m.B);
                if (downA && downB) Tell(m, "Both down. The duel is played again.");
                Score(m, downA == downB ? 0 : downA ? m.B : m.A);
                break;
        }
    }

    // How long this player may still be away: 90 seconds at a time, 3 minutes in the whole match.
    double AwayLeft(ulong id) => Math.Max(1, Math.Min(AwaySeconds, AwayTotal - awayUsed.GetValueOrDefault(id)));
    DateTime AwayUntil(ulong id) => away[id].AddSeconds(AwayLeft(id));

    // Someone of this arena is not on the server: only this arena waits. When the time is up the other player wins the
    // match, here or not. If both run out at the same moment nobody goes through; it is never refunded.
    bool IsAway(Match m, DateTime now)
    {
        var gone = new List<ulong>();
        foreach (var id in new[] { m.A, m.B })
            if (Find(id) == null) { gone.Add(id); away.TryAdd(id, now); }
            else if (away.Remove(id, out var since)) awayUsed[id] = awayUsed.GetValueOrDefault(id) + (now - since).TotalSeconds;
        if (gone.Count == 0)
        {
            if (m.Phase == Phase.Paused)
            {
                SeparateVoice(true);
                Tell(m, "Both players are back. The duel is played again.");
                Go(m, Phase.Reset, TimeSpan.FromSeconds(1.5));
            }
            return false;
        }
        if (m.Phase == Phase.Settle && (m.FraggedA || m.FraggedB)) return false;   // that duel was decided before they left
        if (m.Phase != Phase.Paused)
        {
            m.Phase = Phase.Paused;
            Log($"{m.Name}: {string.Join(", ", gone)} left, paused, {AwayLeft(gone[0]):0} s to return");
            Tell(m, $"Your opponent left. They have {AwayLeft(gone[0]):0} seconds to come back.");
            foreach (var id in new[] { m.A, m.B }) if (Find(id) is { } p) Hold(p, false);
        }
        var first = gone.MinBy(AwayUntil);
        if (now < AwayUntil(first)) return true;
        if (gone.Count == 2 && AwayUntil(m.A) == AwayUntil(m.B)) VoidCourt(m, "both players left");
        else CompleteCourt(m, Other(m, first), forfeit: true);
        return true;
    }

    // ---- scoring ----
    HookResult OnCourtDeath(EventPlayerDeath ev, GameEventInfo info)
    {
        if (!twin || ev.Userid is not { IsValid: true } victim) return HookResult.Continue;
        var m = CourtOf(victim.SteamID);
        if (m == null || m.Phase is not (Phase.Duel or Phase.Settle)) return HookResult.Continue;
        // only a kill by the opponent counts here: a leaving player also "dies", and that is a pause, not a lost duel
        if (ev.Attacker is not { IsValid: true } killer || killer.SteamID != Other(m, victim.SteamID)) return HookResult.Continue;
        if (victim.SteamID == m.A) m.FraggedA = true; else m.FraggedB = true;
        if (m.Phase == Phase.Duel) Go(m, Phase.Settle, SettleTime);
        return HookResult.Continue;
    }

    void Score(Match m, ulong winner)     // 0 = nobody, play it again
    {
        if (winner != 0)
        {
            if (winner == m.A) m.WinsA++; else m.WinsB++;
            Log($"{m.Name} score {m.WinsA}:{m.WinsB}");
            Send(new { @event = "spin_round_end", match = m.Name, score = new[] { m.WinsA, m.WinsB } });
            if (Math.Max(m.WinsA, m.WinsB) >= cfg!.FirstTo) { CompleteCourt(m, winner, forfeit: false); return; }
        }
        Go(m, Phase.Reset, NextDuel);
    }

    void CompleteCourt(Match m, ulong winner, bool forfeit)
    {
        m.Winner = winner; m.Loser = Other(m, winner);
        ForgetAway(m);
        Log($"{m.Name} won by {winner} {m.WinsA}:{m.WinsB}{(forfeit ? " (forfeit)" : "")}");
        Send(new { @event = "spin_match_end", match = m.Name, winner = m.Winner.ToString(), loser = m.Loser.ToString(), score = new[] { m.WinsA, m.WinsB }, forfeit });
        if (m.Name == "final") { Champion(winner); return; }
        Eliminate(m.Loser);
        if (Find(winner) is { } p)
        {
            p.ChangeTeam(CsTeam.Spectator);
            if (Courts().Any()) p.PrintToChat(" \x04[SpinCounter]\x01 You are in the final. It starts when the other semifinal ends.");
        }
        if (!Courts().Any()) AfterSemifinals();
    }

    // Nobody is left in this match. The website gives the prize to the other finalist, or splits it.
    void VoidCourt(Match m, string why)
    {
        m.Void = true;
        ForgetAway(m);
        Log($"{m.Name}: {why}");
        Send(new { @event = "spin_match_void", match = m.Name });
        if (m.Name == "final") { Finish(); return; }
        Eliminate(m.A); Eliminate(m.B);
        if (!Courts().Any()) AfterSemifinals();
    }

    void ForgetAway(Match m)
    {
        foreach (var id in new[] { m.A, m.B }) { away.Remove(id); awayUsed.Remove(id); }
    }

    // ---- players ----
    bool Alive(ulong id) => Find(id) is { PawnIsAlive: true } p && p.PlayerPawn.Value is { IsValid: true };
    int Health(ulong id) => Find(id)?.PlayerPawn.Value?.Health ?? 0;

    void Seat(Match m, ulong id)
    {
        var side = id == m.A ? CsTeam.Terrorist : CsTeam.CounterTerrorist;
        if (Find(id) is { } p && p.Team != side) p.ChangeTeam(side);
    }

    // Players without a match right now (waiting for the start or the final) watch; nobody can pick a team.
    void SeatWaiting()
    {
        foreach (var p in Players())
            if (roster.Contains(p.SteamID) && p.Connected == PlayerConnectedState.Connected && (!live || CourtOf(p.SteamID) == null) && p.Team != CsTeam.Spectator)
                p.ChangeTeam(CsTeam.Spectator);
    }

    void PlaceInArena(Match m, CCSPlayerController p)
    {
        var pawn = p.PlayerPawn.Value!;
        var t = p.SteamID == m.A;
        pawn.Health = 100;
        Utilities.SetStateChanged(pawn, "CBaseEntity", "m_iHealth");
        pawn.Teleport(new Vector(t ? -SpawnX : SpawnX, m.Name == "semi_b" ? ArenaY : -ArenaY, SpawnZ), new QAngle(0, t ? 0 : 180, 0), new Vector(0, 0, 0));
        Equip(p);
        Hold(p, true);
        // the scoreboard shows both arenas mixed together, so everyone gets their own score
        int mine = t ? m.WinsA : m.WinsB, theirs = t ? m.WinsB : m.WinsA;
        p.PrintToCenter($"{Label(m)}   {mine} : {theirs}   first to {cfg!.FirstTo}");
        p.PrintToChat($" \x04[SpinCounter]\x01 {Label(m)}: you {mine} : {theirs} opponent, first to {cfg.FirstTo}");
    }

    // Stand still (or walk again).
    static void Hold(CCSPlayerController p, bool still)
    {
        if (!p.PawnIsAlive || p.PlayerPawn.Value is not { IsValid: true } pawn) return;
        var move = still ? MoveType_t.MOVETYPE_OBSOLETE : MoveType_t.MOVETYPE_WALK;
        pawn.MoveType = move;
        Schema.SetSchemaValue(pawn.Handle, "CBaseEntity", "m_nActualMoveType", (int)move);
        Utilities.SetStateChanged(pawn, "CBaseEntity", "m_MoveType");
    }

    bool HasPrimary(CCSPlayerController p)
    {
        var weapons = p.PlayerPawn.Value?.WeaponServices?.MyWeapons;
        return weapons != null && weapons.Any(h => h.Value is { IsValid: true } w && (ItemDefinition)w.AttributeManager.Item.ItemDefinitionIndex is var item &&
            (AwpMode ? item == ItemDefinition.AWP : item is ItemDefinition.AK_47 or ItemDefinition.M4A4 or ItemDefinition.M4A1_S));
    }

    static void Tell(ulong id, string text) => Players().FirstOrDefault(p => p.SteamID == id)?.PrintToChat($" \x04[SpinCounter]\x01 {text}");
    static void Tell(Match m, string text) { Tell(m.A, text); Tell(m.B, text); }

    // ---- nothing about the other arena reaches a player ----
    // Only pawns of the other arena are hidden. A player's own opponent is always sent, also after death.
    void FilterCourts(CCheckTransmitInfoList list)
    {
        if (!twin || !live) return;
        var players = Players().ToArray();
        foreach (var (info, viewer) in list)
        {
            if (viewer == null || !viewer.IsValid) continue;
            foreach (var p in players)
                if (p.SteamID != viewer.SteamID && !SameMatch(viewer.SteamID, p.SteamID) && p.PlayerPawn.Value is { IsValid: true } pawn)
                    info.TransmitEntities.Remove(pawn);
        }
    }

    bool SameMatch(ulong a, ulong b) => matches.Any(m => Includes(m, a) && Includes(m, b));

    void SeparateVoice(bool on)
    {
        var players = Players().ToArray();
        foreach (var p in players)
            foreach (var q in players)
                if (p.SteamID != q.SteamID)
                    p.SetListenOverride(q, on && !SameMatch(p.SteamID, q.SteamID) ? ListenOverride.Mute : ListenOverride.Default);
    }
}

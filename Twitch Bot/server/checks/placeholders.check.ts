import assert from "node:assert/strict";
import { EMPTY_STATS, rankView } from "../../shared/cards.ts";
import type { IOverview, IPlaylistOverview } from "../../shared/api.ts";
import { PLACEHOLDER_GROUPS, baseKey, preview } from "../../shared/placeholders.ts";
import type { ISkill } from "../../shared/ranks.ts";
import { BUILT_IN, cleanReply, createValues, fill, since, type IValueContext } from "../commands/placeholders.ts";
import { check, section } from "./harness.ts";

const NOW = Date.UTC(2026, 10, 30, 17, 26);
const skill = (change: Partial<ISkill> = {}): ISkill => ({ playlist: "2v2", value: 60.75, tier: 17, division: 3, matches: 80, placement: 10, streak: 2, ...change });
const data = (change: Partial<IPlaylistOverview> = {}): IPlaylistOverview => ({ view: rankView(skill()), stats: EMPTY_STATS, start: null, end: null, peak: null, ...change });

const state = (change: Partial<IOverview> = {}): IOverview => ({
    live: { since: NOW - 134 * 60_000, game: "Rocket League", rocketLeague: true },
    session: { startedAt: NOW - 134 * 60_000, endedAt: null },
    shown: "2v2",
    playlists: {
        "1v1": data({ view: rankView(skill({ value: 45.6, tier: 15 })) }),
        "2v2": data({
            stats: {
                wins: 7,
                losses: 4,
                streak: 3,
                today: 27,
                games: [
                    { outcome: "loss", count: 1, delta: -9, at: 1 },
                    { outcome: "win", count: 1, delta: 8, at: 2 },
                ],
            },
            peak: 1331,
        }),
        "3v3": data({ view: null }),
    },
    updatedAt: NOW,
    stale: false,
    commands: [],
    ...change,
});

const context = (change: Partial<IValueContext> = {}): IValueContext => ({
    user: "zuschauer_1",
    args: "@Zuschauer_2 gg wp",
    streamer: { name: "MecryTv", login: "mecrytv" },
    count: 42,
    clip: null,
    now: NOW,
    live: { login: "mecrytv", name: "MecryTv", streamId: "s", startedAt: NOW - 134 * 60_000, gameId: "30921", gameName: "Rocket League", title: "Ranked 2v2 bis GC", viewers: 1128 },
    rl: async () => state(),
    channel: async () => ({ title: "Offline-Titel", game: "Just Chatting" }),
    followers: async () => 1204,
    chatters: async () => 96,
    followedAt: async () => Date.UTC(2025, 7, 15),
    createdAt: async () => Date.UTC(2022, 10, 1),
    watchMinutes: async () => 38 * 60 + 12,
    topViewers: async () => [
        { name: "zuschauer_2", minutes: 61 * 60 },
        { name: "zuschauer_1", minutes: 38 * 60 },
    ],
    profile: async () => ({ reward: { level: 6, wins: 7 }, career: { wins: 1, goals: 6118, assists: 1, saves: 4399, shots: 1, mvps: 1 } }),
    online: async () => 142_380,
    quote: async () => "Der Pfosten war schuld",
    commands: async () => ["rank", "mmr"],
    ...change,
});

const say = (text: string, change: Partial<IValueContext> = {}, own: Record<string, string> = {}, random?: () => number): Promise<string> => fill(text, createValues(context(change)), own, random);

export async function checkPlaceholders(): Promise<void> {
    section("Platzhalter");

    await check("Jeder Platzhalter der Liste hat eine Auflösung, und jede Auflösung steht in der Liste", () => {
        const listed = PLACEHOLDER_GROUPS.flatMap((group) => group.items.map((item) => baseKey(item.key))).toSorted();
        const resolved = [...Object.keys(createValues(context())), ...BUILT_IN].toSorted();

        assert.deepEqual(resolved, listed);
        assert.equal(new Set(listed).size, listed.length, "keiner doppelt");
    });

    await check("Zuschauer", async () => {
        assert.equal(await say("{user} {target} {args.1} | {args}"), "zuschauer_1 Zuschauer_2 @Zuschauer_2 | @Zuschauer_2 gg wp");
        assert.equal(await say("{target}", { args: "" }), "zuschauer_1");
        assert.equal(await say("{target}", { args: "böse/../name x" }), "zuschauer_1", "nur Namen, wie Twitch sie erlaubt");
        assert.equal(await say("{user.follow} | {user.age} | {user.watchtime}"), "1 Jahr 3 Monaten | 4 Jahren | 38 Std.");
        assert.equal(await say("{user.watchtime}", { watchMinutes: async () => 40 }), "40 Min.");
    });

    await check("Kanal und Stream, offline mit Titel und Kategorie des Kanals", async () => {
        assert.equal(await say("{streamer} {streamer.followers} {stream.title} {stream.game} {stream.uptime} {stream.viewers} {stream.chatters} {stream.url}"), "MecryTv 1.204 Ranked 2v2 bis GC Rocket League 2 Std. 14 Min. 1.128 96 twitch.tv/mecrytv");
        assert.equal(await say("{stream.title} {stream.game} {stream.uptime} {stream.viewers}", { live: null }), "Offline-Titel Just Chatting – –");
    });

    await check("Rocket League", async () => {
        assert.equal(await say("{rl.playlist} {rl.rank} {rl.division} {rl.mmr} {rl.mmr.1v1} {rl.mmr.2v2} {rl.mmr.3v3}"), "2v2 Champion II Div IV 1315 1012 1315 –");
        assert.equal(await say("{rl.today} {rl.wins} {rl.losses} {rl.winrate} {rl.streak} {rl.last} {rl.peak}"), "+27 7 4 64 % 3 Siege Sieg, +8 1331");
        assert.equal(await say("{rl.reward} | {rl.goals} {rl.saves} {rl.online}"), "Champion, 7 von 10 Siegen | 6.118 4.399 142.380");
    });

    await check("Ohne laufenden Stream gibt es keine Zahlen von gestern, ohne Spiele keine Quote", async () => {
        const ended = async () => state({ session: { startedAt: 1, endedAt: 2 } });

        assert.equal(await say("{rl.today} {rl.wins} {rl.losses} {rl.winrate} {rl.streak} {rl.last} {rl.mmr}", { rl: ended }), "– – – – – – 1315");
        const fresh = async () => state({ playlists: { ...state().playlists, "2v2": data({ stats: { ...EMPTY_STATS, today: 0 } }) } });
        assert.equal(await say("{rl.today} {rl.wins} {rl.winrate} {rl.streak} {rl.last}", { rl: fresh }), "±0 0 – – –");
    });

    await check("Serie und letztes Spiel in allen Formen", async () => {
        const played = (streak: number, outcome: "win" | "loss" | null, count: number, delta: number) => async () => state({ playlists: { ...state().playlists, "2v2": data({ stats: { wins: 1, losses: 1, streak, today: 0, games: [{ outcome, count, delta, at: 1 }] } }) } });

        assert.equal(await say("{rl.streak} | {rl.last}", { rl: played(1, "win", 2, 17) }), "1 Sieg | 2 Siege, +17");
        assert.equal(await say("{rl.streak} | {rl.last}", { rl: played(-1, "loss", 1, -8) }), "1 Niederlage | Niederlage, −8");
        assert.equal(await say("{rl.streak} | {rl.last}", { rl: played(-3, null, 3, 5) }), "3 Niederlagen | 3 Spiele, +5");
    });

    await check("Platzierung, Supersonic Legend und kein Wert: keine Division, kein Komma vor nichts, nie 0", async () => {
        const with2v2 = (change: Partial<ISkill> | null) => async () => state({ playlists: { ...state().playlists, "2v2": data({ view: change && rankView(skill(change)) }) } });
        const text = "{rl.rank} {rl.division}, {rl.mmr} MMR";

        assert.equal(await say(text, { rl: with2v2({ placement: 3 }) }), "Unranked (Platzierung 3/10), – MMR");
        assert.equal(await say(text, { rl: with2v2({ tier: 22, division: 0, value: 108 }) }), "Supersonic Legend, 2260 MMR");
        assert.equal(await say(text, { rl: with2v2(null) }), "–, – MMR");
    });

    await check("Allgemein", async () => {
        assert.equal(await say("{commands} | {quote} | {watchtime.top} | {count} | {time} | {date}"), "!rank !mmr | „Der Pfosten war schuld“ | zuschauer_2 61 Std., zuschauer_1 38 Std. | 42 | 18:26 | 30.11.2026");
        assert.equal(await say("{clip.url}", { clip: "clips.twitch.tv/abc" }), "clips.twitch.tv/abc");
        assert.equal(await say("{time}", { now: Date.UTC(2026, 9, 25, 1, 30) }), "02:30", "nach der Umstellung auf Winterzeit");
        assert.equal(await say("{time}", { now: Date.UTC(2026, 9, 25, 0, 30) }), "02:30", "davor");
    });

    await check("Fehlt ein Wert oder scheitert er, steht ein Strich", async () => {
        const none = async () => null;
        const text = "{user.follow} {user.age} {user.watchtime} {streamer.followers} {stream.chatters} {rl.reward} {rl.goals} {rl.online} {quote} {watchtime.top} {clip.url}";

        assert.equal(await say(text, { followedAt: none, createdAt: none, watchMinutes: none, followers: none, chatters: none, profile: none, online: none, quote: none, topViewers: async () => [], clip: null }), "– – – – – – – – – – –");
        assert.equal(await say("{rl.mmr} {user}", { rl: () => Promise.reject(new Error("weg")) }), "– zuschauer_1");
    });

    await check("Zufall und Auswahl", async () => {
        assert.equal(await say("{random:1-6}", {}, {}, () => 0.999), "6");
        assert.equal(await say("{random:1-6}", {}, {}, () => 0), "1");
        assert.equal(await say("{random:6-1} {random:x} {random}"), "– – –");
        assert.equal(await say("{pick:a|b}", {}, {}, () => 0.6), "b");
        assert.equal(await say("{pick: ja | nein }", {}, {}, () => 0), "ja");
        assert.equal(await say("{pick:}"), "–");
        let roll = 0;
        assert.equal(await say("{random:1-9} {random:1-9}", {}, {}, () => (roll += 0.3)), "3 6", "jeder Wurf für sich");
    });

    await check("Eigene Platzhalter, Umlaute im Namen, unbekannte bleiben stehen", async () => {
        assert.equal(await say("{my.discord} {my.zähler} {my.nix} {my.constructor} {foo} {}", {}, { discord: "discord.gg/x", zähler: "17" }), "discord.gg/x 17 {my.nix} {my.constructor} {foo} {}");
    });

    await check("Was jemand im Chat schreibt, wird nie selbst aufgelöst", async () => {
        assert.equal(await say("{args}", { args: "{streamer} {my.discord}" }, { discord: "geheim" }), "{streamer} {my.discord}");
        assert.equal(await say("{user}", { user: "{args}" }), "{args}");
        assert.equal(await say("{my.a}", {}, { a: "{streamer}" }), "{streamer}");
    });

    await check("Groß und klein ist egal, jeder Wert wird nur einmal geholt", async () => {
        let asked = 0;
        const followers = async () => (asked += 1);

        assert.equal(await say("{Streamer} {streamer.FOLLOWERS} {streamer.followers}", { followers }), "MecryTv 1 1");
        assert.equal(asked, 1);
    });

    await check("Nur was vorkommt, wird geholt", async () => {
        let asked = 0;
        await say("{user}", { followers: async () => (asked += 1), rl: async () => ((asked += 1), state()) });
        assert.equal(asked, 0);
    });

    section("Zeitspannen");

    await check("Zwei größte Einheiten im Dativ", () => {
        const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 12);

        assert.equal(since(day(2026, 11, 29), day(2026, 11, 30)), "1 Tag");
        assert.equal(since(day(2026, 11, 20), day(2026, 11, 30)), "10 Tagen");
        assert.equal(since(day(2026, 10, 30), day(2026, 11, 30)), "1 Monat");
        assert.equal(since(day(2026, 9, 25), day(2026, 11, 30)), "2 Monaten 5 Tagen");
        assert.equal(since(day(2025, 11, 30), day(2026, 11, 30)), "1 Jahr");
        assert.equal(since(day(2022, 10, 15), day(2026, 11, 30)), "4 Jahren 1 Monat");
        assert.equal(since(day(2026, 1, 31), day(2026, 3, 1)), "1 Monat 1 Tag");
        assert.equal(since(Date.UTC(2026, 10, 30, 8), Date.UTC(2026, 10, 30, 17)), "heute");
        assert.equal(since(day(2026, 12, 5), day(2026, 11, 30)), "heute", "Uhren gehen nie ganz gleich");
    });

    section("Antworten säubern");

    await check("Keine Befehle an Twitch, auch nicht über eingesetzte Werte", async () => {
        for (const text of ["/ban x", ".ban x", "  /timeout y", "​/ban x"]) assert.equal(cleanReply(text), null, JSON.stringify(text));
        assert.equal(cleanReply(await say("{args}", { args: "/ban zuschauer_1" })), null);
        assert.equal(cleanReply("gut /nicht am Anfang"), "gut /nicht am Anfang");
    });

    await check("Zeilenumbrüche, Steuerzeichen, doppelte Leerzeichen und Leeres", () => {
        assert.equal(cleanReply("a\r\nb\tc   d , e"), "a b c d, e");
        assert.equal(cleanReply("a\u0000b\u0007"), "ab");
        assert.equal(cleanReply("   "), null);
    });

    await check("Höchstens 400 Zeichen, ohne ein Emoji zu zerschneiden", () => {
        const long = cleanReply(`${"a".repeat(398)}👨‍👩‍👧 ende`);

        assert.equal(long, "a".repeat(398));
        assert.equal(cleanReply("b".repeat(500))?.length, 400);
    });

    section("Vorschau");

    await check("Beispiele aus der Liste, eigene Werte, Unbekanntes bleibt", () => {
        assert.equal(preview("{streamer} {rl.playlist}: {rl.rank} {rl.division}, {rl.mmr} MMR {my.ziel} {foo}", { ziel: "GC" }), "MecryTv 2v2: Champion II Div IV, 1315 MMR GC {foo}");
        assert.equal(preview("{random:1-6} {pick:rot|blau}", {}), "6 rot");
        assert.equal(preview("{streamer} {STREAMER} {user}", {}, { streamer: "Ich" }), "Ich Ich zuschauer_1", "bekannte Werte statt Beispiel");
    });
}

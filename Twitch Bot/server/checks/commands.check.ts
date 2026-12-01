import assert from "node:assert/strict";
import { COMMAND_GROUPS, COMMAND_NAME, STANDARD, TEMPLATES, commandErrors, findTemplate, splitNames, takenNames, type ICategory, type ICommand, type IOwnPlaceholder } from "../../shared/commands.ts";
import { rankView } from "../../shared/cards.ts";
import { baseKey, PLACEHOLDER_GROUPS, TOKEN } from "../../shared/placeholders.ts";
import type { ILive } from "../twitch/helix.ts";
import { levelOf, mayUse, parse, type IChatMessage } from "../commands/parse.ts";
import { createRunner, type IRunnerDeps } from "../commands/run.ts";
import { createDefaults, type ICommandRow } from "../commands/store.ts";
import { MemoryCommands, browser, game, sessionRow, streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

const T0 = Date.UTC(2026, 10, 30, 17, 0);
const BOT = "777";
const LIVE: ILive = { login: "mecrytv", name: "MecryTv", streamId: "s", startedAt: T0 - 60 * 60_000, gameId: "30921", gameName: "Rocket League", title: "Titel", viewers: 12 };

const message = (text: string, change: Partial<IChatMessage> = {}): IChatMessage => ({ channelId: "1001", userId: "50", login: "zuschauer_1", name: "Zuschauer_1", badges: [], text, messageId: "m1", at: T0, ...change });
const mod = { badges: ["moderator"], userId: "60", name: "ModName", login: "modname" } as const;

function world(change: { epic?: boolean; chatOn?: boolean; paused?: boolean; live?: ILive | null; mod?: boolean; running?: boolean; placement?: number } = {}) {
    const commands = new MemoryCommands();
    // Alle Vorlagen eingerichtet, so wie ein Streamer sie haben könnte.
    commands.install("1001");
    const sent: { channel: string; text: string; reply: string | undefined }[] = [];
    const log = { shoutouts: [] as string[], clips: 0, refreshed: [] as string[], forgotten: [] as string[], profile: 0, online: 0, notes: [] as string[], minutes: (38 * 60) as number | null };
    const clock = { now: T0 };
    const state = { send: "sent" as "sent" | "dropped" | "limited" | "offline", clip: "clips.twitch.tv/abc" as string | null, shoutout: "sent" as Awaited<ReturnType<IRunnerDeps["twitch"]["shoutout"]>> | "kaputt", updatedAt: T0 };
    const person = streamer({ userId: "1001", chatOn: change.chatOn ?? true, pausedAt: change.paused ? 1 : null, accessOk: !change.paused, epicId: change.epic === false ? null : "a".repeat(32) });
    const skill = { playlist: "2v2", value: 60.75, tier: 17, division: 3, matches: 80, placement: change.placement ?? 10, streak: 2 } as const;

    const deps: IRunnerDeps = {
        botId: () => BOT,
        streamer: async (id) => (id === "1001" ? person : null),
        allowed: (one) => one.pausedAt === null,
        store: commands,
        live: () => (change.live === undefined ? LIVE : change.live),
        modIn: () => change.mod ?? true,
        overview: async () => ({
            live: null,
            session: change.running === false ? null : { startedAt: T0 - 60 * 60_000, endedAt: null },
            shown: "2v2",
            playlists: {
                "1v1": { view: null, stats: { wins: 0, losses: 0, streak: 0, today: null, games: [] }, start: null, end: null, peak: null },
                "2v2": { view: rankView(skill), stats: { wins: 7, losses: 4, streak: 3, today: 27, games: [{ outcome: "win", count: 1, delta: 8, at: 1 }] }, start: 1288, end: 1315, peak: 1331 },
                "3v3": { view: null, stats: { wins: 0, losses: 0, streak: 0, today: null, games: [] }, start: null, end: null, peak: null },
            },
            updatedAt: state.updatedAt,
            stale: false,
            commands: [],
        }),
        session: async () => (change.running === false ? null : 5),
        refresh: async (id) => void log.refreshed.push(id),
        twitch: {
            channel: async () => ({ title: "Titel", game: "Rocket League" }),
            followers: async () => 1204,
            chatters: async () => 96,
            followedAt: async () => Date.UTC(2025, 7, 15),
            createdAt: async () => Date.UTC(2022, 10, 1),
            shoutout: async (_channel, login) => {
                log.shoutouts.push(login);
                if (state.shoutout === "kaputt") throw new Error("Netz");

                return state.shoutout;
            },
            clip: async () => ((log.clips += 1), state.clip),
        },
        prime: {
            profile: async () => ((log.profile += 1), { reward: { level: 6, wins: 7 }, career: { wins: 1, goals: 6118, assists: 1, saves: 4399, shots: 1, mvps: 1 } }),
            online: async () => ((log.online += 1), 142_380),
        },
        viewers: {
            minutes: async () => log.minutes,
            top: async () => [{ name: "a", minutes: 120 }],
            forget: async (_channel, viewer) => void log.forgotten.push(viewer),
        },
        send: async (channel, text, reply) => (state.send === "sent" && sent.push({ channel, text, reply }), state.send),
        note: (_user, entry) => log.notes.push(`${entry.title} ${entry.sub}`),
        now: () => clock.now,
        random: () => 0.5,
    };
    const runner = createRunner(deps);

    /** Schickt eine Nachricht und gibt die Antwort zurück. Die Uhr springt weit genug für jede Pause. */
    const say = async (text: string, more: Partial<IChatMessage> = {}): Promise<string | null> => {
        const before = sent.length;
        clock.now += 11 * 60_000;
        await runner.handle(message(text, { at: clock.now, ...more }));

        return sent.length > before ? sent.at(-1)!.text : null;
    };
    const set = async (name: string, patch: Partial<ICommandRow>): Promise<void> => {
        const row = (await commands.list("1001")).find((one) => one.name === name)!;
        commands.patch("1001", row.id, patch);
        runner.forget("1001");
    };
    const row = async (name: string) => (await commands.list("1001")).find((one) => one.name === name);

    return { commands, sent, log, clock, state, runner, say, set, row };
}

export async function checkCommands(): Promise<void> {
    section("Befehle lesen");

    await check("Name klein, Rest als Werte, Umlaute erlaubt", () => {
        assert.deepEqual(parse("!Rank  foo bar"), { name: "rank", args: "foo bar" });
        assert.deepEqual(parse("!zähler tode +"), { name: "zähler", args: "tode +" });
        assert.deepEqual(parse("!rank"), { name: "rank", args: "" });
        assert.deepEqual(parse("  !rank  "), { name: "rank", args: "" });
    });

    await check("Kein Befehl: Ausrufezeichen allein, in der Mitte oder mit Leerzeichen", () => {
        for (const text of ["! rank", "hallo !rank", "!", "!!", "", "!a-b-c!", `!${"x".repeat(26)}`]) assert.equal(parse(text)?.name ?? null, null, text);
    });

    await check("Twitch hängt manchmal ein unsichtbares Zeichen an", () => assert.deepEqual(parse("!rank 󠀀"), { name: "rank", args: "" }));

    await check("Zusammengesetzte Emoji bleiben ganz, sonst nichts Unsichtbares", () => {
        assert.equal(parse("!zitat add 👨‍👩‍👧 da 🏴󠁧󠁢󠁥󠁮󠁧󠁿!")?.args, "add 👨‍👩‍👧 da 🏴󠁧󠁢󠁥󠁮󠁧󠁿!");
        assert.equal(parse("!rank \u200D")?.args, "");
        assert.equal(parse("!zitat add ❤️‍🔥 👩🏽‍💻")?.args, "add ❤️‍🔥 👩🏽‍💻");
        assert.equal(parse("!zitat add a\u200D👍\u200Db")?.args, "add a👍b", "nur zwischen zwei Emoji");
        for (const text of ["\u200D!rank", "!rank\u200D foo", "!rank\u{E0020}", "!ra\u200Dnk"]) assert.equal(parse(text)?.name, "rank", JSON.stringify(text));
        assert.equal(parse("!zitat add a\u202Eb\u200Bc\uE000")?.args, "add abc");
    });

    await check("Abzeichen: Moderatoren und der Streamer dürfen alles, alle anderen sind User", () => {
        assert.deepEqual([levelOf(["broadcaster"]), levelOf(["moderator", "subscriber"]), levelOf(["lead_moderator"]), levelOf(["vip"]), levelOf(["subscriber"]), levelOf([])], ["mod", "mod", "mod", "all", "all", "all"]);
        assert.deepEqual([mayUse("all", "all"), mayUse("all", "mod"), mayUse("mod", "all"), mayUse("mod", "mod")], [true, false, true, true]);
    });

    section("Eingaben im Seitenblatt");

    await check("Weitere Namen: mit Komma, Leerzeichen oder Ausrufezeichen", () => {
        assert.deepEqual(splitNames(" !Rang, elo  mmr;elo,"), ["rang", "elo", "mmr"]);
        assert.deepEqual(splitNames("  "), []);
    });

    const good = { name: "rank", aliases: "rang, elo", answer: "Hallo", cooldown: "10", cooldownUser: "30" };

    await check("Was fehlt oder nicht passt, steht am Feld", () => {
        assert.deepEqual(commandErrors(good), {});
        assert.deepEqual(Object.keys(commandErrors({ name: "", aliases: "", answer: " ", cooldown: "", cooldownUser: "x" })), ["name", "answer", "cooldown", "cooldownUser"]);
        assert.deepEqual(Object.keys(commandErrors({ ...good, name: "a" })), ["name"]);
        assert.deepEqual(Object.keys(commandErrors({ ...good, name: "!Rank" })), []);
        assert.deepEqual(Object.keys(commandErrors({ ...good, name: "mit leer" })), ["name"]);
        assert.deepEqual(Object.keys(commandErrors({ ...good, aliases: "ok, x" })), ["aliases"]);
        assert.deepEqual(Object.keys(commandErrors({ ...good, aliases: "aa bb cc dd ee ff" })), ["aliases"]);
        assert.deepEqual(Object.keys(commandErrors({ ...good, aliases: "Rank" })), ["aliases"], "derselbe Name noch einmal");
        assert.deepEqual(Object.keys(commandErrors({ ...good, answer: "/ban x" })), ["answer"]);
        assert.deepEqual(Object.keys(commandErrors({ ...good, answer: " .timeout" })), ["answer"]);
        for (const bad of ["4", "601", "7,5", "-10"]) assert.deepEqual(Object.keys(commandErrors({ ...good, cooldown: bad })), ["cooldown"], bad);
    });

    await check("Vergebene Namen stehen am passenden Feld, der eigene stört nicht", () => {
        const rows = [{ id: 1, name: "rank", aliases: ["rang"] }, { id: 2, name: "dc", aliases: [] }];
        const taken = takenNames(rows, null);

        assert.deepEqual(commandErrors({ ...good, name: "!Rang", aliases: "" }, taken), { name: "!rang gibt es schon." });
        assert.deepEqual(commandErrors({ ...good, name: "elo", aliases: "stand, rang" }, taken), { aliases: "!rang gibt es schon." });
        assert.deepEqual(commandErrors({ ...good, name: "vergissmich", aliases: "" }, taken), { name: "!vergissmich gibt es schon." });
        assert.deepEqual(commandErrors({ ...good, name: "rank", aliases: "rang" }, takenNames(rows, 1)), {});
        assert.deepEqual(Object.keys(commandErrors({ ...good, name: "rank", aliases: "dc" }, takenNames(rows, 1))), ["aliases"]);
    });

    section("Standard-Befehle");

    await check("Fünf Standard-Befehle, 19 Vorlagen, gültige Namen, keiner doppelt, nur bekannte Platzhalter", () => {
        const all = [...STANDARD, ...TEMPLATES];
        const names = all.flatMap((one) => [one.name, ...one.aliases]);
        const known = new Set(PLACEHOLDER_GROUPS.flatMap((group) => group.items.map((item) => baseKey(item.key))));

        assert.deepEqual(STANDARD.map((one) => one.name), ["watchtime", "followage", "accountage", "uptime", "commands"]);
        assert.equal(TEMPLATES.length, 19);
        assert.equal(new Set(names).size, names.length);
        assert.ok(!names.includes("vergissmich"));
        for (const name of names) assert.match(name, COMMAND_NAME);
        for (const one of all) {
            assert.equal(findTemplate(one.name), one);
            assert.ok(COMMAND_GROUPS.some((group) => group.name === one.group));
            assert.ok(one.answer.length <= 400 && one.cooldown >= 5 && one.cooldown <= 600);
            for (const [, key] of one.answer.matchAll(TOKEN)) assert.ok(known.has(key), `${one.name}: ${key}`);
        }
    });

    await check("Am Anfang an: alle außer watchtime, denn das speichert etwas", () => {
        assert.deepEqual(
            createDefaults()
                .filter((one) => one.enabled)
                .map((one) => one.name)
                .toSorted(),
            ["accountage", "commands", "followage", "uptime"]
        );
    });

    await check("Jeder Rang-Befehl antwortet mit Werten", async () => {
        const w = world();

        assert.equal(await w.say("!rank"), "MecryTv 2v2: Champion II Div IV, 1315 MMR");
        assert.equal(await w.say("!elo"), "MecryTv 2v2: Champion II Div IV, 1315 MMR");
        assert.equal(await w.say("!mmr"), "1v1 – | 2v2 1315 | 3v3 –");
        assert.equal(await w.say("!session"), "Seit 1 Std. 44 Min.: 7 Siege, 4 Niederlagen (64 %), +27 MMR");
        assert.equal(await w.say("!last"), "Letztes Spiel: Sieg, +8");
        assert.equal(await w.say("!peak"), "Höchststand im 2v2, seit du Ballcam benutzt: 1331 MMR");
        assert.equal(await w.say("!reward"), "Season Reward: Champion, 7 von 10 Siegen");
        assert.equal(await w.say("!stats"), "Karriere: 6.118 Tore, 4.399 Paraden");
        assert.equal(await w.say("!followage"), "Zuschauer_1 folgt seit 1 Jahr 3 Monaten");
        assert.equal(await w.say("!followers"), "MecryTv hat 1.204 Follower");
        assert.equal(await w.say("!commands"), "!followage !accountage !uptime !commands !rank !mmr !session !last !peak !reward !stats !title !game !followers", "nur was an ist und jeder darf");
    });

    await check("Die Antwort geht als Antwort auf die Nachricht in den richtigen Kanal", async () => {
        const w = world();
        await w.say("!rank", { messageId: "m42" });

        assert.deepEqual([w.sent[0].channel, w.sent[0].reply], ["1001", "m42"]);
    });

    await check("Ohne Epic-Konto antworten die Rang-Befehle mit einem Satz, die übrigen normal", async () => {
        const w = world({ epic: false });

        assert.equal(await w.say("!rank"), "MecryTv hat noch kein Epic-Konto verbunden.");
        assert.equal(await w.say("!stats"), "MecryTv hat noch kein Epic-Konto verbunden.");
        assert.equal(await w.say("!uptime"), "Live seit 1 Std. 33 Min.");
        assert.equal(w.log.profile, 0);
    });

    await check("!session ohne laufenden Stream", async () => {
        assert.equal(await world({ running: false, live: null }).say("!session"), "Gerade läuft kein Stream.");
    });

    await check("In der Platzierung steht keine Division", async () => {
        assert.equal(await world({ placement: 3 }).say("!rank"), "MecryTv 2v2: Unranked (Platzierung 3/10), – MMR");
    });

    section("Wer wann darf");

    await check("Ausgeschaltet, unbekannt, Bot aus, pausiert, fremder Kanal, eigene Nachricht: still", async () => {
        assert.equal(await world().say("!lurk"), null);
        assert.equal(await world().say("!gibtesnicht"), null);
        assert.equal(await world({ chatOn: false }).say("!rank"), null);
        assert.equal(await world({ paused: true }).say("!rank"), null);
        assert.equal(await world().say("!rank", { channelId: "9" }), null);
        assert.equal(await world().say("!rank", { userId: BOT }), null);
    });

    await check("Rechte: „Nur Mods“ heißt Moderatoren und der Streamer", async () => {
        const w = world();
        await w.set("rank", { level: "mod" });

        assert.equal(await w.say("!rank"), null);
        assert.equal(await w.say("!rank", { badges: ["subscriber", "vip"] }), null);
        assert.ok(await w.say("!rank", mod));
        assert.ok(await w.say("!rank", { badges: ["broadcaster"] }));
        assert.ok(await w.say("!rank", { userId: "1001" }), "auch ohne Abzeichen");
    });

    await check("!cmd und !counter bleiben bei den Mods, auch wenn die Zeile etwas anderes sagt", async () => {
        const w = world();
        await w.set("cmd", { level: "all" });
        await w.set("counter", { level: "all", enabled: true });

        assert.equal(await w.say("!cmd add boese x"), null);
        assert.equal(await w.say("!counter tode +"), null);
        assert.ok(await w.say("!cmd", mod));
    });

    await check("Umbenannt behält eine Vorlage, was sie kann", async () => {
        const w = world();
        await w.set("so", { name: "shout", aliases: [] });

        assert.equal(await w.say("!shout @Freund_1", mod), "Schaut bei Freund_1 vorbei: twitch.tv/Freund_1");
        assert.deepEqual(w.log.shoutouts, ["freund_1"]);
    });

    await check("Ein leerer Befehl namens so macht keinen Shoutout", async () => {
        const w = world();
        await w.set("so", { template: null, level: "all" });

        assert.ok(await w.say("!so @Freund_1"));
        assert.deepEqual(w.log.shoutouts, []);
    });

    await check("Nur live und nur offline", async () => {
        const on = world();
        await on.set("rank", { when: "offline" });
        assert.equal(await on.say("!rank"), null);

        const off = world({ live: null });
        await off.set("rank", { when: "live" });
        assert.equal(await off.say("!rank"), null);
        await off.set("rank", { when: "offline" });
        assert.ok(await off.say("!rank"));
    });

    await check("Braucht den Bot als Moderator und hat ihn nicht: still", async () => {
        const w = world({ mod: false });

        assert.equal(await w.say("!followage"), null);
        assert.equal(await w.say("!so freund_1", mod), null);
        assert.ok(await w.say("!rank"));
    });

    await check("Pausen: für alle gelten sie immer, je Person nicht für Mods und Streamer", async () => {
        const w = world();
        const at = async (seconds: number, more: Partial<IChatMessage> = {}) => {
            w.clock.now = T0 + seconds * 1000;
            const before = w.sent.length;
            await w.runner.handle(message("!rank", more));

            return w.sent.length > before;
        };

        assert.equal(await at(0), true);
        assert.equal(await at(5, { userId: "51" }), false, "für alle");
        assert.equal(await at(5, mod), false, "auch für Mods");
        assert.equal(await at(15), false, "je Person");
        assert.equal(await at(15, { userId: "51" }), true);
        assert.equal(await at(30, mod), true);
        assert.equal(await at(45, mod), true, "Mod umgeht die Pause je Person");
    });

    await check("Was nicht rausging, zählt nicht und steht nicht in der Aktivität", async () => {
        const w = world();
        w.state.send = "limited";
        await w.say("!rank");
        assert.deepEqual([(await w.row("rank"))?.uses, w.log.notes], [0, []]);

        w.state.send = "sent";
        await w.say("!rank");
        assert.equal((await w.row("rank"))?.uses, 1);
        assert.deepEqual(w.log.notes, ["!rank von Zuschauer_1"]);
        assert.deepEqual(w.commands.usedIn, [[5, (await w.row("rank"))!.id]]);
    });

    await check("{count} zählt den laufenden Aufruf schon mit", async () => {
        const w = world();
        await w.set("rank", { answer: "Nummer {count}" });

        assert.equal(await w.say("!rank"), "Nummer 1");
        assert.equal(await w.say("!rank"), "Nummer 2");
    });

    await check("Eine Antwort, die mit / beginnt, geht nicht raus", async () => {
        const w = world();
        await w.set("rank", { answer: "{args}" });

        assert.equal(await w.say("!rank /ban zuschauer_2"), null);
        assert.equal(await w.say("!rank harmlos"), "harmlos");
    });

    await check("Ein Fehler beim Antworten wirft nicht", async () => {
        const w = world();
        w.commands.broken = true;
        assert.equal(await w.say("!rank"), null);
    });

    section("Alte Werte");

    await check("Ist der Stand älter als zehn Minuten, holt der erste Rang-Befehl neue", async () => {
        const w = world();
        await w.say("!uptime");
        assert.deepEqual(w.log.refreshed, []);
        await w.say("!rank");
        assert.deepEqual(w.log.refreshed, ["1001"]);
        w.state.updatedAt = w.clock.now + 11 * 60_000;
        await w.say("!rank");
        assert.deepEqual(w.log.refreshed, ["1001"], "frisch genug");
    });

    await check("Profil und Spielerzahl werden gemerkt", async () => {
        const w = world();
        const quick = async (text: string, seconds: number) => {
            w.clock.now = T0 + seconds * 1000;
            await w.runner.handle(message(text));
        };
        await quick("!reward", 0);
        await quick("!stats", 60);
        await quick("!reward", 500);
        assert.equal(w.log.profile, 1);
        await quick("!reward", 601);
        assert.equal(w.log.profile, 2);

        await w.set("online", { enabled: true });
        await quick("!online", 700);
        await quick("!online", 900);
        assert.equal(w.log.online, 1);
        await quick("!online", 1001);
        assert.equal(w.log.online, 2);
    });

    section("Sonderfälle");

    await check("!so: Text und Shoutout, ohne Namen nichts", async () => {
        const w = world();

        assert.equal(await w.say("!so @Freund_1", mod), "Schaut bei Freund_1 vorbei: twitch.tv/Freund_1");
        assert.deepEqual(w.log.shoutouts, ["freund_1"]);
        assert.equal(await w.say("!so", mod), null);
        assert.equal(await w.say("!so Freund_1"), null, "nur Mods");
    });

    await check("!so: Der Text kommt immer, schickt Twitch keinen Shoutout, steht der Grund in der Aktivität", async () => {
        const w = world();
        const notes = async (result: typeof w.state.shoutout) => {
            w.state.shoutout = result;
            w.log.notes.length = 0;
            assert.ok(await w.say("!so Freund_1", mod));
            await new Promise((done) => setImmediate(done));

            return w.log.notes.filter((note) => note.startsWith("Kein Shoutout"));
        };

        assert.deepEqual(await notes("sent"), []);
        assert.deepEqual(await notes("offline"), ["Kein Shoutout von Twitch Den gibt es nur, während du live bist."]);
        assert.deepEqual(await notes("limited"), ["Kein Shoutout von Twitch Erlaubt ist einer alle zwei Minuten, für denselben Kanal einer je Stunde."]);
        assert.deepEqual(await notes("unknown"), ["Kein Shoutout von Twitch Diesen Kanal gibt es nicht."]);
        assert.deepEqual(await notes("failed"), ["Kein Shoutout von Twitch Twitch hat ihn abgelehnt."]);
        assert.deepEqual(await notes("kaputt"), ["Kein Shoutout von Twitch Twitch hat ihn abgelehnt."]);
    });

    await check("!clip: Link oder ein ehrlicher Satz", async () => {
        const w = world();
        await w.set("clip", { enabled: true });

        assert.equal(await w.say("!clip", mod), "Clip ist da: clips.twitch.tv/abc");
        w.state.clip = null;
        assert.equal(await w.say("!clip", mod), "Der Clip hat nicht geklappt.");
        assert.equal(w.log.clips, 2);
    });

    await check("!clip offline macht keinen Clip", async () => {
        const w = world({ live: null });
        await w.set("clip", { enabled: true });

        assert.equal(await w.say("!clip", mod), "Der Clip hat nicht geklappt.");
        assert.equal(w.log.clips, 0);
    });

    await check("!cmd legt an, ändert und löscht, nur Mods", async () => {
        const w = world();

        assert.equal(await w.say("!cmd add !Discord Komm vorbei: {my.x}", mod), "!discord ist angelegt.");
        assert.equal(await w.say("!discord"), "Komm vorbei: {my.x}");
        assert.equal(await w.say("!cmd edit discord Neu", mod), "!discord ist geändert.");
        assert.equal(await w.say("!discord"), "Neu");
        assert.equal(await w.say("!cmd del discord", mod), "!discord ist gelöscht.");
        assert.equal(await w.say("!discord"), null);
        assert.equal(await w.say("!cmd add discord x"), null);
        assert.equal(await w.say("!cmd", mod), "!cmd add, edit, del: eigene Befehle direkt im Chat");
        assert.equal(await w.say("!cmd add discord", mod), "!cmd add, edit, del: eigene Befehle direkt im Chat", "ohne Text");
    });

    await check("!cmd fasst Standard-Befehle nie an und prüft Namen und Text", async () => {
        const w = world();

        assert.equal(await w.say("!cmd add uptime x", mod), "!uptime gibt es schon.");
        assert.equal(await w.say("!cmd add zeit x", mod), "!zeit gibt es schon.");
        assert.equal(await w.say("!cmd add vergissmich x", mod), "!vergissmich gibt es schon.");
        assert.equal(await w.say("!cmd edit uptime x", mod), "!uptime ist ein Standard-Befehl. Den änderst du im Dashboard.");
        assert.equal(await w.say("!cmd del uptime", mod), "!uptime ist ein Standard-Befehl. Den änderst du im Dashboard.");
        assert.equal(await w.say("!cmd edit rank Neu", mod), "!rank ist geändert.", "eingerichtete Vorlagen sind eigene Befehle");
        assert.equal(await w.say("!cmd edit nix x", mod), "!nix gibt es nicht.");
        assert.equal(await w.say("!cmd add a x", mod), "So kann ein Befehl nicht heißen: 2 bis 25 Buchstaben, Ziffern oder _.");
        assert.equal(await w.say("!cmd add böse /ban x", mod), "Die Antwort darf nicht mit / oder . beginnen.");
        assert.equal((await w.row("uptime"))?.answer, findTemplate("uptime")?.answer);
    });

    await check("!cmd und !counter: Antworten passen in eine Nachricht, Emoji am Ende bleiben ganz", async () => {
        const w = world();
        await w.set("counter", { enabled: true });
        const long = "x".repeat(470);

        for (const text of [`!cmd del ${long}`, `!counter ${long} +`]) assert.ok((await w.say(text, mod))!.length <= 400, text.slice(0, 12));

        assert.equal(await w.say(`!cmd add lang ${"x".repeat(399)}👍`, mod), "!lang ist angelegt.");
        assert.equal((await w.row("lang"))?.answer, "x".repeat(399));
        assert.equal(await w.say(`!cmd edit lang ${"y".repeat(398)}👨‍👩‍👧`, mod), "!lang ist geändert.");
        assert.equal((await w.row("lang"))?.answer, "y".repeat(398));

        await w.set("quote", { enabled: true });
        await w.say(`!quote add ${"z".repeat(299)}👍`, mod);
        assert.equal(w.commands.quoteList.at(-1)?.text, "z".repeat(299));
    });

    await check("!cmd: der 51. eigene wird abgelehnt, Vorlagen zählen mit", async () => {
        const w = world();
        for (let index = TEMPLATES.length; index < 50; index++) await w.say(`!cmd add eigen${index} x`, mod);

        assert.equal(await w.say("!cmd add eigen99 x", mod), "Mehr als 50 eigene Befehle gehen nicht.");
    });

    await check("!counter zählt, zieht ab und setzt, nur bei Zählern", async () => {
        const w = world();
        await w.set("counter", { enabled: true });
        w.commands.own.set("1001", [
            { name: "tode", kind: "count", value: "17" },
            { name: "ziel", kind: "text", value: "GC" },
        ]);

        assert.equal(await w.say("!counter tode +", mod), "tode: 18");
        assert.equal(await w.say("!zähler Tode -", mod), "tode: 17");
        assert.equal(await w.say("!counter tode 5", mod), "tode: 5");
        assert.equal(await w.say("!counter tode -5", mod), "tode: 0");
        assert.equal(await w.say("!counter tode +3", mod), "tode: 3");
        assert.equal(await w.say("!counter ziel +", mod), "Den Zähler „ziel“ gibt es nicht.");
        assert.equal(await w.say("!counter nix +", mod), "Den Zähler „nix“ gibt es nicht.");
        assert.equal(await w.say("!counter", mod), "Stellt eigene Zähler, zum Beispiel !counter tode +");
        assert.equal(await w.say("!counter tode viel", mod), "Stellt eigene Zähler, zum Beispiel !counter tode +");
        assert.equal(await w.say("!counter tode +"), null);
        assert.deepEqual(w.commands.own.get("1001")?.[0].value, "3");
    });

    await check("!quote: lesen alle, hinzufügen nur Mods, höchstens 200", async () => {
        const w = world();
        await w.set("quote", { enabled: true });

        assert.equal(await w.say("!quote"), "–");
        assert.equal(await w.say("!quote add Der Pfosten war schuld", mod), "Zitat 1 ist gespeichert.");
        assert.equal(await w.say("!quote"), "„Der Pfosten war schuld“");
        assert.equal(await w.say("!quote add geschummelt"), "„Der Pfosten war schuld“", "für alle anderen ist es nur !quote");
        assert.equal(w.commands.quoteList.length, 1);
        for (let index = 1; index < 200; index++) w.commands.quoteList.push({ id: index + 1, text: "x", addedAt: 1 });
        assert.equal(await w.say("!quote add zu viel", mod), "Mehr als 200 Zitate gehen nicht.");
    });

    await check("!vergissmich löscht jeden, auch in der Pause. Nur die Antwort wird gebremst", async () => {
        const w = world();
        await w.set("watchtime", { enabled: true });
        await w.say("!vergissmich", { userId: "50" });
        w.sent.length = 0;
        await w.runner.handle(message("!vergissmich", { userId: "51", at: w.clock.now + 1000 }));
        await w.runner.handle(message("!vergissmich", { userId: "51", at: w.clock.now + 2000 }));

        assert.deepEqual(w.log.forgotten, ["50", "51", "51"]);
        assert.equal(w.sent.length, 0);
    });

    await check("!vergissmich geht auch, wenn nicht mehr gezählt wird, aber noch etwas gespeichert ist", async () => {
        const w = world();
        assert.equal(await w.say("!vergissmich", { userId: "50" }), "Deine Zuschauzeit ist gelöscht und wird nicht mehr gezählt.");

        w.log.minutes = null;
        assert.equal(await w.say("!vergissmich", { userId: "51" }), null);
        assert.deepEqual(w.log.forgotten, ["50"]);
    });

    await check("!vergissmich schweigt, wo der Bot aus ist", async () => {
        const w = world({ chatOn: false });
        await w.say("!vergissmich", { userId: "50" });
        assert.deepEqual(w.log.forgotten, []);
    });

    await check("!vergissmich geht, solange Zuschauzeit gezählt wird, mit !watchtime oder !top", async () => {
        const w = world();

        w.log.minutes = null;
        assert.equal(await w.say("!vergissmich"), null);
        const t = world();
        t.log.minutes = null;
        await t.set("top", { enabled: true });
        assert.ok(await t.say("!vergissmich"));
        w.log.minutes = 38 * 60;
        await w.set("watchtime", { enabled: true });
        assert.equal(await w.say("!vergissmich"), "Deine Zuschauzeit ist gelöscht und wird nicht mehr gezählt.");
        assert.deepEqual(w.log.forgotten, ["50"]);
        assert.equal(await w.say("!watchtime"), "Zuschauer_1 hat schon 38 Std. zugeschaut");
    });

    await check("Eigene Befehle: Platzhalter, weitere Namen, Würfel", async () => {
        const w = world();
        w.commands.own.set("1001", [{ name: "discord", kind: "text", value: "discord.gg/x" }]);
        await w.commands.create("1001", { name: "dc", aliases: ["server"], template: null, category: null, answer: "{user}: {my.discord} {random:1-100}", level: "all", cooldown: 10, cooldownUser: 30, when: "always", enabled: true });

        assert.equal(await w.say("!server"), "Zuschauer_1: discord.gg/x 51");
    });

    section("Im Chat testen");

    await check("Füllt die Antwort mit den Werten des Streamers und schickt sie ohne Pause", async () => {
        const w = world();

        assert.equal(await w.runner.test("1001", "{user} {rl.rank}"), "sent");
        assert.equal(await w.runner.test("1001", "{user} {rl.rank}"), "sent");
        assert.equal(w.sent.at(-1)?.text, "MecryTv Champion II");
        assert.equal(await w.runner.test("1001", "/ban x"), "invalid");
        assert.equal((await w.row("rank"))?.uses, 0);
    });

    section("Befehle über die API");

    const signedIn = async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");
        const list = async () => ((await b.get("/api/commands")).json() as { commands: ICommand[] }).commands;
        const categories = async () => ((await b.get("/api/commands")).json() as { categories: ICategory[] }).categories;
        const post = (body: object) => b.send("POST", "/api/commands", undefined, body);
        const patch = (id: number, body: object) => b.send("PATCH", `/api/commands/${id}`, undefined, body);

        return { ...b, list, categories, post, patch };
    };
    const NEW = { name: "dc", aliases: ["discord"], answer: "Hallo", level: "all", cooldown: 10, cooldownUser: 30, when: "always", enabled: true };

    await check("Am Anfang nur die fünf, mit Gruppe und Hinweis, nur mit Sitzung", async () => {
        assert.equal((await (await browser()).get("/api/commands")).statusCode, 401);
        const b = await signedIn();
        const all = await b.list();

        assert.equal(all.length, 5);
        const follow = all.find((one) => one.name === "followage")!;
        assert.deepEqual([follow.builtin, follow.template, follow.group, follow.needs, follow.aliases, follow.cooldownUser, follow.category], [true, "followage", "Zuschauer", "mod", ["follow"], 30, null]);
        assert.match(all.find((one) => one.name === "watchtime")!.info, /Twitch-ID/);
    });

    await check("Vorlage einrichten: eigener Befehl mit Kategorie, Voraussetzung und Hinweis, jede nur einmal", async () => {
        const b = await signedIn();
        const [first] = await b.categories();
        const made = (await b.post({ ...NEW, name: "elo", template: "rank", category: first.id })).json() as ICommand;

        assert.deepEqual([made.name, made.builtin, made.template, made.needs, made.category, made.group], ["elo", false, "rank", "epic", first.id, null]);
        assert.equal((await b.post({ ...NEW, name: "rang2", aliases: [], template: "rank" })).statusCode, 409);
        assert.equal((await b.post({ ...NEW, name: "x1", aliases: [], template: "gibtsnicht" })).statusCode, 400);
        assert.equal((await b.post({ ...NEW, name: "x2", aliases: [], template: "uptime" })).statusCode, 400, "Standard ist keine Vorlage");
        assert.equal((await b.send("DELETE", `/api/commands/${made.id}`)).statusCode, 200);
        assert.equal((await b.post({ ...NEW, name: "rank", template: "rank" })).statusCode, 200, "nach dem Löschen geht es wieder");
    });

    await check("Die Meldung nennt den vergebenen Namen, auch wenn es ein weiterer ist", async () => {
        const b = await signedIn();
        await b.post({ ...NEW, name: "rang", aliases: [] });
        const made = (await b.post({ ...NEW, name: "elo", aliases: [] })).json() as ICommand;

        assert.equal((await b.post({ ...NEW, name: "rank", aliases: ["stand", "rang"], template: "rank" })).json().error, "!rang gibt es schon.");
        assert.equal((await b.patch(made.id, { aliases: ["rang"] })).json().error, "!rang gibt es schon.");
        assert.equal((await b.patch(made.id, { name: "uptime" })).json().error, "!uptime gibt es schon.");
    });

    await check("Der Hinweis nennt den Befehl so, wie er jetzt heißt", async () => {
        const b = await signedIn();
        const made = (await b.post({ ...NEW, name: "spruch", aliases: [], template: "quote" })).json() as ICommand;

        assert.equal(made.info, "Mods fügen mit !spruch add ein neues hinzu.");
        assert.match((await b.list()).find((one) => one.name === "watchtime")!.info, /!vergissmich/);
    });

    await check("!cmd und !counter nur für Mods, !vergissmich ist vergeben", async () => {
        const b = await signedIn();
        assert.equal((await b.post({ ...NEW, name: "cmd", aliases: [], template: "cmd" })).statusCode, 400);
        const made = (await b.post({ ...NEW, name: "cmd", aliases: [], template: "cmd", level: "mod" })).json() as ICommand;
        assert.equal(made.modOnly, true);
        assert.equal((await b.patch(made.id, { level: "all" })).statusCode, 400);
        assert.equal((await b.patch(made.id, { answer: "x" })).statusCode, 200);
        assert.equal((await b.post({ ...NEW, name: "vergissmich", aliases: [] })).statusCode, 409);
        assert.equal((await b.post({ ...NEW, name: "neu", aliases: ["vergissmich"] })).statusCode, 409);
        assert.equal((await b.patch(made.id, { aliases: ["vergissmich"] })).statusCode, 409);
    });

    await check("Kategorien: fünf ab Werk, anlegen, umbenennen, Grenze, doppelt, fremd", async () => {
        const b = await signedIn();
        const names = async () => (await b.categories()).map((one) => one.name);
        assert.deepEqual(await names(), ["Rocket League", "Zuschauer", "Stream", "Moderation", "Chat"]);

        const add = (name: unknown) => b.send("POST", "/api/categories", undefined, { name });
        const links = (await add(" Links ")).json() as ICategory;
        assert.equal(links.name, "Links");
        for (const name of ["", "x".repeat(31), 5]) assert.equal((await add(name)).statusCode, 400, String(name));
        assert.equal((await add("links")).statusCode, 409, "Groß und klein ist dasselbe");
        const rename = (id: number, name: string) => b.send("PATCH", `/api/categories/${id}`, undefined, { name });
        assert.equal((await rename(links.id, "Meine Links")).statusCode, 200);
        assert.equal((await rename(links.id, "Chat")).statusCode, 409);
        assert.equal((await rename(links.id, "MEINE links")).statusCode, 200, "sich selbst stört sie nicht");
        assert.equal((await rename(9999, "x")).statusCode, 404);
        for (let index = 6; index < 15; index++) assert.equal((await add(`K${index}`)).statusCode, 200);
        assert.equal((await add("zu viel")).statusCode, 409);
        assert.equal((await (await browser()).send("POST", "/api/categories", undefined, { name: "x" })).statusCode, 401);
    });

    await check("Kategorie löschen lässt die Befehle stehen, und sie kommt nicht zurück", async () => {
        const b = await signedIn();
        const [first] = await b.categories();
        const made = (await b.post({ ...NEW, category: first.id })).json() as ICommand;
        assert.equal((await b.send("DELETE", `/api/categories/${first.id}`)).statusCode, 200);

        assert.equal((await b.list()).find((one) => one.id === made.id)?.category, null);
        assert.equal((await b.categories()).some((one) => one.name === "Rocket League"), false);
        assert.equal((await b.send("DELETE", `/api/categories/${first.id}`)).statusCode, 404);
    });

    await check("Kategorie wählen: nur eigene, auch nachträglich und wieder keine", async () => {
        const b = await signedIn();
        const made = (await b.post(NEW)).json() as ICommand;
        const [, second] = await b.categories();
        assert.equal(((await b.patch(made.id, { category: second.id })).json() as ICommand).category, second.id);
        assert.equal(((await b.patch(made.id, { answer: "Neu" })).json() as ICommand).category, second.id, "bleibt, wenn sie nicht genannt ist");
        assert.equal(((await b.patch(made.id, { category: null })).json() as ICommand).category, null);

        const foreign = await b.commands.createCategory("5555", "Fremd");
        if (typeof foreign === "string") throw new Error(foreign);
        assert.equal((await b.patch(made.id, { category: foreign.id })).statusCode, 400);
        assert.equal((await b.post({ ...NEW, name: "neu", aliases: [], category: 99_999 })).statusCode, 400);
        assert.equal((await b.send("PATCH", `/api/categories/${foreign.id}`, undefined, { name: "x" })).statusCode, 404);
        const uptime = (await b.list()).find((one) => one.name === "uptime")!;
        assert.equal((await b.patch(uptime.id, { category: second.id })).statusCode, 400, "Standard-Befehle haben ihre Gruppe");
    });

    await check("Anlegen, ändern, löschen", async () => {
        const b = await signedIn();
        const made = (await b.post(NEW)).json() as ICommand;

        assert.deepEqual([made.name, made.builtin, made.group, made.aliases], ["dc", false, null, ["discord"]]);
        assert.equal((await b.patch(made.id, { answer: "Neu", enabled: false, name: "server", aliases: [] })).statusCode, 200);
        const again = (await b.list()).find((one) => one.id === made.id)!;
        assert.deepEqual([again.name, again.answer, again.enabled, again.aliases], ["server", "Neu", false, []]);
        assert.equal((await b.send("DELETE", `/api/commands/${made.id}`)).statusCode, 200);
        assert.equal((await b.list()).length, 5);
    });

    await check("Doppelte Namen und weitere Namen werden abgelehnt, auch gegenüber Standard-Befehlen", async () => {
        const b = await signedIn();
        const first = (await b.post(NEW)).json() as ICommand;

        for (const body of [{ ...NEW }, { ...NEW, name: "discord", aliases: [] }, { ...NEW, name: "neu", aliases: ["uptime"] }, { ...NEW, name: "zeit", aliases: [] }, { ...NEW, name: "neu", aliases: ["dc"] }]) assert.equal((await b.post(body)).statusCode, 409, JSON.stringify(body));
        assert.equal((await b.post({ ...NEW, name: "neu", aliases: ["neu"] })).statusCode, 400, "derselbe Name zweimal");
        assert.equal((await b.patch(first.id, { aliases: ["follow"] })).statusCode, 409);
        assert.equal((await b.patch(first.id, { name: "dc", aliases: ["discord", "server"] })).statusCode, 200, "sich selbst stört er nicht");
    });

    await check("Eingaben: Namen, Länge, führendes /, Pausen, Stufen", async () => {
        const b = await signedIn();

        for (const bad of [{ name: "a" }, { name: "mit leer" }, { name: "x".repeat(26) }, { aliases: ["aa", "bb", "cc", "dd", "ee", "ff"] }, { aliases: "dc" }, { answer: "" }, { answer: "x".repeat(401) }, { answer: "/ban x" }, { answer: " .ban x" }, { level: "chef" }, { level: "vip" }, { category: "x" }, { category: 1.5 }, { template: 5 }, { cooldown: 4 }, { cooldown: 601 }, { cooldownUser: 1.5 }, { when: "immer" }, { enabled: 1 }])
            assert.equal((await b.post({ ...NEW, ...bad })).statusCode, 400, JSON.stringify(bad));
        assert.equal((await b.post({ ...NEW, name: "!DC", aliases: ["!Zähler2"] })).json().name, "dc", "Ausrufezeichen und Großbuchstaben werden bereinigt");
    });

    await check("Der 51. eigene wird abgelehnt", async () => {
        const b = await signedIn();
        for (let index = 0; index < 50; index++) assert.equal((await b.post({ ...NEW, name: `eigen${index}`, aliases: [] })).statusCode, 200);

        assert.equal((await b.post({ ...NEW, name: "eigen99", aliases: [] })).statusCode, 409);
    });

    await check("Standard-Befehle: Text änderbar, Name nicht, nicht löschbar, zurücksetzbar", async () => {
        const b = await signedIn();
        const follow = (await b.list()).find((one) => one.name === "followage")!;

        assert.equal((await b.patch(follow.id, { answer: "Anders", level: "mod", cooldown: 99, enabled: false })).statusCode, 200);
        assert.equal((await b.patch(follow.id, { name: "folgt" })).statusCode, 400);
        assert.equal((await b.send("DELETE", `/api/commands/${follow.id}`)).statusCode, 400);
        const back = (await b.send("POST", `/api/commands/${follow.id}/reset`)).json() as ICommand;
        assert.deepEqual([back.answer, back.level, back.cooldown, back.enabled, back.aliases], [findTemplate("followage")?.answer, "all", 30, false, ["follow"]], "an oder aus bleibt, wie es ist");
        const own = (await b.post(NEW)).json() as ICommand;
        assert.equal((await b.send("POST", `/api/commands/${own.id}/reset`)).statusCode, 400);
    });

    await check("Zurücksetzen scheitert, wenn ein eigener Befehl den Namen inzwischen hat", async () => {
        const b = await signedIn();
        const follow = (await b.list()).find((one) => one.name === "followage")!;
        await b.patch(follow.id, { aliases: [] });
        await b.post({ ...NEW, name: "follow", aliases: [] });

        assert.equal((await b.send("POST", `/api/commands/${follow.id}/reset`)).statusCode, 409);
    });

    await check("Fremder Befehl: 404", async () => {
        const b = await signedIn();
        const foreign = await b.commands.create("5555", { name: "fremd", aliases: [], template: null, category: null, answer: "x", level: "all", cooldown: 10, cooldownUser: 30, when: "always", enabled: true });
        if (typeof foreign === "string") throw new Error(foreign);

        assert.equal((await b.patch(foreign.id, { answer: "y" })).statusCode, 404);
        assert.equal((await b.send("DELETE", `/api/commands/${foreign.id}`)).statusCode, 404);
        assert.equal((await b.send("POST", `/api/commands/${foreign.id}/reset`)).statusCode, 404);
    });

    await check("Eigene Platzhalter: anlegen, ändern, löschen, Grenze und Namen", async () => {
        const b = await signedIn();
        const put = (name: string, body: object) => b.send("PUT", `/api/placeholders/${encodeURIComponent(name)}`, undefined, body);
        const list = async () => (await b.get("/api/placeholders")).json() as IOwnPlaceholder[];

        assert.equal((await put("discord", { kind: "text", value: "discord.gg/x" })).statusCode, 200);
        assert.equal((await put("zähler", { kind: "count", value: "3" })).statusCode, 200);
        assert.equal((await put("discord", { kind: "text", value: "neu" })).statusCode, 200);
        assert.deepEqual(await list(), [
            { name: "discord", kind: "text", value: "neu" },
            { name: "zähler", kind: "count", value: "3" },
        ]);
        for (const [name, body] of [["a", { kind: "text", value: "x" }], ["mit leer", { kind: "text", value: "x" }], ["ok", { kind: "bild", value: "x" }], ["ok", { kind: "count", value: "viel" }], ["ok", { kind: "text", value: "x".repeat(201) }]] as const) assert.equal((await put(name, body)).statusCode, 400, name);
        for (let index = 0; index < 18; index++) await put(`eigen${index}`, { kind: "text", value: "" });
        assert.equal((await put("zuviel", { kind: "text", value: "x" })).statusCode, 409);
        assert.equal((await put("discord", { kind: "text", value: "geht noch" })).statusCode, 200);
        const count = async (name: string, add: unknown) => b.send("POST", `/api/placeholders/${encodeURIComponent(name)}/count`, undefined, { add });
        await put("zähler", { kind: "count", value: "7" });
        assert.equal((await count("zähler", 1)).json().value, "8");
        assert.equal((await count("zähler", -1)).json().value, "7");
        assert.deepEqual(await Promise.all([count("zähler", 1), count("zähler", 1)].map(async (one) => (await one).statusCode)), [200, 200]);
        assert.equal((await list()).find((one) => one.name === "zähler")?.value, "9", "zugleich geht keiner verloren");
        assert.equal((await count("discord", 1)).statusCode, 404, "kein Zähler");
        assert.equal((await count("nix", 1)).statusCode, 404);
        for (const bad of [0, 2, "1", 1.5, undefined]) assert.equal((await count("zähler", bad)).statusCode, 400, String(bad));
        assert.equal((await b.send("DELETE", "/api/placeholders/discord")).statusCode, 200);
        assert.equal((await b.send("DELETE", "/api/placeholders/discord")).statusCode, 404);
    });

    await check("Zitate: auflisten und löschen", async () => {
        const b = await signedIn();
        b.commands.quoteList.push({ id: 1, text: "eins", addedAt: 5 });

        assert.deepEqual((await b.get("/api/quotes")).json(), [{ id: 1, text: "eins", addedAt: 5 }]);
        assert.equal((await b.send("DELETE", "/api/quotes/1")).statusCode, 200);
        assert.equal((await b.send("DELETE", "/api/quotes/1")).statusCode, 404);
    });

    await check("Suche, Seitenleiste und Übersicht kennen die Befehle", async () => {
        const b = await signedIn();
        await b.post(NEW);
        b.history.add("1001", { ranks: [], sessions: [sessionRow({ id: 3, startedAt: 1 })], starts: {}, matches: [game({ sessionId: 3 })] });
        b.commands.uses.set(3, [{ name: "rank", count: 41 }]);
        const search = (await b.get("/api/search")).json() as { kind: string; name: string; sub: string; words: string; to: string }[];
        const own = search.find((one) => one.name === "!dc")!;

        assert.deepEqual([own.kind, own.sub, own.to.startsWith("/befehle?bearbeiten=")], ["Befehl", "Hallo", true]);
        assert.match(own.words, /discord/);
        // Fünf Standard, der eigene und die Vorlagen, die noch niemand eingerichtet hat.
        assert.equal(search.filter((one) => one.kind === "Befehl").length, 6 + TEMPLATES.length);
        const template = search.find((one) => one.name === "!mmr")!;
        assert.deepEqual([template.sub.startsWith("Vorlage"), template.to], [true, "/befehle/vorlagen?einrichten=mmr"]);
        await b.post({ ...NEW, name: "mmr", aliases: [], template: "mmr" });
        assert.ok(((await b.get("/api/search")).json() as { name: string; to: string }[]).filter((one) => one.name === "!mmr").every((one) => one.to.startsWith("/befehle?bearbeiten=")));
        assert.equal((await b.get("/api/me")).json().counts.commands, 6);
        assert.deepEqual((await b.get("/api/overview")).json().commands, [{ name: "rank", count: 41 }]);
    });
}

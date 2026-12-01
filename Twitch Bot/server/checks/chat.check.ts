import assert from "node:assert/strict";
import type { IChatMessage } from "../commands/parse.ts";
import { createBotApi, type IBotApi } from "../twitch/botapi.ts";
import { CHANNELS_PER_LINE, createChat } from "../twitch/chat.ts";
import { EVENTSUB_URL } from "../twitch/eventsub.ts";
import { bundle, chatChannels } from "../twitch/start.ts";
import { browser, makeConfig, streamer } from "./fakes.ts";
import { check, section } from "./harness.ts";

const T0 = 1_800_000_000_000;

interface ISocket {
    readonly url: string;
    closed: boolean;
    message(frame: object): void;
    close(): void;
}

function world(mods: readonly string[] = ["1001"]) {
    const sockets: ISocket[] = [];
    const timers: { at: number; run: () => void; off: boolean }[] = [];
    const state = {
        now: T0,
        signedIn: true,
        subscribed: [] as string[],
        unsubscribed: [] as string[],
        subscribe: "ok" as "ok" | "forbidden" | "failed",
        sent: [] as [string, string, string | undefined][],
        send: { sent: true, reason: null as string | null } as { sent: boolean; reason: string | null } | Error,
        notes: [] as string[],
        messages: [] as IChatMessage[],
        mods,
        modsFail: false,
        changed: [] as string[],
    };
    const api: Pick<IBotApi, "subscribe" | "unsubscribe" | "send" | "moderated"> = {
        subscribe: async (channel, session) => {
            if (state.subscribe !== "ok") return state.subscribe;
            state.subscribed.push(`${channel}@${session}`);

            return { id: `sub-${channel}` };
        },
        unsubscribe: async (id) => void state.unsubscribed.push(id),
        send: async (channel, text, reply) => {
            if (state.send instanceof Error) throw state.send;
            if (state.send.sent) state.sent.push([channel, text, reply]);

            return state.send;
        },
        moderated: async () => {
            if (state.modsFail) throw new Error("Netz weg");

            return new Set(state.mods);
        },
    };
    const chat = createChat({
        api,
        signedIn: () => state.signedIn,
        connect: (url, on) => {
            const socket: ISocket = {
                url,
                closed: false,
                message: (frame) => on.message(JSON.stringify(frame)),
                close: () => on.close(),
            };
            sockets.push(socket);

            return { close: () => (socket.closed = true) };
        },
        later: (ms, run) => {
            const timer = { at: state.now + ms, run, off: false };
            timers.push(timer);

            return () => (timer.off = true);
        },
        now: () => state.now,
        note: (channel, entry) => state.notes.push(`${channel} ${entry.title}: ${entry.sub}`),
        onMessage: async (message) => void state.messages.push(message),
        changed: (channel) => state.changed.push(channel),
        log: () => undefined,
    });

    const settle = async () => {
        for (let index = 0; index < 8; index++) await new Promise((resolve) => setImmediate(resolve));
    };
    /** Die Uhr weiter, fällige Zeitgeber laufen. */
    const pass = async (ms: number) => {
        const end = state.now + ms;

        for (;;) {
            const next = timers.filter((timer) => !timer.off && timer.at <= end).toSorted((a, b) => a.at - b.at)[0];
            if (!next) break;
            state.now = Math.max(state.now, next.at);
            next.off = true;
            next.run();
            await settle();
        }
        state.now = end;
    };
    const welcome = async (index = sockets.length - 1, id = `s${index}`) => {
        sockets[index].message({
            metadata: { message_id: `w${index}${Math.random()}`, message_type: "session_welcome" },
            payload: { session: { id, keepalive_timeout_seconds: 10, reconnect_url: null } },
        });
        await settle();
    };
    const alive = async () => {
        sockets.at(-1)!.message({ metadata: { message_id: `k${Math.random()}`, message_type: "session_keepalive" }, payload: {} });
        await settle();
    };

    return { sockets, timers, state, chat, settle, pass, welcome, alive };
}

const line = (text: string, channel = "1001"): object => ({
    metadata: { message_id: `n${Math.random()}`, message_type: "notification" },
    payload: {
        subscription: { type: "channel.chat.message" },
        event: { broadcaster_user_id: channel, chatter_user_id: "50", chatter_user_login: "z", chatter_user_name: "Z", message_id: "m", message: { text }, badges: [] },
    },
});

export async function checkChat(): Promise<void> {
    section("Leitung zum Chat");

    await check("Ohne Kanäle keine Verbindung, mit Kanälen eine, danach je Kanal ein Abo", async () => {
        const w = world();
        await w.chat.sync([]);
        assert.equal(w.sockets.length, 0);

        await w.chat.sync(["1001", "1002"]);
        assert.deepEqual(
            w.sockets.map((socket) => socket.url),
            [EVENTSUB_URL],
        );
        assert.deepEqual(w.state.subscribed, []);
        await w.welcome();
        assert.deepEqual(w.state.subscribed, ["1001@s0", "1002@s0"]);
    });

    await check("Nicht angemeldet: keine Verbindung, nach der Anmeldung schon", async () => {
        const w = world();
        w.state.signedIn = false;
        await w.chat.sync(["1001"]);
        assert.equal(w.sockets.length, 0);

        w.state.signedIn = true;
        await w.chat.sync(["1001"]);
        assert.equal(w.sockets.length, 1);
    });

    await check("Dazu und weg: nur die Unterschiede", async () => {
        const w = world();
        await w.chat.sync(["1001", "1002"]);
        await w.welcome();
        await w.chat.sync(["1002", "1003"]);

        assert.deepEqual(w.state.subscribed, ["1001@s0", "1002@s0", "1003@s0"]);
        assert.deepEqual(w.state.unsubscribed, ["sub-1001"]);
        await w.chat.sync(["1002", "1003"]);
        assert.equal(w.state.subscribed.length, 3);
        await w.chat.sync([]);
        assert.equal(w.sockets[0].closed, true, "niemand mehr da: Leitung zu");
    });

    await check("Nachrichten kommen durch", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.sockets[0].message(line("!rank"));
        await w.settle();

        assert.deepEqual(
            w.state.messages.map((one) => one.text),
            ["!rank"],
        );
    });

    await check("Nachrichten aus einem Kanal, der nicht mehr dazugehört, werden verworfen", async () => {
        const w = world();
        await w.chat.sync(["1001", "1002"]);
        await w.welcome();
        await w.chat.sync(["1002"]);
        w.sockets[0].message(line("!rank", "1001"));
        await w.settle();

        assert.equal(w.state.messages.length, 0);
    });

    await check("Verbindung weg: nach 1, 2, 4 Sekunden neu, dann alles neu abonniert", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.sockets[0].close();
        await w.settle();
        assert.equal(w.sockets.length, 1);
        await w.pass(1000);
        assert.equal(w.sockets.length, 2);
        w.sockets[1].close();
        await w.pass(1999);
        assert.equal(w.sockets.length, 2);
        await w.pass(1);
        assert.equal(w.sockets.length, 3);
        await w.welcome();
        assert.deepEqual(w.state.subscribed, ["1001@s0", "1001@s2"]);

        w.sockets[2].close();
        await w.pass(1000);
        assert.equal(w.sockets.length, 4, "nach einem Willkommen beginnt die Wartezeit wieder bei einer Sekunde");
    });

    await check("Klappt kein Abo, wächst die Wartezeit weiter", async () => {
        const w = world();
        w.state.subscribe = "failed";
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.sockets[0].close();
        await w.pass(1000);
        await w.welcome();
        w.sockets[1].close();
        await w.pass(1999);
        assert.equal(w.sockets.length, 2);
        await w.pass(1);
        assert.equal(w.sockets.length, 3);
    });

    await check("Stille: alte Leitung zu, neue auf, neu abonniert", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        await w.pass(9000);
        await w.alive();
        await w.pass(14_000);
        assert.equal(w.sockets.length, 1);
        await w.pass(3000);
        assert.equal(w.sockets.length, 2);
        assert.equal(w.sockets[0].closed, true);
        await w.welcome();
        assert.equal(w.state.subscribed.length, 2);
    });

    await check("Eine geschlossene alte Leitung löst keine weitere Verbindung aus", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        await w.pass(16_000);
        assert.equal(w.sockets.length, 2);
        w.sockets[0].close();
        await w.welcome();
        await w.pass(4000);
        assert.equal(w.sockets.length, 2);
    });

    await check("Umzug: neue Leitung, alte schließt erst nach deren Willkommen, nichts wird neu abonniert", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.sockets[0].message({ metadata: { message_id: "r", message_type: "session_reconnect" }, payload: { session: { id: "s0", reconnect_url: "wss://eventsub.wss.twitch.tv/ws?x=1" } } });
        await w.settle();
        assert.deepEqual([w.sockets.length, w.sockets[1].url, w.sockets[0].closed], [2, "wss://eventsub.wss.twitch.tv/ws?x=1", false]);
        w.sockets[0].message(line("!rank"));
        await w.settle();
        assert.equal(w.state.messages.length, 1, "bis dahin hört die alte zu");
        await w.welcome(1, "s0");
        assert.equal(w.sockets[0].closed, true);
        assert.equal(w.state.subscribed.length, 1);
        w.sockets[1].message(line("!mmr"));
        await w.settle();
        assert.equal(w.state.messages.length, 2);
    });

    await check("Bricht der Umzug ab, geht es frisch weiter und wird neu abonniert", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.sockets[0].message({ metadata: { message_id: "r", message_type: "session_reconnect" }, payload: { session: { id: "s0", reconnect_url: "wss://eventsub.wss.twitch.tv/ws?x=1" } } });
        w.sockets[1].close();
        await w.pass(1000);
        assert.deepEqual([w.sockets.length, w.sockets[0].closed, w.sockets[2].url], [3, true, EVENTSUB_URL]);
        await w.welcome();
        assert.deepEqual(w.state.subscribed, ["1001@s0", "1001@s2"]);
    });

    await check("Schließt beim Umzug erst die alte, läuft die neue weiter", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.sockets[0].message({ metadata: { message_id: "r", message_type: "session_reconnect" }, payload: { session: { id: "s0", reconnect_url: "wss://eventsub.wss.twitch.tv/ws?x=1" } } });
        w.sockets[0].close();
        await w.pass(5000);
        assert.equal(w.sockets.length, 2);
        await w.welcome(1, "s0");
        assert.equal(w.state.subscribed.length, 1);
    });

    await check("Entzogen: ein Eintrag in der Aktivität, kein Dauerversuch, nach Aus und An wieder", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.sockets[0].message({
            metadata: { message_id: "x", message_type: "revocation" },
            payload: { subscription: { type: "channel.chat.message", status: "chat_user_banned", condition: { broadcaster_user_id: "1001" } } },
        });
        await w.settle();
        await w.chat.sync(["1001"]);
        assert.deepEqual([w.state.subscribed.length, w.sockets.length, w.state.notes.length], [1, 1, 1]);
        assert.match(w.state.notes[0], /^1001 Bot liest deinen Chat nicht mehr/);

        await w.chat.sync([]);
        await w.chat.sync(["1001"]);
        await w.welcome();
        assert.equal(w.state.subscribed.length, 2);
    });

    await check("Abo verboten (gebannt): Eintrag, kein Dauerversuch. Anderer Fehler: später noch einmal", async () => {
        const w = world();
        w.state.subscribe = "forbidden";
        await w.chat.sync(["1001"]);
        await w.welcome();
        await w.chat.sync(["1001"]);
        assert.deepEqual([w.sockets.length, w.state.notes.length], [1, 1]);

        const x = world();
        x.state.subscribe = "failed";
        await x.chat.sync(["1001"]);
        await x.welcome();
        assert.deepEqual(x.state.notes, []);
        x.state.subscribe = "ok";
        await x.chat.sync(["1001"]);
        assert.deepEqual(x.state.subscribed, ["1001@s0"]);
    });

    await check("Mehr als 300 Kanäle: zweite Verbindung", async () => {
        const w = world();
        const many = Array.from({ length: CHANNELS_PER_LINE + 1 }, (_, index) => `k${index}`);
        await w.chat.sync(many);

        assert.equal(w.sockets.length, 2);
        await w.welcome(0);
        await w.welcome(1);
        assert.deepEqual([w.state.subscribed.filter((one) => one.endsWith("@s0")).length, w.state.subscribed.filter((one) => one.endsWith("@s1")).length], [300, 1]);
    });

    section("Schreiben");

    await check("Geht raus, mit Antwort auf die Nachricht", async () => {
        const w = world();
        await w.chat.sync(["1001"]);

        assert.equal(await w.chat.send("1001", "Hallo", "m1"), "sent");
        assert.deepEqual(w.state.sent, [["1001", "Hallo", "m1"]]);
    });

    await check("Nicht angemeldet: offline, ohne Anfrage", async () => {
        const w = world();
        w.state.signedIn = false;

        assert.equal(await w.chat.send("1001", "Hallo"), "offline");
        assert.deepEqual(w.state.sent, []);
    });

    await check("Als Moderator die höhere Grenze, sonst eine Nachricht je Sekunde", async () => {
        const w = world(["1001"]);
        await w.chat.sync(["1001", "1002"]);

        assert.equal(w.chat.modIn("1001"), true);
        assert.equal(w.chat.modIn("1002"), false);
        assert.equal(await w.chat.send("1001", "a"), "sent");
        assert.equal(await w.chat.send("1001", "b"), "sent");
        assert.equal(await w.chat.send("1002", "a"), "sent");
        assert.equal(await w.chat.send("1002", "b"), "limited");
    });

    await check("Der Moderator-Status wird beim Abgleich geholt, höchstens einmal je Minute, und das Dashboard erfährt es", async () => {
        const w = world([]);
        await w.chat.sync(["1001", "1002"]);
        w.state.changed.length = 0;
        w.state.mods = ["1001"];
        await w.chat.sync(["1001", "1002"]);
        assert.equal(w.chat.modIn("1001"), false);
        // Der Takt ist eine Minute, aber nie auf die Millisekunde.
        w.state.now += 59_900;
        await w.chat.sync(["1001", "1002"]);
        assert.equal(w.chat.modIn("1001"), true);
        assert.deepEqual(w.state.changed, ["1001"]);
    });

    await check("Nach einem Abgleich ohne Kanäle beginnt alles neu, auch der Moderator-Status", async () => {
        const w = world(["1001"]);
        await w.chat.sync(["1001"]);
        await w.chat.sync([]);
        assert.equal(w.chat.modIn("1001"), false);
        w.state.mods = ["1001"];
        await w.chat.sync(["1001"]);
        assert.equal(w.chat.modIn("1001"), true, "ohne eine Minute zu warten");
        assert.equal(w.sockets.filter((socket) => !socket.closed).length, 1);
    });

    await check("Ohne Kanäle geht die Leitung zu, statt jedes Abo einzeln zu beenden", async () => {
        const w = world();
        await w.chat.sync(["1001", "1002", "1003"]);
        await w.welcome();
        await w.chat.sync([]);
        assert.deepEqual([w.state.unsubscribed, w.sockets[0].closed], [[], true]);
    });

    await check("Wo er gebannt ist, hört er nicht zu und Timer laufen nicht", async () => {
        const w = world();
        assert.equal(w.chat.listens("1001"), false);
        await w.chat.sync(["1001", "1002"]);
        assert.equal(w.chat.listens("1001"), true);
        w.state.subscribe = "forbidden";
        await w.welcome();
        assert.deepEqual([w.chat.listens("1001"), w.chat.listens("1002")], [false, false]);
    });

    await check("Lässt sich der Moderator-Status nicht holen, gilt der letzte", async () => {
        const w = world(["1001"]);
        await w.chat.sync(["1001"]);
        w.state.now += 60_000;
        w.state.modsFail = true;
        await w.chat.sync(["1001"]);
        assert.equal(w.chat.modIn("1001"), true);
    });

    await check("Nach dem Beenden: Leitung zu, kein Zeitgeber mehr", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        await w.welcome();
        w.chat.stop();
        assert.equal(w.sockets[0].closed, true);
        await w.pass(120_000);
        assert.equal(w.sockets.length, 1);

        const waiting = world();
        await waiting.chat.sync(["1001"]);
        waiting.sockets[0].close();
        waiting.chat.stop();
        await waiting.pass(120_000);
        assert.equal(waiting.sockets.length, 1, "auch mitten in der Wartezeit");
    });

    await check("Twitch lehnt ab: einmal in die Aktivität, kein zweiter Versuch", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        w.state.send = { sent: false, reason: "msg_slowmode" };

        assert.equal(await w.chat.send("1001", "Hallo"), "dropped");
        assert.equal(w.state.notes.length, 1);
        assert.match(w.state.notes[0], /Nachricht nicht gesendet/);
    });

    await check("Zu lang steht in der Aktivität, zu schnell sagt es nur dem Absender", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        w.state.send = { sent: false, reason: "too_long" };
        assert.equal(await w.chat.send("1001", "Hallo"), "dropped");
        assert.match(w.state.notes[0], /zu lang/);

        w.state.now += 5_000;
        w.state.send = { sent: false, reason: "rate_limited" };
        assert.equal(await w.chat.send("1001", "Hallo"), "limited");
        assert.equal(w.state.notes.length, 1);
    });

    await check("Fehler beim Senden: kein Absturz, kein Eintrag", async () => {
        const w = world();
        await w.chat.sync(["1001"]);
        w.state.send = new Error("Netz weg");

        assert.equal(await w.chat.send("1001", "Hallo"), "offline");
        assert.deepEqual(w.state.notes, []);
    });

    section("Twitch mit dem Bot-Konto");

    const apiWorld = (answers: Record<string, () => Response>) => {
        const calls: string[] = [];
        const tokens = ["alt", "neu"];
        let renewed = 0;
        const api = createBotApi({
            clientId: "cid",
            token: {
                get: async () => tokens[renewed],
                renew: async () => ((renewed = 1), "neu"),
                userId: () => "777",
            },
            fetch: (async (input: string | URL | Request, init?: RequestInit) => {
                const url = new URL(String(input));
                const key = `${init?.method ?? "GET"} ${url.pathname.replace("/helix", "")}`;
                calls.push(`${key}${url.search} ${new Headers(init?.headers).get("authorization")} ${init?.body ?? ""}`.trim());

                return (answers[`${key} ${new Headers(init?.headers).get("authorization")}`] ?? answers[key] ?? (() => new Response("{}", { status: 500 })))();
            }) as typeof fetch,
        });

        return { api, calls, renewed: () => renewed };
    };
    const ok =
        (value: unknown, status = 200) =>
        () =>
            new Response(JSON.stringify(value), { status });

    await check("Nachricht senden: Absender ist der Bot, Antwort und Ablehnung werden gelesen", async () => {
        const w = apiWorld({ "POST /chat/messages": ok({ data: [{ message_id: "x", is_sent: true }] }) });
        assert.deepEqual(await w.api.send("1001", "Hallo", "m1"), { sent: true, reason: null });
        assert.match(w.calls[0], /"broadcaster_id":"1001","sender_id":"777","message":"Hallo","reply_parent_message_id":"m1"/);

        const no = apiWorld({ "POST /chat/messages": ok({ data: [{ message_id: "", is_sent: false, drop_reason: { code: "msg_duplicate", message: "x" } }] }) });
        assert.deepEqual(await no.api.send("1001", "Hallo"), { sent: false, reason: "msg_duplicate" });

        const banned = apiWorld({ "POST /chat/messages": ok({ message: "The sender is not permitted" }, 403) });
        assert.deepEqual(await banned.api.send("1001", "Hallo"), { sent: false, reason: "user_banned" });

        assert.deepEqual(await apiWorld({ "POST /chat/messages": ok({}, 422) }).api.send("1001", "Hallo"), { sent: false, reason: "too_long" });
        assert.deepEqual(await apiWorld({ "POST /chat/messages": ok({}, 429) }).api.send("1001", "Hallo"), { sent: false, reason: "rate_limited" });
        await assert.rejects(apiWorld({ "POST /chat/messages": ok({}, 500) }).api.send("1001", "Hallo"));
    });

    await check("401: einmal erneuern und wiederholen, danach aufgeben", async () => {
        const w = apiWorld({ "POST /chat/messages Bearer alt": ok({}, 401), "POST /chat/messages Bearer neu": ok({ data: [{ is_sent: true }] }) });
        assert.deepEqual(await w.api.send("1001", "Hallo"), { sent: true, reason: null });
        assert.equal(w.calls.length, 2);

        const never = apiWorld({ "POST /chat/messages": ok({}, 401) });
        await assert.rejects(never.api.send("1001", "Hallo"));
        assert.equal(never.calls.length, 2);
    });

    await check("Abo: angelegt, schon da, verboten, sonst gescheitert", async () => {
        const result = async (status: number, body: object = {}) => apiWorld({ "POST /eventsub/subscriptions": ok(body, status) }).api.subscribe("1001", "sess");

        assert.deepEqual(await result(202, { data: [{ id: "sub1" }] }), { id: "sub1" });
        assert.equal(await result(403), "forbidden");
        assert.equal(await result(429), "failed");
        assert.equal(await result(409), "failed");
        assert.equal(await result(500), "failed");
    });

    await check("Moderierte Kanäle und Chatter werden weitergeblättert", async () => {
        const pages = (first: object, second: object) => {
            let page = 0;

            return () => new Response(JSON.stringify(page++ === 0 ? first : second));
        };
        const mods = apiWorld({ "GET /moderation/channels": pages({ data: [{ broadcaster_id: "1" }], pagination: { cursor: "c" } }, { data: [{ broadcaster_id: "2" }], pagination: {} }) });
        assert.deepEqual([...(await mods.api.moderated())], ["1", "2"]);
        assert.match(mods.calls[1], /after=c/);

        const many = apiWorld({
            "GET /chat/chatters": pages(
                { data: [{ user_id: "5", user_login: "a", user_name: "A" }], total: 2, pagination: { cursor: "c" } },
                { data: [{ user_id: "6", user_login: "b", user_name: "B" }], total: 2, pagination: {} },
            ),
        });
        assert.deepEqual(await many.api.chatters("1001"), [
            { id: "5", login: "a", name: "A" },
            { id: "6", login: "b", name: "B" },
        ]);
    });

    await check("Follower, Folgedatum, Shoutout und Clip", async () => {
        const w = apiWorld({
            "GET /channels/followers": ok({ total: 1204, data: [{ user_id: "50", followed_at: "2025-08-15T10:00:00Z" }] }),
            "POST /chat/shoutouts": () => new Response(null, { status: 204 }),
            "POST /clips": ok({ data: [{ id: "AbcDef", edit_url: "https://x" }] }, 202),
            "GET /chat/chatters": ok({ data: [], total: 96, pagination: {} }),
        });

        assert.equal(await w.api.followers("1001"), 1204);
        assert.equal(await w.api.followedAt("1001", "50"), Date.UTC(2025, 7, 15, 10));
        assert.equal(await w.api.shoutout("1001", "2002"), "sent");
        assert.match(w.calls.find((call) => call.includes("shoutouts"))!, /from_broadcaster_id=1001&to_broadcaster_id=2002&moderator_id=777/);
        assert.equal(await w.api.clip("1001"), "clips.twitch.tv/AbcDef");
        assert.equal(await w.api.chatterCount("1001"), 96);
    });

    await check("Fehlen Rechte oder Daten: null statt Fehler", async () => {
        const w = apiWorld({ "GET /channels/followers": ok({ total: 5, data: [] }), "POST /chat/shoutouts": ok({}, 429), "POST /clips": ok({}, 403), "GET /chat/chatters": ok({}, 403) });

        assert.equal(await w.api.followedAt("1001", "50"), null);
        assert.equal(await w.api.shoutout("1001", "2002"), "limited");
        assert.equal(await w.api.clip("1001"), null);
        assert.equal(await w.api.chatterCount("1001"), null);
    });

    await check("Shoutout: warum Twitch ihn nicht schickt", async () => {
        const result = async (status: number, message: string) => apiWorld({ "POST /chat/shoutouts": ok({ message }, status) }).api.shoutout("1001", "2002");

        assert.equal(await result(400, "The broadcaster is not streaming live or does not have one or more viewers."), "offline");
        assert.equal(await result(400, "The broadcaster may not give themselves a Shoutout."), "failed");
        assert.equal(await result(429, ""), "limited");
        assert.equal(await result(403, "x"), "failed");
        assert.equal(await result(500, "streaming live"), "failed");
    });

    section("Wo der Bot zuhört");

    await check("Viele Meldungen auf einmal: ein Abgleich", () => {
        const waiting: (() => void)[] = [];
        let runs = 0;
        const soon = bundle(
            () => (runs += 1),
            (_ms, run) => (waiting.push(run), () => undefined),
        );

        soon();
        soon();
        soon();
        assert.deepEqual([waiting.length, runs], [1, 0]);
        waiting.shift()!();
        assert.equal(runs, 1);
        soon();
        assert.equal(waiting.length, 1, "danach wieder");
    });

    await check("Nur eingeschaltet, mit Zugang und nicht pausiert", () => {
        const on = { chatOn: true, accessOk: true, pausedAt: null };
        const list = [
            streamer({ ...on, userId: "1" }),
            streamer({ ...on, userId: "2", chatOn: false }),
            streamer({ ...on, userId: "3", accessOk: false }),
            streamer({ ...on, userId: "4", pausedAt: 5 }),
        ];

        assert.deepEqual(chatChannels(list, makeConfig()), ["1"]);
        assert.deepEqual(chatChannels(list, makeConfig({ BETA: "0" })), ["1", "3", "4"]);
    });

    section("Als Bot schreiben");

    const signedIn = async () => {
        const b = await browser();
        await b.through("discord");
        await b.through("twitch");
        const say = async (text: unknown) => (await b.send("POST", "/api/say", undefined, { text })).statusCode;

        return { ...b, say };
    };

    await check("Nur mit Sitzung und eingeschaltetem Bot, Text geprüft", async () => {
        assert.equal((await (await browser()).send("POST", "/api/say", undefined, { text: "x" })).statusCode, 401);
        const b = await signedIn();
        assert.equal(await b.say("Hallo"), 409, "Bot ist aus");
        await b.send("PATCH", "/api/me", undefined, { chatOn: true });
        assert.equal(await b.say("Hallo"), 200);
        assert.deepEqual(b.talk.sent, [["1001", "Hallo"]]);
        for (const bad of ["", "/ban x", "x".repeat(401), 5]) assert.equal(await b.say(bad), 400, String(bad));
        assert.equal(b.talk.sent.length, 1);
    });

    await check("Was nicht rausgeht, wird gesagt", async () => {
        const b = await signedIn();
        await b.send("PATCH", "/api/me", undefined, { chatOn: true });
        const result = async (value: "dropped" | "limited" | "offline") => ((b.talk.result = value), b.say("Hallo"));

        assert.deepEqual([await result("limited"), await result("dropped"), await result("offline")], [429, 409, 503]);
    });

    await check("Befehl im Chat testen", async () => {
        const b = await signedIn();
        await b.send("PATCH", "/api/me", undefined, { chatOn: true });
        const test = async (answer: unknown) => (await b.send("POST", "/api/commands/test", undefined, { answer })).statusCode;

        assert.equal(await test("{user} hallo"), 200);
        assert.deepEqual(b.talk.tested, [["1001", "{user} hallo"]]);
        assert.equal(await test("/ban x"), 400);
        b.talk.result = "invalid";
        assert.equal(await test("{args}"), 400);
    });

    await check("Das Konto nennt den Zustand des Bots", async () => {
        const b = await signedIn();
        const setup = async () => (await b.get("/api/me")).json().setup as { botSignedIn: boolean; botMod: boolean | null; botLogin: string | null };
        Object.assign(b.talk, { signedIn: true, login: "ballcam", mod: true });

        assert.deepEqual([(await setup()).botSignedIn, (await setup()).botMod, (await setup()).botLogin], [true, null, "ballcam"], "aus: Mod-Status unbekannt");
        await b.send("PATCH", "/api/me", undefined, { chatOn: true });
        assert.equal((await setup()).botMod, true);
        b.talk.mod = false;
        assert.equal((await setup()).botMod, false);
        b.talk.signedIn = false;
        assert.deepEqual([(await setup()).botSignedIn, (await setup()).botMod], [false, null]);
    });
}

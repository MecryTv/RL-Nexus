import assert from "node:assert/strict";
import { EVENTSUB_URL, backoff, newSocket, onFrame, onSilence, type ISocketState } from "../twitch/eventsub.ts";
import { check, section } from "./harness.ts";

const T0 = 1_800_000_000_000;

const frame = (type: string, payload: object = {}, id = `id-${Math.random()}`): object => ({ metadata: { message_id: id, message_type: type, message_timestamp: "2026-11-30T17:00:00Z" }, payload });
const welcome = (id = "sess", seconds = 10): object => frame("session_welcome", { session: { id, status: "connected", keepalive_timeout_seconds: seconds, reconnect_url: null } });
const chat = (change: object = {}, id?: string): object =>
    frame(
        "notification",
        {
            subscription: { type: "channel.chat.message", condition: { broadcaster_user_id: "1001", user_id: "777" } },
            event: {
                broadcaster_user_id: "1001",
                chatter_user_id: "50",
                chatter_user_login: "zuschauer_1",
                chatter_user_name: "Zuschauer_1",
                message_id: "m1",
                message: { text: "!rank" },
                badges: [{ set_id: "subscriber", id: "12", info: "" }],
                source_broadcaster_user_id: null,
                ...change,
            },
        },
        id,
    );

function connected(): ISocketState {
    return onFrame(newSocket(T0), welcome(), T0).state;
}

export async function checkEventsub(): Promise<void> {
    section("EventSub");

    await check("Nach dem Willkommen wird abonniert, mit der Sitzung daraus", () => {
        const { state, actions } = onFrame(newSocket(T0), welcome("abc", 30), T0 + 5);

        assert.deepEqual(actions, [{ do: "subscribe", sessionId: "abc" }]);
        assert.deepEqual([state.sessionId, state.keepalive, state.lastAt], ["abc", 30_000, T0 + 5]);
    });

    await check("Eine Chatnachricht kommt an, mit Abzeichen und Absender", () => {
        const { actions } = onFrame(connected(), chat(), T0 + 1000);

        assert.deepEqual(actions, [
            { do: "message", message: { channelId: "1001", userId: "50", login: "zuschauer_1", name: "Zuschauer_1", badges: ["subscriber"], text: "!rank", messageId: "m1", at: T0 + 1000 } },
        ]);
    });

    await check("Dieselbe Nachricht nur einmal", () => {
        const first = onFrame(connected(), chat({}, "gleich"), T0);
        const second = onFrame(first.state, chat({}, "gleich"), T0 + 1);

        assert.equal(first.actions.length, 1);
        assert.deepEqual(second.actions, []);
    });

    await check("Gemeinsamer Chat: Nachrichten aus dem anderen Kanal bleiben unbeantwortet", () => {
        assert.deepEqual(onFrame(connected(), chat({ source_broadcaster_user_id: "2002" }), T0).actions, []);
        assert.equal(onFrame(connected(), chat({ source_broadcaster_user_id: "1001" }), T0).actions.length, 1);
    });

    await check("Umzug: erst neu verbinden, die alte Leitung schließt erst nach deren Willkommen", () => {
        const { actions } = onFrame(connected(), frame("session_reconnect", { session: { id: "sess", reconnect_url: "wss://eventsub.wss.twitch.tv/ws?id=neu" } }), T0);
        assert.deepEqual(actions, [{ do: "connect", url: "wss://eventsub.wss.twitch.tv/ws?id=neu" }]);

        const moved = onFrame(newSocket(T0, true), welcome("sess"), T0 + 100);
        assert.deepEqual(moved.actions, [{ do: "close" }], "die Abos ziehen mit um");
    });

    await check("Umzug nur zu Twitch", () => {
        for (const url of ["wss://boese.test/ws", "http://eventsub.wss.twitch.tv/ws", "kaputt", null])
            assert.deepEqual(onFrame(connected(), frame("session_reconnect", { session: { reconnect_url: url } }), T0).actions, [{ do: "connect", url: EVENTSUB_URL }], String(url));
    });

    await check("Stille: nach der Frist und 5 Sekunden Luft neu verbinden, vorher nicht", () => {
        const state = connected();

        assert.deepEqual(onSilence(state, T0 + 15_000), []);
        assert.deepEqual(onSilence(state, T0 + 15_001), [{ do: "connect", url: EVENTSUB_URL }]);
        const later = onFrame(state, frame("session_keepalive"), T0 + 14_000).state;
        assert.deepEqual(onSilence(later, T0 + 25_000), []);
    });

    await check("Kommt nie ein Willkommen, gilt dieselbe Frist", () => assert.deepEqual(onSilence(newSocket(T0), T0 + 15_001), [{ do: "connect", url: EVENTSUB_URL }]));

    await check("Entzogen: Kanal und Grund, kein neuer Versuch", () => {
        const revoked = (status: string) =>
            onFrame(connected(), frame("revocation", { subscription: { type: "channel.chat.message", status, condition: { broadcaster_user_id: "1001", user_id: "777" } } }), T0).actions;

        assert.deepEqual(revoked("chat_user_banned"), [{ do: "revoked", channelId: "1001", reason: "chat_user_banned" }]);
        assert.deepEqual(revoked("authorization_revoked"), [{ do: "revoked", channelId: "1001", reason: "authorization_revoked" }]);
    });

    await check("Unbekanntes und Kaputtes wird überlesen", () => {
        for (const broken of [
            null,
            5,
            "x",
            {},
            { metadata: 1 },
            frame("neu"),
            frame("notification", { event: {} }),
            frame("notification", { subscription: { type: "channel.follow" }, event: { broadcaster_user_id: "1" } }),
            frame("session_welcome", {}),
            frame("revocation", {}),
        ])
            assert.deepEqual(onFrame(connected(), broken, T0).actions, [], JSON.stringify(broken));
        assert.deepEqual(onFrame(connected(), chat({ message: { text: 5 } }), T0).actions, []);
        assert.deepEqual(onFrame(connected(), chat({ badges: "x" }), T0).actions.length, 1, "ohne Abzeichen zählt jeder als Zuschauer");
    });

    await check("Die Liste gesehener Nachrichten wächst nicht endlos", () => {
        let state = connected();
        for (let index = 0; index < 2000; index++) state = onFrame(state, chat({}, `n${index}`), T0).state;

        assert.ok(state.seen.length <= 300);
    });

    await check("Wiederverbinden nach 1, 2, 4 … höchstens 60 Sekunden", () => {
        assert.deepEqual([0, 1, 2, 5, 6, 20].map(backoff), [1000, 2000, 4000, 32_000, 60_000, 60_000]);
    });
}

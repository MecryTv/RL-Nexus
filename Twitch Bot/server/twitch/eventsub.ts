import type { IChatMessage } from "../commands/parse.ts";

/**
 * Was über eine EventSub-Leitung kommt und was daraus folgt. Nur Logik, die
 * Verbindung selbst hält chat.ts.
 */

export const EVENTSUB_URL = "wss://eventsub.wss.twitch.tv/ws";

/** So oft meldet sich Twitch, solange die Begrüßung nichts anderes sagt. */
const KEEPALIVE = 10_000;
const AIR = 5_000;
const SEEN = 300;

export interface ISocketState {
    readonly sessionId: string | null;
    readonly keepalive: number;
    /** Das letzte Lebenszeichen. */
    readonly lastAt: number;
    readonly seen: readonly string[];
    /** Umzug: Die Abos kommen mit, die alte Leitung schließt nach der Begrüßung. */
    readonly moving: boolean;
}

export type Action =
    | { readonly do: "subscribe"; readonly sessionId: string }
    | { readonly do: "connect"; readonly url: string }
    | { readonly do: "close" }
    | { readonly do: "message"; readonly message: IChatMessage }
    | { readonly do: "revoked"; readonly channelId: string; readonly reason: string };

export interface IStep {
    readonly state: ISocketState;
    readonly actions: readonly Action[];
}

export const newSocket = (now: number, moving = false, seen: readonly string[] = []): ISocketState => ({ sessionId: null, keepalive: KEEPALIVE, lastAt: now, seen, moving });

/** 1, 2, 4 … höchstens 60 Sekunden. */
export const backoff = (attempt: number): number => Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6));

const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** Umziehen nur zu Twitch, sonst frisch verbinden. */
function moveTo(value: unknown): string {
    const url = URL.parse(text(value));

    return url?.protocol === "wss:" && url.hostname.endsWith(".twitch.tv") ? url.href : EVENTSUB_URL;
}

function toMessage(event: Record<string, unknown>, now: number): IChatMessage | null {
    const channelId = text(event.broadcaster_user_id);
    const userId = text(event.chatter_user_id);
    const content = record(event.message).text;
    const source = text(event.source_broadcaster_user_id);

    if (!channelId || !userId || typeof content !== "string") return null;
    // Gemeinsamer Chat: Nachrichten aus dem anderen Kanal gehören nicht hierher.
    if (source && source !== channelId) return null;

    const badges = Array.isArray(event.badges) ? event.badges.map((badge) => text(record(badge).set_id)).filter(Boolean) : [];

    return { channelId, userId, login: text(event.chatter_user_login), name: text(event.chatter_user_name), badges, text: content, messageId: text(event.message_id), at: now };
}

export function onFrame(old: ISocketState, frame: unknown, now: number): IStep {
    const { metadata, payload: body } = record(frame);
    const { message_id: messageId, message_type: type } = record(metadata);
    const payload = record(body);
    const state: ISocketState = { ...old, lastAt: now };
    const nothing: IStep = { state, actions: [] };

    if (type === "session_welcome") {
        const session = record(payload.session);
        const sessionId = text(session.id);
        if (!sessionId) return nothing;

        const seconds = Number(session.keepalive_timeout_seconds);

        return {
            state: { ...state, sessionId, keepalive: seconds > 0 ? seconds * 1000 : KEEPALIVE, moving: false },
            actions: [old.moving ? { do: "close" } : { do: "subscribe", sessionId }],
        };
    }

    if (type === "session_reconnect") return { state, actions: [{ do: "connect", url: moveTo(record(payload.session).reconnect_url) }] };

    const subscription = record(payload.subscription);
    if (subscription.type !== "channel.chat.message") return nothing;

    if (type === "revocation") {
        const channelId = text(record(subscription.condition).broadcaster_user_id);

        return channelId ? { state, actions: [{ do: "revoked", channelId, reason: text(subscription.status) }] } : nothing;
    }

    // Twitch schickt im Zweifel zweimal.
    const id = text(messageId);
    if (type !== "notification" || state.seen.includes(id)) return nothing;

    const message = toMessage(record(payload.event), now);

    return { state: { ...state, seen: [...state.seen, id].slice(-SEEN) }, actions: message ? [{ do: "message", message }] : [] };
}

/** Kein Lebenszeichen mehr: neu verbinden. */
export function onSilence(state: ISocketState, now: number): readonly Action[] {
    return now - state.lastAt > state.keepalive + AIR ? [{ do: "connect", url: EVENTSUB_URL }] : [];
}

/** So lange dauert es noch, bis es als Stille zählt. */
export const silenceIn = (state: ISocketState, now: number): number => Math.max(1, state.lastAt + state.keepalive + AIR + 1 - now);

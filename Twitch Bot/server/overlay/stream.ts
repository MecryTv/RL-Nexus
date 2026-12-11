import type { FastifyReply } from "fastify";
import { rankView, testEvent, type EventKind, type IOverlayEvent, type ITested } from "../../shared/cards.ts";
import { note } from "../activity.ts";
import { hasAccess } from "../auth/access.ts";
import type { IConfig } from "../config.ts";
import type { IDeps } from "../deps.ts";
import { ignoreErrors, onEvent, onTopic, publish, send, type Topic } from "../events.ts";
import { LIMITS } from "../limits.ts";
import type { TrackerEvent } from "../tracker/loop.ts";
import { overlayState, type IOverlayInput } from "./state.ts";
import type { IOverlayRow } from "./store.ts";

/**
 * Die Leitungen nach OBS. Jede bekommt beim Verbinden den ganzen Zustand und
 * danach nur, was sich ändert. Geht unterwegs etwas schief, bleibt die Karte,
 * wie sie ist: Im Stream darf nie ein Fehler stehen.
 */

const ALIVE_MS = 25_000;
/** Szenenwechsel in OBS trennen und verbinden ständig, das soll nicht jedes Mal in der Aktivität stehen. */
const NOTE_EVERY = 10 * 60_000;

/** Bei diesen Themen kann sich eine Karte geändert haben. */
const TOPICS: readonly Topic[] = ["overview", "overlays", "cards", "me"];

interface ILine {
    readonly userId: string;
    /** Wie das Overlay beim letzten Senden eingestellt war, für die Ereignisse. */
    overlay: IOverlayRow;
    readonly reply: FastifyReply;
    /** Der zuletzt geschickte Zustand. */
    sent: string;
}

export interface IOverlayHub {
    /** false: zu viele Verbindungen. */
    connect(overlay: IOverlayRow, reply: FastifyReply): Promise<boolean>;
    /** Spielt einmal in diesem Overlay, falls es dort zu sehen ist. */
    test(overlay: IOverlayRow, kind: EventKind): Promise<ITested>;
    count(overlayId: number): number;
    /** Ist irgendein Overlay des Streamers offen? */
    connected(userId: string): boolean;
    disconnect(overlayId: number): void;
    disconnectAll(userId: string): void;
    close(): void;
}

function toEvent(event: TrackerEvent): IOverlayEvent | null {
    if (!("after" in event)) return null;

    const to = rankView(event.after);

    return to && { kind: event.kind, playlist: event.playlist, from: rankView(event.before), to, at: event.at };
}

export function createOverlayHub(config: IConfig, deps: IDeps): IOverlayHub {
    const lines = new Set<ILine>();
    const noted = new Map<number, number>();
    /** Läuft gerade ein Abgleich, und kam währenddessen noch etwas? */
    const busy = new Map<string, boolean>();

    const of = (userId: string): ILine[] => [...lines].filter((line) => line.userId === userId);
    const count = (overlayId: number): number => [...lines].filter((line) => line.overlay.id === overlayId).length;

    /** id ist die Uhrzeit des Servers, daran erkennt das Overlay, was liegen geblieben ist. */
    const write = (line: ILine, event: "state" | "event", data: string): void => send(line.reply, `id: ${deps.now()}\nevent: ${event}\ndata: ${data}\n\n`);

    async function input(userId: string): Promise<IOverlayInput> {
        const streamer = await deps.streamers.find(userId);
        const [ranks, session, cards] = await Promise.all([deps.history.ranks(userId), deps.history.lastSession(userId), deps.cards.list(userId)]);
        const ids = session && session.endedAt === null ? [session.id] : [];
        const [starts, matches] = await Promise.all([deps.history.starts(ids), deps.history.matches(ids)]);

        return {
            access: streamer !== null && hasAccess(streamer, config),
            epic: streamer?.epicId != null,
            ranks,
            session,
            starts: (session && starts.get(session.id)) ?? {},
            matches,
            live: deps.tracker.live(userId),
            gameId: deps.tracker.gameId,
            cards: new Map(cards.map((card) => [card.id, card.doc])),
        };
    }

    async function update(userId: string): Promise<void> {
        const [rows, data] = await Promise.all([deps.overlays.list(userId), input(userId)]);

        for (const line of of(userId)) {
            const row = rows.find((one) => one.id === line.overlay.id);

            // Gelöscht oder der Link wurde erneuert.
            if (!row || row.token !== line.overlay.token) {
                line.reply.raw.end();
                continue;
            }

            const state = JSON.stringify(overlayState(row, data));

            line.overlay = row;
            if (state === line.sent) continue;

            line.sent = state;
            write(line, "state", state);
        }
    }

    /** Nie zwei Abgleiche zugleich, sonst könnte ein alter Stand den neuen überholen. */
    async function push(userId: string): Promise<void> {
        if (busy.has(userId)) {
            busy.set(userId, true);

            return;
        }

        busy.set(userId, false);

        try {
            do {
                busy.set(userId, false);
                await update(userId);
            } while (busy.get(userId));
        } catch (error) {
            console.error(`❌ Overlay abgleichen: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            busy.delete(userId);
        }
    }

    const stopTopics = onTopic((userId, topic) => {
        if (TOPICS.includes(topic) && of(userId).length > 0) void push(userId);
    });

    const stopEvents = onEvent((userId, event) => {
        const data = toEvent(event);
        if (!data) return;

        for (const line of of(userId)) {
            const { playlist, fxUp, fxDown } = line.overlay;

            if (playlist !== "auto" && playlist !== data.playlist) continue;
            if ((data.kind === "up" && !fxUp) || (data.kind === "down" && !fxDown)) continue;

            write(line, "event", JSON.stringify(data));
        }
    });

    const alive = setInterval(() => {
        for (const line of lines) send(line.reply, ": da\n\n");
    }, ALIVE_MS);
    alive.unref();

    /** Verbunden oder getrennt: Das Dashboard zeigt „In OBS“. */
    function changed(line: ILine): void {
        publish(line.userId, "me");
        publish(line.userId, "overlays");
    }

    return {
        async connect(overlay, reply) {
            if (count(overlay.id) >= LIMITS.overlayConnections) return false;

            // Vor dem Antworten: Fehlt die Datenbank, gibt es eine 503 und OBS versucht es von selbst wieder.
            const state = JSON.stringify(overlayState(overlay, await input(overlay.userId)));
            // Inzwischen getrennt: close kommt nicht noch einmal, die Leitung zählte für immer mit.
            if (reply.raw.destroyed) {
                reply.hijack();

                return true;
            }
            if (count(overlay.id) >= LIMITS.overlayConnections) return false;

            const line: ILine = { userId: overlay.userId, overlay, reply, sent: state };

            reply.hijack();
            ignoreErrors(reply);
            reply.raw.writeHead(200, { ...reply.getHeaders(), "Content-Type": "text/event-stream", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Accel-Buffering": "no" } as Record<string, string>);
            reply.raw.write("retry: 3000\n\n");
            write(line, "state", state);

            lines.add(line);
            reply.raw.once("close", () => {
                lines.delete(line);
                changed(line);
            });

            const now = deps.now();

            if (now - (noted.get(overlay.id) ?? -Infinity) >= NOTE_EVERY) {
                noted.set(overlay.id, now);
                note(overlay.userId, { kind: "overlay", title: `Overlay „${overlay.name}“ verbunden`, sub: "OBS", delta: null, at: now });
            }

            // Gleicht auch ab, was sich zwischen Lesen und Verbinden geändert hat.
            changed(line);

            return true;
        },

        async test(overlay, kind) {
            const state = overlayState(overlay, await input(overlay.userId));
            const event = testEvent(kind, state, deps.now());
            const open = [...lines].filter((line) => line.overlay.id === overlay.id);

            if (open.length === 0) return { obs: "closed", event };
            if (!state.visible) return { obs: "hidden", event };

            for (const line of open) write(line, "event", JSON.stringify(event));

            return { obs: "played", event };
        },

        count,
        connected: (userId) => of(userId).length > 0,

        disconnect(overlayId) {
            for (const line of [...lines]) if (line.overlay.id === overlayId) line.reply.raw.end();
        },

        disconnectAll(userId) {
            for (const line of of(userId)) line.reply.raw.end();
        },

        close() {
            stopTopics();
            stopEvents();
            clearInterval(alive);
            for (const line of [...lines]) line.reply.raw.end();
        },
    };
}

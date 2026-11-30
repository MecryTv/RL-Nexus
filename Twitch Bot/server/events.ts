import type { FastifyReply } from "fastify";
import type { TrackerEvent } from "./tracker/loop.ts";

/**
 * Sagt einem offenen Dashboard, dass es neu nachsehen soll. Über die Leitung
 * geht nur das Thema, die Daten holt die Seite selbst.
 */

export type Topic = "overview" | "activity" | "overlays" | "commands" | "timers" | "streams" | "me";

/** Mehr Tabs hat niemand offen. Ist es voll, geht der älteste zu. */
const PER_USER = 8;
const ALIVE_MS = 25_000;

const open = new Map<string, Set<FastifyReply>>();

type TopicListener = (userId: string, topic: Topic) => void;
type EventListener = (userId: string, event: TrackerEvent) => void;

const topicListeners = new Set<TopicListener>();
const eventListeners = new Set<EventListener>();

/** Hört im Server selbst mit. Zurück kommt, womit es endet. */
export function onTopic(listener: TopicListener): () => void {
    topicListeners.add(listener);

    return () => topicListeners.delete(listener);
}

export function onEvent(listener: EventListener): () => void {
    eventListeners.add(listener);

    return () => eventListeners.delete(listener);
}

/** Ein Spiel, ein Aufstieg, ein Streamstart. Für die Overlays, nichts davon wird gespeichert. */
export function emitEvent(userId: string, event: TrackerEvent): void {
    for (const listener of eventListeners) listener(userId, event);
}

export function publish(userId: string, topic: Topic): void {
    for (const listener of topicListeners) listener(userId, topic);
    for (const reply of open.get(userId) ?? []) reply.raw.write(`data: ${topic}\n\n`);
}

/** Hält die Anfrage als Ereignisstrom offen, bis der Browser geht. */
export function subscribe(userId: string, reply: FastifyReply): void {
    const replies = open.get(userId) ?? new Set();
    open.set(userId, replies);

    if (replies.size >= PER_USER) {
        const [oldest] = replies;

        replies.delete(oldest);
        oldest.raw.end();
    }
    replies.add(reply);

    reply.hijack();
    // X-Accel-Buffering: nginx soll durchreichen statt sammeln.
    reply.raw.writeHead(200, { ...reply.getHeaders(), "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } as Record<string, string>);
    reply.raw.write("retry: 4000\n\n");

    const alive = setInterval(() => reply.raw.write(": da\n\n"), ALIVE_MS);
    alive.unref();

    reply.raw.once("close", () => {
        clearInterval(alive);
        replies.delete(reply);
        if (replies.size === 0 && open.get(userId) === replies) open.delete(userId);
    });
}

/** Trennt alle Dashboards eines Nutzers, etwa beim Abmelden. */
export function disconnect(userId: string): void {
    for (const reply of [...(open.get(userId) ?? [])]) reply.raw.end();
}

/** Beim Beenden des Servers. */
export function closeAll(): void {
    for (const userId of [...open.keys()]) disconnect(userId);
}

export function connections(userId: string): number {
    return open.get(userId)?.size ?? 0;
}

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { FastifyReply } from "fastify";
import { connections, disconnect, publish, subscribe } from "../events.ts";
import { check, section } from "./harness.ts";

/** Eine Antwort, die mitschreibt statt zu senden. */
function fakeReply(): { readonly reply: FastifyReply; readonly sent: string[]; readonly close: () => void } {
    const sent: string[] = [];
    const raw = Object.assign(new EventEmitter(), {
        writeHead: () => raw,
        write: (text: string) => sent.push(text) > 0,
        end: () => raw.emit("close"),
    });

    return { reply: { raw, hijack: () => undefined, getHeaders: () => ({}) } as unknown as FastifyReply, sent, close: () => raw.emit("close") };
}

const events = (sent: readonly string[]): string[] => sent.filter((text) => text.startsWith("data:")).map((text) => text.slice(5).trim());

export async function checkEvents(): Promise<void> {
    section("Ereignisse im Dashboard");

    await check("Nur Verbindungen desselben Nutzers bekommen die Meldung", () => {
        const a = fakeReply();
        const a2 = fakeReply();
        const b = fakeReply();

        subscribe("1", a.reply);
        subscribe("1", a2.reply);
        subscribe("2", b.reply);
        publish("1", "overview");

        assert.deepEqual(events(a.sent), ["overview"]);
        assert.deepEqual(events(a2.sent), ["overview"]);
        assert.deepEqual(events(b.sent), []);
        for (const one of [a, a2, b]) one.close();
    });

    await check("Nach dem Schließen geht nichts mehr raus, und nichts bleibt liegen", () => {
        const a = fakeReply();

        subscribe("3", a.reply);
        a.close();
        publish("3", "activity");

        assert.deepEqual(events(a.sent), []);
        assert.equal(connections("3"), 0);
    });

    await check("Ist der Browser beim Verbinden schon weg, bleibt nichts liegen", () => {
        const a = fakeReply();
        Object.assign(a.reply.raw, { destroyed: true });

        subscribe("4", a.reply);

        assert.equal(connections("4"), 0);
    });

    await check("Zwischen Ende und close wird nichts mehr geschrieben, das beendete den Server", () => {
        const a = fakeReply();
        // Noch kein close, aber schon beendet.
        Object.assign(a.reply.raw, { end: () => Object.assign(a.reply.raw, { writableEnded: true }) });
        subscribe("5", a.reply);
        disconnect("5");
        const before = a.sent.length;
        publish("5", "me");

        assert.equal(a.sent.length, before);
        assert.ok(a.reply.raw.listenerCount("error") > 0, "ein Fehler auf der Leitung darf nicht hochkommen");
        a.close();
    });

    await check("Mehr als acht Verbindungen: die älteste geht zu", () => {
        const all = Array.from({ length: 9 }, () => fakeReply());

        for (const one of all) subscribe("4", one.reply);
        publish("4", "me");

        assert.equal(connections("4"), 8);
        assert.deepEqual(events(all[0].sent), []);
        assert.deepEqual(events(all[8].sent), ["me"]);
        for (const one of all) one.close();
    });

    await check("Niemand verbunden: nichts passiert", () => publish("niemand", "streams"));
}

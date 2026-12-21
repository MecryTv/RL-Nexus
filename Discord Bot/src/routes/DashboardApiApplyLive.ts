import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { ApplyGate } from "../utils/applygate";

/**
 * J-0069: Der Puls der Bewerbungen - Server-Sent Events für den Posteingang und die Detailseite.
 * Eine Meldung ("apply") sagt nur: neu, geändert, entschieden oder entfernt, dazu die Nummer
 * (Nummer 0: ein Formular hat sich geändert). Die Seite holt danach über die Routen der Liste
 * und der Bewerbung, was sich geändert hat; dort stehen die Rechte.
 *
 * Wer zuhören darf, entscheidet derselbe ApplyGate wie beim Lesen der Liste: Verwalter und
 * Prüfer dieses Servers. Die Leitung hängt am Server aus der Adresse, andere Server kommen nicht durch.
 * Der Live-Chat (Nachrichten im Bewerbungskanal) hängt sich später mit eigenen Werten für
 * "event" an dieselbe Leitung (PulseService.EmitApply).
 */
export default class DashboardApiApplyLive extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "GET",
            path: `${DASHBOARD_PATH}/api/guild/:id/apply/live`,
            description: "Live-Meldungen zu den Bewerbungen eines Servers (Server-Sent Events)",
            prefixed: false,
            requiresAuth: false,
            // Jeder Neuaufbau zählt - EventSource versucht es nach einem Abbruch von selbst.
            rateLimit: { max: 30, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const access = await ApplyGate(this.client, request, reply);

        if (!access) return reply;

        const raw = reply.raw;
        const stop = this.client.pulseService.SubscribeApply(
            access.guild.id,
            access.actor.id,
            (kind, data) => raw.write(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`),
            () => raw.write(": ping\n\n")
        );

        if (!stop) return reply.code(429).send({ error: "Zu viele offene Fenster.", hint: "Schließ ein anderes Dashboard-Fenster mit den Bewerbungen." });

        // Ab hier gehört die Verbindung dem Stream, nicht mehr Fastify.
        reply.hijack();
        raw.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-store",
            Connection: "keep-alive",
            // Sonst puffert ein nginx davor die Ereignisse, bis die Verbindung endet.
            "X-Accel-Buffering": "no",
        });
        raw.write("retry: 5000\n\nevent: ready\ndata: {}\n\n");
        request.raw.on("close", stop);

        // Hat der Browser schon während der Prüfung aufgegeben, kommt kein "close" mehr.
        if (request.raw.socket.destroyed) stop();

        return reply;
    }
}

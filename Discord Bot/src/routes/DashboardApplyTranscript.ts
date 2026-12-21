import path from "path";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { INLINE_TYPES, STORED_FILE } from "../constants/Transcripts";
import { ApplyGate } from "../utils/applygate";

// Die Seite zeigt fremden Text: kein Skript, keine Formulare, nicht einbettbar von außen.
const PAGE_POLICY =
    "default-src 'none'; img-src 'self' https: data:; media-src 'self' https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/**
 * J-0067: Das gespeicherte Transcript einer Bewerbung. ohne Zusatz die HTML-Ansicht
 * (?embed=1 ohne Kopfleiste), ?download=1 die Datei, ?format=json der Verlauf als
 * Daten, /<datei> ein gesicherter Anhang. Rechte wie die übrigen Apply-Routen.
 */
export default class DashboardApplyTranscript extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "GET",
            path: `${DASHBOARD_PATH}/api/guild/:id/apply/:sub/transcript/:file?`,
            description: "Transcript einer Bewerbung",
            prefixed: false,
            requiresAuth: false,
            rateLimit: { max: 240, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const { sub, file } = request.params as { sub?: string; file?: string };

        if (!sub || !/^\d{1,10}$/.test(sub)) return reply.code(404).send({ error: "Not Found" });
        if (file !== undefined && !STORED_FILE.test(file)) return reply.code(404).send({ error: "Not Found" });

        const access = await ApplyGate(this.client, request, reply);

        if (!access) return reply;

        const submission = await this.client.applySubmissions.Get(Number(sub));

        if (!submission || submission.guildId !== access.guild.id) return reply.code(404).send({ error: "Diese Bewerbung gibt es nicht." });

        const service = this.client.transcriptService;

        if (file !== undefined) {
            const target = service.ApplyFilePath(submission.guildId, submission.id, file);
            const info = target ? await stat(target).catch(() => null) : null;

            if (!target || !info?.isFile()) return reply.code(404).send({ error: "Not Found" });

            const type = INLINE_TYPES[path.extname(file)];

            return reply
                .header("Content-Type", type ?? "application/octet-stream")
                .header("Content-Length", info.size)
                .header("Content-Disposition", type ? "inline" : `attachment; filename="${file}"`)
                .header("X-Content-Type-Options", "nosniff")
                .header("Cache-Control", "private, max-age=3600")
                .send(createReadStream(target));
        }

        const transcript = await this.client.applyTranscripts.Read(submission.id);

        if (!transcript) return reply.code(404).send({ error: "Für diese Bewerbung gibt es kein gespeichertes Transcript." });

        const query = request.query as { download?: string; embed?: string; format?: string };

        if (query.format === "json") return reply.header("Cache-Control", "no-store").send(transcript);

        if (query.download === "1") {
            return reply
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Content-Disposition", `attachment; filename="bewerbung-${submission.id}.html"`)
                .header("X-Content-Type-Options", "nosniff")
                .header("Cache-Control", "no-store")
                .send(await service.ApplyFile(transcript, submission));
        }

        return reply
            .header("Content-Type", "text/html; charset=utf-8")
            .header("Content-Security-Policy", PAGE_POLICY)
            .header("X-Content-Type-Options", "nosniff")
            .header("X-Robots-Tag", "noindex, nofollow")
            .header("Referrer-Policy", "no-referrer")
            .header("Cache-Control", "no-store")
            .send(service.ApplyPage(transcript, submission, query.embed === "1"));
    }
}

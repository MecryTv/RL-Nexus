import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import { HasAdminScope } from "../constants/Admin";
import { SNOWFLAKE } from "../constants/Discord";
import Route from "../structures/Route";

/** Mehr Ordner je Aufruf nimmt der Bot nicht - das Admin Dashboard schickt eine Person, das sind wenige. */
const MAX_FOLDERS = 500;

/**
 * J-0067: Das Admin Dashboard hat die Daten einer Person gelöscht (Datenschutz) und mit ihnen ihre Bewerbungen.
 * Die gesicherten Anhänge liegen aber auf der Platte des Bots (transcripts/<Server>/apply-<Nr>/) - nur er kommt dran.
 * Gelöscht wird nur, wenn die Bewerbung in der Datenbank nicht mehr steht: ein falscher Aufruf räumt so nie die Anhänge
 * einer lebenden Bewerbung weg. Anmeldung wie bei /admin/users/:id/forget (Admin-Token, internes Netz).
 */
export default class AdminApplyFiles extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "POST",
            path: "/admin/apply-files/delete",
            description: "Anhang-Ordner gelöschter Bewerbungen entfernen",
            rateLimit: { max: 30, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        if (!HasAdminScope(request)) return reply.code(403).send({ error: "Forbidden" });

        const folders = (request.body as { folders?: unknown } | null)?.folders;

        if (!Array.isArray(folders) || folders.length > MAX_FOLDERS) return reply.code(400).send({ error: "Ungültige Liste." });

        const list: { guildId: string; submissionId: number }[] = [];

        for (const entry of folders as { guildId?: unknown; submissionId?: unknown }[]) {
            if (typeof entry?.guildId !== "string" || !SNOWFLAKE.test(entry.guildId) || !Number.isSafeInteger(entry.submissionId) || (entry.submissionId as number) < 1) {
                return reply.code(400).send({ error: "Ungültiger Eintrag." });
            }

            list.push({ guildId: entry.guildId, submissionId: entry.submissionId as number });
        }

        const { removed, skipped } = await this.Remove(list);

        return reply.send({ removed, skipped });
    }

    /**
     * Die Ordner der Bewerbungen, die es nicht mehr gibt. Wer noch lebt (oder wessen Zustand die Datenbank nicht
     * verrät), kommt in skipped: Das Admin Dashboard behält diese Einträge und fragt später noch einmal.
     */
    async Remove(list: readonly { guildId: string; submissionId: number }[]): Promise<{ removed: number; skipped: { guildId: string; submissionId: number }[] }> {
        let removed = 0;
        const skipped: { guildId: string; submissionId: number }[] = [];

        for (const { guildId, submissionId } of list) {
            // Ohne Cache und ohne Datenbank nichts: lieber später noch einmal als eine lebende Bewerbung verlieren.
            const alive = await this.client.applySubmissions.Exists(submissionId, guildId).catch(() => true);

            if (alive) {
                skipped.push({ guildId, submissionId });
                continue;
            }

            try {
                await this.client.transcriptService.DeleteApply(guildId, submissionId);
                removed++;
            } catch {
                skipped.push({ guildId, submissionId });
            }
        }

        return { removed, skipped };
    }
}

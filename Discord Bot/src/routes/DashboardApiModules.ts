import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { ModuleLabel } from "../utils/managegate";
import { SessionExpired } from "../services/DashboardService";
import { ClearCookie, DASHBOARD_PATH, SESSION_COOKIE } from "../constants/Dashboard";
import { SNOWFLAKE } from "../constants/Discord";
import { IsModule, IsPermanent, MissingParent } from "../constants/Modules";
import { WantsJSON } from "../utils/admin";
import { SessionOf } from "../utils/dashboard";
import logger from "../utils/logger";
import { ClosedText, ModuleOpen } from "../utils/moduleFlags";

interface IBody {
    module?: unknown;
    on?: unknown;
}

export default class DashboardApiModules extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "POST",
            path: `${DASHBOARD_PATH}/api/guild/:id/modules`,
            description: "Schaltet ein Modul auf einem Server an oder aus",
            prefixed: false,
            requiresAuth: false,
            // Enger als beim Lesen, hier wird geschrieben - aber weit genug, um
            // mehrere Schalter hintereinander umzulegen.
            rateLimit: { max: 30, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const service = this.client.dashboardService;
        const session = SessionOf(this.client, request);

        if (!session) return reply.code(401).send({ error: "Unauthorized" });

        if (!WantsJSON(request)) return reply.code(415).send({ error: "Nur application/json" });

        const { id } = request.params as { id?: string };

        if (!id || !SNOWFLAKE.test(id)) return reply.code(404).send({ error: "Not Found" });

        // Nur Module, die es gibt - sonst landete in guild_settings, was jemand
        // in die Anfrage schreibt.
        const { module: moduleId, on } = (request.body ?? {}) as IBody;

        if (!IsModule(moduleId) || typeof on !== "boolean") {
            return reply.code(400).send({ error: "Unbekanntes Modul oder kein An/Aus" });
        }

        // Vor der Datenbank: die Antwort haengt nicht daran, ob eine erreichbar
        // ist - das Modul laesst sich so oder so nicht ausschalten.
        if (!on && IsPermanent(moduleId)) {
            return reply.code(400).send({
                error: "Dieses Modul lässt sich nicht ausschalten.",
                hint: "Die Galerie gehört fest zum Bot.",
            });
        }

        // W-0131: Im Admin Dashboard global abgeschaltet - einschalten geht erst, wenn es dort wieder an ist.
        if (on && !ModuleOpen(moduleId, id)) {
            return reply.code(409).send({ error: "Gerade abgeschaltet", hint: ClosedText(moduleId, id) });
        }

        if (!this.client.databaseService.Ready) {
            return reply.code(503).send({ error: "Keine Datenbank", hint: "Module stehen in der Datenbank." });
        }

        try {
            // J-0055: Tryouts wirken nur mit der RL Team-Übersicht: ohne sie lässt sich das Modul nicht einschalten.
            const parent = on ? MissingParent(moduleId, (await this.client.settings.Of(id)).modules) : null;

            if (parent) return reply.code(400).send({ error: "Braucht ein anderes Modul", hint: parent });

            const modules = await service.SetModule(session, id, moduleId, on);

            // Gilt für fremde wie für unbekannte Server - ob es den Server gibt,
            // verrät die Antwort nicht.
            if (!modules) {
                return reply.code(403).send({ error: "Forbidden", hint: "Nur wer den Server verwalten darf." });
            }

            logger.user(`🧩 Modul ${moduleId} ${on ? "an" : "aus"} auf ${id} (von ${session.userId})`);

            // W-0011: Staff mit Freigabe - ins Protokoll.
            const grant = this.client.staffGrantService.Active(session.userId, id);

            if (grant) this.client.staffGrantService.Log(grant, "Module", `${ModuleLabel(moduleId)} ${on ? "an" : "aus"}`);

            return reply.header("Cache-Control", "no-store").send({ ok: true, modules });
        } catch (error) {
            if (!(error instanceof SessionExpired)) throw error;

            return reply
                .header("Set-Cookie", ClearCookie(SESSION_COOKIE, service.Secure))
                .code(401)
                .send({ error: "Unauthorized" });
        }
    }
}

import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { ClearCookie, DASHBOARD_PATH, SESSION_COOKIE } from "../constants/Dashboard";
import { SNOWFLAKE } from "../constants/Discord";
import { MAX_QUERY, parseSearch } from "../dashboard/client/core/SearchQuery";
import { SessionExpired } from "../services/DashboardService";
import { ITranscriptFilter } from "../models/TicketTranscripts";
import { SessionOf } from "../utils/dashboard";
import { StaffGrantOf } from "../utils/managegate";
import { AllowedKinds, Group, PRIVATE_KINDS, ResolveUser, SearchGuild, SERVER_KINDS, ServerKind } from "../utils/guildsearch";

/**
 * Die globale Suche im Dashboard (J-0067): GET /api/guild/:id/search?q=&type=
 *
 * Antwort: { groups: [{ type, count, more, items, all }], allowed, failed, short }.
 * type (apply, user, ticket, team, case) macht aus der Gruppe den offenen
 * Reiter - sie bringt dann bis zu 25 Treffer, die anderen nur ihren Zähler.
 * Ohne type bringt jede Gruppe höchstens fünf. Jeder Treffer trägt sein Ziel
 * als Pfad (url). Was jemand nicht sehen darf, fehlt - in allowed steht, welche
 * Arten es für ihn gibt, damit der Client die Reiter weglässt.
 * Eingabe und Präfixe: dashboard/client/core/SearchQuery.ts, Regeln und
 * Abfragen: utils/guildsearch.ts.
 */
export default class DashboardApiSearch extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: "GET",
            path: `${DASHBOARD_PATH}/api/guild/:id/search`,
            description: "Globale Suche eines Servers: Bewerbungen, Nutzer, Tickets, Teams und Fälle",
            prefixed: false,
            requiresAuth: false,
            rateLimit: { max: 90, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const service = this.client.dashboardService;
        const session = SessionOf(this.client, request);

        if (!session) return reply.code(401).send({ error: "Unauthorized" });

        const { id } = request.params as { id?: string };

        if (!id || !SNOWFLAKE.test(id)) return reply.code(404).send({ error: "Not Found" });

        if (!this.client.databaseService.Ready) return reply.code(503).send({ error: "Keine Datenbank", hint: "Die Suche braucht die Datenbank." });

        const guild = this.client.guilds.cache.get(id);

        if (!guild) return reply.code(404).send({ error: "Der Bot ist auf diesem Server nicht (mehr) dabei." });

        let card;

        try {
            // Bezahlschranke wie bei den anderen Routen, dann die Rechte dieser Sitzung auf diesem Server.
            if (!(await service.GuildAllowed(session.userId, id))) return reply.code(403).send({ error: "Forbidden", hint: "Für diesen Server gibt es gerade keinen Zugang zum Dashboard." });

            card = await service.CardFor(session, id);
        } catch (error) {
            if (!(error instanceof SessionExpired)) throw error;

            return reply.header("Set-Cookie", ClearCookie(SESSION_COOKIE, service.Secure)).code(401).send({ error: "Unauthorized" });
        }

        if (!card) return reply.code(403).send({ error: "Forbidden" });

        const query = request.query as { q?: unknown; type?: unknown };
        const raw = typeof query.q === "string" ? query.q.slice(0, MAX_QUERY * 2) : "";
        const parsed = parseSearch(raw);
        const tab = SERVER_KINDS.find((kind) => kind === query.type) ?? (parsed.kind && parsed.kind !== "page" ? parsed.kind : null);
        const modules = (await this.client.settings.Of(id)).modules;
        const allowed = AllowedKinds(card, modules);

        reply.header("Cache-Control", "no-store");

        // Unter zwei Zeichen (und ohne Nummer, Code oder ID) gibt es nichts zu suchen.
        const short = parsed.text.length < 2 && parsed.number === null && parsed.status === null;

        if (short) return reply.send({ groups: [], allowed, failed: [], short: true });

        // Supporter ohne Verwalten: nur die Themen ihrer Rolle, wie auf der Seite Transcriptions.
        let visible: ITranscriptFilter = { all: true };

        if (allowed.ticket && !card.canManage) {
            const access = await this.client.liveService.Access(session.userId, id);

            visible = access ? this.client.transcriptService.Visible(access.member, access.systems) : { all: false, systems: [] };
        }

        const userId = await ResolveUser(this.client, parsed);
        const { found, failed } = await SearchGuild({ client: this.client, guildId: id, parsed, userId, manage: card.canManage, visible }, allowed);
        const groups = Group(found, allowed, { guildId: id, lead: parsed.lead, tab });

        // W-0011: Staff mit dem extra Ja sieht private Namen und Titel - das zählt wie Ansehen im Protokoll.
        const seen = groups.filter((group) => group.items.length && (PRIVATE_KINDS as readonly ServerKind[]).includes(group.type));

        if (seen.length) {
            const grant = await StaffGrantOf(this.client, session, id);

            if (grant) this.client.staffGrantService.Seen(grant, "Suche", seen.map((group) => group.type).join(", "));
        }

        return reply.send({ groups, allowed, failed, short: false });
    }
}

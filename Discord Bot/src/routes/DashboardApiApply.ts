import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import {
    ApplyLink,
    DefaultForm,
    KIND_LABELS,
    MAX_CHOICES,
    MAX_NOTE,
    NEW_ACCOUNT_DAYS,
    STATUS_LABELS,
    URGENT_DAYS,
} from "../constants/Apply";
import { ApplyError, ApplyLimits } from "../services/ApplyService";
import { DashboardLimit } from "../builder/LimitReply";
import { WantsJSON } from "../utils/admin";
import { ApplyGate, IApplyAccess } from "../utils/applygate";
import { PersonOf, SearchMembers } from "../utils/dashboard";
import { GuildResources } from "../utils/managegate";
import { CreateLogThread, LogTargetError, LogTargets } from "../utils/logtarget";

interface IBody {
    action?: unknown;
    id?: unknown;
    form?: unknown;
    settings?: unknown;
    note?: unknown;
    status?: unknown;
    page?: unknown;
    formId?: unknown;
    query?: unknown;
    channelId?: unknown;
    forumId?: unknown;
}

/**
 * Apply System im Dashboard: Formulare bauen, Bewerbungen lesen, annehmen oder
 * ablehnen. Siehe docs/Apply.md.
 */
export default class DashboardApiApply extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: ["GET", "POST"],
            path: `${DASHBOARD_PATH}/api/guild/:id/apply`,
            description: "Bewerbungen und Formulare eines Servers",
            prefixed: false,
            requiresAuth: false,
            rateLimit: { max: 60, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const writing = request.method === "POST";

        if (writing && !WantsJSON(request)) return reply.code(415).send({ error: "Nur application/json" });

        const access = await ApplyGate(this.client, request, reply);

        if (!access) return reply;

        reply.header("Cache-Control", "no-store");

        try {
            if (!writing) return reply.send(await this.Read(access, request.query as Record<string, string>));

            return reply.send(await this.Write(access, (request.body ?? {}) as IBody));
        } catch (error) {
            if (error instanceof ApplyError && error.limit) return reply.code(400).send(DashboardLimit(error.limit, access.guild.id, error.message));
            if (error instanceof ApplyError || error instanceof LogTargetError) return reply.code(400).send({ error: error.message });

            throw error;
        }
    }

    /**
     * Die Liste. J-0067: Suche (q), Status inkl. all, Formular, Zeitraum, Prüfer, Hinweise und
     * Sortierung - die Parameter stehen in IApplyListQuery. Je Zeile kommen Kurzinfos
     * (info), dazu Zähler und Kennzahlen; alles in einer festen Zahl Abfragen, nicht je Zeile.
     */
    private async Read(access: IApplyAccess, query: Record<string, string>) {
        const { guild, manage } = access;
        const service = this.client.applyService;
        const detail = this.client.applyDetailService;
        const filter = detail.ParseFilter(query);
        // W-0141: Seite, Einstellungen und Formulare gleichzeitig statt nacheinander.
        const [list, settings, forms, counts, stats] = await Promise.all([
            this.client.applySubmissions.Page(guild.id, filter),
            service.Settings(guild.id),
            service.Forms(guild.id),
            this.client.applySubmissions.Counts(guild.id, filter),
            this.client.applySubmissions.Stats(guild.id),
        ]);
        const infos = await detail.Infos(guild.id, list.rows);

        return {
            manage,
            settings,
            // W-0083: Für den Transcript-Kanal auch Forum-Beiträge, wie bei den Log-Kanälen.
            targets: await LogTargets(guild, [settings.transcriptChannelId]),
            forms,
            // W-0073: Behält die Person die Rolle über eine andere Annahme, sagt der Hinweis vor dem Entfernen das.
            submissions: await Promise.all(list.rows.map(async (row) => ({ ...row, keepsRole: row.status === "accepted" && (await service.RoleKept(guild.id, row)), info: infos.get(row.id) }))),
            total: list.total,
            page: filter.page,
            pageSize: filter.limit,
            open: stats.open,
            counts,
            stats,
            filter: { q: filter.q, status: filter.status, form: filter.formId ?? null, from: filter.from ?? null, to: filter.to ?? null, reviewer: filter.reviewer ?? null, hints: filter.hints, sort: filter.sort },
            urgentDays: URGENT_DAYS,
            newAccountDays: NEW_ACCOUNT_DAYS,
            link: ApplyLink(this.client.server.BaseURL, guild.id),
            defaults: { form: DefaultForm() },
            kinds: KIND_LABELS,
            statuses: STATUS_LABELS,
            limits: { ...ApplyLimits(guild.id), choices: MAX_CHOICES, note: MAX_NOTE },
            guild: { name: guild.name, ...GuildResources(guild) },
        };
    }

    private async Write(access: IApplyAccess, body: IBody): Promise<unknown> {
        const { guild, member, manage } = access;
        const service = this.client.applyService;
        const id = Number(body.id ?? 0);
        const onlyManage = (): void => {
            if (!manage) throw new ApplyError("Formulare und Einstellungen ändert nur, wer den Server verwaltet.");
        };

        switch (body.action) {
            case "settings":
                onlyManage();

                return { ok: true, ...(await service.SaveSettings(guild, body.settings)) };

            // W-0083: Neuer Forum-Beitrag als Transcript-Kanal.
            case "logthread":
                onlyManage();

            {
                const thread = await CreateLogThread(guild, body.forumId, "Bewerbungen", "📋 Hier landen die Transcripts der Bewerbungen.");

                service.NotifySettings(guild.id);

                return { ok: true, thread };
            }

            // Gesendet wird sofort, nicht erst mit Speichern - wie beim Ticket-Panel.
            case "panel":
                onlyManage();

                return { ok: true, ...(await service.SendPanel(guild, typeof body.channelId === "string" ? body.channelId : "")) };

            case "create":
                onlyManage();

                return { ok: true, form: await service.CreateForm(guild, member, body.form) };

            case "save":
                onlyManage();

                return { ok: true, form: await service.SaveForm(guild, id, body.form, member) };

            case "delete":
                onlyManage();
                await service.RemoveForm(guild, id);

                return { ok: true };

            case "members": {
                onlyManage();

                const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";

                return { members: (await SearchMembers(guild, query)).map(PersonOf) };
            }

            case "decide": {
                const status = body.status === "accepted" ? "accepted" : "declined";

                return { ok: true, submission: await service.Decide(guild, member, id, status, body.note) };
            }

            // Plan 30: wie Entscheiden für jeden Prüfer, nicht nur fürs Verwalten.
            case "remove":
                return { ok: true, ...(await service.Remove(guild, member, id)) };

            default:
                throw new ApplyError("Unbekannte Aktion.");
        }
    }
}

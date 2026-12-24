import path from "path";
import { ChannelType, ForumChannel, Guild, PermissionFlagsBits } from "discord.js";
import { FastifyReply, FastifyRequest } from "fastify";
import BotClient from "../client/BotClient";
import Route from "../structures/Route";
import { DASHBOARD_PATH } from "../constants/Dashboard";
import { KIND_LABELS as BODY_KINDS } from "../constants/Messages";
import {
    DEFAULT_HUB_LINE,
    DefaultBoardBody,
    DefaultTeamBody,
    FORMULA_HINTS,
    FORMULA_KEYS,
    FORMULA_PRESETS,
    LAYOUT_LABELS,
    HUB_BUTTON_LABELS,
    MAX_DESCRIPTION,
    MAX_FORMULA,
    MAX_LINK_LABEL,
    MAX_LINKS,
    MAX_MENU_TEAMS,
    MAX_NAME,
    MAX_TAG,
    MMR_LABELS,
    PLAIN_FORMATS,
    PLAYLISTS,
    RANK_STYLES,
    ROLE_LABELS,
    ROLE_ORDER,
    TEAMS_MODULE,
} from "../constants/Teams";
import { ModuleValue } from "../utils/moduleFlags";
import { ApplyCategoryDraft, ParseCategoryDraft, TeamError, ViewFacts } from "../services/TeamService";
import { Formats, HubMessages, RoleValues } from "../builder/TeamView";
import { OrderTeams } from "../constants/TeamOrder";
import { AllowedTimeouts, MOVE_DELIVERIES, MOVE_FOOTER_MAX, MOVE_KINDS, MOVE_MODES, MOVE_TEXT_MAX, MOVE_TIMEOUTS, MoveMinutes } from "../constants/TeamMove";
import { IsWaitVoice, MissingMoveRights } from "../services/teams/TeamMove";
import {
    TRYOUT_STAFF_ROLES_MAX,
    TRYOUT_ARCHIVE_MINUTES,
    TRYOUT_ENDINGS,
    TRYOUT_FOOTER_MAX,
    TRYOUT_IMAGE_SUBTITLE_MAX,
    TRYOUT_IMAGE_TITLE_MAX,
    TRYOUT_KINDS,
    TRYOUT_RESULTS,
    TRYOUT_MAX_PINGS,
    TRYOUT_PLACEHOLDERS,
    TRYOUT_TEAM_PINGS,
    TRYOUT_TEXT_MAX,
    TRYOUT_TITLE_MAX,
    TRYOUT_BLOCKS_MAX,
    TRYOUT_DOC_TEXT_MAX,
    TRYOUT_NAME_KINDS,
    TRYOUT_NAME_LABELS,
    TRYOUT_NAME_PLACEHOLDERS,
    TRYOUT_NAME_TEMPLATE_MAX,
    TRYOUT_REASON_MAX,
    CleanTryoutReason,
    ReadTryoutResult,
    UnknownNamePlaceholders,
} from "../constants/Tryout";
import { MissingTryoutRights } from "../services/teams/Tryout";
import { ITeam, ITeamGroup, ITeamMoveSettings, ITeamSettings } from "../interfaces/services/teams/ITeams";
import { APPLY_MODULE } from "../constants/Apply";
import { RenderTeamCard } from "../builder/TeamCard";
import { DefaultTeamInfo, INFO_TEMPLATES, InfoTemplateOf } from "../constants/TeamInfo";
import { GALLERY_ROOT } from "../constants/Gallery";
import { ROLE_ICON_FILES, ROLE_ICON_ROOT } from "../services/RankIconService";
import { TIERS } from "../constants/Prime";
import { WantsJSON } from "../utils/admin";
import { PersonOf, SearchMembers } from "../utils/dashboard";
import logger from "../utils/logger";
import { GuildResources, IManageAccess, ManageGate } from "../utils/managegate";

interface IBody {
    action?: unknown;
    /** tryout.end (J-0055): Ergebnis (accepted, rejected, cancelled) und Grund, beide optional. */
    result?: unknown;
    reason?: unknown;
    /** categories.save: false, wenn im selben Speichern noch ein Team folgt (W-0026). */
    publish?: unknown;
    id?: unknown;
    userId?: unknown;
    team?: unknown;
    group?: unknown;
    settings?: unknown;
    query?: unknown;
    formula?: unknown;
    setup?: unknown;
    cleanup?: unknown;
    categories?: unknown;
    /** info.channel: der Textkanal, null löst die Verknüpfung. */
    channelId?: unknown;
}

/** Was die Vorschau des Hubs zeigt: Texte, Menüs (Platzhalter), Knöpfe, Bilder - in der Reihenfolge der Nachricht. */
export type HubPart =
    | { type: "text"; text: string }
    | { type: "menu"; label: string; options: { label: string; description?: string }[] }
    | { type: "button"; label: string; link: boolean }
    | { type: "image" };

/** Was die Vorschau im Dashboard zeigt, aus der fertigen Nachricht gelesen - das Menü samt Einträgen zum Aufklappen. */
export function HubParts(node: unknown): HubPart[] {
    if (Array.isArray(node)) return node.flatMap(HubParts);
    if (typeof node !== "object" || node === null) return [];

    const record = node as Record<string, unknown>;

    if (record.type === 10 && typeof record.content === "string") return [{ type: "text", text: record.content }];
    if (record.type === 3) {
        const options = (Array.isArray(record.options) ? record.options : []).map((option: { label?: unknown; description?: unknown }) => ({
            label: String(option.label ?? ""),
            ...(typeof option.description === "string" ? { description: option.description } : {}),
        }));

        return [{ type: "menu", label: String(record.placeholder ?? "Team ansehen"), options }];
    }
    // Stil 5: ein Link-Knopf (Webseite oder Kanal) - in Discord grau mit Pfeil.
    if (record.type === 2) return [{ type: "button", label: String(record.label ?? ""), link: record.style === 5 }];
    if (record.type === 12) return [{ type: "image" }];

    return HubParts(record.components ?? []);
}

/**
 * Für die Karte „Team Move“: die wählbaren Warte-Voices, die Voices der Teams und
 * je Voice die Rechte, die dem Bot fehlen. Alle Voices, damit der Hinweis schon
 * beim Auswählen stimmt, nicht erst nach dem Speichern.
 */
export function MoveVoices(guild: Guild, teams: Pick<ITeam, "channels">[]) {
    const me = guild.members.me;
    const voices = [...guild.channels.cache.values()]
        .flatMap((channel) => (channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice ? [channel] : []))
        .sort((a, b) => a.rawPosition - b.rawPosition);
    const missing: Record<string, string[]> = {};
    // Voices, in die er wegen eines fehlenden Rechts nicht verschieben kann - nicht nur nicht schreiben.
    const blocked: string[] = [];

    for (const channel of voices) {
        const lacking = MissingMoveRights(me, channel);

        if (lacking.length) missing[channel.id] = lacking.map((right) => right.name);
        if (lacking.some((right) => !right.chat)) blocked.push(channel.id);
    }

    return {
        channels: voices.filter(IsWaitVoice).map((channel) => ({ id: channel.id, name: channel.name })),
        teamIds: voices
            .filter((channel) =>
                teams.some(({ channels }) => (channels.kind === "category" ? channels.categoryId !== null && channel.parentId === channels.categoryId : channels.voiceIds.includes(channel.id)))
            )
            .map((channel) => channel.id),
        missing,
        blocked,
    };
}

/** Bild und Texte von Team Move: fehlt etwas, bleibt es beim alten; was da ist, muss passen. */
function CheckMoveTexts(input: Record<string, unknown>): void {
    const { image, messages } = input;

    if (image !== undefined && typeof image !== "boolean") throw new TeamError("Das Bild bei Team Move ist entweder an oder aus.");
    if (messages === undefined) return;
    if (messages === null || typeof messages !== "object" || Array.isArray(messages)) throw new TeamError("Die Nachrichten von Team Move sind unvollständig.");

    for (const kind of MOVE_KINDS) {
        const entry = (messages as Record<string, unknown>)[kind];

        if (entry === undefined) continue;
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new TeamError("Die Nachrichten von Team Move sind unvollständig.");

        const { text, footer } = entry as Record<string, unknown>;

        if (text !== undefined && (typeof text !== "string" || text.length > MOVE_TEXT_MAX)) throw new TeamError(`Der Text einer Nachricht darf höchstens ${MOVE_TEXT_MAX} Zeichen lang sein.`);
        if (footer !== undefined && (typeof footer !== "string" || footer.length > MOVE_FOOTER_MAX)) throw new TeamError(`Die Fußzeile einer Nachricht darf höchstens ${MOVE_FOOTER_MAX} Zeichen lang sein.`);
    }
}

/**
 * Prüft `settings.move`, bevor es gespeichert wird. Ohne `move` gibt es nichts zu
 * prüfen. Ein schon gespeicherter Warte-Voice darf inzwischen gelöscht sein:
 * Sonst ließen sich die anderen Karten nicht mehr speichern, sie schicken ihn mit.
 * Dasselbe gilt für eine gespeicherte Ablaufzeit über der inzwischen gesenkten
 * Grenze (maxTimeout).
 */
export function CheckMove(guild: Guild, input: unknown, saved: Pick<ITeamMoveSettings, "waitChannelId" | "timeoutSeconds"> | undefined, maxTimeout: number): void {
    if (input === undefined) return;
    if (typeof input !== "object" || input === null) throw new TeamError("Die Einstellungen für Team Move sind unvollständig.");

    const { enabled, waitChannelId, mode, timeoutSeconds, delivery } = input as Record<string, unknown>;

    if (typeof enabled !== "boolean") throw new TeamError("Team Move ist entweder an oder aus.");
    if (!MOVE_MODES.includes(mode as ITeamMoveSettings["mode"])) throw new TeamError("Wähle „Automatisch“ oder „Mit Annahme“.");
    // Ohne delivery (ältere Dashboard-Seite) bleibt der alte Wert.
    if (delivery !== undefined && !MOVE_DELIVERIES.includes(delivery as ITeamMoveSettings["delivery"])) throw new TeamError("Wähle, ob die Teamauswahl im Warte-Voice oder per DM kommt.");
    CheckMoveTexts(input as Record<string, unknown>);

    if (!MOVE_TIMEOUTS.includes(timeoutSeconds as number)) throw new TeamError("Eine Anfrage kann nach 1, 2, 5 oder 10 Minuten verfallen.");

    const longest = Math.max(...AllowedTimeouts(maxTimeout));

    if ((timeoutSeconds as number) > longest && timeoutSeconds !== saved?.timeoutSeconds) {
        throw new TeamError(`Auf diesem Server kann eine Anfrage höchstens ${MoveMinutes(longest)} offen bleiben.`);
    }

    if (waitChannelId === null || (typeof waitChannelId === "string" && waitChannelId === saved?.waitChannelId)) return;

    if (typeof waitChannelId !== "string" || !IsWaitVoice(guild.channels.cache.get(waitChannelId))) {
        throw new TeamError("Der Warte-Voice muss ein Sprachkanal dieses Servers sein.");
    }
}

/**
 * Prüft `settings.tryout`, bevor es gespeichert wird (J-0044). Ohne `tryout` gibt es nichts
 * zu prüfen; was fehlt, bleibt beim alten Wert, was da ist, muss passen.
 */
export function CheckTryout(input: unknown, guildId?: string): void {
    if (input === undefined) return;
    if (typeof input !== "object" || input === null || Array.isArray(input)) throw new TeamError("Die Einstellungen für Tryouts sind unvollständig.");

    const { enabled, pings, staffRoles, archiveMinutes, onEnd, messages, names: nameTemplates } = input as Record<string, unknown>;

    if (enabled !== undefined && typeof enabled !== "boolean") throw new TeamError("Tryouts sind entweder an oder aus.");
    // J-0053: Wer Tryouts verwaltet, steht fest (Führung des Teams + Server-Team). Das alte `access` kommt womöglich noch von einem älteren Browser und wird ignoriert.
    if (staffRoles !== undefined) {
        if (!Array.isArray(staffRoles) || staffRoles.length > TRYOUT_STAFF_ROLES_MAX || staffRoles.some((id) => typeof id !== "string" || !/^\d{15,25}$/.test(id))) throw new TeamError(`Das Server-Team besteht aus höchstens ${TRYOUT_STAFF_ROLES_MAX} Rollen dieses Servers.`);
        if (guildId !== undefined && staffRoles.includes(guildId)) throw new TeamError("@everyone kann nicht zum Server-Team gehören. Wähle eigene Rollen.");
    }
    if (archiveMinutes !== undefined && !TRYOUT_ARCHIVE_MINUTES.includes(archiveMinutes as number)) throw new TeamError("Ein Thread archiviert sich nach 1, 3 oder 7 Tagen.");
    if (onEnd !== undefined && !TRYOUT_ENDINGS.includes(onEnd as never)) throw new TeamError("Wähle, was beim Beenden mit dem Thread passiert.");

    if (nameTemplates !== undefined) {
        if (nameTemplates === null || typeof nameTemplates !== "object" || Array.isArray(nameTemplates)) throw new TeamError("Die Namensvorlagen der Tryouts sind unvollständig.");

        for (const kind of TRYOUT_NAME_KINDS) {
            const value = (nameTemplates as Record<string, unknown>)[kind];

            if (value === undefined) continue;
            if (typeof value !== "string") throw new TeamError(`Die Vorlage „${TRYOUT_NAME_LABELS[kind]}“ muss ein Text sein.`);
            if (value.length > TRYOUT_NAME_TEMPLATE_MAX) throw new TeamError(`Die Vorlage „${TRYOUT_NAME_LABELS[kind]}“ darf höchstens ${TRYOUT_NAME_TEMPLATE_MAX} Zeichen lang sein.`);

            const unknown = UnknownNamePlaceholders(value, kind);

            if (unknown.length) throw new TeamError(`Die Vorlage „${TRYOUT_NAME_LABELS[kind]}“ kennt ${unknown.map((key) => `{${key}}`).join(", ")} nicht.`);
        }
    }

    if (pings !== undefined) {
        if (pings === null || typeof pings !== "object" || Array.isArray(pings)) throw new TeamError("Die Pings der Tryouts sind unvollständig.");

        const { person, team, extraRole } = pings as Record<string, unknown>;

        if (person !== undefined && typeof person !== "boolean") throw new TeamError("Die Person wird entweder gepingt oder nicht.");
        if (team !== undefined && !TRYOUT_TEAM_PINGS.includes(team as never)) throw new TeamError("Wähle, wen vom Team ein Tryout pingt: niemanden, die Team-Rolle, Führung mit Stamm oder nur die Führung.");
        if (extraRole !== undefined && extraRole !== null && (typeof extraRole !== "string" || !/^\d{15,25}$/.test(extraRole))) throw new TeamError("Die zusätzliche Rolle muss eine Rolle dieses Servers sein.");
        if (guildId !== undefined && extraRole === guildId) throw new TeamError("@everyone kann keine Ping-Rolle sein. Wähle eine eigene Rolle.");
    }

    if (messages === undefined) return;
    if (messages === null || typeof messages !== "object" || Array.isArray(messages)) throw new TeamError("Die Nachrichten der Tryouts sind unvollständig.");

    // Banner-Texte, die es im neuen Format gibt; Texte im alten Format (text, steps, footer, title) gelten weiter, solange sie noch ankommen (Übernahme).
    const limits: Record<string, number> = {
        title: TRYOUT_TITLE_MAX,
        imageTitle: TRYOUT_IMAGE_TITLE_MAX,
        imageSubtitle: TRYOUT_IMAGE_SUBTITLE_MAX,
        text: TRYOUT_TEXT_MAX,
        steps: TRYOUT_TEXT_MAX,
        footer: TRYOUT_FOOTER_MAX,
    };
    const names: Record<string, string> = { title: "Der Titel", imageTitle: "Der Bildtitel", imageSubtitle: "Der Bild-Untertitel", text: "Der Text", steps: "Der Ablauf", footer: "Die Fußzeile" };
    const BLOCK_TYPES = ["text", "image", "separator", "section"];

    /** Ein Studio-Dokument: Bausteine, Farbe und Gesamtlänge. */
    const CheckDoc = (input: unknown): void => {
        if (input === null || typeof input !== "object" || Array.isArray(input) || !Array.isArray((input as { blocks?: unknown }).blocks)) throw new TeamError("Die Bausteine einer Nachricht sind unvollständig.");

        const { blocks, accent } = input as { blocks: unknown[]; accent?: unknown };
        let length = 0;

        if (blocks.length > TRYOUT_BLOCKS_MAX) throw new TeamError(`Eine Nachricht darf höchstens ${TRYOUT_BLOCKS_MAX} Bausteine haben.`);
        if (accent !== undefined && (typeof accent !== "string" || !/^#[0-9a-fA-F]{6}$/.test(accent))) throw new TeamError("Die Farbe einer Nachricht muss wie #ff1e2d aussehen.");

        for (const block of blocks) {
            if (block === null || typeof block !== "object" || Array.isArray(block) || !BLOCK_TYPES.includes((block as { type?: string }).type as string)) throw new TeamError("Ein Baustein einer Nachricht ist unbekannt.");

            const { body } = block as { body?: unknown };

            if (body !== undefined && typeof body !== "string") throw new TeamError("Der Text eines Bausteins muss Text sein.");
            if (typeof body === "string") length += body.length;
        }

        if (length > TRYOUT_DOC_TEXT_MAX) throw new TeamError(`Eine Nachricht darf insgesamt höchstens ${TRYOUT_DOC_TEXT_MAX} Zeichen Text haben.`);
    };

    for (const kind of TRYOUT_KINDS) {
        const entry = (messages as Record<string, unknown>)[kind];

        if (entry === undefined) continue;
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new TeamError("Die Nachrichten der Tryouts sind unvollständig.");

        const fields = entry as Record<string, unknown>;
        const doc = fields.doc;

        for (const [key, max] of Object.entries(limits)) {
            const value = fields[key];

            // Im neuen Format steht der Text in den Bausteinen; die alten Grenzen gelten nur für die Felder des alten Formats.
            if (doc !== undefined && ["title", "text", "steps", "footer"].includes(key)) continue;
            if (value !== undefined && (typeof value !== "string" || value.length > max)) throw new TeamError(`${names[key]} einer Nachricht darf höchstens ${max} Zeichen lang sein.`);
        }

        if (fields.accent !== undefined && (typeof fields.accent !== "string" || !/^#[0-9a-fA-F]{6}$/.test(fields.accent))) throw new TeamError("Die Farbe einer Nachricht muss wie #ff1e2d aussehen.");

        for (const key of ["showCount", "showAvatar", "showReason"]) {
            if (fields[key] !== undefined && typeof fields[key] !== "boolean") throw new TeamError("Zähler, Avatar und Grund sind entweder an oder aus.");
        }

        if (doc !== undefined) CheckDoc(doc);

        // Der Abschluss: ein Dokument je Ergebnis (null nimmt den eigenen Text weg).
        if (kind === "closing" && fields.results !== undefined) {
            if (fields.results === null || typeof fields.results !== "object" || Array.isArray(fields.results)) throw new TeamError("Die Texte je Ergebnis sind unvollständig.");

            for (const result of TRYOUT_RESULTS) {
                const own = (fields.results as Record<string, unknown>)[result];

                if (own !== undefined && own !== null) CheckDoc(own);
            }
        }
    }
}

/**
 * RL Team-Übersicht im Dashboard: Gruppen und Teams pflegen, die Rechnung
 * einstellen und die Übersicht in den Kanal schicken. Siehe docs/Teams.md.
 */
/** J-0073: Die Konto-ID aus Prime gehört dem Bot und geht nie ans Dashboard. Gespeichert wird sie weiter aus dem alten Stand (TeamService.CleanPlayers). */
export function PublicTeam<T extends { players: object[] }>(team: T): T {
    return { ...team, players: team.players.map(({ epicId: _epicId, ...player }: { epicId?: string }) => player) } as T;
}

export default class DashboardApiTeams extends Route {
    constructor(client: BotClient) {
        super(client, {
            method: ["GET", "POST"],
            path: `${DASHBOARD_PATH}/api/guild/:id/teams`,
            description: "Teams, Gruppen und die Übersicht eines Servers",
            prefixed: false,
            requiresAuth: false,
            // 120: Die Vorschau der gezeichneten Karte fragt bei jeder Änderung nach (Plan 26).
            rateLimit: { max: 120, timeWindow: "1 minute" },
        });
    }

    async Handle(request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
        const writing = request.method === "POST";

        if (writing && !WantsJSON(request)) return reply.code(415).send({ error: "Nur application/json" });

        const access = await ManageGate(this.client, request, reply, TEAMS_MODULE);

        if (!access) return reply;

        reply.header("Cache-Control", "no-store");

        try {
            if (!writing) return reply.send(await this.Read(access));

            return reply.send(await this.Write(access, (request.body ?? {}) as IBody));
        } catch (error) {
            if (error instanceof TeamError) return reply.code(400).send({ error: error.message });

            throw error;
        }
    }

    private async PeakStates(guildId: string): Promise<Record<string, "done" | "closed" | "sent">> {
        const asks = await this.client.teamPeakAsks.OfGuild(guildId).catch(() => []);

        const states: Record<string, "done" | "closed" | "sent"> = {};

        for (const ask of asks) {
            if (ask.doneAt !== null) states[ask.userId] = "done";
            else if (ask.dmFailed) states[ask.userId] = "closed";
            else if (ask.dmAt !== null) states[ask.userId] = "sent";
        }

        return states;
    }

    private async Read(access: IManageAccess) {
        const { guild } = access;
        const { views, groups, settings } = await this.client.teamService.Views(guild);
        const me = guild.members.me;
        // Ränge und Aufgaben hier ausgeschrieben, die Aufgaben auch in {…role.icon} - wie sie in der
        // Vorschau stehen, setzt die Seite nach den Einstellungen und Abzeichen, auch ungespeichert
        // (rankIcons, roleIcons, settings.badges). Nur .rank.icon kommt gleich als Icon.
        const preview = { ...Formats(this.client, { rankStyle: "text", roleStyle: "text", badges: {} }), roleIcon: PLAIN_FORMATS.roleIcon };
        const icons = this.client.rankIconService;

        return {
            settings,
            groups,
            teams: views.map((view) => ({
                ...PublicTeam(view.team),
                mmr: view.mmr,
                fetchedAt: view.fetchedAt,
                // Der gerechnete Wert je Spieler - die Seite rechnet nichts selbst.
                values: Object.fromEntries(view.players.map((entry) => [entry.player.id, entry.value])),
                snapshots: Object.fromEntries(view.players.map((entry) => [entry.player.id, entry.player.snapshot ?? null])),
            })),
            prime: this.client.primeService.IsConfigured,
            // Die Icons des Bots, Ränge und Aufgaben - damit die Vorschau sie zeigt.
            icons: icons.List,
            // Die Platzhalter je Aufgabe ({team.captain.rank} …) am ersten Team - als Beispiel für die Vorschau der Team-Karte.
            roleSamples: views[0] ? RoleValues(views[0], settings, true, preview) : {},
            // Je Rang sein Icon, etwa "Grand Champion I" → "<:rl_gc1:…>". Fehlt eins, bleibt dort der Text.
            rankIcons: Object.fromEntries(TIERS.flatMap((name, tier) => {
                const icon = icons.Of(tier);

                return icon ? [[name, icon]] : [];
            })),
            // Je Aufgabe ihr Abzeichen, etwa "Captain" → "<:rl_role_captain:…>" - ebenso.
            roleIcons: Object.fromEntries(ROLE_ORDER.flatMap((role) => {
                const icon = icons.OfRole(role);

                return icon ? [[ROLE_LABELS[role], icon]] : [];
            })),
            // Die Abzeichen je Aufgabe aus der Galerie (Vorlagen › rocketleague › teamicons) - fürs Dashboard.
            roleImages: Object.fromEntries(
                ROLE_ORDER.map((role) => {
                    const segments = [...path.relative(GALLERY_ROOT, ROLE_ICON_ROOT).split(path.sep), `${ROLE_ICON_FILES[role]}.png`];

                    return [role, `${this.client.server.BaseURL}/images/${segments.map(encodeURIComponent).join("/")}`];
                })
            ),
            rankStyles: RANK_STYLES,
            moveVoices: MoveVoices(guild, views.map((view) => view.team)),
            // J-0044: was die Karte „Tryouts“ braucht - Grenzen, Platzhalter, was dem Bot fehlt. Die laufenden Tryouts: Aktion "tryouts.list".
            tryout: { limits: { imageTitle: TRYOUT_IMAGE_TITLE_MAX, imageSubtitle: TRYOUT_IMAGE_SUBTITLE_MAX, blocks: TRYOUT_BLOCKS_MAX, docText: TRYOUT_DOC_TEXT_MAX, pings: TRYOUT_MAX_PINGS }, placeholders: TRYOUT_PLACEHOLDERS, namePlaceholders: TRYOUT_NAME_PLACEHOLDERS, channels: await this.client.tryoutService.ChannelStates(guild), missing: MissingTryoutRights(me) },
            // Was dem Vergeben der Rollen im Weg steht, und was der Bot ueberhaupt anlegen darf.
            problems: this.client.teamService.RoleProblems(guild, views.map((view) => view.team), settings),
            bot: { roles: Boolean(me?.permissions.has(PermissionFlagsBits.ManageRoles)), channels: Boolean(me?.permissions.has(PermissionFlagsBits.ManageChannels)) },
            memberIntent: this.client.config.GUILD_MEMBER_INTENT,
            // J-0073: je Person, was mit der Peak-DM ist: "done" (Peaks eingetragen), "closed" (DMs zu), "sent" (DM raus, Antwort offen).
            peakAsks: await this.PeakStates(guild.id),
            defaults: { board: DefaultBoardBody(), team: DefaultTeamBody(), hubLine: DEFAULT_HUB_LINE },
            layouts: LAYOUT_LABELS,
            hubButtonLabels: HUB_BUTTON_LABELS,
            // Für „„Bei uns bewerben“ zeigen“: ohne Apply System erscheint der Knopf nicht.
            apply: (await this.client.settings.Of(guild.id)).modules.includes(APPLY_MODULE),
            // J-0063: Team-Info. settings.info steht oben in settings; hier Vorgaben, Vorlagen und je Team der Info-Kanal (Ist und Soll).
            info: await this.InfoState(guild, views.map((view) => view.team), settings),
            modes: MMR_LABELS,
            roles: ROLE_LABELS,
            playlists: PLAYLISTS,
            formula: { keys: FORMULA_KEYS, hints: FORMULA_HINTS, presets: FORMULA_PRESETS },
            bodyKinds: BODY_KINDS,
            limits: {
                groups: ModuleValue("teams", "maxGroups", guild.id),
                teams: ModuleValue("teams", "maxTeams", guild.id),
                players: ModuleValue("teams", "maxPlayers", guild.id),
                moveTimeoutSeconds: ModuleValue("teams", "maxMoveTimeoutSeconds", guild.id),
                absenceDays: ModuleValue("teams", "maxAbsenceDays", guild.id), name: MAX_NAME, tag: MAX_TAG, description: MAX_DESCRIPTION, formula: MAX_FORMULA, menu: MAX_MENU_TEAMS, links: MAX_LINKS, linkLabel: MAX_LINK_LABEL },
            guild: {
                name: guild.name,
                icon: guild.iconURL({ size: 128 }),
                ...GuildResources(guild),
                // Der Knopf im Hub darf auch in ein Forum führen (W-0026), Sprachkanäle stehen schon in voice.
                forums: [...guild.channels.cache.values()]
                    .filter((channel): channel is ForumChannel => channel.type === ChannelType.GuildForum)
                    .sort((a, b) => a.rawPosition - b.rawPosition)
                    .map((channel) => ({ id: channel.id, name: channel.name })),
            },
        };
    }

    private async Write(access: IManageAccess, body: IBody): Promise<unknown> {
        const { guild, member, actor } = access;
        const service = this.client.teamService;
        const id = Number(body.id ?? 0);

        switch (body.action) {
            case "settings": {
                const move = (body.settings as { move?: unknown } | null | undefined)?.move;

                if (move !== undefined) {
                    const saved = await service.Settings(guild.id);

                    CheckMove(guild, move, saved.move, ModuleValue("teams", "maxMoveTimeoutSeconds", guild.id));
                }

                const tryout = (body.settings as { tryout?: unknown } | null | undefined)?.tryout;

                CheckTryout(tryout, guild.id);

                const before = tryout === undefined ? null : (await service.Settings(guild.id)).tryout.names;
                const saved = await service.SaveSettings(guild, body.settings, member);

                // J-0049: Andere Namensvorlage - bestehende Tryout-Kanäle und offene Threads umbenennen. Fehler stören das Speichern nicht, sie kommen als Hinweis zurück.
                const renames = before ? await this.client.tryoutService.RenameAll(guild, before, saved.tryout.names).catch((error) => ({ renamed: 0, problems: [`Das Umbenennen hat nicht geklappt: ${String(error)}`] })) : null;

                // J-0044: Frisch eingeschaltet - Teams ohne Tryout-Kanal bekommen einen, ohne auf den nächsten Lauf zu warten.
                if (tryout !== undefined && saved.tryout.enabled) void this.client.tryoutService.EnsureGuild(guild, true).catch(() => undefined);

                // Die Kanal-Nachricht ändert sich nicht von selbst: erst bei Start/Ende eines Tryouts oder mit der Aktion "tryout.channel.update".
                return { ok: true, settings: saved, ...(renames && (renames.renamed || renames.problems.length) ? { renamed: renames.renamed, problems: renames.problems } : {}) };
            }

            // J-0044: die laufenden Tryouts des Servers, das älteste zuerst.
            case "tryouts.list":
                return { ok: true, tryouts: await this.client.tryoutService.Active(guild) };

            // J-0044: ein Tryout beenden (id = Tryout-ID aus der Liste). problems: was in Discord nicht klappte, das Tryout ist trotzdem zu.
            case "tryout.end": {
                // J-0055: Ergebnis und Grund sind optional (das Dashboard fragt sie noch nicht); ein unbekanntes Ergebnis oder ein zu langer Grund wird abgewiesen, nicht still geändert.
                const asked = body.result === undefined || body.result === null || body.result === "" ? null : ReadTryoutResult(body.result);

                if (body.result !== undefined && body.result !== null && body.result !== "" && !asked) throw new TeamError("Das Ergebnis kenne ich nicht.");
                if (CleanTryoutReason(body.reason).tooLong) throw new TeamError(`Der Grund ist zu lang: höchstens ${TRYOUT_REASON_MAX} Zeichen.`);

                const result = await this.client.tryoutService.End(guild, id, { result: asked ?? undefined, reason: CleanTryoutReason(body.reason).reason, endedBy: actor.id });

                logger.user(`🎯 Tryout ${id} auf ${guild.id} beendet (von ${actor.id})`);

                return { ok: true, tryout: result.tryout, problems: result.problems };
            }

            // J-0044: die Kanal-Nachricht neu schreiben - id (Team-ID) gesetzt: nur dieses Team, sonst alle. updated: wie viele Kanäle aktuell sind.
            case "tryout.channel.update": {
                if (body.id !== undefined && body.id !== null && !(await service.Teams(guild.id)).some((team) => team.id === id)) throw new TeamError("Dieses Team gibt es nicht.");

                const updated = await this.client.tryoutService.RefreshInfos(guild, body.id === undefined || body.id === null ? undefined : id);

                logger.user(`🎯 Tryout-Kanal-Nachricht auf ${guild.id} aktualisiert (${updated}, von ${actor.id})`);

                return { ok: true, updated };
            }

            // J-0049: Karte „Kanäle“ - Name nach Vorlage (nur bei Abweichung, der Nutzer sieht Ist → Soll), Thema, Info-Nachricht, Thread-Namen; fehlt der Kanal, wird er angelegt, einen zweiten gibt es nie. id (Team-ID): nur dieses Team. Das Ergebnis je Team steht in teams.
            case "tryout.channels.sync": {
                if (body.id !== undefined && body.id !== null && !(await service.Teams(guild.id)).some((team) => team.id === id)) throw new TeamError("Dieses Team gibt es nicht.");

                const result = await this.client.tryoutService.UpdateChannels(guild, body.id === undefined || body.id === null ? undefined : id);

                logger.user(`🎯 Tryout-Kanäle auf ${guild.id} aktualisiert (${result.updated} Nachrichten, ${result.created} neu, ${result.renamed} umbenannt, von ${actor.id})`);

                return { ok: true, ...result, channels: await this.client.tryoutService.ChannelStates(guild) };
            }

            // J-0044: die Thread-Nachricht als Test per DM an den Nutzer, der das Dashboard bedient - mit Beispielwerten, ohne echte Pings.
            case "tryout.thread.test":
                await this.client.tryoutService.SendTest(guild, member);

                return { ok: true };

            case "hub.preview": {
                // Der Hub mit dem ungespeicherten Entwurf - Einstellungen und Kategorien -, gerechnet und gepackt wie beim Senden.
                const settings = service.CleanSettings(guild, body.settings, await service.Settings(guild.id));
                const { groups, teams } = await this.Drafted(access, body);
                const views = OrderTeams(teams.map((team) => service.Look(team, groups, settings)), ViewFacts, settings.order);

                const apply = (await this.client.settings.Of(guild.id)).modules.includes(APPLY_MODULE);
                const messages = await HubMessages(this.client, settings, views, groups, guild, apply);

                // Für die Vorschau reicht, was zu lesen ist: Texte, Menüs, Knopf, Bilder als Platz.
                return {
                    ok: true,
                    // parts: die ganze Nachricht. rest: ohne den Kopf - den zeichnet die Live-Vorschau im Reiter Nachrichten selbst.
                    messages: messages.map((message) => {
                        const json = message.view.components.map((entry) => entry.toJSON() as { components?: unknown[] });

                        return {
                            chars: message.chars,
                            components: message.components,
                            parts: HubParts(json),
                            rest: HubParts(json.map((container) => ({ ...container, components: (container.components ?? []).slice(message.head) }))),
                        };
                    }),
                };
            }

            case "card.preview": {
                // Die gezeichnete Karte mit dem ungespeicherten Entwurf - Aussehen, Kategorien und die Angaben des
                // Teams aus dem Karten-Editor. Nichts wird gespeichert, keine Emojis angelegt.
                const settings = service.CleanSettings(guild, body.settings, await service.Settings(guild.id));
                const { groups, teams } = await this.Drafted(access, body);
                const saved = teams.find((team) => team.id === id);

                if (!saved) throw new TeamError("Dieses Team gibt es nicht mehr.");

                const drafted = body.team === undefined ? saved : await service.DraftTeam(guild, saved, body.team);
                const everyone = teams.map((team) => service.Look(team.id === id ? drafted : team, groups, settings));
                const view = everyone.find((entry) => entry.team.id === id)!;

                const image = await RenderTeamCard(await service.CardData(guild, view, everyone, settings));

                return { ok: true, image: `data:image/webp;base64,${image.toString("base64")}` };
            }

            // J-0063: Vorschau der Info-Karte mit dem ungespeicherten Entwurf (settings.info). Nichts wird gespeichert oder gesendet.
            case "info.preview": {
                const saved = await service.Settings(guild.id);
                const team = (await service.Teams(guild.id)).find((entry) => entry.id === id);

                if (!team) throw new TeamError("Dieses Team gibt es nicht mehr.");

                const draft = body.settings === undefined ? saved.info : service.CleanSettings(guild, body.settings, saved).info;
                const { image, alt, width } = await this.client.teamInfoService.Image(guild, team, draft);

                return { ok: true, image: `data:image/webp;base64,${image.toString("base64")}`, alt, width };
            }

            // J-0063: „Jetzt veröffentlichen“: die Info-Nachricht des Teams (id) sofort anlegen oder nachziehen. posted false: das Team hat keinen Info-Kanal.
            case "info.publish": {
                const posted = await this.client.teamInfoService.Publish(guild, id);

                logger.user(`📌 Team-Info von Team ${id} auf ${guild.id} veröffentlicht (von ${actor.id})`);

                return { ok: true, posted };
            }

            // J-0063: einen vorhandenen Textkanal als Info-Kanal des Teams (id) wählen; channelId null löst die Verknüpfung.
            case "info.channel": {
                const channelId = typeof body.channelId === "string" && /^\d{15,25}$/.test(body.channelId) ? body.channelId : null;

                if (body.channelId !== null && channelId === null) throw new TeamError("Das ist keine Kanal-ID.");
                if (!(await service.Teams(guild.id)).some((entry) => entry.id === id)) throw new TeamError("Dieses Team gibt es nicht mehr.");

                await this.client.teamInfoService.SetChannel(guild, id, channelId);

                return { ok: true };
            }

            // J-0065: „Kanäle angleichen“: fehlende Info-Kanäle anlegen, Namen der Bot-Kanäle nach den Vorlagen (nur bei Abweichung). id (Team-ID): nur dieses Team. Das Ergebnis je Team steht in teams, der neue Stand in channels.
            case "info.sync": {
                const only = body.id !== undefined && body.id !== null;

                if (only && !(await service.Teams(guild.id)).some((entry) => entry.id === id)) throw new TeamError("Dieses Team gibt es nicht.");

                const settings = await service.Settings(guild.id);

                if (!settings.info.enabled) throw new TeamError("Team-Info ist aus. Schalte sie ein und speichere, dann legt der Bot die Info-Kanäle an.");

                const result = await service.SyncInfoChannels(guild, only ? [id] : undefined);
                const teams = await service.Teams(guild.id);

                logger.user(`📌 Info-Kanäle auf ${guild.id} angeglichen (${result.created} neu, ${result.renamed} umbenannt, von ${actor.id})`);

                return { ok: true, ...result, channels: (await this.InfoState(guild, teams, settings)).channels };
            }

            case "categories.save":
                return { ok: true, groups: await service.SaveCategories(guild, body.categories, body.publish !== false) };

            case "group.create":
                return { ok: true, group: await service.CreateGroup(guild.id, body.group) };

            case "group.save":
                return { ok: true, group: await service.SaveGroup(guild.id, id, body.group) };

            case "group.delete":
                await service.RemoveGroup(guild.id, id);

                return { ok: true };

            case "team.create":
                return { ok: true, team: PublicTeam(await service.CreateTeam(guild, body.team, member)) };

            case "team.save":
                return { ok: true, team: PublicTeam(await service.SaveTeam(guild, id, body.team, member)) };

            case "team.delete": {
                const cleanup = typeof body.cleanup === "object" && body.cleanup !== null ? (body.cleanup as Record<string, unknown>) : {};

                await service.RemoveTeam(guild, id, { role: cleanup.role === true, channels: cleanup.channels === true });

                return { ok: true };
            }

            // Rolle und Kanaele in Discord anlegen. Ein ungespeicherter Stand
            // kommt mit - sonst hiesse die neue Rolle noch wie vor dem Umbenennen.
            case "team.setup": {
                if (body.team !== undefined) await service.SaveTeam(guild, id, body.team, member);

                const result = await service.SetupTeam(guild, id, body.setup, member);

                logger.user(`🛡️ Team ${id} auf ${guild.id} eingerichtet (von ${actor.id})`);

                return { ok: true, ...result };
            }

            // „Rechte angleichen“: nur Kanäle, die der Bot für das Team angelegt hat.
            case "team.permissions": {
                const result = await service.AlignRights(guild, id);

                logger.user(`🛡️ Team ${id} auf ${guild.id}: Rechte angeglichen (von ${actor.id})`);

                return { ok: true, ...result };
            }

            case "roles.sync":
                return { ok: true, members: await service.SyncRoles(guild) };

            case "publish": {
                const result = await service.Publish(guild);

                logger.user(`🛡️ Team-Übersicht auf ${guild.id} gesendet (${result.layout}, von ${actor.id})`);

                return { ok: true, ...result };
            }

            case "recall":
                await service.Recall(guild);

                return { ok: true };

            case "sync": {
                await service.Sync(await service.Teams(guild.id), true);

                return { ok: true };
            }

            case "members": {
                const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";

                return { members: (await SearchMembers(guild, query)).map(PersonOf) };
            }

            // Das verknuepfte Epic-Konto eines Mitglieds - damit der Kader den
            // Namen nicht von Hand braucht.
            case "epic": {
                const userId = typeof body.userId === "string" ? body.userId : "";

                if (!/^\d{17,20}$/.test(userId)) throw new TeamError("Das ist keine Mitglieds-ID.");
                if (!this.client.databaseService.Ready) return { epicName: null };

                // W-0121: Nur für Mitglieder dieses Servers - sonst dieselbe Antwort wie ohne verknüpftes Konto.
                const member = guild.members.cache.get(userId) ?? (await guild.members.fetch(userId).catch(() => null));

                if (!member) return { epicName: null };

                const account = await this.client.accounts.Linked(userId, "epic", "card", guild.id);

                return { epicName: account?.display_name ?? null };
            }

            default:
                throw new TeamError("Unbekannte Aktion.");
        }
    }

    /** J-0063: Vorgaben, Vorlagen und je Team der Info-Kanal: gibt es ihn, wie heißt er (Ist) und wie sollte er heißen (Soll nach den Vorlagen). */
    private async InfoState(guild: Guild, teams: ITeam[], settings: ITeamSettings) {
        const service = this.client.teamInfoService;

        return {
            defaults: DefaultTeamInfo(),
            templates: Object.fromEntries(INFO_TEMPLATES.map((name) => [name, InfoTemplateOf(name)])),
            channels: await Promise.all(
                teams.map(async (team) => {
                    const channel = await service.Channel(guild, team.id).catch(() => null);

                    return {
                        teamId: team.id,
                        teamName: team.name,
                        exists: channel !== null,
                        channelId: channel?.id ?? null,
                        actual: channel?.name ?? null,
                        wanted: service.ChannelName(guild, team, teams, settings.info, "info"),
                        shared: service.Shared(team, teams),
                    };
                })
            ),
        };
    }

    /** Teams und Kategorien, mit dem Kategorien-Entwurf aus dem Dashboard darübergelegt, wenn einer mitkam. */
    private async Drafted(access: IManageAccess, body: IBody): Promise<{ groups: ITeamGroup[]; teams: ITeam[] }> {
        const { views, groups } = await this.client.teamService.Views(access.guild, false);
        const teams = views.map((view) => view.team);
        const draft = ParseCategoryDraft(body.categories, ModuleValue("teams", "maxGroups", access.guild.id), groups.length, access.guild.id);

        return draft ? ApplyCategoryDraft(access.guild.id, groups, teams, draft) : { groups, teams };
    }
}

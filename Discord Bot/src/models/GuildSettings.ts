import Model from "../structures/Model";
import { OrNull, TABLES, TableName, Unpack } from "../constants/Database";
import { ModuleId, PERMANENT_MODULES } from "../constants/Modules";
import { ITicketModerators } from "../interfaces/services/tickets/ITicket";
import { ActiveModules } from "../utils/moduleFlags";
import { MATCHUPS_MODULE } from "../constants/Matchups";
import { TEAMS_MODULE } from "../constants/Teams";
import logger from "../utils/logger";

/** J-0066: Diese Module bestimmen, was die Team-Info-Nachrichten zeigen (Matchup-Zeile, Teams). */
const TEAM_INFO_MODULES: ReadonlySet<string> = new Set([MATCHUPS_MODULE, TEAMS_MODULE]);

/** Eine Zeile aus guild_settings, so wie MariaDB sie liefert. */
export interface IGuildSettingsRow {
    guild_id: string;
    modules: string[] | string;
    rank_roles: Record<string, string> | string;
    match_channel: string | null;
    queue_channel: string | null;
    moderators: ITicketModerators | string | null;
    created_at: Date;
    updated_at: Date;
}

/** Dieselben Daten, nur ausgepackt. */
export interface IGuildSettings {
    guildId: string;
    modules: string[];
    rankRoles: Record<string, string>;
    matchChannel: string | null;
    queueChannel: string | null;
    /** Moderatoren für den ganzen Server - Tickets und Moderation. */
    moderators: ITicketModerators;
}

export const DEFAULT_SETTINGS: Omit<IGuildSettings, "guildId"> = {
    modules: [],
    rankRoles: {},
    matchChannel: null,
    queueChannel: null,
    moderators: { users: [], roles: [] },
};

// Feste Module stehen in jeder Liste, egal was in der Spalte steht: so muss
// keine aufrufende Stelle wissen, dass es sie gibt.
function WithPermanent(modules: string[]): string[] {
    const all = new Set(modules);

    for (const id of PERMANENT_MODULES) all.add(id);

    return [...all].sort();
}

/**
 * Die Spalte nach dem Umschalten. Feste Module kommen nie neu hinein, und was
 * dort schon steht, bleibt: An der Spalte sieht der Level-Nachtrag (Plan 34),
 * ob das Level System vor „immer an“ eingeschaltet war.
 */
export function NextModules(raw: string[], module: string, on: boolean): string[] {
    const modules = new Set(raw);

    if (!PERMANENT_MODULES.has(module as ModuleId)) {
        if (on) modules.add(module);
        else modules.delete(module);
    }

    return [...modules].sort();
}

export default class GuildSettings extends Model<IGuildSettingsRow> {
    readonly Table: TableName = TABLES.settings;
    readonly Key = ["guild_id"] as const;

    /** Immer eine Antwort: fehlt die Zeile, kommen die Standardwerte zurück. */
    /** Plan 34: die Spalte, wie sie gespeichert ist - ohne die festen Module. Daran sieht der Nachtrag, ob Level an war. */
    async RawModules(guildId: string): Promise<string[]> {
        const row = await this.Find(guildId);

        return row ? Unpack<string[]>(row.modules, []) : [];
    }

    async Of(guildId: string): Promise<IGuildSettings> {
        const row = await this.Find(guildId);

        // W-0131: Was im Admin global aus ist, fehlt in der Liste. Gespeichert bleibt es (RawModules).
        if (!row) return { guildId, ...DEFAULT_SETTINGS, modules: ActiveModules(guildId, WithPermanent([])), moderators: { users: [], roles: [] } };

        return {
            guildId: row.guild_id,
            modules: ActiveModules(guildId, WithPermanent(Unpack<string[]>(row.modules, []))),
            rankRoles: Unpack<Record<string, string>>(row.rank_roles, {}),
            matchChannel: row.match_channel,
            queueChannel: row.queue_channel,
            moderators: { users: [], roles: [], ...Unpack<Partial<ITicketModerators>>(row.moderators, {}) },
        };
    }

    /** Legt an oder ändert - je nachdem, ob es die Zeile schon gibt. */
    async Save(settings: IGuildSettings): Promise<void> {
        await this.Upsert(
            {
                guild_id: settings.guildId,
                modules: JSON.stringify(settings.modules),
                rank_roles: JSON.stringify(settings.rankRoles),
                match_channel: OrNull(settings.matchChannel),
                queue_channel: OrNull(settings.queueChannel),
                moderators: JSON.stringify(settings.moderators),
            },
            ["modules", "rank_roles", "match_channel", "queue_channel", "moderators"]
        );
    }

    /** Nur die Moderatoren - ohne den Rest der Zeile anzufassen. */
    async SaveModerators(guildId: string, moderators: ITicketModerators): Promise<void> {
        await this.Upsert({ guild_id: guildId, modules: "[]", rank_roles: "{}", moderators: JSON.stringify(moderators) }, ["moderators"]);
    }

    /** Ein Modul an- oder abschalten, ohne den Rest anzufassen. Zurück kommt die Liste samt der festen Module. */
    async Toggle(guildId: string, module: string, on: boolean): Promise<string[]> {
        const settings = await this.Of(guildId);
        const raw = await this.RawModules(guildId);
        const next = NextModules(raw, module, on);

        await this.Save({ ...settings, modules: next });

        // J-0066: Einziger Weg für Dashboard, /module und Einstellungs-Panel. Wirklich umgeschaltet: Info-Nachrichten neu bauen.
        if (TEAM_INFO_MODULES.has(module) && raw.includes(module) !== next.includes(module)) this.RefreshTeamInfo(guildId);

        return ActiveModules(guildId, WithPermanent(next));
    }

    /** Im Hintergrund, ohne Überspringen; ein Fehler bricht das Umschalten nicht ab. */
    RefreshTeamInfo(guildId: string): void {
        void (async () => {
            await this.client.teamInfoService.RefreshAll(guildId);
        })().catch((error) => logger.warn(`📌 Team-Info nach Modulwechsel auf ${guildId}: ${String(error)}`));
    }

    /**
     * Die Modulliste mehrerer Server auf einmal. Das Dashboard baut damit seine
     * Karten, ohne pro Server eine eigene Abfrage zu schicken.
     */
    async ModulesOf(guildIds: string[]): Promise<Map<string, string[]>> {
        const found = new Map<string, string[]>();

        if (guildIds.length === 0) return found;

        const marks = guildIds.map(() => "?").join(", ");

        const rows = await this.db.Cached(this.Table, `modules:${guildIds.join(",")}`, () =>
            this.db.Query<Pick<IGuildSettingsRow, "guild_id" | "modules">>(
                `SELECT guild_id, modules FROM \`${this.Table}\` WHERE guild_id IN (${marks})`,
                guildIds
            )
        );

        for (const row of rows) found.set(row.guild_id, ActiveModules(row.guild_id, WithPermanent(Unpack<string[]>(row.modules, []))));

        // Auch ohne eigene Zeile bekommt jeder angefragte Server die festen
        // Module - sonst zeigt die Serverliste (die hier durchgeht) etwas
        // anderes als die Detailseite (die über Of() geht) für denselben Server.
        for (const guildId of guildIds) {
            if (!found.has(guildId)) found.set(guildId, ActiveModules(guildId, WithPermanent([])));
        }

        return found;
    }
}

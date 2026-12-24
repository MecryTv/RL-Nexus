import {
    AutocompleteInteraction,
    ButtonInteraction,
    RoleSelectMenuInteraction,
    ChannelType,
    Guild,
    GuildMember,
    Message,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    OverwriteType,
    PermissionFlagsBits,
    StringSelectMenuInteraction,
    ThreadAutoArchiveDuration,
    TextChannel,
    ThreadChannel,
} from "discord.js";
import BotClient from "../client/BotClient";
import {
    CleanTryoutReason,
    DefaultTryoutMessages,
    DefaultTryoutNames,
    ReadTakeoverRole,
    ReadTryoutQuick,
    ReadTryoutResult,
    TRYOUT_HISTORY_PAGE,
    TRYOUT_NAME_KINDS,
    TRYOUT_NAME_LABELS,
    TRYOUT_PREFIX,
    TRYOUT_REASON_MAX,
    TRYOUT_TAKEOVER_LABELS,
    TRYOUT_TAKEOVER_MS,
    TRYOUT_TEAM_PINGS,
    TryoutName,
    TryoutQuick,
    TryoutResultText,
    TryoutThreadName,
    TryoutsOn,
    UnknownNamePlaceholders,
} from "../constants/Tryout";
import { ITeam } from "../interfaces/services/teams/ITeams";
import type { ITryout, ITryoutChannelState, ITryoutOutcome, ITryoutRenames, ITryoutTeamResult, ITryoutUpdate, ITryoutEntry, ITryoutNames, ITryoutPings, ITryoutSettings, TryoutMessageKind, TryoutResult } from "../interfaces/services/teams/ITryout";
import { RenderTryoutBanner, ITryoutBannerInput, BannerName } from "../builder/TryoutCard";
import { RenderTryoutThreadBanner } from "../builder/TryoutThreadBanner";
import {
    ChannelBanner,
    ITryoutLook,
    PingsSummary,
    ReadTryoutId,
    ReadTryoutListId,
    ThreadBanner,
    TRYOUT_CHANNEL_IMAGE,
    TRYOUT_THREAD_IMAGE,
    TryoutAnswerMessage,
    TryoutAskMessage,
    TryoutEndedText,
    TryoutKeptText,
    type ITryoutListView,
    type ITryoutPayload,
    TryoutChannelMessage,
    TryoutNewModal,
    TryoutClosingMessage,
    TryoutCreatedMessage,
    TryoutListMessage,
    TryoutListBannerInput,
    TryoutFields,
    TryoutTextProblem,
    TryoutModal,
    TryoutNamesMessage,
    TryoutNamesModal,
    TryoutNote,
    TryoutEarlierText,
    TryoutEndModal,
    TryoutHistoryMessage,
    TryoutTakeoverMessage,
    ReadTryoutHistoryId,
    ReadTryoutTakeId,
    type ITryoutHistoryRow,
    type ITryoutHistoryView,
    TryoutPanelMessage,
    TryoutPingsMessage,
    TryoutPreviewMessage,
    TryoutSavedMessage,
    TryoutThreadMessage,
} from "../builder/TryoutView";
import { Name } from "../builder/TeamMoveView";
import { ChannelMessageStale, EndingOf, HistoryTeams, IsServerTeam, MayTakeOver, MayTryout, MaySeeReason, MissingChannelRights, MissingTryoutRights, ModalTeams, OverwriteFlags, OverwriteHolds, StaleStaffOverwrite, TryoutMessageRule, TryoutChannelOverwrites, TryoutPings, TryoutUserOverwrite } from "./teams/Tryout";
import { TeamError } from "./TeamService";
import logger from "../utils/logger";

type TryoutInteraction = ButtonInteraction | StringSelectMenuInteraction | RoleSelectMenuInteraction | ModalSubmitInteraction;

/** Wie lange der Kanal-Index (welche Kanäle Tryout-Kanäle sind) gilt, bevor er neu gelesen wird. */
const INDEX_MS = 30_000;
/** Der Löschhinweis steht so lange im Kanal. */
const NOTICE_MS = 8_000;
/** Höchstens ein Hinweis je Person und Kanal in dieser Zeit; dazwischen wird still gelöscht. */
const NOTICE_GAP_MS = 30_000;

/** Nach einem Fehlschlag legt der Dienst einen Kanal frühestens nach dieser Zeit wieder an (nicht bei jedem Lauf, nicht im Log fluten). */
const RETRY_MS = 60 * 60_000;
/** So lange wartet das Umbenennen auf Discord, bevor es meldet „läuft noch“ (Discord erlaubt 2 Umbenennungen je Kanal in 10 Minuten; der Rest wartet im Hintergrund). */
const RENAME_WAIT_MS = 15_000;
/** Pause zwischen zwei angelegten Kanälen auf demselben Server. */
const CREATE_PAUSE_MS = 2_000;
/** Pause zwischen zwei neu geschriebenen Kanal-Nachrichten beim Start (Rate-Limits). */
const STALE_PAUSE_MS = 1_500;
/** Höchstens so lange wartet das Anlegen auf ein Rate-Limit (retry_after), danach bleibt der Rest für den nächsten Lauf. */
const RATE_WAIT_MAX_MS = 30_000;

const Sleep = (ms: number): Promise<void> => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

/** Ist es ein Rate-Limit (429)? Dann: wie viele Millisekunden Discord warten lässt (retryAfter in ms, rawError.retry_after in s), sonst null. */
export function RetryAfterMs(error: unknown): number | null {
    const e = error as { status?: number; code?: number; retryAfter?: number; rawError?: { retry_after?: number } } | null;

    if (!e || !(e.status === 429 || e.code === 429 || /\b429\b|rate ?limit/i.test(String(error)))) return null;

    return typeof e.retryAfter === "number" ? e.retryAfter : typeof e.rawError?.retry_after === "number" ? e.rawError.retry_after * 1000 : 5000;
}

/** Der Grund eines Fehlers von Discord in einem Satz fürs Dashboard und das Panel. */
export function WhyFailed(error: unknown): string {
    const text = String(error);

    if (RetryAfterMs(error) !== null) return "Discord begrenzt das gerade (Rate-Limit), später noch einmal versuchen";
    if (/Maximum number of channels in category|parent_id/i.test(text)) return "Die Kategorie ist voll (höchstens 50 Kanäle)";
    if (/30013|Maximum number of guild channels/i.test(text)) return "Der Server hat das Kanal-Limit (500) erreicht";
    if (/Missing Permissions|50013|Missing Access|50001/i.test(text)) return "Dem Bot fehlen Rechte";

    return "Discord hat abgelehnt";
}
/** So lange gilt die Sperre für die Test-Nachricht je Nutzer. */
const TEST_WAIT_MS = 10_000;

const GONE = "Dieses Tryout läuft nicht mehr.";

/**
 * Tryouts (J-0044): Tryout-Kanal je Team anlegen und nachziehen, Tryout starten und
 * beenden, Liste fürs Dashboard, Knöpfe und Panel. Siehe docs/Teams.md.
 *
 * ponytail: Das Tryout selbst steht in der Datenbank (team_tryouts). Im Speicher
 * liegen nur Sperren gegen doppelte Klicks und die Pause nach einem Fehlschlag.
 */
export default class TryoutService {
    /** "Server:Team:Person" - ein Anlegen je Person und Team gleichzeitig. */
    private readonly busy = new Set<string>();
    /** Wann jemand zuletzt die Test-Nachricht angefordert hat (Nutzer-ID → Zeit), gegen Dauerfeuer per DM. */
    private readonly testedAt = new Map<string, number>();
    /** Team → Kanal wird gerade angelegt: zwei Aufrufe teilen sich einen. */
    private readonly making = new Map<number, Promise<TextChannel | null>>();
    /** Team → frühestens wieder versuchen. */
    private readonly failed = new Map<number, number>();
    private readonly syncing = new Map<number, Promise<boolean>>();
    /** So lange wartet RenameAll auf Discord (Prüfungen stellen es kürzer). */
    RenameWait = RENAME_WAIT_MS;
    /** Pause nach jedem angelegten Kanal je Server (Discord begrenzt das Anlegen von Kanälen); Prüfungen stellen sie kürzer. */
    CreatePause = CREATE_PAUSE_MS;
    /** So lange wartet das Anlegen höchstens auf ein Rate-Limit, bevor es den Rest dem nächsten Lauf überlässt. */
    RateWaitMax = RATE_WAIT_MAX_MS;
    /** Server → Kette der Anlagen: je Server immer nur eine zur Zeit. */
    private readonly queues = new Map<string, Promise<unknown>>();
    /** Server → frühestens wieder Kanäle anlegen (nach einem Rate-Limit). */
    private readonly blocked = new Map<string, number>();
    /** Team → warum der Kanal zuletzt nicht angelegt werden konnte. */
    private readonly reasons = new Map<number, string>();
    /** Teams, die gerade einen Kanal angelegt bekamen (danach folgt die Pause). */
    private readonly madeNow = new Set<number>();
    /** Teams, deren Kanal MakeChannel bei Discord schon vorfand (nicht gecacht, aber vorhanden): das ist kein Anlegen. */
    private readonly adopted = new Set<number>();
    /** Je Server die Tryout-Kanäle (J-0055: die Löschregel braucht sie bei jeder Nachricht, ohne jedes Mal die DB zu fragen). */
    private readonly channelIndex = new Map<string, { at: number; ids: Set<string> }>();
    /** „Kanal:Person“ → wann zuletzt ein Löschhinweis kam. */
    private readonly noticed = new Map<string, number>();
    /** Teams, für die das Nachziehen der Kanal-Rechte schon scheiterte und gewarnt wurde (bis es wieder klappt). */
    private readonly rightsWarned = new Set<number>();
    /** „Server:Team“ mit Umbenennungen, die am Rate-Limit hingen und im nächsten Lauf nachgeholt werden. */
    private readonly pendingRenames = new Map<string, ITryoutNames | null>();

    constructor(
        private readonly client: BotClient,
        /** Zeichnet das Banner der Kanal-Nachricht - in Prüfungen austauschbar. */
        private readonly render: (input: ITryoutBannerInput) => Promise<Buffer> = RenderTryoutBanner,
        /** Zeichnet das Banner der Thread-Nachricht (builder/TryoutThreadBanner.ts) - austauschbar. */
        private readonly renderThread: (input: ITryoutBannerInput) => Promise<Buffer> = RenderTryoutThreadBanner
    ) {}

    /** Das Banner als Bild. null, wenn es sich nicht zeichnen lässt - die Nachricht kommt dann mit Überschrift statt Bild. */
    private async Image(input: ITryoutBannerInput, kind: "channel" | "thread" = "channel"): Promise<Buffer | null> {
        try {
            return await (kind === "thread" ? this.renderThread : this.render)(input);
        } catch (error) {
            logger.warn(`🎯 Tryout-Banner nicht gezeichnet: ${String(error)}`);

            return null;
        }
    }

    /** Banner über /tryout list, gemerkt je Server, Teamzahl und Zahl (höchstens 20). */
    private readonly listBanners = new Map<string, Buffer>();

    private async ListBanner(server: string, teams: number, count: number): Promise<Buffer | null> {
        const key = JSON.stringify([BannerName(server), teams, count]);
        const known = this.listBanners.get(key);

        if (known) return known;

        const image = await this.Image(TryoutListBannerInput(server, teams, count));

        if (image) {
            if (this.listBanners.size >= 20) this.listBanners.delete(this.listBanners.keys().next().value as string);

            this.listBanners.set(key, image);
        }

        return image;
    }

    /* ----------------------------------------------------------
       Tryout-Kanal je Team
       ---------------------------------------------------------- */
    /** Der Tryout-Kanal des Teams, wenn er in Discord noch steht. */
    ChannelOf(guild: Guild, team: Pick<ITeam, "channels">): TextChannel | null {
        const id = team.channels.tryoutChannelId;
        const channel = id ? guild.channels.cache.get(id) : undefined;

        return channel?.type === ChannelType.GuildText ? (channel as TextChannel) : null;
    }

    /** Wohin der Kanal gehört: in die Kategorie des Teams, sonst neben seine Kanäle. null: ohne Kategorie ganz oben. */
    ParentOf(guild: Guild, team: Pick<ITeam, "channels">): string | null {
        const { categoryId, textIds, voiceIds } = team.channels;
        const category = categoryId ? guild.channels.cache.get(categoryId) : undefined;

        if (category?.type === ChannelType.GuildCategory) return category.id;

        for (const id of [...textIds, ...voiceIds]) {
            const parentId = guild.channels.cache.get(id)?.parentId;

            if (parentId) return parentId;
        }

        return null;
    }

    /** Liegt dieses Team ganz oder teilweise in dieser Kategorie (eigene Kategorie oder einer seiner Kanäle)? */
    private UsesCategory(guild: Guild, team: Pick<ITeam, "channels">, categoryId: string): boolean {
        const { categoryId: own, textIds, voiceIds } = team.channels;

        return own === categoryId || [...textIds, ...voiceIds].some((id) => guild.channels.cache.get(id)?.parentId === categoryId);
    }

    /**
     * Legt den Text-Kanal „tryouts“ an, wenn dem Team einer fehlt (neues Team, älteres Team, in
     * Discord gelöscht), und postet die Info-Nachricht hinein. Einen vorhandenen Kanal gleichen
     * Namens übernimmt der Bot nicht: Er könnte offen beschreibbar sein. null: ging nicht (Rechte,
     * Discord) - dann steht der Grund im Log.
     */
    EnsureChannel(guild: Guild, team: ITeam): Promise<TextChannel | null> {
        const known = this.ChannelOf(guild, team);

        if (known) return Promise.resolve(known);

        const running = this.making.get(team.id);

        if (running) return running;

        const job = this.Queued(guild.id, team.id, () => this.MakeChannel(guild, team)).finally(() => this.making.delete(team.id));

        this.making.set(team.id, job);

        return job;
    }

    /**
     * Anlagen je Server nacheinander, nie parallel; nach einem wirklich angelegten Kanal eine Pause (CreatePause), damit
     * viele Teams hintereinander Discords Grenze nicht sprengen. Ein Fehler reißt die Kette nicht ab.
     */
    private Queued(guildId: string, teamId: number, run: () => Promise<TextChannel | null>): Promise<TextChannel | null> {
        const job = (this.queues.get(guildId) ?? Promise.resolve()).then(run);

        this.queues.set(
            guildId,
            job.then(
                async () => {
                    if (this.madeNow.delete(teamId)) await Sleep(this.CreatePause);
                },
                () => undefined
            )
        );

        return job;
    }

    /** Der Name, den der Tryout-Kanal des Teams nach den Vorlagen haben soll. */
    ChannelNameFor(guild: Guild, team: ITeam, teams: ITeam[], names: ITryoutNames, parent: string | null = this.ParentOf(guild, team)): string {
        const alone = !!parent && team.channels.categoryId === parent && !teams.some((other) => other.id !== team.id && this.UsesCategory(guild, other, parent));

        return TryoutName(alone ? "channelSolo" : "channel", alone ? names.channelSolo : names.channel, { team: team.name, server: guild.name });
    }

    /** Das Thema des Tryout-Kanals, wie MakeChannel es setzt. */
    private TopicFor(team: Pick<ITeam, "name">): string {
        return `Tryouts von ${team.name}: ein privater Thread je Tryout.`.slice(0, 1024);
    }

    /**
     * Der Zustand der Tryout-Kanäle je Team fürs Dashboard: gibt es den Kanal (über die gespeicherte ID), wie heißt
     * er, wie sollte er nach den Vorlagen heißen (J-0049).
     */
    async ChannelStates(guild: Guild): Promise<ITryoutChannelState[]> {
        const teams = await this.client.teamService.Teams(guild.id);
        const names = (await this.client.teamService.Settings(guild.id)).tryout.names;

        return teams.map((team) => {
            const channel = this.ChannelOf(guild, team);
            const wanted = this.ChannelNameFor(guild, team, teams, names);

            return { teamId: team.id, teamName: team.name, exists: !!channel, channelId: channel?.id ?? null, actual: channel?.name ?? null, wanted, topicOk: channel ? channel.topic === this.TopicFor(team) : false };
        });
    }

    /**
     * Wartet auf die Umbenennungen und Themen-Änderungen: je Auftrag ein Hinweis, wenn Discord ablehnt (Rechte, Rate-Limit)
     * oder die Anfrage zurückhält (2 Umbenennungen je Kanal in 10 Minuten). Die Antwort wartet höchstens RenameWait, die
     * Anfrage bleibt in der Warteschlange von discord.js und wird nachgeholt. byTeam: dasselbe je Team, late: wartet auf Discord.
     */
    private async RunJobs(guild: Guild, jobs: { teamId: number; label: string; run: Promise<unknown> }[]): Promise<ITryoutRenames> {
        const outcomes = await Promise.all(
            jobs.map(async (job) => {
                const timeout = Symbol("late");
                let timer: NodeJS.Timeout | undefined;

                try {
                    const done = await Promise.race([job.run, new Promise<symbol>((resolve) => (timer = setTimeout(() => resolve(timeout), this.RenameWait)))]);

                    return done === timeout ? { job, note: `${job.label}: Discord begrenzt das Umbenennen (2 je 10 Minuten), der Name ändert sich später.`, late: true } : { job, note: null, late: false };
                } catch (error) {
                    logger.warn(`🎯 Umbenennen (${job.label}) auf ${guild.id} fehlgeschlagen: ${String(error)}`);

                    const limited = RetryAfterMs(error) !== null;

                    return { job, note: `${job.label}: nicht umbenannt (${limited ? "Discord begrenzt das Umbenennen, später noch einmal versuchen" : WhyFailed(error)}).`, late: limited };
                } finally {
                    clearTimeout(timer);
                    // Ein spät fertiger Auftrag soll nicht als unbehandelter Fehler enden.
                    job.run.catch(() => undefined);
                }
            })
        );
        const byTeam = new Map<number, { renamed: number; problems: string[]; late: boolean }>();

        for (const { job, note, late } of outcomes) {
            const entry = byTeam.get(job.teamId) ?? { renamed: 0, problems: [], late: false };

            if (note) entry.problems.push(note);
            else entry.renamed++;

            entry.late ||= late;
            byTeam.set(job.teamId, entry);
        }

        const problems = outcomes.flatMap((outcome) => (outcome.note ? [outcome.note] : []));

        return { renamed: outcomes.length - problems.length, problems, byTeam };
    }

    /**
     * Bringt Namen (und mit topic das Thema) bestehender Tryout-Kanäle und die Namen offener Threads auf den Stand der
     * Vorlagen - nur wo sie wirklich abweichen. Legt nie einen Kanal an. Der Kanal wird über die gespeicherte ID erkannt.
     */
    private async Apply(guild: Guild, names: ITryoutNames, what: { channels: boolean; threads: boolean; topic?: boolean; teamId?: number; from?: ITryoutNames | null }): Promise<ITryoutRenames> {
        const jobs: { teamId: number; label: string; run: Promise<unknown> }[] = [];
        const skipped: { teamId: number; note: string }[] = [];
        const teams = await this.client.teamService.Teams(guild.id);

        if (what.channels) {
            for (const team of teams) {
                if (what.teamId !== undefined && team.id !== what.teamId) continue;

                const channel = this.ChannelOf(guild, team);

                if (!channel) continue;

                const want = this.ChannelNameFor(guild, team, teams, names);

                // Mit „from“ (Vorlage geändert): nur umbenennen, was noch so heißt, wie die alte Vorlage es nennen würde. Ein von Hand umbenannter oder zugeordneter Kanal bleibt, es gibt einen Hinweis.
                if (channel.name !== want && what.from && channel.name !== this.ChannelNameFor(guild, team, teams, what.from)) {
                    skipped.push({ teamId: team.id, note: `Kanal ${team.name}: heißt „${channel.name}“ statt wie die alte Vorlage (nicht umbenannt – über Kanäle › Aktualisieren angleichen).` });
                } else if (channel.name !== want) jobs.push({ teamId: team.id, label: `Kanal ${team.name}`, run: (async (): Promise<unknown> => channel.setName(want, "RL Team-Übersicht: Namensvorlage für Tryout-Kanäle"))() });
                if (what.topic && channel.topic !== this.TopicFor(team)) jobs.push({ teamId: team.id, label: `Thema ${team.name}`, run: (async (): Promise<unknown> => channel.setTopic(this.TopicFor(team), "RL Team-Übersicht: Tryout-Kanal aktualisiert"))() });
            }
        }

        if (what.threads) {
            for (const tryout of await this.client.teamTryouts.OfGuild(guild.id)) {
                if (what.teamId !== undefined && tryout.teamId !== what.teamId) continue;

                const thread = guild.channels.cache.get(tryout.threadId) ?? (await guild.channels.fetch(tryout.threadId).catch(() => null));

                if (!thread || !thread.isThread()) continue;

                const member = guild.members.cache.get(tryout.userId) ?? (await guild.members.fetch(tryout.userId).catch(() => null));

                // Ohne die Person ließe sich der Name nicht bilden: lieber den alten Namen lassen als „Unbekannt“ zu setzen.
                if (!member) continue;

                const want = TryoutThreadName(member.displayName, names.thread, { team: teams.find((team) => team.id === tryout.teamId)?.name, server: guild.name });

                if (thread.name !== want) jobs.push({ teamId: tryout.teamId, label: `Thread ${thread.name}`, run: (async (): Promise<unknown> => thread.setName(want, "RL Team-Übersicht: Namensvorlage für Tryout-Threads"))() });
            }
        }

        const result = await this.RunJobs(guild, jobs);

        // Die übersprungenen Kanäle als Hinweis (kein Fehler, kein „wartet“).
        for (const { teamId, note } of skipped) {
            const entry = result.byTeam.get(teamId) ?? { renamed: 0, problems: [], late: false };

            entry.problems.push(note);
            result.byTeam.set(teamId, entry);
            result.problems.push(note);
        }

        // Was an Discords Grenze hängt, holt der nächste Lauf nach (EnsureGuild), ohne dass jemand erneut klicken muss.
        for (const [teamId, entry] of result.byTeam) {
            if (entry.late) this.pendingRenames.set(`${guild.id}:${teamId}`, what.from ?? null);
            else this.pendingRenames.delete(`${guild.id}:${teamId}`);
        }

        return result;
    }

    /**
     * Die Vorlagen haben sich geändert: Tryout-Kanäle aller Teams und offene Threads bekommen den neuen Namen, aber nur,
     * wenn der Name sich wirklich ändert. Fehler (Rechte, Rate-Limit) brechen nichts ab, sie kommen als Hinweis zurück.
     */
    async RenameAll(guild: Guild, before: ITryoutNames, after: ITryoutNames): Promise<{ renamed: number; problems: string[] }> {
        if (!this.client.databaseService.Ready) return { renamed: 0, problems: [] };

        const { renamed, problems } = await this.Apply(guild, after, { channels: before.channel !== after.channel || before.channelSolo !== after.channelSolo, threads: before.thread !== after.thread, from: before });

        return { renamed, problems };
    }

    /**
     * „Aktualisieren“ (J-0049, Nachtrag): Teams mit Tryout-Kanal bekommen Name nach Vorlage und Thema (nur bei Abweichung),
     * die Info-Nachricht neu und ihre offenen Threads den Namen nach Vorlage. Teams ohne Kanal bekommen einen - nacheinander,
     * mit Pause dazwischen und ohne Parallelität je Server (EnsureChannel), ein Fehler bei einem Team stoppt die anderen nicht.
     * Hängt Discord im Rate-Limit, warten die übrigen Teams (Status „pending“) und kommen im nächsten Lauf dran. Es entsteht
     * nie ein zweiter Kanal, wo einer lebt. teams: das Ergebnis je Team (angelegt, umbenannt, unverändert, Fehler mit Grund).
     */
    async UpdateChannels(guild: Guild, teamId?: number): Promise<ITryoutUpdate> {
        const result: ITryoutUpdate = { created: 0, updated: 0, renamed: 0, problems: [], teams: [] };

        if (!this.client.databaseService.Ready) return result;

        const names = (await this.client.teamService.Settings(guild.id)).tryout.names;
        const renames = await this.Apply(guild, names, { channels: true, threads: true, topic: true, teamId });
        const selected = (await this.client.teamService.Teams(guild.id)).filter((team) => teamId === undefined || team.id === teamId);

        result.renamed = renames.renamed;

        for (const team of selected) {
            const entry = renames.byTeam.get(team.id);
            const row: ITryoutTeamResult = { teamId: team.id, teamName: team.name, status: "unchanged", detail: "Schon aktuell." };

            try {
                const known = this.ChannelOf(guild, team);

                if (known) {
                    await this.SyncRights(guild, team, known);

                    // Nur die Info-Nachricht; ein Fehler dort ist ein Hinweis, kein Abbruch.
                    if (await this.SyncInfo(guild, known, await this.client.teamService.Team(guild.id, team.id))) result.updated++;
                    else entry?.problems.push("Die Info-Nachricht ließ sich nicht aktualisieren.");

                    if (entry?.problems.length) {
                        row.status = entry.late ? "pending" : "error";
                        row.detail = entry.problems.join(" ");
                    } else if (entry?.renamed) {
                        row.status = "renamed";
                        row.detail = `${entry.renamed} ${entry.renamed === 1 ? "Name oder Thema" : "Namen oder Themen"} geändert.`;
                    }
                } else if ((this.blocked.get(guild.id) ?? 0) > Date.now()) {
                    // Discord hält das Anlegen gerade zurück: nicht weiter anstoßen, der nächste Lauf holt es nach.
                    row.status = "pending";
                    row.detail = "Discord begrenzt das Anlegen von Kanälen gerade. Wird im nächsten Lauf nachgeholt.";
                } else if (await this.EnsureChannel(guild, team)) {
                    // Lag der Kanal bei Discord schon (nur nicht im Cache), hat der Bot nichts angelegt.
                    if (this.adopted.delete(team.id)) row.detail = "Kanal war schon da.";
                    else {
                        result.created++;
                        row.status = "created";
                        row.detail = "Kanal angelegt.";
                    }
                } else {
                    const limited = (this.blocked.get(guild.id) ?? 0) > Date.now();

                    row.status = limited ? "pending" : "error";
                    row.detail = this.reasons.get(team.id) ?? "Der Kanal ließ sich nicht anlegen.";
                }
            } catch (error) {
                row.status = "error";
                row.detail = WhyFailed(error);
            }

            if (row.status === "error" || row.status === "pending") result.problems.push(`${team.name}: ${row.detail}`);

            result.teams.push(row);
        }

        return result;
    }

    /** Der Index ist veraltet (Kanal angelegt oder gelöscht): beim nächsten Mal neu lesen. */
    private ForgetIndex(guildId: string): void {
        this.channelIndex.delete(guildId);
    }

    /** Ist das ein Tryout-Hauptkanal eines Teams? Aus dem Index (höchstens INDEX_MS alt), ohne DB-Abfrage je Nachricht. */
    async IsTryoutChannel(guildId: string, channelId: string): Promise<boolean> {
        const known = this.channelIndex.get(guildId);

        if (known && Date.now() - known.at < INDEX_MS) return known.ids.has(channelId);

        const ids = new Set((await this.client.teamService.Teams(guildId)).flatMap((team) => (team.channels.tryoutChannelId ? [team.channels.tryoutChannelId] : [])));

        this.channelIndex.set(guildId, { at: Date.now(), ids });

        return ids.has(channelId);
    }

    /**
     * MessageCreate (J-0055): Im Tryout-Hauptkanal gelten nur Slash-Befehle. Normale Nachrichten von Menschen werden gelöscht,
     * mit einem kurzen Hinweis (8 s, höchstens einer je Person und 30 s, keine DM); der Systemhinweis zum Anpinnen
     * fliegt ohne Hinweis raus. Threads, Bots und Slash-Antworten bleiben. Gilt nur bei aktivem Modul „Tryouts“ (und „teams“).
     */
    async Message(message: Message): Promise<void> {
        if (!message.inGuild() || !this.client.databaseService.Ready) return;

        const verdict = TryoutMessageRule({ inThread: message.channel.isThread(), authorBot: message.author.bot, system: message.system, type: message.type });

        if (verdict === "keep") return;
        if (!(await this.IsTryoutChannel(message.guildId, message.channelId))) return;
        if (!TryoutsOn((await this.client.settings.Of(message.guildId)).modules)) return;

        await message.delete().catch((error: unknown) => logger.warn(`🎯 Nachricht im Tryout-Kanal ${message.channelId} auf ${message.guildId} nicht gelöscht: ${String(error)}`));

        if (verdict === "delete-quiet") return;

        const key = `${message.channelId}:${message.author.id}`;
        const now = Date.now();

        if (now - (this.noticed.get(key) ?? 0) < NOTICE_GAP_MS) return;

        this.noticed.set(key, now);

        // Was länger als der Abstand zurückliegt, braucht keinen Eintrag mehr.
        if (this.noticed.size > 500) for (const [entry, at] of this.noticed) if (now - at >= NOTICE_GAP_MS) this.noticed.delete(entry);

        const note = await message.channel.send({ content: `<@${message.author.id}> Hier gehen nur Slash-Befehle, zum Beispiel \`/tryout list\`. Normale Nachrichten werden gelöscht.`, allowedMentions: { users: [message.author.id] } }).catch(() => null);

        if (note) setTimeout(() => void note.delete().catch(() => undefined), NOTICE_MS);
    }

    /**
     * Zieht die Rechte eines vorhandenen Tryout-Kanals auf den Stand nach (J-0055: Kader und Server-Team senden,
     * Bot verwaltet und pinnt). Nur Einträge, die nicht stimmen, werden geändert; fremde Einträge (die Tryout-Personen)
     * bleiben unberührt. Zählt die geänderten Einträge. Ein Fehler (fehlendes Recht) wird nur geloggt, einmal je Team.
     */
    async SyncRights(guild: Guild, team: ITeam, channel: TextChannel): Promise<number> {
        const me = guild.members.me;

        if (!me) return 0;

        let changed = 0;

        try {
            const roleId = team.roleId && guild.roles.cache.has(team.roleId) ? team.roleId : null;
            const staff = (await this.client.teamService.Settings(guild.id)).tryout.staffRoles.filter((id) => guild.roles.cache.has(id));
            const wanted = TryoutChannelOverwrites(guild.id, roleId, me.id, team.players.flatMap((player) => (player.discordId && !player.pending ? [player.discordId] : [])), staff);

            for (const entry of wanted) {
                if (OverwriteHolds(channel.permissionOverwrites.cache.get(entry.id), entry)) continue;

                await channel.permissionOverwrites.edit(entry.id, OverwriteFlags(entry), { type: entry.type, reason: "RL Team-Übersicht: Rechte im Tryout-Kanal nachgezogen" });
                changed++;
            }

            // Eine Rolle, die nicht mehr zum Server-Team gehört (aus staffRoles genommen, auch die alte Team-Rolle), verliert ihren Eintrag.
            // Erkannt an den Rechten, die der Bot selbst setzt (StaleStaffOverwrite): Hand-Einträge anderer Form bleiben.
            const wantedRoles = wanted.filter((entry) => entry.type === OverwriteType.Role).map((entry) => entry.id);

            for (const entry of [...channel.permissionOverwrites.cache.values()]) {
                if (!StaleStaffOverwrite(entry, guild.id, wantedRoles)) continue;

                await channel.permissionOverwrites.delete(entry.id, "RL Team-Übersicht: Rolle gehört nicht mehr zum Server-Team");
                changed++;
            }

            this.rightsWarned.delete(team.id);
        } catch (error) {
            if (!this.rightsWarned.has(team.id)) logger.warn(`🎯 Rechte im Tryout-Kanal von ${team.name} auf ${guild.id} nicht nachgezogen: ${String(error)}`);

            this.rightsWarned.add(team.id);
        }

        return changed;
    }

    /** Der Tryout-Kanal des Teams, auch wenn er (noch) nicht im Cache steht: die gespeicherte ID wird bei Discord erfragt, bevor ein neuer angelegt wird. */
    private async LiveChannel(guild: Guild, team: Pick<ITeam, "channels">): Promise<TextChannel | null> {
        const cached = this.ChannelOf(guild, team);

        if (cached) return cached;

        const id = team.channels.tryoutChannelId;
        const fetched = id ? await guild.channels.fetch(id).catch(() => null) : null;

        return fetched?.type === ChannelType.GuildText ? (fetched as TextChannel) : null;
    }

    private async MakeChannel(guild: Guild, team: ITeam): Promise<TextChannel | null> {
        const me = guild.members.me;
        const lacking = MissingTryoutRights(me);

        if (!me || lacking.length) {
            this.Failed(guild, team, `dem Bot fehlt: ${lacking.join(", ") || "er ist nicht greifbar"}`, `Dem Bot fehlt: ${lacking.join(", ") || "er ist nicht greifbar"}.`);

            return null;
        }

        let channel: TextChannel | null = null;
        let fresh: ITeam | null = null;

        try {
            // Frisch lesen: Rolle und Kanäle können sich seit dem Aufruf geändert haben.
            fresh = await this.client.teamService.Team(guild.id, team.id);

            this.adopted.delete(team.id);

            const again = await this.LiveChannel(guild, fresh);

            if (again) {
                this.adopted.add(team.id);

                return again;
            }

            const parent = this.ParentOf(guild, fresh);
            const roleId = fresh.roleId && guild.roles.cache.has(fresh.roleId) ? fresh.roleId : null;
            // Der Name kommt aus den Vorlagen (J-0049): in der eigenen, nicht geteilten Kategorie die Solo-Vorlage („tryouts“), sonst die mit Teamname.
            const teams = await this.client.teamService.Teams(guild.id);
            const names = (await this.client.teamService.Settings(guild.id)).tryout.names;
            const name = this.ChannelNameFor(guild, fresh, teams, names, parent);
            const options = {
                name,
                type: ChannelType.GuildText as const,
                parent,
                topic: this.TopicFor(fresh),
                permissionOverwrites: TryoutChannelOverwrites(
                    guild.id,
                    roleId,
                    me.id,
                    fresh.players.flatMap((player) => (player.discordId && !player.pending ? [player.discordId] : [])),
                    (await this.client.teamService.Settings(guild.id)).tryout.staffRoles.filter((id) => guild.roles.cache.has(id))
                ),
                reason: `RL Team-Übersicht: Tryout-Kanal für ${fresh.name}`,
            };

            try {
                channel = (await guild.channels.create(options)) as TextChannel;
            } catch (error) {
                const wait = RetryAfterMs(error);

                if (wait === null) throw error;

                // Rate-Limit: einmal so lange warten, wie Discord sagt (höchstens RateWaitMax), dann ein zweiter Versuch.
                await Sleep(Math.min(wait, this.RateWaitMax));
                channel = (await guild.channels.create(options)) as TextChannel;
            }

            this.madeNow.add(team.id);

            const created = structuredClone(fresh.created);

            // Was der Bot angelegt hat, geht beim Löschen des Teams mit.
            created.tryoutChannelId = channel.id;

            await this.client.teams.Save(fresh.id, { channels: { ...fresh.channels, tryoutChannelId: channel.id, tryoutMessageId: null }, created });
            this.ForgetIndex(guild.id);
            this.failed.delete(team.id);
            this.reasons.delete(team.id);
            await this.SyncInfo(guild, channel, { ...fresh, channels: { ...fresh.channels, tryoutChannelId: channel.id, tryoutMessageId: null } });

            return channel;
        } catch (error) {
            // Angelegt, aber die ID ließ sich nicht speichern: den Kanal wieder entfernen, sonst entstünde beim nächsten Lauf ein zweiter.
            if (channel && fresh && !(await this.client.teamService.Team(guild.id, team.id).then((now) => now.channels.tryoutChannelId === channel!.id).catch(() => false))) {
                await channel.delete("RL Team-Übersicht: Tryout-Kanal nicht gespeichert").catch(() => undefined);
                this.madeNow.delete(team.id);
            }

            const wait = RetryAfterMs(error);

            if (wait !== null) this.blocked.set(guild.id, Date.now() + Math.max(wait, 1000));

            this.Failed(guild, team, String(error), WhyFailed(error));

            return null;
        }
    }

    private Failed(guild: Guild, team: Pick<ITeam, "id" | "name">, why: string, reason = why): void {
        const quiet = (this.failed.get(team.id) ?? 0) > Date.now();

        // Der Grund merkt sich fürs Dashboard; RETRY_MS drosselt nur noch das Log - nachgezogen wird bei jedem Lauf.
        this.reasons.set(team.id, reason);
        this.failed.set(team.id, Date.now() + RETRY_MS);

        if (!quiet) logger.warn(`🎯 Tryout-Kanal für ${team.name} auf ${guild.id} nicht angelegt: ${why}`);
    }

    /**
     * Die Info-Nachricht des Bots im Tryout-Kanal: eine je Team. Gibt es sie, wird sie bearbeitet,
     * fehlt sie (nie gepostet, in Discord gelöscht), kommt eine neue; die ID steht in
     * teams.channels.tryoutMessageId. Ein Fehler hier ist kein Grund, ein Tryout abzubrechen.
     */
    SyncInfo(guild: Guild, channel: TextChannel, team: ITeam): Promise<boolean> {
        // Je Team eine Kette: gleichzeitige Aufrufe laufen nacheinander, sonst posten beide eine Nachricht.
        const previous = this.syncing.get(team.id) ?? Promise.resolve(true);
        const job = previous.then(() => this.SyncInfoNow(guild, channel, team));
        const tail = job.finally(() => {
            if (this.syncing.get(team.id) === tail) this.syncing.delete(team.id);
        });

        this.syncing.set(team.id, tail);

        return job;
    }

    /**
     * Pinnt die Info-Nachricht an und löst alte Pins des Bots in diesem Kanal, damit nur eine Info oben bleibt (J-0055).
     * Schon angepinnt: nichts zu tun für diese Nachricht. Fehlt dem Bot „Nachrichten anpinnen“ oder ist der Kanal voll
     * (50 Pins), ist das kein Absturz - es wird nur geloggt, die Info-Nachricht steht trotzdem.
     */
    private async PinInfo(channel: TextChannel, message: Message, team: Pick<ITeam, "name">): Promise<void> {
        try {
            if (!message.pinned) await message.pin("RL Team-Übersicht: Info im Tryout-Kanal");

            const me = this.client.user?.id;
            const pins = await channel.messages.fetchPins();

            for (const { message: pinned } of pins.items) {
                if (pinned.author.id === me && pinned.id !== message.id) await pinned.unpin("RL Team-Übersicht: alte Info im Tryout-Kanal").catch(() => undefined);
            }
        } catch (error) {
            logger.warn(`🎯 Info im Tryout-Kanal von ${team.name} auf ${channel.guildId} nicht angepinnt: ${String(error)}`);
        }
    }

    private async SyncInfoNow(guild: Guild, channel: TextChannel, team: ITeam): Promise<boolean> {
        try {
            const settings = (await this.client.teamService.Settings(guild.id)).tryout;
            const look = { teamName: team.name, server: guild.name, activeCount: (await this.client.teamTryouts.OfTeam(team.id)).length };
            const image = await this.Image(ChannelBanner(look, settings));
            const payload = await TryoutChannelMessage(this.client, look, settings, image);
            // Die Nachricht-ID frisch aus der DB: ein Aufruf davor kann sie schon gespeichert haben.
            const current = await this.client.teamService.Team(guild.id, team.id).catch(() => team);
            const messageId = current.channels.tryoutMessageId;
            const old = messageId ? await channel.messages.fetch(messageId).catch(() => null) : null;

            if (old) {
                // Beim Bearbeiten nie erneut pingen; das alte Bild fliegt raus, das neue kommt dazu.
                await old.edit({ ...(this.Edit(payload) as object), allowedMentions: { parse: [] }, attachments: [] } as never);
                // Beim Bearbeiten bleibt der Pin; war die Nachricht noch nicht angepinnt (älterer Stand), wird das nachgeholt.
                if (!old.pinned) await this.PinInfo(channel, old, team);

                return true;
            }

            const posted = await channel.send(payload as never);

            // Direkt vor dem Speichern noch einmal frisch lesen: Bildzeichnen und Senden dauern, in der
            // Zwischenzeit kann sich an channels etwas geändert haben (MakeChannel, Dashboard).
            const fresh = await this.client.teamService.Team(guild.id, team.id);

            await this.client.teams.Save(team.id, { channels: { ...fresh.channels, tryoutMessageId: posted.id } });
            await this.PinInfo(channel, posted, team);

            return true;
        } catch (error) {
            logger.warn(`🎯 Info-Nachricht im Tryout-Kanal von ${team.name} auf ${guild.id} nicht gesendet: ${String(error)}`);

            return false;
        }
    }

    /**
     * Die Kanal-Nachrichten neu schreiben (Texte geändert) - alle Teams des Servers oder eines.
     * Fehlt einem Team der Kanal, wird er angelegt. Gibt zurück, wie viele Nachrichten aktuell sind.
     */
    async RefreshInfos(guild: Guild, teamId?: number): Promise<number> {
        if (!this.client.databaseService.Ready) return 0;

        let updated = 0;

        for (const team of await this.client.teamService.Teams(guild.id)) {
            if (teamId !== undefined && team.id !== teamId) continue;

            const known = this.ChannelOf(guild, team);
            const channel = known ?? (await this.EnsureChannel(guild, team));

            if (!channel) continue;

            // Ein neuer Kanal bekommt seine Nachricht schon beim Anlegen.
            if (!known) {
                updated++;

                continue;
            }

            // Frisch lesen: EnsureChannel kann die Nachricht schon gepostet haben.
            if (await this.SyncInfo(guild, channel, await this.client.teamService.Team(guild.id, team.id))) updated++;
        }

        return updated;
    }

    /**
     * Ein Kanal wurde in Discord gelöscht: War es der Tryout-Kanal eines Teams, sind seine privaten
     * Threads mit weg - die laufenden Tryouts darin werden beendet (End kommt mit fehlendem Kanal und
     * Thread klar; Sweep räumt nur Rechte in noch vorhandenen Kanälen auf, deckt das also nicht ab).
     * Danach legt der Bot den Kanal sofort neu an, wenn Modul und Tryouts an sind; die Sperre nach
     * einem Fehlschlag (RETRY_MS) gilt auch hier, und EnsureChannel teilt sich den Lauf mit dem 10-Minuten-Lauf.
     * Gibt die Zahl der neu angelegten Kanäle zurück (0 oder 1).
     */
    async OnChannelDeleted(guild: Guild, channelId: string): Promise<number> {
        if (!this.client.databaseService.Ready) return 0;

        this.ForgetIndex(guild.id);

        const teams = (await this.client.teamService.Teams(guild.id)).filter((team) => team.channels.tryoutChannelId === channelId);

        if (!teams.length) return 0;

        for (const tryout of await this.client.teamTryouts.OfGuild(guild.id)) {
            // Der Kanal ist weg: ein Abbruch, niemand hat beendet.
            if (tryout.channelId === channelId) await this.End(guild, tryout.id, { result: "cancelled" }).catch(() => undefined);
        }

        if (!TryoutsOn((await this.client.settings.Of(guild.id)).modules)) return 0;
        if (!(await this.client.teamService.Settings(guild.id)).tryout.enabled) return 0;

        let made = 0;

        for (const team of teams) {
            if ((this.failed.get(team.id) ?? 0) > Date.now()) continue;
            if (await this.EnsureChannel(guild, team)) made++;
        }

        if (made) logger.user(`🎯 Auf ${guild.id} Tryout-Kanal nach dem Löschen neu angelegt`);

        return made;
    }

    /**
     * Zieht für alle Teams des Servers den Kanal nach, nacheinander (EnsureChannel reiht je Server ein und pausiert zwischen
     * Anlagen). Ein Fehler bei einem Team bricht die anderen nicht ab; wer nicht klappt, kommt im nächsten Lauf wieder dran
     * (nur das Log wird gedrosselt). Hängt Discord im Rate-Limit, ruht das Anlegen auf diesem Server bis zur Freigabe.
     * Offene Umbenennungen, die am Rate-Limit hingen, werden hier nachgeholt. Zählt, wie viele Kanäle neu entstanden sind.
     */
    async EnsureGuild(guild: Guild, force = false): Promise<number> {
        if (!this.client.databaseService.Ready) return 0;
        if (!TryoutsOn((await this.client.settings.Of(guild.id)).modules)) return 0;
        if (!(await this.client.teamService.Settings(guild.id)).tryout.enabled) return 0;

        let made = 0;

        for (const team of await this.client.teamService.Teams(guild.id)) {
            try {
                const known = this.ChannelOf(guild, team);

                if (known) {
                    await this.SyncRights(guild, team, known);

                    continue;
                }

                if (!force && (this.blocked.get(guild.id) ?? 0) > Date.now()) continue;
                if (await this.EnsureChannel(guild, team)) made++;
            } catch (error) {
                this.Failed(guild, team, String(error), WhyFailed(error));
            }
        }

        if (made) logger.user(`🎯 Auf ${guild.id} ${made} Tryout-${made === 1 ? "Kanal" : "Kanäle"} angelegt`);

        // Umbenennungen, die beim letzten Mal an Discords Grenze hingen.
        const names = (await this.client.teamService.Settings(guild.id)).tryout.names;

        for (const [key, from] of [...this.pendingRenames].filter(([entry]) => entry.startsWith(`${guild.id}:`))) {
            await this.Apply(guild, names, { channels: true, threads: true, topic: true, teamId: Number(key.split(":")[1]), from }).catch(() => undefined);
        }

        return made;
    }

    /**
     * Beim Start (J-0062): schreibt veraltete Kanal-Nachrichten neu (alte Knöpfe wie „Abmelden“/„Matchups“), aktuelle bleiben unberührt.
     * Nur Teams mit aktivem Modul und noch vorhandenem Kanal; fehlt der Kanal, wird nichts angelegt oder gesendet (das macht EnsureAll).
     * Fehlt nur die Nachricht, schreibt SyncInfo sie neu. Nacheinander mit Pause; Fehler je Team werden geloggt und brechen nichts ab.
     * Gibt zurück, wie viele Nachrichten neu geschrieben wurden.
     */
    async RefreshStale(pause = STALE_PAUSE_MS): Promise<number> {
        if (!this.client.databaseService.Ready) return 0;

        let rewritten = 0;

        for (const guild of this.client.guilds.cache.values()) {
            try {
                if (!TryoutsOn((await this.client.settings.Of(guild.id)).modules)) continue;
                if (!(await this.client.teamService.Settings(guild.id)).tryout.enabled) continue;

                for (const team of await this.client.teamService.Teams(guild.id)) {
                    try {
                        const channel = this.ChannelOf(guild, team);
                        const messageId = team.channels.tryoutMessageId;

                        if (!channel) continue;

                        const old = messageId ? await channel.messages.fetch(messageId).catch(() => null) : null;

                        if (old && !ChannelMessageStale(old.components)) continue;

                        if (await this.SyncInfo(guild, channel, await this.client.teamService.Team(guild.id, team.id))) rewritten++;

                        await Sleep(pause);
                    } catch (error) {
                        logger.warn(`🎯 Veraltete Kanal-Nachricht von ${team.name} auf ${guild.id} nicht erneuert: ${String(error)}`);
                    }
                }
            } catch (error) {
                logger.warn(`🎯 Veraltete Kanal-Nachrichten auf ${guild.id} nicht geprüft: ${String(error)}`);
            }
        }

        if (rewritten) logger.user(`🎯 ${rewritten} veraltete Tryout-Kanal-${rewritten === 1 ? "Nachricht" : "Nachrichten"} neu geschrieben`);

        return rewritten;
    }

    /** Nach dem Start und alle paar Minuten: alle Server. */
    async EnsureAll(): Promise<void> {
        for (const guild of this.client.guilds.cache.values()) {
            await this.EnsureGuild(guild).catch((error) => logger.warn(`🎯 Tryout-Kanäle auf ${guild.id} nicht nachgezogen: ${String(error)}`));
            await this.SweepGuild(guild).catch((error) => logger.warn(`🎯 Tryout-Kanäle auf ${guild.id} nicht aufgeräumt: ${String(error)}`));
        }
    }

    /**
     * Räumt die Tryout-Kanäle auf: Member-Overwrites ohne laufendes Tryout fliegen raus (liegengeblieben,
     * wenn das Beenden scheiterte). Bleiben: der Bot, Kader-Mitglieder (Team ohne Rolle), wer gerade
     * angelegt wird, und alle Rollen-Overwrites. Gibt zurück, wie viele entfernt wurden.
     */
    async SweepGuild(guild: Guild): Promise<number> {
        const me = guild.members.me;

        if (!me || !this.client.databaseService.Ready) return 0;
        if (!TryoutsOn((await this.client.settings.Of(guild.id)).modules)) return 0;

        const [teams, running] = await Promise.all([this.client.teamService.Teams(guild.id), this.client.teamTryouts.OfGuild(guild.id)]);
        let removed = 0;

        for (const team of teams) {
            const channel = this.ChannelOf(guild, team);

            if (!channel) continue;

            const keep = new Set<string>([me.id, ...team.players.flatMap((player) => (player.discordId && !player.pending ? [player.discordId] : []))]);

            let unsure = false;

            for (const tryout of running) {
                if (tryout.channelId !== channel.id) continue;

                keep.add(tryout.userId);

                // Eingeladene (/tryout invite) stehen nur im Thread: wer dort Mitglied ist, behält seine Rechte, solange das Tryout läuft.
                // Archivierte Threads liegen nach einem Neustart nicht im Cache: dann direkt bei Discord holen. Nur „Unknown Channel“ (10003) heißt: Thread ist weg.
                let thread: ThreadChannel | null = (channel.threads.cache.get(tryout.threadId) as ThreadChannel | undefined) ?? null;

                if (!thread) {
                    thread = await channel.threads.fetch(tryout.threadId).then((found) => found as ThreadChannel | null).catch((error: unknown) => {
                        if ((error as { code?: number } | null)?.code !== 10003) unsure = true;

                        return null;
                    });
                }

                const inThread = thread ? await thread.members.fetch({ cache: false }).catch(() => null) : null;

                if (thread && !inThread) unsure = true;

                for (const id of inThread?.keys() ?? []) keep.add(id);
            }

            // Konnte ein Thread nicht gelesen werden, räumt dieser Lauf diesen Kanal nicht auf: lieber später als einen Eingeladenen aussperren.
            if (unsure) continue;

            for (const entry of [...channel.permissionOverwrites.cache.values()]) {
                if (entry.type !== OverwriteType.Member || keep.has(entry.id)) continue;
                // Direkt vor dem Löschen frisch prüfen: die Schleife wartet auf Discord, in der Zwischenzeit kann ein Tryout angelegt worden sein
                // (Eintrag steht, Zeile noch nicht = busy; danach steht die Zeile in der DB).
                if (this.busy.has(`${guild.id}:${team.id}:${entry.id}`) || (await this.client.teamTryouts.Active(guild.id, team.id, entry.id))) continue;

                if (await channel.permissionOverwrites.delete(entry.id, "Kein laufendes Tryout mehr").then(() => true, () => false)) removed++;
            }
        }

        if (removed) logger.user(`🎯 Auf ${guild.id} ${removed} liegengebliebene Tryout-Rechte entfernt`);

        return removed;
    }

    /* ----------------------------------------------------------
       Tryout starten und beenden
       ---------------------------------------------------------- */
    /** Wer die Texte, Namen und Kanäle der Tryouts ändert (/einstellungen): Besitzer und „Server verwalten“, wie /einstellungen selbst. */
    private IsAdmin(guild: Guild, member: Pick<GuildMember, "id" | "permissions">): boolean {
        return member.id === guild.ownerId || member.permissions.has(PermissionFlagsBits.ManageGuild);
    }

    private async Open(guild: Guild): Promise<{ settings: ITeamSettingsTryout; teams: ITeam[] }> {
        if (!this.client.databaseService.Ready) throw new TeamError("Die Datenbank ist gerade nicht erreichbar.");
        if (!TryoutsOn((await this.client.settings.Of(guild.id)).modules)) throw new TeamError("Tryouts sind auf diesem Server nicht eingeschaltet. Dafür braucht es die Module „Tryouts“ und „RL Team-Übersicht“.");

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;

        if (!settings.enabled) throw new TeamError("Tryouts sind auf diesem Server gerade aus.");

        return { settings, teams: await this.client.teamService.Teams(guild.id) };
    }

    /** Die Teams, deren Verlauf diese Person sehen darf (Kader des Teams, Server-Team alle). */
    async HistoryTeamsOf(guild: Guild, member: GuildMember): Promise<ITeam[]> {
        const { settings, teams } = await this.Open(guild);

        return HistoryTeams(teams, member.id, IsServerTeam(guild, member, settings.staffRoles));
    }

    /** Die Teams, für die diese Person Tryouts verwalten darf. */
    async TeamsFor(guild: Guild, member: GuildMember): Promise<ITeam[]> {
        const { settings, teams } = await this.Open(guild);
        const serverTeam = IsServerTeam(guild, member, settings.staffRoles);

        return teams.filter((team) => MayTryout(team, member.id, serverTeam));
    }

    /** /tryout add: Kanal sichern, Rechte setzen, privaten Thread anlegen, Mitglieder holen, speichern, begrüßen. */
    async Start(guild: Guild, input: { teamId: number; target: GuildMember; staff: GuildMember }): Promise<{ tryout: ITryout; thread: ThreadChannel; look: ITryoutLook; missed: number; warning: string | null }> {
        const { settings, teams } = await this.Open(guild);
        const { target, staff } = input;
        const team = teams.find((entry) => entry.id === input.teamId);

        if (!team) throw new TeamError("Dieses Team gibt es nicht.");
        if (!MayTryout(team, staff.id, IsServerTeam(guild, staff, settings.staffRoles))) throw new TeamError(`Du darfst für ${team.name} keine Tryouts anlegen.`);
        if (target.user.bot) throw new TeamError("Ein Bot kann kein Tryout machen.");
        if (team.players.some((player) => player.discordId === target.id)) throw new TeamError(`${target.displayName} steht schon im Kader von ${team.name}.`);

        const key = `${guild.id}:${team.id}:${target.id}`;

        if (this.busy.has(key)) throw new TeamError("Dieses Tryout wird gerade angelegt.");

        this.busy.add(key);

        try {
            const running = await this.client.teamTryouts.Active(guild.id, team.id, target.id);

            if (running) throw new TeamError(`${target.displayName} ist schon im Tryout bei ${team.name}: <#${running.threadId}>`);

            // Frühere Tryouts der Person bei diesem Team: nur ein Hinweis für die Führung, angelegt wird trotzdem (J-0055).
            const earlier = await this.client.teamTryouts.Ended(guild.id, { userId: target.id, teamIds: [team.id], limit: 20 }).catch(() => []);
            const warning = TryoutEarlierText(earlier.map((entry) => ({ userName: target.displayName, teamName: team.name, endedAt: entry.endedAt ?? entry.createdAt, result: entry.result })));

            const channel = await this.EnsureChannel(guild, team);

            if (!channel) {
                const lacking = MissingTryoutRights(guild.members.me);

                throw new TeamError(lacking.length ? `Der Tryout-Kanal fehlt, und mir fehlt dafür: ${lacking.join(", ")}.` : "Ich konnte den Tryout-Kanal nicht anlegen. Sag bitte einem Admin Bescheid.");
            }

            // Der Bot muss im Kanal schreiben, private Threads anlegen und verwalten dürfen - sonst vorher sauber melden.
            const missing = MissingChannelRights(channel, guild.members.me);

            if (missing.length) throw new TeamError(`Im Tryout-Kanal <#${channel.id}> fehlt mir: ${missing.join(", ")}.`);

            const name = target.displayName;

            try {
                await channel.permissionOverwrites.edit(target.id, OverwriteFlags(TryoutUserOverwrite(target.id)), { type: OverwriteType.Member, reason: `Tryout bei ${team.name}` });
            } catch (error) {
                logger.warn(`🎯 Tryout-Rechte für ${target.id} in ${channel.id} nicht gesetzt: ${String(error)}`);

                throw new TeamError("Ich konnte die Rechte im Tryout-Kanal nicht setzen. Mir fehlt wohl „Rollen verwalten“ oder „Kanäle verwalten“.");
            }

            let thread: ThreadChannel | null = null;
            let tryout: ITryout | null = null;

            try {
                thread = await channel.threads.create({
                    name: TryoutThreadName(name, settings.names.thread, { team: team.name, server: guild.name }),
                    type: ChannelType.PrivateThread,
                    invitable: false,
                    autoArchiveDuration: settings.archiveMinutes as ThreadAutoArchiveDuration,
                    reason: `Tryout bei ${team.name}, eingetragen von ${staff.id}`,
                });
                tryout = await this.client.teamTryouts.Create({ guildId: guild.id, teamId: team.id, userId: target.id, channelId: channel.id, threadId: thread.id, staffId: staff.id });
            } catch (error) {
                logger.warn(`🎯 Tryout für ${target.id} bei Team ${team.id} nicht angelegt: ${String(error)}`);
                await thread?.delete("Tryout nicht gespeichert").catch(() => undefined);
                await channel.permissionOverwrites.delete(target.id, "Tryout nicht angelegt").catch(() => undefined);

                throw new TeamError("Das Anlegen hat nicht geklappt. Versuch es gleich noch einmal.");
            }

            // Wer in den privaten Thread soll, holt der Bot einzeln hinein - eine Rollen-Erwähnung lädt niemanden ein.
            const wanted = [...new Set([target.id, ...team.players.flatMap((player) => (player.discordId && !player.pending ? [player.discordId] : []))])];
            let missed = 0;

            for (const id of wanted) {
                await thread.members.add(id, `Tryout bei ${team.name}`).catch(() => {
                    // Wer nicht (mehr) auf dem Server ist, kann nicht hinein - das Tryout läuft trotzdem.
                    if (id !== target.id) missed++;
                });
            }

            const look = this.Look(guild, team, tryout, { name, avatar: target.displayAvatarURL({ extension: "png", size: 128 }), staffName: staff.displayName }, settings, (await this.client.teamTryouts.OfTeam(team.id)).length);

            try {
                await thread.send((await TryoutThreadMessage(this.client, look, settings, await this.Image(ThreadBanner(look, settings), "thread"))) as never);
            } catch (error) {
                // Der Thread steht, das Tryout läuft - nur die Begrüßung fehlt.
                logger.warn(`🎯 Begrüßung im Thread ${thread.id} nicht gesendet: ${String(error)}`);
            }

            await this.SyncInfo(guild, channel, await this.client.teamService.Team(guild.id, team.id));
            logger.user(`🎯 Tryout ${tryout.id} auf ${guild.id}: ${target.id} bei Team ${team.id} (von ${staff.id})`);
            void this.client.logService.Tryout(guild, "started", { userId: target.id, teamName: team.name, byId: staff.id, startedAt: tryout.createdAt, threadId: thread.id }).catch(() => undefined);

            return { tryout, thread, look, missed, warning };
        } finally {
            this.busy.delete(key);
        }
    }

    private Look(guild: Guild, team: Pick<ITeam, "name" | "players" | "roleId">, tryout: ITryout, who: { name: string; avatar: string | null; staffName?: string }, settings: Pick<ITryoutSettings, "pings">, activeCount: number): ITryoutLook {
        return {
            tryoutId: tryout.id,
            userId: tryout.userId,
            userName: who.name,
            userAvatar: who.avatar,
            teamName: team.name,
            staffId: tryout.staffId,
            staffName: who.staffName ?? guild.members.cache.get(tryout.staffId)?.displayName ?? tryout.staffId,
            server: guild.name,
            since: tryout.createdAt,
            threadId: tryout.threadId,
            mentions: TryoutPings(team, settings.pings, tryout.userId, (id) => guild.roles.cache.has(id)),
            activeCount,
        };
    }

    /** Darf diese Person dieses Tryout beenden, ansehen und Leute einladen? Wer es eingetragen hat, immer; sonst wie beim Anlegen. */
    async MayEnd(guild: Guild, tryout: ITryout, member: GuildMember): Promise<boolean> {
        if (tryout.staffId === member.id) return true;

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;
        const serverTeam = IsServerTeam(guild, member, settings.staffRoles);

        if (serverTeam) return true;

        const team = (await this.client.teamService.Teams(guild.id)).find((entry) => entry.id === tryout.teamId);

        return !!team && MayTryout(team, member.id, false);
    }

    /**
     * /tryout invite: holt in Ausnahmefällen jemanden (etwa einen Teamler) in den Thread des Tryouts.
     * Rechte wie beim Beenden. Die Person bekommt Zugriff auf Thread (Mitglied hinzufügen) und Kanal
     * (Lesen/Schreiben im Thread); im Thread steht, wer wen eingeladen hat. Gibt zurück, ob sie neu ist.
     */
    async Invite(guild: Guild, input: { tryoutId: number; target: GuildMember; staff: GuildMember }): Promise<{ thread: ThreadChannel; tryout: ITryout; note: string | null }> {
        await this.Open(guild);

        const { target, staff } = input;
        const tryout = await this.client.teamTryouts.Get(input.tryoutId);

        if (!tryout || tryout.guildId !== guild.id || tryout.endedAt !== null) throw new TeamError(GONE);
        if (!(await this.MayEnd(guild, tryout, staff))) throw new TeamError("Dafür hast du kein Recht.");
        if (target.user.bot) throw new TeamError("Einen Bot kannst du nicht einladen.");
        if (target.id === tryout.userId) throw new TeamError(`${target.displayName} macht dieses Tryout selbst.`);

        const channel = guild.channels.cache.get(tryout.channelId);

        if (!channel || channel.type !== ChannelType.GuildText) throw new TeamError("Der Tryout-Kanal dieses Tryouts gibt es nicht mehr.");

        const thread = (guild.channels.cache.get(tryout.threadId) ?? channel.threads.cache.get(tryout.threadId) ?? (await channel.threads.fetch(tryout.threadId).catch(() => null))) as ThreadChannel | null;

        if (!thread || !thread.isThread()) throw new TeamError("Der Thread dieses Tryouts gibt es nicht mehr.");

        const missing = MissingChannelRights(channel, guild.members.me);

        if (missing.length) throw new TeamError(`Im Tryout-Kanal <#${channel.id}> fehlt mir: ${missing.join(", ")}.`);

        // Wer schon im Thread steht, braucht keine Einladung.
        const present = await thread.members.fetch({ cache: false }).catch(() => null);

        if (present?.has(target.id)) throw new TeamError(`${target.displayName} ist schon im Thread: <#${thread.id}>`);

        // Ein Thread kann archiviert sein (Ruhe); zum Einladen kurz öffnen, Discord archiviert ihn später wieder.
        try {
            if (thread.archived) await thread.setArchived(false, "Tryout: Einladung");
        } catch (error) {
            logger.warn(`🎯 Thread ${thread.id} nicht geöffnet: ${String(error)}`);

            throw new TeamError(`Der Thread ist archiviert und ich konnte ihn nicht öffnen (${WhyFailed(error)}).`);
        }

        // Im privaten Thread braucht die Person den Kanal zu sehen, sonst bliebe der Thread leer für sie.
        let note: string | null = null;

        try {
            await channel.permissionOverwrites.edit(target.id, OverwriteFlags(TryoutUserOverwrite(target.id)), { type: OverwriteType.Member, reason: `Tryout ${tryout.id}: eingeladen von ${staff.id}` });
        } catch (error) {
            logger.warn(`🎯 Rechte für ${target.id} in ${channel.id} nicht gesetzt: ${String(error)}`);
            note = "Die Rechte im Tryout-Kanal konnte ich nicht setzen (mir fehlt wohl „Rollen verwalten“ oder „Kanäle verwalten“).";
        }

        try {
            await thread.members.add(target.id, `Tryout ${tryout.id}: eingeladen von ${staff.id}`);
        } catch (error) {
            logger.warn(`🎯 ${target.id} nicht in Thread ${thread.id} geholt: ${String(error)}`);

            // Die Rechte, die eben dazukamen, wieder wegnehmen: eine halbe Einladung bliebe sonst liegen.
            if (!note) await channel.permissionOverwrites.delete(target.id, "Tryout: Einladung nicht geklappt").catch(() => undefined);

            throw new TeamError(`Ich konnte ${target.displayName} nicht in den Thread holen: ${WhyFailed(error)}.`);
        }

        await thread.send({ content: `📨 ${staff.displayName} hat ${target.displayName} in dieses Tryout eingeladen.`, allowedMentions: { parse: [] } }).catch((error) => logger.warn(`🎯 Hinweis im Thread ${thread.id} nicht gesendet: ${String(error)}`));
        logger.user(`🎯 Tryout ${tryout.id} auf ${guild.id}: ${target.id} eingeladen (von ${staff.id})`);

        const invitedTeam = (await this.client.teamService.Teams(guild.id)).find((entry) => entry.id === tryout.teamId);

        void this.client.logService.Tryout(guild, "invited", { userId: tryout.userId, teamName: invitedTeam?.name ?? "Team", byId: staff.id, invitedId: target.id, startedAt: tryout.createdAt, threadId: thread.id }).catch(() => undefined);

        return { thread, tryout, note };
    }

    /**
     * Beendet ein Tryout: Rechte im Kanal weg, Abschluss in den Thread, dann je nach Einstellung
     * archivieren und sperren oder löschen. Wer zuerst kommt, beendet; ein zweiter Klick bekommt
     * „läuft nicht mehr“. problems: was in Discord nicht geklappt hat - das Tryout ist trotzdem zu.
     */
    async End(guild: Guild, id: number, outcome: Partial<ITryoutOutcome> = {}): Promise<{ tryout: ITryout; problems: string[] }> {
        const tryout = await this.client.teamTryouts.Get(id);

        if (!tryout || tryout.guildId !== guild.id || tryout.endedAt !== null) throw new TeamError(GONE);
        // Ergebnis und Grund prüft schon der Aufrufer (EndWith); hier zählt nur, was die Datenbank annimmt: bekanntes Ergebnis, Grund bis 500 Zeichen.
        const result = ReadTryoutResult(outcome.result);
        const reason = CleanTryoutReason(outcome.reason).reason;

        if (!(await this.client.teamTryouts.End(id, { result: result ?? undefined, reason, endedBy: outcome.endedBy ?? null }))) throw new TeamError(GONE);

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;
        const ending = EndingOf(settings);
        const problems: string[] = [];
        const team = (await this.client.teamService.Teams(guild.id)).find((entry) => entry.id === tryout.teamId);
        const channel = guild.channels.cache.get(tryout.channelId);

        // Die Rechte zuerst: Wer fertig ist, soll nicht noch Zeit haben, im Thread weiterzuschreiben.
        if (channel && "permissionOverwrites" in channel) {
            await channel.permissionOverwrites.delete(tryout.userId, "Tryout beendet").catch(() => problems.push("Die Rechte im Tryout-Kanal konnten nicht entfernt werden."));
        }

        const thread = (guild.channels.cache.get(tryout.threadId) ?? (channel && "threads" in channel ? channel.threads.cache.get(tryout.threadId) : undefined)) as ThreadChannel | undefined;

        if (thread && thread.isThread()) {
            if (ending.remove) {
                await thread.delete("Tryout beendet").catch(() => problems.push("Der Thread konnte nicht gelöscht werden."));
            } else {
                try {
                    if (thread.archived) await thread.setArchived(false);

                    // Der User soll auch aus dem privaten Thread raus (nicht nur aus dem Kanal); im archivierten Thread ginge das nicht.
                    await thread.members.remove(tryout.userId, "Tryout beendet").catch(() => problems.push("Die Person konnte nicht aus dem Thread entfernt werden."));

                    const member = guild.members.cache.get(tryout.userId);
                    const look = this.Look(
                        guild,
                        team ?? { name: "Team", players: [], roleId: null },
                        tryout,
                        { name: member?.displayName ?? tryout.userId, avatar: member?.displayAvatarURL({ extension: "png", size: 128 }) ?? null },
                        settings,
                        (await this.client.teamTryouts.OfTeam(tryout.teamId)).length
                    );

                    // Ergebnis und Grund für {result} und {reason}; der Grund nur, wenn der Abschluss im Studio ihn zeigen soll (Standard aus).
                    look.result = result;
                    look.reason = reason;
                    look.showReason = settings.messages.closing.showReason === true;

                    await thread.send((await TryoutClosingMessage(this.client, look, settings)) as never);
                    if (ending.lock) await thread.setLocked(true);
                    if (ending.archive) await thread.setArchived(true);
                } catch (error) {
                    logger.warn(`🎯 Thread ${tryout.threadId} nicht abgeschlossen: ${String(error)}`);
                    problems.push("Der Thread konnte nicht geschlossen werden.");
                }
            }
        }

        // Die Info im Kanal zählt neu (dieses Tryout läuft nicht mehr).
        if (team && channel?.type === ChannelType.GuildText) await this.SyncInfo(guild, channel as TextChannel, await this.client.teamService.Team(guild.id, team.id).catch(() => team));

        logger.user(`🎯 Tryout ${tryout.id} auf ${guild.id} beendet${result ? ` (${result})` : ""}`);

        const ended: ITryout = { ...tryout, endedAt: Date.now(), result, reason, endedBy: outcome.endedBy ?? null };

        void this.client.logService.Tryout(guild, "ended", { userId: tryout.userId, teamName: team?.name ?? "Team", byId: ended.endedBy, startedAt: tryout.createdAt, endedAt: ended.endedAt!, result, reason, threadId: tryout.threadId }).catch(() => undefined);

        return { tryout: ended, problems };
    }

    /** Der Anzeigename einer Person (Cache, sonst bei Discord), ohne Name die ID. */
    private async NameOf(guild: Guild, id: string): Promise<string> {
        const member = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));

        return member?.displayName ?? `Unbekannt (${id})`;
    }

    /**
     * Das Beenden-Fenster für ein laufendes Tryout (Knopf im Thread, /tryout end, Liste). Prüft vorher, dass es noch läuft und
     * die Person es beenden darf; sonst TeamError. Das Fenster fragt das Ergebnis und optional einen Grund.
     */
    async EndModalFor(guild: Guild, member: GuildMember, id: number, prefill: { result?: TryoutResult | null; reason?: string | null } = {}): Promise<ModalBuilder> {
        const tryout = await this.client.teamTryouts.Get(id);

        if (!tryout || tryout.guildId !== guild.id || tryout.endedAt !== null) throw new TeamError(GONE);
        if (!(await this.MayEnd(guild, tryout, member))) throw new TeamError("Dafür hast du kein Recht.");

        return TryoutEndModal({ id, userName: await this.NameOf(guild, tryout.userId) }, prefill);
    }

    /**
     * Beenden mit Ergebnis (Fenster und /tryout end mit Option): prüft Ergebnis, Grund (bis 500 Zeichen) und Recht, beendet und
     * baut die Antwort. Bei „Übernommen“ bekommt die beendende Person das Panel „In Kader übernehmen“, wenn sie das darf
     * (Captain, Co-Captain, Manager, Server-Team); wer das Tryout nur angelegt hat, bekommt den Hinweis dazu.
     */
    async EndWith(guild: Guild, member: GuildMember, input: { tryoutId: number; result: unknown; reason: unknown }): Promise<ITryoutPayload> {
        const result = ReadTryoutResult(input.result);

        if (!result) throw new TeamError("Wähle aus, wie das Tryout ausging: Übernommen, Abgelehnt oder Abgebrochen.");

        const { reason, tooLong } = CleanTryoutReason(input.reason);

        if (tooLong) throw new TeamError(`Der Grund ist zu lang: höchstens ${TRYOUT_REASON_MAX} Zeichen.`);

        const tryout = await this.client.teamTryouts.Get(input.tryoutId);

        if (!tryout || tryout.guildId !== guild.id || tryout.endedAt !== null) throw new TeamError(GONE);
        if (!(await this.MayEnd(guild, tryout, member))) throw new TeamError("Dafür hast du kein Recht.");

        const { problems } = await this.End(guild, tryout.id, { result, reason, endedBy: member.id });
        const name = await this.NameOf(guild, tryout.userId);
        const base = `Das Tryout von <@${tryout.userId}> ist beendet: ${TryoutResultText(result)}.`;
        const warn = problems.length ? ` ${problems.join(" ")}` : "";

        if (result !== "accepted") return TryoutNote(`${base}${warn}`, problems.length ? "warn" : "ok");

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;
        const team = (await this.client.teamService.Teams(guild.id)).find((entry) => entry.id === tryout.teamId);

        if (!team) return TryoutNote(`${base}${warn}`, problems.length ? "warn" : "ok");

        if (!MayTakeOver(team, member.id, IsServerTeam(guild, member, settings.staffRoles))) {
            return TryoutNote(`${base}${warn}\nIn den Kader eintragen dürfen nur Captain, Co-Captain, Manager und das Server-Team.`, "ok");
        }

        return TryoutTakeoverMessage({ id: tryout.id, userId: tryout.userId, userName: name, teamName: team.name }, undefined, problems.length ? `⚠ ${problems.join(" ")}` : undefined);
    }

    /**
     * „In Kader übernehmen“: trägt die Person eines mit „Übernommen“ beendeten Tryouts über TeamService.SaveTeam in den Kader
     * ein (Rollen, Übersicht und Kanalrechte ziehen nach). Das Tryout ist dann schon beendet. Der Server prüft alles neu:
     * Modul, Ergebnis, Recht (nicht nur das Panel), Frist, Rolle, Kaderlimit und ob die Person schon im Kader steht.
     */
    async Takeover(guild: Guild, input: { tryoutId: number; role: unknown; staff: GuildMember }): Promise<{ team: ITeam; userId: string; role: string }> {
        const { settings, teams } = await this.Open(guild);
        const role = ReadTakeoverRole(input.role);

        if (!role) throw new TeamError("Diese Rolle gibt es für die Übernahme nicht. Wähle Trial, Spieler, Ersatz oder Coach.");

        const tryout = await this.client.teamTryouts.Get(input.tryoutId);

        if (!tryout || tryout.guildId !== guild.id) throw new TeamError("Dieses Tryout gibt es nicht.");
        if (tryout.endedAt === null || tryout.result !== "accepted") throw new TeamError("Übernehmen geht nur, wenn das Tryout mit „Übernommen“ beendet wurde.");

        const team = teams.find((entry) => entry.id === tryout.teamId);

        if (!team) throw new TeamError("Dieses Team gibt es nicht mehr.");
        if (!MayTakeOver(team, input.staff.id, IsServerTeam(guild, input.staff, settings.staffRoles))) throw new TeamError("Dafür hast du kein Recht. In den Kader eintragen dürfen nur Captain, Co-Captain, Manager und das Server-Team.");
        if (Date.now() - tryout.endedAt > TRYOUT_TAKEOVER_MS) throw new TeamError("Das Tryout ist schon länger beendet. Trag die Person über das Team-Menü ein.");

        const key = `take:${tryout.id}`;

        if (this.busy.has(key)) throw new TeamError("Die Person wird gerade übernommen.");

        this.busy.add(key);

        try {
            // Frisch lesen: seit dem Panel kann jemand die Person schon eingetragen haben (zweiter Klick, Team-Menü).
            const fresh = await this.client.teamService.Team(guild.id, team.id);
            const name = await this.NameOf(guild, tryout.userId);

            if (fresh.players.some((player) => player.discordId === tryout.userId)) throw new TeamError(`${name} steht schon im Kader von ${team.name}.`);

            const member = guild.members.cache.get(tryout.userId) ?? (await guild.members.fetch(tryout.userId).catch(() => null));

            if (!member) throw new TeamError(`${name} ist nicht mehr auf dem Server.`);

            // Das Kaderlimit und die Rechte für die Rolle prüft SaveTeam (TeamError mit Satz); die Person steht danach im Kader und hat ihre Rollen.
            await this.client.teamService.SaveTeam(guild, team.id, { players: [...fresh.players, { id: `tryout-${tryout.id}`, discordId: tryout.userId, name: member.displayName, epicName: "", role }] }, input.staff);

            logger.user(`🎯 Tryout ${tryout.id} auf ${guild.id}: ${tryout.userId} als ${role} in den Kader von Team ${team.id} übernommen (von ${input.staff.id})`);

            return { team, userId: tryout.userId, role };
        } finally {
            this.busy.delete(key);
        }
    }

    /**
     * /tryout history: beendete Tryouts mit Ergebnis, wer beendet hat, Zeitraum und Seiten. Für den ganzen Kader und das
     * Server-Team: sie sehen die Teams, in denen sie im Kader stehen (das Server-Team alle). Den Grund sehen nur Führung des
     * Teams und Server-Team, für alle anderen steht „—“. Rechte werden bei jeder Seite neu geprüft.
     */
    async History(guild: Guild, member: GuildMember, view: Partial<ITryoutHistoryView> = {}) {
        const { settings, teams } = await this.Open(guild);
        const serverTeam = IsServerTeam(guild, member, settings.staffRoles);
        const visible = HistoryTeams(teams, member.id, serverTeam);

        if (!visible.length) throw new TeamError("Den Verlauf sehen nur Mitglieder eines Kaders und das Server-Team.");

        const teamId = view.teamId ?? 0;

        if (teamId && !visible.some((team) => team.id === teamId)) throw new TeamError("Den Verlauf dieses Teams siehst du nicht: Du stehst dort nicht im Kader.");

        const userId = view.userId ?? "";
        const filter = { userId: userId || undefined, teamIds: teamId ? [teamId] : visible.map((team) => team.id) };
        const total = await this.client.teamTryouts.CountEnded(guild.id, filter);
        const pages = Math.max(1, Math.ceil(total / TRYOUT_HISTORY_PAGE));
        const page = Math.min(Math.max(1, Math.floor(view.page ?? 1) || 1), pages);
        const found = await this.client.teamTryouts.Ended(guild.id, { ...filter, limit: TRYOUT_HISTORY_PAGE, offset: (page - 1) * TRYOUT_HISTORY_PAGE });
        const names = new Map<string, string>();
        const nameOf = async (id: string) => {
            if (!names.has(id)) names.set(id, await this.NameOf(guild, id));

            return names.get(id)!;
        };
        const rows: ITryoutHistoryRow[] = [];

        for (const entry of found) {
            const team = teams.find((item) => item.id === entry.teamId);
            const hidden = !MaySeeReason(team, member.id, serverTeam);

            rows.push({
                id: entry.id,
                userName: await nameOf(entry.userId),
                teamName: team?.name ?? "Team",
                createdAt: entry.createdAt,
                endedAt: entry.endedAt ?? entry.createdAt,
                result: entry.result,
                endedByName: entry.endedBy ? await nameOf(entry.endedBy) : null,
                reason: hidden ? null : entry.reason,
                hidden,
            });
        }

        const title = teamId ? (visible.find((team) => team.id === teamId)?.name ?? "Team") : userId ? await nameOf(userId) : visible.length === 1 ? visible[0]!.name : serverTeam ? "alle Teams" : `${visible.length} Teams`;

        return TryoutHistoryMessage(rows, { title, view: { owner: member.id, page, teamId, userId }, total, pages, showTeam: !teamId && visible.length > 1 });
    }

    /** Das Team wird gelöscht: laufende Tryouts verlieren ihre Rechte im Tryout-Kanal, soweit er bleibt. Die Zeilen gehen per Cascade. */
    async DropTeam(guild: Guild, teamId: number): Promise<void> {
        for (const tryout of await this.client.teamTryouts.OfTeam(teamId)) {
            const channel = guild.channels.cache.get(tryout.channelId);

            if (channel && "permissionOverwrites" in channel) await channel.permissionOverwrites.delete(tryout.userId, "Team gelöscht").catch(() => undefined);
        }
    }

    /** Alle laufenden Tryouts mit Namen - für /tryout list und das Dashboard. */
    async Active(guild: Guild): Promise<ITryoutEntry[]> {
        const [rows, teams] = await Promise.all([this.client.teamTryouts.OfGuild(guild.id), this.client.teamService.Teams(guild.id)]);
        const names = new Map<string, { name: string; avatar: string | null }>();
        const who = async (id: string) => {
            if (!names.has(id)) {
                const member = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));

                names.set(id, { name: member?.displayName ?? `Unbekannt (${id})`, avatar: member?.displayAvatarURL({ extension: "png", size: 64 }) ?? null });
            }

            return names.get(id)!;
        };
        const entries: ITryoutEntry[] = [];

        for (const row of rows) {
            const [user, staff] = [await who(row.userId), await who(row.staffId)];

            entries.push({
                ...row,
                teamName: teams.find((team) => team.id === row.teamId)?.name ?? "Team",
                userName: user.name,
                userAvatar: user.avatar,
                staffName: staff.name,
                threadUrl: `https://discord.com/channels/${guild.id}/${row.threadId}`,
            });
        }

        return entries;
    }

    /* ----------------------------------------------------------
       Befehle: Vorschläge und Antworten
       ---------------------------------------------------------- */
    async Suggest(interaction: AutocompleteInteraction): Promise<void> {
        const guild = interaction.guild;
        const member = interaction.member as GuildMember | null;

        if (!guild || !member || !("permissions" in member)) return void (await interaction.respond([]).catch(() => undefined));

        const focus = interaction.options.getFocused(true);
        const typed = String(focus.value).trim().toLowerCase();

        try {
            if (focus.name === "team") {
                // /tryout history: die Teams, deren Verlauf diese Person sehen darf; sonst die, für die sie Tryouts verwalten darf.
                const mine = interaction.options.getSubcommand(false) === "history" ? await this.HistoryTeamsOf(guild, member) : await this.TeamsFor(guild, member);
                const teams = mine.filter((team) => !typed || team.name.toLowerCase().includes(typed) || team.tag.toLowerCase() === typed);

                return void (await interaction.respond(teams.slice(0, 25).map((team) => ({ name: team.name.slice(0, 100), value: String(team.id) }))));
            }

            const list: { name: string; value: string }[] = [];

            for (const entry of await this.Active(guild)) {
                if (list.length >= 25) break;
                if (typed && !`${entry.userName} ${entry.teamName}`.toLowerCase().includes(typed)) continue;
                if (!(await this.MayEnd(guild, entry, member))) continue;

                list.push({ name: `${entry.userName} · ${entry.teamName}`.slice(0, 100), value: String(entry.id) });
            }

            await interaction.respond(list);
        } catch {
            await interaction.respond([]).catch(() => undefined);
        }
    }

    /** Die laufenden Tryouts, die diese Person verwalten darf (Rechte wie beim Beenden). */
    private async Visible(guild: Guild, member: GuildMember): Promise<ITryoutEntry[]> {
        const entries: ITryoutEntry[] = [];

        for (const entry of await this.Active(guild)) {
            if (await this.MayEnd(guild, entry, member)) entries.push(entry);
        }

        return entries;
    }

    /** /tryout list: die Tryouts, die diese Person verwalten darf, als Liste (Variante C). */
    async ListFor(guild: Guild, member: GuildMember, view: Partial<ITryoutListView> = {}, notice?: string) {
        await this.Open(guild);

        const entries = await this.Visible(guild, member);
        // Das Banner zeigt immer die Gesamtzahl und die Teamzahl, auch beim Team-Filter.
        const banner = await this.ListBanner(guild.name, new Set(entries.map((entry) => entry.teamId)).size, entries.length);

        return TryoutListMessage(entries, { server: guild.name, view: { owner: member.id, page: view.page ?? 1, teamId: view.teamId ?? 0 }, notice, banner });
    }

    /** Das Panel für Texte, Namen und Kanäle - erreichbar über /einstellungen („Tryouts“), dort darf es nur, wer „Server verwalten“ hat. */
    async Panel(guild: Guild, member: GuildMember) {
        if (!this.IsAdmin(guild, member)) throw new TeamError("Die Texte ändern darf nur, wer „Server verwalten“ hat.");

        return TryoutPanelMessage((await this.client.teamService.Settings(guild.id)).tryout, "channel");
    }

    /* ----------------------------------------------------------
       Knöpfe, Auswahl und Fenster
       ---------------------------------------------------------- */
    /**
     * Die Schnellknöpfe der angepinnten Info (J-0055). Alle sehen alle Knöpfe; „Tryout anlegen“ ist nur für Führung und
     * Server-Team, die anderen bekommen eine ephemere Absage. Die Antworten sind immer nur für die Person.
     */
    private async Quick(interaction: TryoutInteraction, quick: TryoutQuick, guild: Guild, member: GuildMember): Promise<void> {
        switch (quick) {
            case "new": {
                if (!interaction.isButton()) return;

                const teams = await this.TeamsFor(guild, member);

                if (!teams.length) throw new TeamError("Tryouts anlegen dürfen nur Captain, Co-Captain und Manager des Teams sowie das Server-Team.");

                // Über 25 Teams passt nicht alles ins Auswahlfeld: das Team dieses Kanals und die eigenen zuerst, dazu der Hinweis auf /tryout add.
                const shown = ModalTeams(teams, { userId: member.id, channelId: interaction.channelId });

                return void (await interaction.showModal(TryoutNewModal(shown.teams.map((team) => ({ id: team.id, name: team.name })), shown.more)));
            }

            case "modal": {
                if (!interaction.isModalSubmit()) return;

                const teamId = Number(interaction.fields.getStringSelectValues("team")[0]);
                const target = interaction.fields.getSelectedMembers("user")?.first();

                if (!target) throw new TeamError("Diese Person ist nicht auf dem Server.");

                // Anlegen dauert (Kanal, Rechte, Thread, Mitglieder): erst antworten, dann arbeiten. Start prüft die Rechte noch einmal.
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                const { thread, look, warning } = await this.Start(guild, { teamId, target: target as GuildMember, staff: member });

                return void (await interaction.editReply(this.Edit(TryoutCreatedMessage(look, thread.url, warning)) as never));
            }

            case "list":
                return void (await (interaction as ButtonInteraction).reply((await this.ListFor(guild, member)) as never));

            // Alte Nachrichten tragen den Knopf noch: kurzer Hinweis (ephemer, über die TeamError-Antwort in Handle), kein Absturz.
            case "absent":
                throw new TeamError("Diesen Knopf gibt es nicht mehr. Abmelden geht mit /abmelden, deine Abmeldungen siehst du mit /abmeldungen.");

            case "matchups":
                throw new TeamError("Diesen Knopf gibt es nicht mehr. Matchups findest du mit /matchup.");
        }
    }

    async Handle(interaction: TryoutInteraction): Promise<void> {
        const quick = ReadTryoutQuick(interaction.customId);
        const listRef = ReadTryoutListId(interaction.customId);
        const takeRef = ReadTryoutTakeId(interaction.customId);
        const historyRef = ReadTryoutHistoryId(interaction.customId);
        const ref = listRef || quick || takeRef || historyRef ? null : ReadTryoutId(interaction.customId);
        const guild = interaction.guild;
        const member = interaction.member as GuildMember | null;

        if ((!ref && !listRef && !quick && !takeRef && !historyRef) || !guild || !member || !("permissions" in member)) return;

        const say = (text: string, tone: "ok" | "warn" | "info" = "info") => TryoutNote(text, tone);

        try {
            if (quick) return await this.Quick(interaction, quick, guild, member);
            if (listRef) return await this.Listed(interaction, listRef, guild, member);
            if (takeRef) return await this.Taken(interaction, takeRef, guild, member);
            if (historyRef) return await this.Paged(interaction, historyRef, guild, member);

            if (!ref) return;

            switch (ref.action) {
                // Knopf „Tryout beenden“ (Thread) und „Sofort beenden“: das Fenster fragt Ergebnis und Grund. Das Recht prüft EndModalFor, beim Absenden noch einmal EndWith.
                case "end": {
                    if (!interaction.isButton()) return;

                    return void (await interaction.showModal(await this.EndModalFor(guild, member, ref.id)));
                }

                case "endmodal": {
                    if (!interaction.isModalSubmit()) return;

                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                    const picked = ((): string | undefined => {
                        try {
                            return interaction.fields.getStringSelectValues("result")[0];
                        } catch {
                            return undefined;
                        }
                    })();
                    const reason = ((): string => {
                        try {
                            return interaction.fields.getTextInputValue("reason");
                        } catch {
                            return "";
                        }
                    })();

                    return void (await interaction.editReply(this.Edit(await this.EndWith(guild, member, { tryoutId: ref.id, result: picked, reason }))));
                }

                default:
                    return await this.Panelled(interaction, ref, guild, member);
            }
        } catch (error) {
            if (error instanceof TeamError) {
                const note = say(error.message, "warn");

                if (interaction.deferred || interaction.replied) await interaction.editReply(this.Edit(note) as never).catch(() => undefined);
                else await interaction.reply(note as never).catch(() => undefined);

                return;
            }

            throw error;
        }
    }

    /**
     * Die Liste bedienen: Seite, Team-Filter, Thread zeigen, Rückfrage und Beenden. Nur wer die Liste
     * aufgerufen hat, darf sie bedienen; die Rechte werden bei jedem Schritt neu geprüft (Visible).
     */
    private async Listed(interaction: TryoutInteraction, ref: NonNullable<ReturnType<typeof ReadTryoutListId>>, guild: Guild, member: GuildMember): Promise<void> {
        if (ref.owner !== member.id) return void (await interaction.reply(TryoutNote("Das ist nicht deine Liste. Öffne mit /tryout list deine eigene.", "warn") as never));
        if (interaction.isModalSubmit() || interaction.isRoleSelectMenu()) return;

        const view: ITryoutListView = { owner: member.id, page: ref.page, teamId: ref.teamId };
        const show = async (next: Partial<ITryoutListView>, notice?: string) => this.ListEdit(await this.ListFor(guild, member, { ...view, ...next }, notice));
        const picked = interaction.isStringSelectMenu() && /^[0-9]{1,10}$/.test(interaction.values[0] ?? "") ? Number(interaction.values[0]) : null;
        const update = async (payload: never) => void (await (interaction as ButtonInteraction | StringSelectMenuInteraction).update(payload));

        switch (ref.op) {
            case "page":
                return await update(await show({ page: ref.page }));

            case "team":
                return await update(await show({ page: 1, teamId: picked ?? 0 }));

            case "back": {
                const entry = ref.id === null ? undefined : (await this.Visible(guild, member)).find((item) => item.id === ref.id);

                return await update(this.ListEdit(TryoutAnswerMessage(entry ? TryoutKeptText(entry) : "Abgebrochen.")));
            }

            case "thread":
            case "end": {
                const entry = picked === null ? undefined : (await this.Visible(guild, member)).find((item) => item.id === picked);

                if (!entry) return await update(await show({}, "⚠ Dieses Tryout läuft nicht mehr oder du darfst es nicht verwalten."));
                if (ref.op === "thread") return await update(await show({}, `🧵 Thread von **${Name(entry.userName)}**: <#${entry.threadId}>`));

                return await update(this.ListEdit(TryoutAskMessage(entry, view)));
            }

            case "do": {
                if (!interaction.isButton()) return;

                const entry = ref.id === null ? undefined : (await this.Visible(guild, member)).find((item) => item.id === ref.id);

                if (!entry) return await update(this.ListEdit(TryoutAnswerMessage("⚠ Dieses Tryout läuft nicht mehr oder du darfst es nicht verwalten.")));

                // Wie überall: Ergebnis und Grund fragt das Fenster. Die Rückfrage bleibt stehen; ein zweiter Versuch sagt „läuft nicht mehr“.
                return void (await interaction.showModal(await this.EndModalFor(guild, member, entry.id)));
            }
        }
    }

    /** Die Angaben für das Übernahme-Panel eines beendeten Tryouts; wirft TeamError, wenn es das Panel nicht (mehr) geben darf. */
    private async TakeoverEntry(guild: Guild, member: GuildMember, id: number): Promise<{ id: number; userId: string; userName: string; teamName: string }> {
        const { settings, teams } = await this.Open(guild);
        const tryout = await this.client.teamTryouts.Get(id);
        const team = tryout ? teams.find((entry) => entry.id === tryout.teamId) : undefined;

        if (!tryout || tryout.guildId !== guild.id || !team || tryout.endedAt === null || tryout.result !== "accepted") throw new TeamError("Dieses Tryout gibt es nicht oder es wurde nicht übernommen.");
        if (!MayTakeOver(team, member.id, IsServerTeam(guild, member, settings.staffRoles))) throw new TeamError("Dafür hast du kein Recht.");

        return { id: tryout.id, userId: tryout.userId, userName: await this.NameOf(guild, tryout.userId), teamName: team.name };
    }

    /** Das Übernahme-Panel bedienen: Rolle wählen (Panel neu), „In Kader übernehmen“ (Takeover), „Später“. Die Rechte prüft der Server bei jedem Schritt. */
    private async Taken(interaction: TryoutInteraction, ref: NonNullable<ReturnType<typeof ReadTryoutTakeId>>, guild: Guild, member: GuildMember): Promise<void> {
        if (ref.op === "sel") {
            if (!interaction.isStringSelectMenu()) return;

            const role = ReadTakeoverRole(interaction.values[0]) ?? ref.role;

            return void (await interaction.update(this.Edit(TryoutTakeoverMessage(await this.TakeoverEntry(guild, member, ref.id), role)) as never));
        }

        if (!interaction.isButton()) return;

        if (ref.op === "later") return void (await interaction.update(this.Edit(TryoutNote("Okay. Trag die Person später über das Team-Menü in den Kader ein.", "info")) as never));

        await interaction.deferUpdate();

        const done = await this.Takeover(guild, { tryoutId: ref.id, role: ref.role, staff: member });

        await interaction.editReply(this.Edit(TryoutNote(`<@${done.userId}> steht jetzt im Kader von **${Name(done.team.name)}** (${TRYOUT_TAKEOVER_LABELS[ref.role]}).`, "ok")) as never);
    }

    /** Im Verlauf blättern; nur wer ihn aufgerufen hat. */
    private async Paged(interaction: TryoutInteraction, ref: ITryoutHistoryView, guild: Guild, member: GuildMember): Promise<void> {
        if (ref.owner !== member.id) return void (await interaction.reply(TryoutNote("Das ist nicht dein Verlauf. Öffne mit /tryout history deinen eigenen.", "warn") as never));
        if (!interaction.isButton()) return;

        await interaction.update(this.Edit(await this.History(guild, member, ref)) as never);
    }

    /** Wie Edit, für die Liste: die Dateien der Nachricht werden ersetzt - mit Banner das neue, ohne Banner (Rückfrage, Bestätigung) keine. */
    private ListEdit(payload: { flags: number; files?: unknown[] }): never {
        return { ...(this.Edit(payload) as object), files: payload.files ?? [], attachments: [] } as never;
    }

    /** Antworten bearbeiten kennen keine Ephemeral-Flags. */
    private Edit(payload: { flags: number }): never {
        return { ...payload, flags: payload.flags & ~MessageFlags.Ephemeral } as never;
    }

    private async Panelled(interaction: TryoutInteraction, ref: NonNullable<ReturnType<typeof ReadTryoutId>>, guild: Guild, member: GuildMember): Promise<void> {
        if (!this.IsAdmin(guild, member)) return void (await interaction.reply(TryoutNote("Die Texte ändern darf nur, wer „Server verwalten“ hat.", "warn") as never));

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;
        const kind: TryoutMessageKind = ref.kind ?? "channel";
        const panel = (next: ITryoutSettings, shown: TryoutMessageKind = kind) => this.Edit(TryoutPanelMessage(next, shown));

        if (ref.action === "sel" && interaction.isStringSelectMenu()) {
            const picked: TryoutMessageKind = interaction.values[0] === "thread" ? "thread" : "channel";

            return void (await interaction.update(panel(settings, picked) as never));
        }

        if (ref.action === "edit" && interaction.isButton()) return void (await interaction.showModal(TryoutModal(kind, settings)));

        if (ref.action === "preview" && interaction.isButton()) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const look: ITryoutLook = {
                tryoutId: 0,
                userId: member.id,
                userName: member.displayName,
                userAvatar: member.displayAvatarURL({ extension: "png", size: 128 }),
                teamName: "Team Phoenix",
                staffId: member.id,
                staffName: member.displayName,
                server: guild.name,
                since: Date.now(),
                threadId: interaction.channelId ?? "0",
                mentions: { users: [member.id], roles: [], members: [], more: 0 },
                activeCount: 2,
            };
            const banner = kind === "channel" ? ChannelBanner(look, settings) : kind === "thread" ? ThreadBanner(look, settings) : null;
            const image = banner ? await this.Image(banner, kind === "thread" ? "thread" : "channel") : null;

            return void (await interaction.editReply(this.Edit(await TryoutPreviewMessage(this.client, settings, kind, look, image)) as never));
        }

        if (ref.action === "reset" && interaction.isButton()) {
            const next = await this.SaveMessage(guild, member, kind, DefaultTryoutMessages()[kind]);

            return void (await interaction.update(panel(next) as never));
        }

        if (ref.action === "modal" && interaction.isModalSubmit()) {
            const text = (id: string) => interaction.fields.getTextInputValue(id);
            const fields = TryoutFields(kind, settings, text);
            const problem = TryoutTextProblem(fields);

            // Zu viel Text: nichts speichern, klar sagen warum (sonst bliebe still der alte Text).
            if (problem) throw new TeamError(problem);

            const next = await this.SaveMessage(guild, member, kind, fields);
            const ask = kind === "channel";

            // Kanal-Nachricht: erst fragen, ob der Kanal gleich neu geschrieben werden soll.
            if (interaction.isFromMessage()) {
                await interaction.update(panel(next) as never);
            } else {
                await interaction.reply(TryoutPanelMessage(next, kind) as never);
            }

            if (ask) await interaction.followUp(TryoutSavedMessage() as never);

            return;
        }

        if (ref.action === "refresh" && interaction.isButton()) {
            await interaction.deferUpdate();

            const updated = await this.RefreshInfos(guild);

            return void (await interaction.editReply(this.Edit(TryoutNote(updated ? `Im Kanal aktualisiert (${updated} ${updated === 1 ? "Team" : "Teams"}).` : "Es gibt keinen Tryout-Kanal zum Aktualisieren.", updated ? "ok" : "warn")) as never));
        }

        // J-0049 (Nachtrag): vorhandene Kanäle auf den Stand der Vorlagen bringen, nichts doppelt anlegen.
        if (ref.action === "chupdate" && interaction.isButton()) {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const result = await this.UpdateChannels(guild);
            const icon = { created: "✅ angelegt", renamed: "✅ umbenannt", unchanged: "✔ unverändert", error: "⚠ Fehler", pending: "⏳ wartet (Rate-Limit)" } as const;
            const teamLines = result.teams.slice(0, 20).map((entry) => `${icon[entry.status]} · ${entry.teamName}${entry.status === "error" || entry.status === "pending" ? `: ${entry.detail}` : ""}`);
            const lines = [
                result.teams.length ? `Kanäle aktualisiert: ${result.created} neu, ${result.renamed} Namen/Themen geändert, ${result.updated} Info-Nachrichten.` : "Es gibt kein Team für Tryout-Kanäle.",
                ...teamLines,
                result.teams.length > 20 ? `… und ${result.teams.length - 20} weitere Teams` : "",
                result.teams.some((entry) => entry.status === "error" || entry.status === "pending") ? "Was offen blieb, holt der Bot beim nächsten Lauf (alle 10 Minuten) nach." : "",
            ].filter(Boolean);

            return void (await interaction.editReply(this.Edit(TryoutNote(lines.join("\n"), result.problems.length ? "warn" : "ok")) as never));
        }

        // J-0049: Namen von Kanal und Thread.
        if (ref.action === "names" && interaction.isButton()) return void (await interaction.update(this.Edit(TryoutNamesMessage(settings.names, undefined, kind)) as never));
        if (ref.action === "nback" && interaction.isButton()) return void (await interaction.update(panel(settings, kind === "thread" ? "thread" : "channel") as never));
        if (ref.action === "nedit" && interaction.isButton()) return void (await interaction.showModal(TryoutNamesModal(settings.names, kind)));

        if ((ref.action === "nreset" && interaction.isButton()) || (ref.action === "nmodal" && interaction.isModalSubmit())) {
            const asked = ref.action === "nreset" ? DefaultTryoutNames() : Object.fromEntries(TRYOUT_NAME_KINDS.map((key) => [key, (interaction as ModalSubmitInteraction).fields.getTextInputValue(key)]));
            const bad = TRYOUT_NAME_KINDS.flatMap((key) => UnknownNamePlaceholders(asked[key] ?? "", key).map((name) => `{${name}} (${TRYOUT_NAME_LABELS[key]})`));

            // Unbekannte Platzhalter nicht still verschlucken: nichts speichern, sagen warum.
            if (bad.length) throw new TeamError(`Diese Platzhalter kenne ich nicht: ${bad.join(", ")}. Es wurde nichts gespeichert.`);

            if (interaction.isModalSubmit() && !interaction.isFromMessage()) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            else await interaction.deferUpdate();

            const saved = await this.client.teamService.SaveSettings(guild, { tryout: { names: asked } }, member);
            const result = await this.RenameAll(guild, settings.names, saved.tryout.names).catch((error) => ({ renamed: 0, problems: [`Das Umbenennen hat nicht geklappt: ${String(error)}`] }));
            const note = [result.renamed ? `✅ ${result.renamed} ${result.renamed === 1 ? "Name" : "Namen"} in Discord geändert.` : "", ...result.problems.map((problem) => `⚠ ${problem}`)].filter(Boolean).join("\n");

            return void (await interaction.editReply(this.Edit(TryoutNamesMessage(saved.tryout.names, note || undefined, kind)) as never));
        }

        if (ref.action === "later" && interaction.isButton()) {
            return void (await interaction.update(this.Edit(TryoutNote("Gespeichert. Der Kanal ändert sich, sobald ein Tryout startet oder endet.", "ok")) as never));
        }

        await this.Pinged(interaction, ref.action, guild, member, settings);
    }

    /** Der Name der Rolle für die Anzeige, falls sie noch steht. */
    private RoleName(guild: Guild, id: string | null): string | null {
        return id ? (guild.roles.cache.get(id)?.name ?? null) : null;
    }

    /** Das Pings-Panel: Person an/aus, Team, zusätzliche Rolle, Zurück. */
    private async Pinged(interaction: TryoutInteraction, action: string, guild: Guild, member: GuildMember, settings: ITryoutSettings): Promise<void> {
        if (!["pings", "pperson", "pteam", "prole", "pback"].includes(action)) return;

        if (action === "pback") return void (await (interaction as ButtonInteraction).update(this.Edit(TryoutPanelMessage(settings, "thread")) as never));

        let pings: ITryoutPings = settings.pings;

        if (action === "pperson" && interaction.isButton()) pings = { ...pings, person: !pings.person };
        else if (action === "pteam" && interaction.isStringSelectMenu()) pings = { ...pings, team: TRYOUT_TEAM_PINGS.find((entry) => entry === interaction.values[0]) ?? pings.team };
        else if (action === "prole" && interaction.isRoleSelectMenu()) {
            if (interaction.values[0] === guild.id) throw new TeamError("@everyone kann keine Ping-Rolle sein. Wähle eine eigene Rolle.");

            pings = { ...pings, extraRole: interaction.values[0] ?? null };
        }

        if (pings !== settings.pings) {
            const saved = await this.client.teamService.SaveSettings(guild, { tryout: { pings } }, member);

            pings = saved.tryout.pings;
        }

        await (interaction as ButtonInteraction).update(this.Edit(TryoutPingsMessage(pings, this.RoleName(guild, pings.extraRole))) as never);
    }

    /**
     * Test-Thread-Nachricht (Dashboard): schickt der Person die Thread-Nachricht per DM, so wie
     * sie im Thread aussähe - mit Beispielwerten und ohne echte Erwähnungen.
     */
    async SendTest(guild: Guild, member: GuildMember): Promise<void> {
        const now = Date.now();

        if ((this.testedAt.get(member.id) ?? 0) > now) throw new TeamError("Bitte kurz warten.");

        this.testedAt.set(member.id, now + TEST_WAIT_MS);

        for (const [id, until] of this.testedAt) if (until <= now) this.testedAt.delete(id);

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;
        const look: ITryoutLook = {
            tryoutId: 0,
            userId: member.id,
            userName: member.displayName,
            userAvatar: member.displayAvatarURL({ extension: "png", size: 128 }),
            teamName: "Team Phoenix",
            staffId: member.id,
            staffName: member.displayName,
            server: guild.name,
            since: Date.now(),
            threadId: "0",
            mentions: { users: [member.id], roles: [], members: [], more: 0 },
            activeCount: 2,
        };
        const payload = await TryoutThreadMessage(this.client, look, settings, await this.Image(ThreadBanner(look, settings), "thread"), { ping: false });

        try {
            await member.send({ ...payload, flags: payload.flags & ~MessageFlags.Ephemeral, allowedMentions: { parse: [] } } as never);
        } catch {
            throw new TeamError("Ich konnte dir keine Direktnachricht schicken. Erlaube Direktnachrichten von Servermitgliedern.");
        }
    }

    /** Speichert einen Text über denselben Weg wie das Dashboard (Grenzen, Säubern). */
    private async SaveMessage(guild: Guild, member: GuildMember, kind: TryoutMessageKind, text: unknown): Promise<ITryoutSettings> {
        const saved = await this.client.teamService.SaveSettings(guild, { tryout: { messages: { [kind]: text } } }, member);

        return saved.tryout;
    }
}

type ITeamSettingsTryout = ITryoutSettings;

export { TRYOUT_PREFIX };

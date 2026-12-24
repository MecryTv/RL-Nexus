import { AttachmentBuilder, ButtonInteraction, ChannelType, Guild, GuildMember, InteractionEditReplyOptions, InteractionReplyOptions, Message, MessageCreateOptions, MessageEditOptions, MessageFlags, ModalSubmitInteraction, PermissionFlagsBits, SendableChannels } from "discord.js";
import BotClient from "../client/BotClient";
import { AlreadyReply, AskDm, ClosedNote, DoneReply, EPIC_FIELD, EpicErrorDm, ErrorDm, FailedReply, GoneReply, PeakModal, ReminderDm, SavedDm, TooManyReply } from "../builder/PeakAskView";
import { PEAK_ATTEMPTS, PEAK_DM_CLOSED, PEAK_DM_GAP_MS, PEAK_KEEP_MS, PEAK_REMIND_AFTER_MS, PEAK_WINDOW_MS } from "../constants/PeakAsk";
import { IPeakAsk } from "../interfaces/services/teams/IPeakAsk";
import { ITeamWelcomeData, PeakValue, RenderTeamWelcomeCard, TeamWelcomeAlt, TeamWelcomeText } from "../builder/TeamWelcomeCard";
import { MMR_MAX, MMR_MIN, RANK_MODES, RankMode } from "../constants/RankTable";
import { ROLE_LABELS, UsedSlots } from "../constants/Teams";
import { ITeam, ITeamPlayer, ITeamSettings, PlaylistSlot } from "../interfaces/services/teams/ITeams";
import { AskedModes, Complete, EpicOf, ParseEpic, ParsePeaks, PeaksOf, RatingEntry } from "./teams/PeakAsk";
import logger from "../utils/logger";
import { PrimeError } from "./PrimeService";
import GuildThrottle from "../utils/guildthrottle";
import TraceLog from "../utils/tracelog";

/** Länger als das darf das Rendern der Willkommenskarte nicht dauern (K9): dann geht der Text ohne Bild raus. */
const RENDER_TIMEOUT_MS = 3000;

/** Was PeakAskService von der Karte braucht. */
export interface IWelcomeRenderer {
    RenderTeamWelcomeCard(data: ITeamWelcomeData): Promise<Buffer>;
    TeamWelcomeAlt(data: ITeamWelcomeData): string;
    TeamWelcomeText(data: ITeamWelcomeData): string;
}

/** Nur Bilder von Discords CDN gehen als Adresse an die Karte - nie etwas, das jemand eingetragen hat. */
function AvatarOf(member: GuildMember | undefined): string | null {
    const url = typeof member?.displayAvatarURL === "function" ? member.displayAvatarURL({ extension: "png", size: 128 }) : null;

    return url && url.startsWith("https://cdn.discordapp.com/") ? url : null;
}

/** Peak je Modus für die Karte: nur Werte von MMR_MIN bis MMR_MAX, sonst der Grund. */
function CardPeaks(peaks: Record<PlaylistSlot, number | null>, modes: readonly PlaylistSlot[]): Record<RankMode, PeakValue> {
    const out = {} as Record<RankMode, PeakValue>;

    for (const mode of RANK_MODES) {
        const value = peaks[mode];

        out[mode] = typeof value === "number" && Number.isInteger(value) && value >= MMR_MIN && value <= MMR_MAX ? value : modes.includes(mode) ? "nicht eingetragen" : "nicht gefragt";
    }

    return out;
}

type PeakInteraction = ButtonInteraction | ModalSubmitInteraction;

/** Was zu einer Frage gehört, frisch gelesen. */
interface IContext {
    guild: Guild;
    settings: ITeamSettings;
    modes: PlaylistSlot[];
    /** Teams der Frage, in denen die Person noch steht. */
    teams: ITeam[];
    entries: ITeamPlayer[];
    peaks: Record<PlaylistSlot, number | null>;
    /** J-0073: Der Epic-Schritt ist offen (Prime ist eingerichtet, kein Konto verknüpft, kein bestätigter Name im Kader). */
    epicOpen: boolean;
}

/**
 * Peak-DM (J-0072): Wer per Team-Rolle in den Kader kommt, bekommt eine DM mit Knopf und Fenster für seine Peak Ranks.
 * Danach geht die Willkommenskarte in den Team-Kanal und wird nach der Eingabe bearbeitet. Siehe docs/Teams.md.
 */
export default class PeakAskService {
    private readonly client: BotClient;
    /** Ungültige Eingaben im Fenster je Person - nach PEAK_ATTEMPTS ist die Eingabe für PEAK_WINDOW_MS gesperrt. */
    private readonly invalid = new Map<string, number[]>();
    /** Fragen, deren Fenster gerade verarbeitet wird: zweimal Absenden trägt nicht zweimal ein. */
    private readonly busy = new Set<number>();
    /** Zuletzt eingegebene Werte nach einem Fehler, für das Vorbelegen. */
    private readonly lastInput = new Map<number, Partial<Record<PlaylistSlot, string>>>();
    /** Zuletzt eingegebener Epic-Name nach einem Fehler, fürs Vorbelegen. */
    private readonly lastEpic = new Map<number, string>();
    /** DMs und Willkommenskarten je Server nacheinander, mit Pause und Obergrenze. */
    readonly throttle = new GuildThrottle();
    /** Spuren, wenn keine DM geht (J-0073), je Person höchstens alle 10 Minuten. */
    private readonly trace = new TraceLog();
    /** Die Karte aus builder/TeamWelcomeCard.ts. Die Prüfung ersetzt das Zeichnen durch eine Attrappe. */
    Renderer: () => Promise<IWelcomeRenderer | null> = async () => ({ RenderTeamWelcomeCard, TeamWelcomeAlt, TeamWelcomeText });

    constructor(client: BotClient) {
        this.client = client;
    }

    /* ----------------------------------------------------------
       Eintrag durch Staff (J-0075)
       ---------------------------------------------------------- */
    /** Steht für die Person alles da (Pflicht-Peaks und Epic-Name)? entries: ihre Einträge auf diesem Server; fehlt es, werden sie gelesen. */
    async IsComplete(guildId: string, userId: string, entries?: readonly ITeamPlayer[]): Promise<boolean> {
        const settings = await this.client.teamService.Settings(guildId);
        const all = entries ?? (await this.client.teamService.Teams(guildId)).flatMap((team) => team.players.filter((player) => player.discordId === userId));

        return Complete(AskedModes(settings.mmr), PeaksOf(all), await this.EpicOpen(guildId, userId, all));
    }

    /**
     * J-0075: Was der Person noch fehlt, bevor sie offiziell wird: Pflicht-Peaks (je Modus) und der Epic-Name. Die Bestätigung im
     * Kontextmenü nennt es vorher, die DM danach. entries: ihre Einträge auf diesem Server; fehlt es, werden sie gelesen.
     */
    async Missing(guildId: string, userId: string, entries?: readonly ITeamPlayer[]): Promise<{ modes: PlaylistSlot[]; epic: boolean }> {
        const settings = await this.client.teamService.Settings(guildId);
        const all = entries ?? (await this.client.teamService.Teams(guildId)).flatMap((team) => team.players.filter((player) => player.discordId === userId));
        const peaks = PeaksOf(all);

        return { modes: AskedModes(settings.mmr).filter((slot) => typeof peaks[slot] !== "number"), epic: await this.EpicOpen(guildId, userId, all) };
    }

    /**
     * Jemand wurde von Staff eingetragen (TeamService.AddByStaff). Stehen alle Pflicht-Peaks und der Epic-Name, kommt die
     * Willkommenskarte sofort und es geht keine DM raus ("card"). Sonst bekommt die Person die DM (der Eintrag ist ausstehend,
     * die Team-Rolle kommt erst nach der Eingabe). Gibt zurück, was passiert ist: "sent", "closed" (DMs zu: Hinweis im Team-Kanal,
     * der Eintrag bleibt ausstehend), "failed" (DM nicht zugestellt), "none" (schon gefragt, keine zweite DM).
     */
    async Joined(guild: Guild, member: GuildMember, results: { team: ITeam; entry: ITeamPlayer }[], by?: string): Promise<"card" | "sent" | "closed" | "failed" | "none"> {
        const now = Date.now();
        const settings = await this.client.teamService.Settings(guild.id);
        const modes = AskedModes(settings.mmr);
        const peaks = PeaksOf(results.map((result) => result.entry));
        const epicOpen = await this.EpicOpen(guild.id, member.id, results.map((result) => result.entry));
        const complete = Complete(modes, peaks, epicOpen);

        let { ask } = await this.client.teamPeakAsks.Add(guild.id, member.id, results[0].team.id, now);
        const teamIds = [...new Set([...ask.teamIds, ...results.map((result) => result.team.id)])];

        // Ein neuer Eintrag bekommt immer Karten (auch wenn die Frage früher cards = 0 hatte). Eine Person, die ausgetragen war und wiederkommt, ist wieder offen.
        await this.client.teamPeakAsks.Save(ask.id, { teamIds, closedAt: null, ...(ask.cards ? {} : { cards: true }) });
        ask = { ...ask, teamIds, closedAt: null, cards: true };

        const needsDm = (current: IPeakAsk): boolean => !complete && (current.dmAt === null || ((current.doneAt !== null || current.closedAt !== null) && now - (current.dmAt ?? 0) >= PEAK_DM_GAP_MS));

        if (complete && ask.doneAt === null) {
            await this.client.teamPeakAsks.Save(ask.id, { doneAt: now });
            ask = { ...ask, doneAt: now };
        }

        // DM und Karte gehen über die Drossel des Servers. Die Einträge im Kader sind da längst gespeichert.
        // Die Sperre „eine Frage je Person“ gilt erst im Auftrag, mit frischem Stand.
        const askId = ask.id;
        const teams = results.map((result) => result.team);
        const items = results.map((result) => ({ team: result.team, name: member.displayName || result.entry.name }));
        let outcome: "card" | "sent" | "closed" | "failed" | "none" = "none";

        await this.throttle.Run(guild.id, async () => {
            let fresh = (await this.client.teamPeakAsks.Of(guild.id, member.id)) ?? ask;

            // Ein neuer Eintrag nimmt einen Platzhalter ohne Karte weg: dort kommt jetzt eine Karte.
            const marked = { ...fresh.welcomes };

            for (const { team } of results) if (marked[String(team.id)] && !marked[String(team.id)].messageId) delete marked[String(team.id)];

            if (JSON.stringify(marked) !== JSON.stringify(fresh.welcomes)) {
                await this.client.teamPeakAsks.Save(askId, { welcomes: marked });
                fresh = { ...fresh, welcomes: marked };
            }

            // Alles steht schon: Karte sofort, keine DM.
            if (complete) {
                await this.PostWelcomes(guild, settings, askId, member, items, peaks, modes, this.Rating(settings, results.map((result) => result.entry), peaks), true);
                this.trace.Write("debug", `nodm:${guild.id}:${member.id}`, `🎮 Peak-DM auf ${guild.id}: ${member.id} keine DM, Peaks sind vollständig, Karte sofort`);
                outcome = "card";

                return;
            }

            if (!needsDm(fresh)) return void this.trace.Write("debug", `nodm:${guild.id}:${member.id}`, `🎮 Peak-DM auf ${guild.id}: ${member.id} keine DM, ${fresh.dmAt !== null ? "schon gefragt" : "Sperre"}`);

            await this.throttle.Pause();
            // Zwischen Frage und DM kann eine zweite Auslösung dieselbe DM schon geschickt haben: noch einmal lesen.
            const latest = (await this.client.teamPeakAsks.Of(guild.id, member.id)) ?? fresh;

            if (!needsDm(latest)) return void this.trace.Write("debug", `nodm2:${guild.id}:${member.id}`, `🎮 Peak-DM auf ${guild.id}: ${member.id} schon gefragt (zweite Auslösung), keine zweite DM`);

            // Geschlossene DMs: Der Eintrag bleibt ausstehend (keine Rolle, keine Karte), im Team-Kanal steht ein Hinweis.
            outcome = await this.Ask(guild, member, latest, teams, modes, settings, epicOpen, peaks, by, results[0].entry.role);
        });

        return outcome;
    }

    /**
     * Prüft die ausstehenden Einträge eines Teams: wer inzwischen alles hat (etwa weil der Captain die Peaks im Dashboard eingetragen
     * hat), wird offiziell (Rolle) und bekommt die Willkommenskarte. Ein zweiter Aufruf tut nichts mehr.
     */
    async Settle(guild: Guild, team: ITeam): Promise<void> {
        for (const userId of new Set(team.players.filter((player) => player.pending && player.discordId).map((player) => player.discordId!))) {
            if (!(await this.IsComplete(guild.id, userId))) continue;

            const member = await guild.members.fetch(userId).catch(() => null);

            if (!member) continue;

            const { teams } = await this.client.teamService.Activate(guild, userId);

            if (!teams.length) continue;

            await this.client.teamPeakAsks.Save((await this.client.teamPeakAsks.Add(guild.id, userId, teams[0].id, Date.now())).ask.id, { closedAt: null });
            await this.Joined(guild, member, teams.map((entry) => ({ team: entry, entry: entry.players.find((player) => player.discordId === userId)! })));
        }
    }

    /** Jemand wurde per Rollenentzug ausgetragen: ohne Team bleibt die Frage zu. */
    async Left(guild: Guild, userId: string, teams: ITeam[]): Promise<void> {
        const ask = await this.client.teamPeakAsks.Of(guild.id, userId);

        if (!ask) return;

        const gone = new Set(teams.map((team) => team.id));
        const rest = ask.teamIds.filter((id) => !gone.has(id));

        // Ist das letzte Team weg, bleibt die Liste stehen: der alte Knopf kann dann noch das Team nennen.
        await this.client.teamPeakAsks.Save(ask.id, rest.length ? { teamIds: rest } : { closedAt: Date.now() });
    }

    /* ----------------------------------------------------------
       DM
       ---------------------------------------------------------- */
    private async Ask(guild: Guild, member: GuildMember, ask: IPeakAsk, teams: ITeam[], modes: PlaylistSlot[], settings: ITeamSettings, epic: boolean, peaks: Partial<Record<PlaylistSlot, number | null>> = {}, by?: string, role?: ITeamPlayer["role"]): Promise<"sent" | "closed" | "failed"> {
        const all = await this.TeamsOf(guild.id, ask.teamIds, member.id);
        const names = (all.length ? all : teams).map((team) => team.name);

        try {
            const sent = await member.user.send(AskDm({ askId: ask.id, teams: names, server: guild.name, modes, cards: ask.cards, epic, missing: modes.filter((slot) => typeof peaks[slot] !== "number"), ...(by ? { by } : {}), ...(role ? { roleLabel: ROLE_LABELS[role] } : {}) }));

            await this.client.teamPeakAsks.Save(ask.id, { dmAt: Date.now(), dmFailed: false, doneAt: null, closedAt: null, remindedAt: null, channelId: sent.channelId, messageId: sent.id });

            return "sent";
        } catch (error) {
            // Geschlossene DMs sind ein erwarteter Fall: kein Fehler fürs Log, keine DM an den Captain, nur ein Hinweis im Team-Kanal.
            // Alles andere (Netz, Rate-Limit, Discord-Fehler) ist ein Fehler: Warnung, dmAt bleibt leer - die nächste Vergabe fragt erneut.
            if (!PEAK_DM_CLOSED.has((error as { code?: unknown }).code)) {
                logger.warn(`🎮 Peak-DM auf ${guild.id}: ${member.id} nicht zugestellt, Staff kann es nach einer Weile erneut versuchen: ${String(error)}`);

                return "failed";
            }

            await this.client.teamPeakAsks.Save(ask.id, { dmAt: Date.now(), dmFailed: true });
            logger.info(`🎮 Peak-DM auf ${guild.id}: ${member.id} hat DMs geschlossen (dmFailed gesetzt)${this.WelcomeChannel(guild, settings, teams[0]) ? ", Hinweis im Team-Kanal" : ", kein Team-Kanal für einen Hinweis"}`);

            const channel = this.WelcomeChannel(guild, settings, teams[0]);

            if (channel) await channel.send(ClosedNote()).catch(() => undefined);

            return "closed";
        }
    }

    /** Stündlich: Erinnerungen nach 3 Tagen, danach aufräumen. */
    async Tick(now: number): Promise<void> {
        for (const ask of await this.client.teamPeakAsks.RemindDue(now - PEAK_REMIND_AFTER_MS)) {
            try {
                await this.Remind(ask, now);
            } catch (error) {
                logger.warn(`🎮 Peak-Erinnerung ${ask.id}: ${String(error)}`);
            }
        }

        await this.client.teamPeakAsks.Prune(now - PEAK_KEEP_MS);
    }

    private async Remind(ask: IPeakAsk, now: number): Promise<void> {
        const context = await this.Context(ask);

        // Nicht mehr im Team: die Erinnerung entfällt. Peaks stehen schon: auch.
        if (!context || !context.teams.length) return void (await this.client.teamPeakAsks.Save(ask.id, { closedAt: now }));
        const epic = this.EpicRequired(ask, context);

        // J-0075: Ausstehende sind erst mit Peaks und Epic-Namen offiziell - bis dahin keine Karte, auch nicht nach Ablauf der Frage.
        const waiting = context.entries.some((entry) => entry.pending);

        // Alles steht schon (etwa vom Captain im Dashboard eingetragen): erledigt, Ausstehende werden offiziell, und die Karte kommt, falls sie noch fehlt.
        if (Complete(context.modes, context.peaks, epic)) {
            await this.client.teamPeakAsks.Save(ask.id, { doneAt: now });

            if (waiting) return void (await Promise.all(context.teams.map((team) => this.Settle(context.guild, team))));

            return void (await this.CardsFor(ask, context));
        }

        // Zuerst abhaken: kommt der Tick zweimal, geht trotzdem nur eine Erinnerung raus.
        await this.client.teamPeakAsks.Save(ask.id, { remindedAt: now });
        // Die Frage ist nach 3 Tagen abgelaufen: die Karte kommt mit offenen Peaks (und wird nach einer späteren Eingabe bearbeitet) - nicht für Ausstehende.
        if (!waiting) await this.CardsFor(ask, context);

        const names = context.teams.map((team) => team.name);

        try {
            const user = await this.client.users.fetch(ask.userId);
            const sent = await user.send(ReminderDm({ askId: ask.id, teams: names, modes: context.modes, firstAt: ask.dmAt ?? ask.createdAt, epic, role: ask.cards }));

            // Nur ein Knopf offen: die alte Karte verliert ihren.
            await this.EditMessage(ask.channelId, ask.messageId, AskDm({ askId: ask.id, teams: names, server: context.guild.name, modes: context.modes, withButton: false, cards: ask.cards, epic }));
            await this.client.teamPeakAsks.Save(ask.id, { channelId: sent.channelId, messageId: sent.id });
        } catch (error) {
            if (!PEAK_DM_CLOSED.has((error as { code?: unknown }).code)) throw error;

            await this.client.teamPeakAsks.Save(ask.id, { dmFailed: true });
        }
    }

    /* ----------------------------------------------------------
       Knopf und Fenster
       ---------------------------------------------------------- */
    /** peak:ask, peak:edit und das Fenster peak:modal - nur für die Person der Frage. */
    async OnButton(interaction: PeakInteraction): Promise<void> {
        const [, action, rawId] = interaction.customId.split(":");
        const id = Number(rawId);
        const ask = Number.isInteger(id) ? await this.client.teamPeakAsks.Get(id) : null;

        if (!ask || ask.userId !== interaction.user.id) return void (await this.Reply(interaction, AlreadyReply()));

        const context = await this.Context(ask);

        if (!context || !context.teams.length) return void (await this.Gone(interaction, ask));

        const names = context.teams.map((team) => team.name);
        const epic = this.EpicRequired(ask, context);

        if (interaction.isButton()) {
            if (this.Blocked(ask.userId)) return void (await this.Reply(interaction, TooManyReply()));
            // Alles steht schon und es ist die alte Abfrage (zweiter Klick, alte DM): „Schon erledigt“.
            if (action === "ask" && Complete(context.modes, context.peaks, epic)) return void (await this.Reply(interaction, DoneReply(context.modes, context.peaks, this.Rating(context.settings, context.entries, context.peaks))));

            const values: Partial<Record<PlaylistSlot, string | number | null>> = { ...context.peaks, ...(this.lastInput.get(ask.id) ?? {}) };

            return void (await interaction.showModal(PeakModal({ askId: ask.id, teams: names, modes: context.modes, values, ...(epic ? { epic: { value: this.lastEpic.get(ask.id) ?? "" } } : {}) })));
        }

        if (this.busy.has(ask.id)) return void (await this.Reply(interaction, AlreadyReply()));
        if (this.Blocked(ask.userId)) return void (await this.Reply(interaction, TooManyReply()));

        this.busy.add(ask.id);

        try {
            await this.Submit(interaction, ask, context);
        } finally {
            this.busy.delete(ask.id);
        }
    }

    private async Submit(interaction: ModalSubmitInteraction, ask: IPeakAsk, context: IContext): Promise<void> {
        // J-0073: Zuerst der Epic-Name. Prime muss ihn frisch bestätigen, sonst wird nichts gespeichert, auch keine Peaks.
        let epic: { name: string; id: string } | undefined;

        if (this.EpicRequired(ask, context)) {
            const given = ParseEpic(this.Field(interaction, EPIC_FIELD));

            if (given === null) {
                this.NoteInvalid(ask.userId);

                return void (await this.Respond(interaction, EpicErrorDm({ askId: ask.id, kind: "empty" })));
            }

            if ("error" in given) {
                this.NoteInvalid(ask.userId);

                return void (await this.Respond(interaction, EpicErrorDm({ askId: ask.id, kind: "invalid", text: given.error })));
            }

            // Prime kann dauern, die Antwort an Discord aber nur drei Sekunden: erst bestätigen, dann prüfen.
            await this.Defer(interaction);

            let profile;

            try {
                profile = await this.client.primeService.Profile(given.name);
            } catch (error) {
                // Nur die Art des Fehlers ins Log, nie der Rohtext (kann Adressen oder Schlüssel enthalten), und nie zum Nutzer.
                logger.warn(`🎮 Peak-DM auf ${ask.guildId}: Epic-Name von ${ask.userId} nicht geprüft (Prime: ${error instanceof PrimeError ? error.type : "Fehler"})`);

                return void (await this.Respond(interaction, EpicErrorDm({ askId: ask.id, kind: "down" })));
            }

            if (profile === null) {
                this.NoteInvalid(ask.userId);
                this.lastEpic.set(ask.id, given.name);

                return void (await this.Respond(interaction, EpicErrorDm({ askId: ask.id, kind: "unknown", name: given.name })));
            }

            // Alter Stand aus dem Zwischenspeicher oder ohne Konto-ID: keine Bestätigung.
            if (profile.stale || !profile.accountId || !profile.name) {
                this.lastEpic.set(ask.id, given.name);

                return void (await this.Respond(interaction, EpicErrorDm({ askId: ask.id, kind: "down" })));
            }

            // Gehört das Konto bestätigt einer anderen Person, wird es nicht übernommen (sonst reichte ein fremder Name).
            // Kann die Datenbank nicht antworten, gilt es wie „Prüfung nicht möglich“.
            let owner: string | null;

            try {
                owner = await this.client.accounts.TrustedOwner("epic", profile.accountId, ask.guildId);
            } catch (error) {
                logger.warn(`🎮 Peak-DM auf ${ask.guildId}: Besitzer des Epic-Kontos von ${ask.userId} nicht geprüft: ${String(error)}`);

                return void (await this.Respond(interaction, EpicErrorDm({ askId: ask.id, kind: "down" })));
            }

            if (owner !== null && owner !== ask.userId) {
                this.NoteInvalid(ask.userId);
                this.lastEpic.set(ask.id, given.name);

                return void (await this.Respond(interaction, EpicErrorDm({ askId: ask.id, kind: "taken" })));
            }

            epic = { name: profile.name, id: profile.accountId };
        }

        const raw: Partial<Record<PlaylistSlot, string>> = {};

        for (const slot of context.modes) raw[slot] = this.Field(interaction, slot);

        const parsed = ParsePeaks(context.modes, raw);

        if (parsed.empty || parsed.errors.length) {
            this.NoteInvalid(ask.userId);
            this.lastInput.set(ask.id, raw);
            if (epic) this.lastEpic.set(ask.id, epic.name);

            return void (await this.Respond(interaction, ErrorDm({ askId: ask.id, errors: parsed.errors, empty: parsed.empty })));
        }

        let touched: ITeam[];

        try {
            touched = await this.client.teamService.SetPeaks(context.guild, ask.userId, parsed.values, epic);
        } catch (error) {
            logger.warn(`🎮 Peaks von ${ask.userId} auf ${ask.guildId} nicht gespeichert: ${String(error)}`);

            return void (await this.Respond(interaction, FailedReply(ask.id)));
        }

        this.lastInput.delete(ask.id);
        this.lastEpic.delete(ask.id);

        // J-0073: Mit neuem Epic-Namen holt der Abgleich MMR und Rang. Die Antwort wartet nicht darauf.
        if (epic) void this.client.teamService.Sync(touched).catch((error) => logger.warn(`🎮 Abgleich nach dem Epic-Namen von ${ask.userId} auf ${ask.guildId}: ${String(error)}`));

        const mine = touched.flatMap((team) => team.players.filter((player) => player.discordId === ask.userId));
        const peaks = PeaksOf(mine);
        const complete = Complete(context.modes, peaks);
        const member = context.guild.members.cache.get(ask.userId) as GuildMember | undefined;
        const name = member?.displayName ?? context.entries[0]?.name ?? "";
        const items = touched.map((team) => ({ team, name }));

        if (complete) await this.client.teamPeakAsks.Save(ask.id, { doneAt: Date.now() });

        // J-0075: Erst jetzt wird ein ausstehender Eintrag offiziell: Team-Rolle, Übersicht - die Karte folgt unten. Ein zweites Absenden findet nichts Ausstehendes mehr.
        if (complete) await this.client.teamService.Activate(context.guild, ask.userId).catch((error) => logger.warn(`🎮 Team-Rolle nach der Eingabe von ${ask.userId} auf ${ask.guildId}: ${String(error)}`));

        // Die Antwort zuerst, die Karte danach über die Drossel (sie kann warten).
        const first = Object.values(ask.welcomes).find((place) => place.messageId)?.channelId ?? (complete && ask.cards ? this.WelcomeChannel(context.guild, context.settings, touched[0])?.id ?? null : null);

        await this.Respond(interaction, SavedDm({ askId: ask.id, teams: touched.map((team) => team.name), server: context.guild.name, modes: context.modes, peaks, value: this.Rating(context.settings, mine, peaks), welcomeChannelId: first, ...(epic ? { epicName: epic.name } : {}) }));
        await this.throttle.Run(ask.guildId, async () => void (await this.PostWelcomes(context.guild, context.settings, ask.id, member, items, peaks, context.modes, this.Rating(context.settings, mine, peaks), complete)));
    }

    private async Defer(interaction: ModalSubmitInteraction): Promise<void> {
        if (interaction.deferred || interaction.replied) return;

        if (interaction.isFromMessage()) await interaction.deferUpdate();
        else await interaction.deferReply({ flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }

    private Field(interaction: ModalSubmitInteraction, slot: string): string {
        try {
            return interaction.fields.getTextInputValue(slot);
        } catch {
            return "";
        }
    }

    /** true ab PEAK_ATTEMPTS ungültigen Eingaben im Fenster. */
    private Blocked(userId: string): boolean {
        const now = Date.now();
        const recent = (this.invalid.get(userId) ?? []).filter((at) => now - at < PEAK_WINDOW_MS);

        if (recent.length) this.invalid.set(userId, recent);
        else this.invalid.delete(userId);

        return recent.length >= PEAK_ATTEMPTS;
    }

    private NoteInvalid(userId: string): void {
        this.invalid.set(userId, [...(this.invalid.get(userId) ?? []), Date.now()]);
    }

    private async Gone(interaction: PeakInteraction, ask: IPeakAsk): Promise<void> {
        const team = ask.teamIds.length ? await this.client.teams.Full(ask.teamIds[0]).catch(() => null) : null;

        if (ask.closedAt === null) await this.client.teamPeakAsks.Save(ask.id, { closedAt: Date.now() });

        await this.Reply(interaction, team ? GoneReply(team.name) : AlreadyReply());
    }

    /* ----------------------------------------------------------
       Willkommenskarte
       ---------------------------------------------------------- */
    /** Der Kanal der Karte: ein Textkanal des Teams, sonst der Kanal aus den Einstellungen. null: keiner, dann wird nichts gepostet. */
    WelcomeChannel(guild: Guild, settings: ITeamSettings, team: ITeam | undefined): SendableChannels | null {
        const me = guild.members.me;
        const usable = (id: string | null | undefined): SendableChannels | null => {
            const channel = id ? guild.channels.cache.get(id) : undefined;

            if (!channel || !channel.isTextBased() || channel.isThread() || !channel.isSendable()) return null;
            if (me && !channel.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles])) return null;

            return channel;
        };

        if (team) {
            for (const id of team.channels.textIds) {
                const channel = usable(id);

                if (channel) return channel;
            }

            if (team.channels.kind === "category" && team.channels.categoryId) {
                const category = guild.channels.cache.get(team.channels.categoryId);

                if (category?.type === ChannelType.GuildCategory) {
                    for (const child of category.children.cache.values()) {
                        const channel = child.type === ChannelType.GuildText ? usable(child.id) : null;

                        if (channel) return channel;
                    }
                }
            }
        }

        return usable(settings.join.channelId);
    }

    /** J-0074: Der Wert der Person nach der Team-Rechnung (TeamService.Value, ohne Prime-Stand gilt aktuell = Peak). null: nicht ermittelbar. */
    private Rating(settings: ITeamSettings, entries: readonly ITeamPlayer[], peaks: Record<PlaylistSlot, number | null>): number | null {
        return this.client.teamService.Value(RatingEntry(entries, peaks), settings.mmr);
    }

    /** Schickt die Karte oder bearbeitet die vorhandene. Gibt zurück, wo sie steht (null: kein Kanal, keine Karte von Teil B, Fehler). */
    private async ShowWelcome(guild: Guild, settings: ITeamSettings, team: ITeam, name: string, member: GuildMember | undefined, peaks: Record<PlaylistSlot, number | null>, modes: PlaylistSlot[], value: number | null, known: { channelId: string; messageId: string } | undefined): Promise<{ channelId: string; messageId: string } | null> {
        try {
            const renderer = await this.Renderer();
            const channel = this.WelcomeChannel(guild, settings, team);

            if (!renderer || !channel) return known ?? null;

            // Logo und Hintergrund als fertige Bilder aus der Galerie des Servers, der Avatar als Adresse von Discords CDN - sonst nichts.
            const images = await this.client.teamService.WelcomeImages(guild, team, settings).catch(() => ({ logo: null, background: null }));
            const data: ITeamWelcomeData = { teamName: team.name, logo: images.logo, color: team.color, playerName: name, avatar: AvatarOf(member), peaks: CardPeaks(peaks, modes), value, counted: UsedSlots(settings.mmr), background: images.background, guildName: guild.name, date: new Date() };
            const text = renderer.TeamWelcomeText(data);
            const alt = renderer.TeamWelcomeAlt(data);
            // Dauert das Bild zu lange oder scheitert es, geht der Text ohne Bild raus - die Karte wartet nie auf das Bild.
            const image = await Promise.race([renderer.RenderTeamWelcomeCard(data).catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), RENDER_TIMEOUT_MS).unref())]);
            const files = image ? [new AttachmentBuilder(image, { name: "willkommen.webp", description: alt.slice(0, 1024) })] : [];

            if (known) {
                const edited = await this.EditWelcome(known, { content: text, files, attachments: [], allowedMentions: { parse: [] } });

                if (edited) return known;
            }

            const sent = await channel.send({ content: text, files, allowedMentions: { parse: [] } });

            return { channelId: sent.channelId, messageId: sent.id };
        } catch (error) {
            logger.warn(`🎮 Willkommenskarte für Team ${team.id} auf ${guild.id}: ${String(error)}`);

            return known ?? null;
        }
    }

    /**
     * Die Karten einer Frage: neue nur mit allowNew (und nur, wenn für die Frage Karten vorgesehen sind), vorhandene werden
     * bearbeitet. Läuft immer in einem Auftrag der Drossel: der Stand der Frage wird frisch gelesen, eine Karte, die schon
     * steht, wird nie ein zweites Mal gepostet.
     */
    private async PostWelcomes(guild: Guild, settings: ITeamSettings, askId: number, member: GuildMember | undefined, items: { team: ITeam; name: string }[], peaks: Record<PlaylistSlot, number | null>, modes: PlaylistSlot[], value: number | null, allowNew: boolean): Promise<void> {
        const ask = await this.client.teamPeakAsks.Get(askId);

        if (!ask) return;

        const welcomes = { ...ask.welcomes };
        let changed = false;

        for (const { team, name } of items) {
            const known = welcomes[String(team.id)];

            // Platzhalter ohne Nachricht: dieses Team bekommt für die Person keine Karte (sie stand schon im Kader).
            if (known && !known.messageId) continue;
            if (!known && !(allowNew && ask.cards)) continue;

            const shown = await this.ShowWelcome(guild, settings, team, name, member, peaks, modes, value, known);

            if (shown && (!known || shown.messageId !== known.messageId)) {
                welcomes[String(team.id)] = shown;
                changed = true;
            }
        }

        if (changed) await this.client.teamPeakAsks.Save(askId, { welcomes });
    }

    /** Karten nach Ablauf der Frage oder wenn die Peaks anders vollständig wurden. */
    private async CardsFor(ask: IPeakAsk, context: IContext): Promise<void> {
        const member = context.guild.members.cache.get(ask.userId) as GuildMember | undefined;
        const name = member?.displayName ?? context.entries[0]?.name ?? "";

        await this.throttle.Run(ask.guildId, async () => void (await this.PostWelcomes(context.guild, context.settings, ask.id, member, context.teams.map((team) => ({ team, name })), context.peaks, context.modes, this.Rating(context.settings, context.entries, context.peaks), true)));
    }

    private async EditWelcome(place: { channelId: string; messageId: string }, payload: MessageEditOptions): Promise<boolean> {
        return this.EditMessage(place.channelId, place.messageId, payload);
    }

    /* ----------------------------------------------------------
       Intern
       ---------------------------------------------------------- */
    /** Frisch gelesen: Server, Einstellungen, die Teams der Frage, in denen die Person noch steht, und ihre Peaks. */
    private async Context(ask: IPeakAsk): Promise<IContext | null> {
        const guild = this.client.guilds.cache.get(ask.guildId);

        if (!guild) return null;

        const settings = await this.client.teamService.Settings(guild.id);
        const teams = await this.TeamsOf(guild.id, ask.teamIds, ask.userId);
        const entries = teams.flatMap((team) => team.players.filter((player) => player.discordId === ask.userId));

        const epicOpen = await this.EpicOpen(guild.id, ask.userId, entries);

        return { guild, settings, modes: AskedModes(settings.mmr), teams, entries, peaks: PeaksOf(entries), epicOpen };
    }

    /**
     * J-0073: Ist der Epic-Schritt offen? Nur mit eingerichtetem Prime (ohne Token kann der Name nie bestätigt werden, dann
     * entfällt der Schritt samt Feld und das Log warnt), ohne verknüpftes Epic-Konto und ohne bestätigten Namen (mit Konto-ID)
     * in irgendeinem Eintrag der Person auf diesem Server.
     */
    private async EpicOpen(guildId: string, userId: string, known: readonly ITeamPlayer[]): Promise<boolean> {
        if (!this.client.primeService.IsConfigured) {
            this.trace.Write("warn", `noprime:${guildId}`, `🎮 Peak-DM auf ${guildId}: PRIME_API_TOKEN fehlt, der Epic-Name wird nicht gefragt (nur die Peaks)`);

            return false;
        }

        const all = (await this.client.teamService.Teams(guildId)).flatMap((team) => team.players.filter((player) => player.discordId === userId));

        if (EpicOf([...known, ...all])) return false;

        return !(await this.client.accounts.Linked(userId, "epic", "card", guildId).catch(() => null));
    }

    /** Der Epic-Name ist Pflicht: der Schritt ist offen, und die Frage gehört einem neuen Spieler oder es fehlen ohnehin Peaks (Bestehende mit Peaks bekommen nichts Neues). */
    private EpicRequired(ask: IPeakAsk, context: IContext): boolean {
        return context.epicOpen && (ask.cards || !Complete(context.modes, context.peaks));
    }

    private async TeamsOf(guildId: string, teamIds: number[], userId: string): Promise<ITeam[]> {
        const teams = await this.client.teamService.Teams(guildId);

        return teams.filter((team) => teamIds.includes(team.id) && team.players.some((player) => player.discordId === userId));
    }

    private async EditMessage(channelId: string | null, messageId: string | null, payload: MessageCreateOptions | MessageEditOptions): Promise<boolean> {
        if (!channelId || !messageId) return false;

        try {
            const channel = (await this.client.channels.fetch(channelId)) as { messages: { fetch: (id: string) => Promise<Message> } } | null;
            const message = await channel?.messages.fetch(messageId);

            await message?.edit(payload as MessageEditOptions);

            return !!message;
        } catch {
            return false;
        }
    }

    /** Antwort auf das Fenster: die Karte in der DM wird bearbeitet; ohne Karte als Antwort. */
    private async Respond(interaction: ModalSubmitInteraction, payload: MessageCreateOptions): Promise<void> {
        if (interaction.isFromMessage() && !interaction.replied && !interaction.deferred) await interaction.update(payload as never);
        else await this.Reply(interaction, payload);
    }

    private async Reply(interaction: PeakInteraction, payload: MessageCreateOptions): Promise<void> {
        if (interaction.deferred || interaction.replied) await interaction.editReply(payload as InteractionEditReplyOptions);
        else await interaction.reply({ ...(payload as InteractionReplyOptions), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    }
}

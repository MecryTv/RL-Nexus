import {
    AttachmentBuilder,
    ButtonInteraction,
    ChannelType,
    DiscordAPIError,
    Guild,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    TextChannel,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import BotClient from "../client/BotClient";
import ComponentV2Builder from "../builder/ComponentV2Builder";
import { ITeamInfoCardData, RenderTeamInfoCard } from "../builder/TeamInfoCard";
import { CardRank } from "../builder/TeamCard";
import { ABSENCE_LIST_DAYS, AddDays, ShortDay, Today, WeekdayCaps } from "../constants/Absences";
import { KICKOFF_HELP, MATCHUP_NO_RIGHT, MATCHUPS_MODULE, MATCHUPS_PREFIX, MAX_LEAGUE, MAX_OPPONENT, MODE_LABELS, ParseKickoff, WEEKDAY_SHORT, ZoneParts } from "../constants/Matchups";
import { ABSENCE_PREFIX } from "../constants/Absences";
import { TIER_SHORT } from "../constants/Prime";
import { ROLE_LABELS, TEAMS_MODULE } from "../constants/Teams";
import { ColorDot, FillInfoText, INFO_ACTIONS, INFO_MIN_GAP_SECONDS, InfoName } from "../constants/TeamInfo";
import type { IInfoCardAbsence, IInfoCardMatchup, IInfoCardPerson, InfoNameKind, ITeamInfoSettings } from "../interfaces/services/teams/ITeamInfo";
import type { ITeamAbsence } from "../interfaces/services/teams/IAbsences";
import type { ITeam, ITeamPlayer } from "../interfaces/services/teams/ITeams";
import { AbsenceStatus } from "./teams/Absences";

import { TeamError, Usable } from "./TeamService";
import logger from "../utils/logger";

/** Discord: die Nachricht oder der Kanal gibt es nicht mehr (10008 Unknown Message, 10003 Unknown Channel). */
function IsGone(error: unknown): boolean {
    return error instanceof DiscordAPIError && (error.code === 10008 || error.code === 10003);
}

/** Aus einer Farbe "#rrggbb" die Zahl für Discord. */
function ColorNumber(hex: string): number {
    return Number.parseInt(hex.slice(1), 16);
}

/** Die Zwei-Stellen-Uhrzeit in deutscher Zeit. */
function Clock(at: number): string {
    const time = ZoneParts(at);

    return `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
}

/**
 * Team-Info (J-0063): die Info-Nachricht im Info-Kanal jedes Teams - ein Bild mit Kader, Abmeldungen und den
 * nächsten Matchups, darunter zwei Knopfzeilen. Der Dienst legt sie an, bearbeitet sie statt neu zu senden, sendet
 * neu, wenn sie gelöscht wurde, und zieht sie nach, wenn sich etwas ändert (Abmeldung, Matchup, Kader, neuer Tag).
 * Je Team läuft immer nur ein Durchgang (kein Doppelpost), und Serien von Änderungen werden gebündelt.
 * Siehe docs/Teams.md.
 */
export default class TeamInfoService {
    /** So lange (ms) mindestens zwischen zwei Neuzeichnungen eines Teams; Prüfungen stellen es kürzer. */
    Gap = INFO_MIN_GAP_SECONDS * 1000;

    private readonly chains = new Map<number, Promise<void>>();
    private readonly last = new Map<number, number>();
    private readonly timers = new Map<number, NodeJS.Timeout>();
    /** An welchem Tag (deutsche Zeit) das Team zuletzt gezeichnet wurde: der Tageswechsel zeichnet nichts doppelt. */
    private readonly drawn = new Map<number, string>();
    private day: string | null = null;

    constructor(private readonly client: BotClient) {}

    async Settings(guildId: string): Promise<ITeamInfoSettings> {
        return (await this.client.teamService.Settings(guildId)).info;
    }

    /* ----------------------------------------------------------
       Kanal des Teams
       ---------------------------------------------------------- */
    /** Der Info-Kanal eines Teams (aus der Datenbank), falls es ihn noch gibt. */
    async Channel(guild: Guild, teamId: number): Promise<TextChannel | null> {
        const stored = await this.client.teams.InfoPanel(teamId);

        if (!stored.channelId) return null;

        const channel = guild.channels.cache.get(stored.channelId) ?? (await guild.channels.fetch(stored.channelId).catch(() => null));

        return channel?.type === ChannelType.GuildText ? (channel as TextChannel) : null;
    }

    /** Hat das Team einen Info-Kanal, und ersetzt die Info-Nachricht dort das Abmelde-Panel? Sonst bleibt das Panel wie bisher. */
    async Replaces(guild: Guild, teamId: number, settings?: ITeamInfoSettings): Promise<boolean> {
        const info = settings ?? (await this.Settings(guild.id));

        if (!info.enabled || !info.replacePanel) return false;

        return (await this.Channel(guild, teamId)) !== null;
    }

    /** Verknüpft einen vorhandenen Textkanal (null: löst die Verknüpfung). Die alte Nachricht bleibt nicht zurück. */
    async SetChannel(guild: Guild, teamId: number, channelId: string | null): Promise<void> {
        const channel = channelId ? guild.channels.cache.get(channelId) : null;

        if (channelId && channel?.type !== ChannelType.GuildText) throw new TeamError("Das ist kein Textkanal dieses Servers.");

        await this.Serial(teamId, async () => {
            await this.Drop(guild, teamId);

            if (channel) await this.client.teams.SetInfoPanel(teamId, channel.id, null);
        });

        if (channel) await this.Publish(guild, teamId).catch(() => undefined);
    }

    /** Die Nachricht des Teams entfernen (etwa vor dem Löschen des Teams); den Kanal räumt das Löschen des Teams auf. */
    async Drop(guild: Guild, teamId: number): Promise<void> {
        const stored = await this.client.teams.InfoPanel(teamId);

        if (stored.messageId && stored.channelId) {
            const channel = guild.channels.cache.get(stored.channelId);

            if (channel?.isTextBased()) await channel.messages.delete(stored.messageId).catch(() => undefined);
        }

        await this.client.teams.SetInfoPanel(teamId, null, null);
    }

    /** Wie der Info-Kanal des Teams heißen soll (Vorlagen aus den Einstellungen). */
    ChannelName(guild: Guild, team: ITeam, teams: ITeam[], settings: ITeamInfoSettings, kind: "info" | "text"): string {
        const shared = this.Shared(team, teams);
        const key: InfoNameKind = kind === "info" ? (shared ? "infoShared" : "info") : shared ? "textShared" : "text";

        return InfoName(key, settings.channel.names[key], this.NameValues(guild, team));
    }

    /** Die Platzhalter der Namensvorlagen für ein Team. */
    NameValues(guild: Guild, team: ITeam): { team: string; server: string; tag: string; dot: string } {
        return { team: team.name, server: guild.name, tag: team.tag, dot: ColorDot(team.color) };
    }

    /**
     * Teilt sich das Team seine Kategorie mit einem anderen, oder hat es keine? Dann tragen die Kanalnamen das Kürzel
     * (Entwurf B), sonst wäre „📌┃info“ nicht eindeutig. Gezählt wird die Kategorie, die das Team führt - auch eine,
     * die der Bot selbst für es angelegt hat.
     */
    Shared(team: ITeam, teams: ITeam[]): boolean {
        const category = team.channels.categoryId;

        if (!category) return true;

        return teams.some((other) => other.id !== team.id && other.channels.categoryId === category);
    }

    /* ----------------------------------------------------------
       Das Bild
       ---------------------------------------------------------- */
    /** Alle Daten für das Bild: Kader, Abmeldungen ohne Grund, nächste Matchups. */
    async CardData(guild: Guild, team: ITeam, info?: ITeamInfoSettings, now = Date.now()): Promise<ITeamInfoCardData> {
        const teamSettings = await this.client.teamService.Settings(guild.id);
        const settings = info ?? teamSettings.info;
        const today = Today(now);
        const absencesOn = teamSettings.absences.enabled;
        const matchupsOn = (await this.client.settings.Of(guild.id)).modules.includes(MATCHUPS_MODULE);
        const absences = absencesOn ? await this.client.teamAbsences.OfTeams([team.id], today) : [];
        const status = AbsenceStatus(team.players, absences, today);
        const away = new Set(status.now.map((entry) => entry.userId));
        const soon = new Set(status.soon.map((entry) => entry.userId));
        const nameOf = (player: ITeamPlayer): string => (player.name || player.snapshot?.name || player.epicName || "Unbekannt").slice(0, 40);
        const names = new Map(team.players.filter((player) => player.discordId).map((player) => [player.discordId!, nameOf(player)]));
        const groups = await this.client.teamService.Groups(guild.id).catch(() => []);
        const view = this.client.teamService.Look(team, groups, teamSettings);
        const rank = CardRank(view.mmr)?.name ?? "";
        const group = view.group?.name ?? "";
        const time = ZoneParts(now);
        const stamp = `${WEEKDAY_SHORT[time.weekday] ?? ""} ${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
        const values: Record<string, string> = {
            "team.name": team.name,
            "team.tag": team.tag,
            "team.group": group,
            "team.rank": rank,
            "team.region": team.region ?? "",
            here: String(status.here),
            of: String(status.of),
            time: stamp,
        };
        const people: IInfoCardPerson[] = settings.roster.roles.flatMap((role) =>
            team.players
                .filter((player) => player.role === role)
                .map((player): IInfoCardPerson => {
                    const tier = player.snapshot?.tier ?? null;

                    return {
                        name: nameOf(player),
                        role,
                        roleLabel: ROLE_LABELS[role],
                        status: !absencesOn || !player.discordId ? null : away.has(player.discordId) ? "away" : soon.has(player.discordId) ? "soon" : "here",
                        rank: tier && tier > 0 ? (TIER_SHORT[tier] ?? null) : null,
                    };
                })
        );
        // Nur Name und Frist - nie ein Grund oder eine Notiz (Entscheidung J-0063: das Bild sehen alle im Kanal).
        const rows: IInfoCardAbsence[] = [
            ...status.now.map((entry): IInfoCardAbsence => ({ name: names.get(entry.userId) ?? "Unbekannt", period: entry.endsOn === today ? "heute weg" : `bis ${this.Day(entry.endsOn)}`, tone: "now" })),
            ...status.soon.map((entry): IInfoCardAbsence => ({ name: names.get(entry.userId) ?? "Unbekannt", period: `ab ${this.Day(entry.startsOn)}`, tone: "soon" })),
        ];
        const chips: ITeamInfoCardData["chips"] = [
            ...(settings.chips.tag && team.tag ? [{ text: team.tag.toUpperCase(), accent: true }] : []),
            ...(settings.chips.group && group ? [{ text: group }] : []),
            ...(settings.chips.region && team.region ? [{ text: team.region }] : []),
            ...(settings.chips.rank && rank ? [{ text: rank }] : []),
        ];
        const roster = people.map((person) => `${person.roleLabel} ${person.name}`).join(", ");
        const sections = { ...settings.sections, absences: settings.sections.absences && absencesOn, matchups: settings.sections.matchups && matchupsOn };
        const gallery = async (id: string | null): Promise<Buffer | null> => (id ? Usable(await this.client.galleryService.ReadImage(id, guild.id).catch(() => null)) : null);
        // Der eigene Hintergrund des Teams geht vor, dann der der Team-Info.
        const background = (team.background ? await gallery(team.background) : null) ?? (settings.background.mode === "own" ? await gallery(settings.background.image) : null);

        return {
            sections,
            order: settings.order,
            accent: settings.accent ?? team.color ?? "#00afff",
            dim: settings.dim,
            backgroundMode: settings.background.mode,
            background,
            logo: await gallery(team.logo),
            tag: team.tag,
            teamName: team.name,
            kicker: FillInfoText(settings.texts.kicker, values),
            title: FillInfoText(settings.texts.title, values),
            subtitle: FillInfoText(settings.texts.subtitle, values),
            footerLeft: FillInfoText(settings.texts.footerLeft, values),
            footerRight: FillInfoText(settings.texts.footerRight, values),
            chips,
            here: status.here,
            of: status.of,
            showStatus: settings.roster.status && absencesOn,
            showRanks: settings.roster.ranks,
            people,
            rows: settings.roster.rows,
            absences: rows,
            matchups: sections.matchups ? await this.Matchups(guild.id, team, absences, settings.matchupCount, now) : [],
            alt: FillInfoText(settings.texts.alt, { ...values, roster }).slice(0, 1000),
        };
    }

    private Day(day: string): string {
        return `${WeekdayCaps(day) ? `${WeekdayCaps(day).charAt(0)}${WeekdayCaps(day).slice(1).toLowerCase()}` : ""} ${ShortDay(day)}`;
    }

    /** Die nächsten Matchups des Teams in den nächsten 14 Tagen, mit „5/5 da“ je Termin. */
    private async Matchups(guildId: string, team: ITeam, absences: ITeamAbsence[], count: number, now: number): Promise<IInfoCardMatchup[]> {
        // Upcoming nimmt Spiele mit, die vor bis zu 6 Stunden begonnen haben - angezeigt wird, was noch kommt.
        const upcoming = (await this.client.matchups.Upcoming(guildId, now, { teamId: team.id, limit: count + 3 }).catch(() => [])).filter((matchup) => matchup.at >= now);
        const horizon = AddDays(Today(now), ABSENCE_LIST_DAYS);

        return upcoming
            .filter((matchup) => Today(matchup.at) <= horizon)
            .slice(0, count)
            .map((matchup): IInfoCardMatchup => {
                const day = Today(matchup.at);
                const status = AbsenceStatus(team.players, absences, day);
                const time = ZoneParts(matchup.at);

                return {
                    day: String(time.day).padStart(2, "0"),
                    weekday: WeekdayCaps(day),
                    time: Clock(matchup.at),
                    opponent: matchup.opponent,
                    meta: [matchup.league || "Freundschaftsspiel", MODE_LABELS[matchup.mode], matchup.bestOf ? `Bo${matchup.bestOf}` : ""].filter(Boolean).join(" · "),
                    here: status.of ? `${status.here}/${status.of} da` : null,
                };
            });
    }

    /** Das Bild als Datei, für Discord und die Vorschau im Dashboard. */
    async Image(guild: Guild, team: ITeam, info?: ITeamInfoSettings, now = Date.now()): Promise<{ image: Buffer; alt: string; width: number }> {
        const data = await this.CardData(guild, team, info, now);

        return { image: await RenderTeamInfoCard(data), alt: data.alt, width: 680 };
    }

    /* ----------------------------------------------------------
       Die Nachricht
       ---------------------------------------------------------- */
    /** Die Knöpfe: nur, was an ist und was der Server überhaupt hat (Abmeldungen, Matchups). Rechte prüft der Klick. */
    async Components(guild: Guild, team: ITeam, settings: ITeamInfoSettings, file: string, alt: string, accent: string) {
        const teamSettings = await this.client.teamService.Settings(guild.id);
        const absencesOn = teamSettings.absences.enabled;
        const matchupsOn = (await this.client.settings.Of(guild.id)).modules.includes(MATCHUPS_MODULE);
        const { buttons } = settings;
        const button = (key: keyof typeof buttons, customId: string) => ({ customId, label: buttons[key].label, emoji: buttons[key].emoji || undefined, tone: buttons[key].style });
        const members = [
            ...(buttons.absence.on && absencesOn ? [button("absence", `${ABSENCE_PREFIX}:new`), button("back", `${ABSENCE_PREFIX}:return`)] : []),
        ];
        const matchups = matchupsOn
            ? [
                  ...(buttons.matchup.on ? [button("matchup", `${MATCHUPS_PREFIX}:${INFO_ACTIONS.new}:${team.id}`)] : []),
                  ...(buttons.list.on ? [button("list", `${MATCHUPS_PREFIX}:${INFO_ACTIONS.list}:${team.id}`)] : []),
                  ...(buttons.results.on ? [button("results", `${MATCHUPS_PREFIX}:${INFO_ACTIONS.results}:${team.id}`)] : []),
              ]
            : [];
        const card = new ComponentV2Builder({ accentColor: ColorNumber(accent) }).image(`attachment://${file}`, alt);

        if (members.length) card.buttons(...members);
        if (matchups.length) card.buttons(...matchups);

        return [card.build()];
    }

    /** Je Team der Reihe nach, sonst posten zwei Änderungen kurz hintereinander zwei Nachrichten. */
    Serial<T>(teamId: number, task: () => Promise<T>): Promise<T> {
        const run = (this.chains.get(teamId) ?? Promise.resolve()).catch(() => undefined).then(task);

        this.chains.set(
            teamId,
            run.then(
                () => undefined,
                () => undefined
            )
        );

        return run;
    }

    /** Zeichnet die Nachricht eines Teams und bearbeitet sie; ist sie weg, kommt eine neue. Ohne Info-Kanal passiert nichts. */
    async Show(guild: Guild, team: ITeam, settings?: ITeamInfoSettings): Promise<boolean> {
        const info = settings ?? (await this.Settings(guild.id));
        const channel = await this.Channel(guild, team.id);

        if (!channel) return false;

        const { image, alt } = await this.Image(guild, team, info);
        const name = `team-info-${team.id}.webp`;
        const accent = info.accent ?? team.color ?? "#00afff";
        const components = await this.Components(guild, team, info, name, alt, accent);
        const files = [new AttachmentBuilder(image, { name })];
        const stored = await this.client.teams.InfoPanel(team.id);

        if (stored.messageId && stored.channelId === channel.id) {
            try {
                const message = await channel.messages.fetch(stored.messageId);

                await message.edit({ components, files, attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
                this.drawn.set(team.id, Today(Date.now()));

                return true;
            } catch (error) {
                // Nur „gibt es nicht mehr“ heißt neu senden; jeder andere Fehler bricht ab, sonst entstünde bei einem Aussetzer ein zweiter Post.
                if (!IsGone(error)) throw error;
            }
        }

        // Neuer Kanal oder Nachricht weg: die alte (falls noch irgendwo da) löschen, neu senden.
        if (stored.messageId && stored.channelId && stored.channelId !== channel.id) await this.Drop(guild, team.id);

        const sent = await channel.send({ components, files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });

        await this.client.teams.SetInfoPanel(team.id, channel.id, sent.id);
        this.drawn.set(team.id, Today(Date.now()));

        return true;
    }

    /** Sofort veröffentlichen oder nachziehen (Dashboard „Jetzt veröffentlichen“). Gibt zurück, ob das Team einen Info-Kanal hat. */
    async Publish(guild: Guild, teamId: number): Promise<boolean> {
        const info = await this.Settings(guild.id);

        if (!info.enabled) throw new TeamError("Team-Info ist auf diesem Server aus.");

        const team = (await this.client.teams.AllOfGuild(guild.id)).find((entry) => entry.id === teamId);

        if (!team) throw new TeamError("Dieses Team gibt es nicht mehr.");

        this.last.set(teamId, Date.now());

        return this.Serial(teamId, () => this.Show(guild, team, info));
    }

    /** Nach dem Speichern der Einstellungen oder am Tageswechsel: alle Teams mit Info-Kanal. */
    async RefreshAll(guildId: string, skipDrawnToday = false, now = Date.now()): Promise<void> {
        await this.Refresh(
            guildId,
            (await this.client.teams.AllOfGuild(guildId)).map((team) => team.id),
            skipDrawnToday,
            now
        );
    }

    /** Zieht die Nachrichten der Teams sofort nach. Ist Team-Info aus, passiert nichts. */
    async Refresh(guildId: string, teamIds: number[], skipDrawnToday = false, now = Date.now()): Promise<void> {
        const guild = this.client.guilds.cache.get(guildId);

        if (!guild) return;

        const info = await this.Settings(guildId);

        if (!info.enabled) return;

        const teams = (await this.client.teams.AllOfGuild(guildId)).filter((team) => teamIds.includes(team.id) && !(skipDrawnToday && this.drawn.get(team.id) === Today(now)));

        for (const team of teams) {
            this.last.set(team.id, Date.now());
            await this.Serial(team.id, () => this.Show(guild, team, info).then(() => undefined)).catch((error) => logger.warn(`📌 Team-Info für Team ${team.id} nicht aktualisiert: ${String(error)}`));
        }
    }

    /**
     * Eine Änderung ist passiert (Abmeldung, Matchup, Kader): Das erste Mal sofort, danach höchstens einmal je Gap -
     * was dazwischen kommt, wird zu einem Durchgang am Ende der Pause gebündelt. Läuft im Hintergrund.
     */
    Request(guildId: string, teamIds: number[]): void {
        void this.Settings(guildId)
            .then((info) => {
                if (!info.enabled) return;

                for (const id of new Set(teamIds)) {
                    if (this.timers.has(id)) continue;

                    const wait = (this.last.get(id) ?? 0) + this.Gap - Date.now();
                    const run = () => {
                        this.timers.delete(id);
                        void this.Refresh(guildId, [id]).catch((error) => logger.warn(`📌 Team-Info nach Änderung auf ${guildId} nicht nachgezogen: ${String(error)}`));
                    };

                    if (wait <= 0) {
                        run();
                        continue;
                    }

                    const timer = setTimeout(run, wait);

                    timer.unref?.();
                    this.timers.set(id, timer);
                }
            })
            .catch(() => undefined);
    }

    /** Einmal je Tag (und nach dem Start): Kacheln „heute da“ auf den neuen Tag bringen. Gibt die Zahl der Server zurück. */
    async DayTick(now = Date.now()): Promise<number> {
        const today = Today(now);

        if (this.day === today) return 0;

        this.day = today;

        let guilds = 0;

        for (const guild of this.client.guilds.cache.values()) {
            if (!(await this.client.settings.Of(guild.id)).modules.includes(TEAMS_MODULE)) continue;
            if (!(await this.Settings(guild.id)).enabled) continue;

            await this.RefreshAll(guild.id, true, now).catch((error) => logger.warn(`📌 Team-Info Tageswechsel auf ${guild.id}: ${String(error)}`));
            guilds++;
        }

        if (guilds) logger.tasks(`📌 Team-Info: neuer Tag ${today}, ${guilds} Server nachgezogen`);

        return guilds;
    }

    /* ----------------------------------------------------------
       Knöpfe: Matchups (Abmelden und Zurückmelden laufen über absence:…)
       ---------------------------------------------------------- */
    /** Darf diese Person für dieses Team Matchups anlegen und ansehen? Nur ENTRY_ROLES im Kader oder „Server verwalten“ - Spieler, Ersatz und Trial nicht. */
    async CanUseMatchups(guild: Guild, member: ButtonInteraction<"cached">["member"], teamId: number): Promise<boolean> {
        return (await this.client.matchupService.Access(guild, member)).teams.some((team) => team.id === teamId);
    }

    /** matchups:infonew|infolist|inforesults:<teamId> und das Fenster matchups:infonewform:<teamId>. Das Recht wird bei jedem Klick neu geprüft. */
    async MatchupButton(interaction: ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached">): Promise<void> {
        const [, action, raw] = interaction.customId.split(":");
        const { guild, member } = interaction;
        const teamId = Number(raw);
        const say = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        const service = this.client.matchupService;

        if (!(await this.client.settings.Of(guild.id)).modules.includes(MATCHUPS_MODULE)) return void (await say("Matchups sind auf diesem Server ausgeschaltet."));

        const team = (await this.client.teams.AllOfGuild(guild.id)).find((entry) => entry.id === teamId);

        if (!team) return void (await say("Dieses Team gibt es nicht mehr."));
        if (!(await this.CanUseMatchups(guild, member, teamId))) return void (await say(MATCHUP_NO_RIGHT));

        if (action === INFO_ACTIONS.list) return void (await interaction.reply(await service.ListView(guild, member, Date.now(), teamId)));
        if (action === INFO_ACTIONS.results) return void (await interaction.reply(await service.ResultsView(guild, teamId)));

        if (action === INFO_ACTIONS.new && interaction.isButton()) {
            await interaction.showModal(
                new ModalBuilder()
                    .setCustomId(`${MATCHUPS_PREFIX}:${INFO_ACTIONS.newForm}:${teamId}`)
                    .setTitle(`Matchup · ${team.name}`.slice(0, 45))
                    .addLabelComponents(
                        new LabelBuilder().setLabel("Gegner").setTextInputComponent(new TextInputBuilder().setCustomId("gegner").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(MAX_OPPONENT)),
                        new LabelBuilder()
                            .setLabel("Anpfiff")
                            .setDescription("Deutsche Zeit, etwa „morgen 20:00“ oder „31.10. 19:30“")
                            .setTextInputComponent(new TextInputBuilder().setCustomId("anpfiff").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40).setPlaceholder("morgen 20:00")),
                        new LabelBuilder().setLabel("Liga oder Turnier (leer: Freundschaftsspiel)").setTextInputComponent(new TextInputBuilder().setCustomId("liga").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(MAX_LEAGUE))
                    )
            );

            return;
        }

        if (action === INFO_ACTIONS.newForm && interaction.isModalSubmit()) {
            const at = ParseKickoff(interaction.fields.getTextInputValue("anpfiff"), Date.now());

            if (at === null) return void (await say(KICKOFF_HELP));

            // Die Ankündigung geht vorher raus - das kann dauern.
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const matchup = await service.Create(guild, member, { teamId, opponent: interaction.fields.getTextInputValue("gegner"), at, league: interaction.fields.getTextInputValue("liga") });
            const warning = await this.client.absenceService.MatchupWarning(guild.id, matchup.teamId, matchup.at);
            const { channelId } = await service.Settings(guild.id);

            await interaction.editReply({
                content: [channelId ? `✅ Eingetragen. Die Ankündigung steht in <#${channelId}>.` : "✅ Eingetragen.", ...(warning ? [`⚠ ${warning}`] : [])].join("\n"),
                allowedMentions: { parse: [] },
            });
        }
    }
}

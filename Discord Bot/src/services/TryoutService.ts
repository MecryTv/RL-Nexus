import {
    AutocompleteInteraction,
    ButtonInteraction,
    ChannelType,
    Guild,
    GuildMember,
    MessageFlags,
    ModalSubmitInteraction,
    OverwriteType,
    PermissionFlagsBits,
    StringSelectMenuInteraction,
    ThreadAutoArchiveDuration,
    TextChannel,
    ThreadChannel,
} from "discord.js";
import BotClient from "../client/BotClient";
import { DefaultTryoutMessages, TRYOUT_CHANNEL_NAME, TRYOUT_KINDS, TRYOUT_PREFIX, TryoutThreadName } from "../constants/Tryout";
import { TEAMS_MODULE } from "../constants/Teams";
import { ITeam } from "../interfaces/services/teams/ITeams";
import type { ITryout, ITryoutEntry, ITryoutSettings, TryoutMessageKind } from "../interfaces/services/teams/ITryout";
import {
    ITryoutLook,
    ReadTryoutId,
    TryoutAskMessage,
    TryoutChannelMessage,
    TryoutClosingMessage,
    TryoutCreatedMessage,
    TryoutListMessage,
    TryoutModal,
    TryoutNote,
    TryoutPanelMessage,
    TryoutPreviewMessage,
    TryoutWelcomeMessage,
} from "../builder/TryoutView";
import { Name } from "../builder/TeamMoveView";
import { EndingOf, MayTryout, MissingChannelRights, MissingTryoutRights, OverwriteFlags, TryoutChannelOverwrites, TryoutPings, TryoutUserOverwrite } from "./teams/Tryout";
import { TeamError, TextName } from "./TeamService";
import logger from "../utils/logger";

type TryoutInteraction = ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction;

/** Nach einem Fehlschlag legt der Dienst einen Kanal frühestens nach dieser Zeit wieder an (nicht bei jedem Lauf, nicht im Log fluten). */
const RETRY_MS = 60 * 60_000;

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
    /** Team → Kanal wird gerade angelegt: zwei Aufrufe teilen sich einen. */
    private readonly making = new Map<number, Promise<TextChannel | null>>();
    /** Team → frühestens wieder versuchen. */
    private readonly failed = new Map<number, number>();

    constructor(private readonly client: BotClient) {}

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

        const job = this.MakeChannel(guild, team).finally(() => this.making.delete(team.id));

        this.making.set(team.id, job);

        return job;
    }

    private async MakeChannel(guild: Guild, team: ITeam): Promise<TextChannel | null> {
        const me = guild.members.me;
        const lacking = MissingTryoutRights(me);

        if (!me || lacking.length) {
            this.Failed(guild, team, `dem Bot fehlt: ${lacking.join(", ") || "er ist nicht greifbar"}`);

            return null;
        }

        try {
            // Frisch lesen: Rolle und Kanäle können sich seit dem Aufruf geändert haben.
            const fresh = await this.client.teamService.Team(guild.id, team.id);
            const again = this.ChannelOf(guild, fresh);

            if (again) return again;

            const parent = this.ParentOf(guild, fresh);
            const roleId = fresh.roleId && guild.roles.cache.has(fresh.roleId) ? fresh.roleId : null;
            // Ohne Kategorie ganz oben: der Teamname im Kanalnamen, sonst hießen alle „tryouts“.
            const name = parent ? TRYOUT_CHANNEL_NAME : `${TRYOUT_CHANNEL_NAME}-${TextName(fresh.name)}`.slice(0, 100);
            const channel = (await guild.channels.create({
                name,
                type: ChannelType.GuildText,
                parent,
                topic: `Tryouts von ${fresh.name}: ein privater Thread je Tryout.`.slice(0, 1024),
                permissionOverwrites: TryoutChannelOverwrites(guild.id, roleId, me.id),
                reason: `RL Team-Übersicht: Tryout-Kanal für ${fresh.name}`,
            })) as TextChannel;
            const created = structuredClone(fresh.created);

            // Was der Bot angelegt hat, geht beim Löschen des Teams mit.
            created.tryoutChannelId = channel.id;

            await this.client.teams.Save(fresh.id, { channels: { ...fresh.channels, tryoutChannelId: channel.id, tryoutMessageId: null }, created });
            this.failed.delete(team.id);
            await this.SyncInfo(guild, channel, { ...fresh, channels: { ...fresh.channels, tryoutChannelId: channel.id, tryoutMessageId: null } });

            return channel;
        } catch (error) {
            this.Failed(guild, team, String(error));

            return null;
        }
    }

    private Failed(guild: Guild, team: Pick<ITeam, "id" | "name">, why: string): void {
        const quiet = (this.failed.get(team.id) ?? 0) > Date.now();

        this.failed.set(team.id, Date.now() + RETRY_MS);

        if (!quiet) logger.warn(`🎯 Tryout-Kanal für ${team.name} auf ${guild.id} nicht angelegt: ${why}`);
    }

    /**
     * Die Info-Nachricht des Bots im Tryout-Kanal: eine je Team. Gibt es sie, wird sie bearbeitet,
     * fehlt sie (nie gepostet, in Discord gelöscht), kommt eine neue; die ID steht in
     * teams.channels.tryoutMessageId. Ein Fehler hier ist kein Grund, ein Tryout abzubrechen.
     */
    async SyncInfo(guild: Guild, channel: TextChannel, team: ITeam): Promise<void> {
        try {
            const settings = (await this.client.teamService.Settings(guild.id)).tryout;
            const payload = TryoutChannelMessage({ teamName: team.name, server: guild.name, activeCount: (await this.client.teamTryouts.OfTeam(team.id)).length }, settings);
            const old = team.channels.tryoutMessageId ? await channel.messages.fetch(team.channels.tryoutMessageId).catch(() => null) : null;

            if (old) {
                await old.edit(this.Edit(payload) as never);

                return;
            }

            const posted = await channel.send(payload as never);
            const fresh = await this.client.teamService.Team(guild.id, team.id);

            await this.client.teams.Save(team.id, { channels: { ...fresh.channels, tryoutMessageId: posted.id } });
        } catch (error) {
            logger.warn(`🎯 Info-Nachricht im Tryout-Kanal von ${team.name} auf ${guild.id} nicht gesendet: ${String(error)}`);
        }
    }

    /** Alle Info-Nachrichten des Servers neu schreiben (Texte geändert). Teams ohne Kanal bleiben, das macht EnsureGuild. */
    async RefreshInfos(guild: Guild): Promise<void> {
        if (!this.client.databaseService.Ready) return;

        for (const team of await this.client.teamService.Teams(guild.id)) {
            const channel = this.ChannelOf(guild, team);

            if (channel) await this.SyncInfo(guild, channel, team);
        }
    }

    /** Zieht für alle Teams des Servers den Kanal nach. Zählt, wie viele neu entstanden sind. */
    async EnsureGuild(guild: Guild, force = false): Promise<number> {
        if (!this.client.databaseService.Ready) return 0;
        if (!(await this.client.settings.Of(guild.id)).modules.includes(TEAMS_MODULE)) return 0;
        if (!(await this.client.teamService.Settings(guild.id)).tryout.enabled) return 0;

        let made = 0;

        for (const team of await this.client.teamService.Teams(guild.id)) {
            if (this.ChannelOf(guild, team)) continue;
            if (!force && (this.failed.get(team.id) ?? 0) > Date.now()) continue;
            if (await this.EnsureChannel(guild, team)) made++;
        }

        if (made) logger.user(`🎯 Auf ${guild.id} ${made} Tryout-${made === 1 ? "Kanal" : "Kanäle"} angelegt`);

        return made;
    }

    /** Nach dem Start und alle paar Minuten: alle Server. */
    async EnsureAll(): Promise<void> {
        for (const guild of this.client.guilds.cache.values()) {
            await this.EnsureGuild(guild).catch((error) => logger.warn(`🎯 Tryout-Kanäle auf ${guild.id} nicht nachgezogen: ${String(error)}`));
        }
    }

    /* ----------------------------------------------------------
       Tryout starten und beenden
       ---------------------------------------------------------- */
    private IsAdmin(guild: Guild, member: Pick<GuildMember, "id" | "permissions">): boolean {
        return member.id === guild.ownerId || member.permissions.has(PermissionFlagsBits.ManageGuild);
    }

    private async Open(guild: Guild): Promise<{ settings: ITeamSettingsTryout; teams: ITeam[] }> {
        if (!this.client.databaseService.Ready) throw new TeamError("Die Datenbank ist gerade nicht erreichbar.");
        if (!(await this.client.settings.Of(guild.id)).modules.includes(TEAMS_MODULE)) throw new TeamError("Die RL Team-Übersicht ist auf diesem Server aus.");

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;

        if (!settings.enabled) throw new TeamError("Tryouts sind auf diesem Server gerade aus.");

        return { settings, teams: await this.client.teamService.Teams(guild.id) };
    }

    /** Die Teams, für die diese Person Tryouts verwalten darf. */
    async TeamsFor(guild: Guild, member: GuildMember): Promise<ITeam[]> {
        const { settings, teams } = await this.Open(guild);
        const admin = this.IsAdmin(guild, member);

        return teams.filter((team) => MayTryout(team, member.id, settings.access, admin));
    }

    /** /tryout add: Kanal sichern, Rechte setzen, privaten Thread anlegen, Mitglieder holen, speichern, begrüßen. */
    async Start(guild: Guild, input: { teamId: number; target: GuildMember; staff: GuildMember }): Promise<{ tryout: ITryout; thread: ThreadChannel; look: ITryoutLook; missed: number }> {
        const { settings, teams } = await this.Open(guild);
        const { target, staff } = input;
        const team = teams.find((entry) => entry.id === input.teamId);

        if (!team) throw new TeamError("Dieses Team gibt es nicht.");
        if (!MayTryout(team, staff.id, settings.access, this.IsAdmin(guild, staff))) throw new TeamError(`Du darfst für ${team.name} keine Tryouts anlegen.`);
        if (target.user.bot) throw new TeamError("Ein Bot kann kein Tryout machen.");
        if (team.players.some((player) => player.discordId === target.id)) throw new TeamError(`${target.displayName} steht schon im Kader von ${team.name}.`);

        const key = `${guild.id}:${team.id}:${target.id}`;

        if (this.busy.has(key)) throw new TeamError("Dieses Tryout wird gerade angelegt.");

        this.busy.add(key);

        try {
            const running = await this.client.teamTryouts.Active(guild.id, team.id, target.id);

            if (running) throw new TeamError(`${target.displayName} ist schon im Tryout bei ${team.name}: <#${running.threadId}>`);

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
                    name: TryoutThreadName(name),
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
            const wanted = [...new Set([target.id, ...team.players.flatMap((player) => (player.discordId ? [player.discordId] : []))])];
            let missed = 0;

            for (const id of wanted) {
                await thread.members.add(id, `Tryout bei ${team.name}`).catch(() => {
                    // Wer nicht (mehr) auf dem Server ist, kann nicht hinein - das Tryout läuft trotzdem.
                    if (id !== target.id) missed++;
                });
            }

            const look = this.Look(guild, team, tryout, { name, avatar: target.displayAvatarURL({ extension: "png", size: 128 }) }, settings, (await this.client.teamTryouts.OfTeam(team.id)).length);

            try {
                await thread.send(TryoutWelcomeMessage(look, settings) as never);
            } catch (error) {
                // Der Thread steht, das Tryout läuft - nur die Begrüßung fehlt.
                logger.warn(`🎯 Begrüßung im Thread ${thread.id} nicht gesendet: ${String(error)}`);
            }

            await this.SyncInfo(guild, channel, await this.client.teamService.Team(guild.id, team.id));
            logger.user(`🎯 Tryout ${tryout.id} auf ${guild.id}: ${target.id} bei Team ${team.id} (von ${staff.id})`);

            return { tryout, thread, look, missed };
        } finally {
            this.busy.delete(key);
        }
    }

    private Look(guild: Guild, team: Pick<ITeam, "name" | "players" | "roleId">, tryout: ITryout, who: { name: string; avatar: string | null }, settings: Pick<ITryoutSettings, "ping">, activeCount: number): ITryoutLook {
        const roleId = team.roleId && guild.roles.cache.has(team.roleId) ? team.roleId : null;

        return {
            tryoutId: tryout.id,
            userId: tryout.userId,
            userName: who.name,
            userAvatar: who.avatar,
            teamName: team.name,
            staffId: tryout.staffId,
            server: guild.name,
            since: tryout.createdAt,
            threadId: tryout.threadId,
            pings: TryoutPings({ players: team.players, roleId }, settings.ping, tryout.userId),
            activeCount,
        };
    }

    /** Darf diese Person dieses Tryout beenden? Wer es eingetragen hat, immer; sonst wie beim Anlegen. */
    async MayEnd(guild: Guild, tryout: ITryout, member: GuildMember): Promise<boolean> {
        if (tryout.staffId === member.id || this.IsAdmin(guild, member)) return true;

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;
        const team = (await this.client.teamService.Teams(guild.id)).find((entry) => entry.id === tryout.teamId);

        return !!team && MayTryout(team, member.id, settings.access, false);
    }

    /**
     * Beendet ein Tryout: Rechte im Kanal weg, Abschluss in den Thread, dann je nach Einstellung
     * archivieren und sperren oder löschen. Wer zuerst kommt, beendet; ein zweiter Klick bekommt
     * „läuft nicht mehr“. problems: was in Discord nicht geklappt hat - das Tryout ist trotzdem zu.
     */
    async End(guild: Guild, id: number): Promise<{ tryout: ITryout; problems: string[] }> {
        const tryout = await this.client.teamTryouts.Get(id);

        if (!tryout || tryout.guildId !== guild.id || tryout.endedAt !== null) throw new TeamError(GONE);
        if (!(await this.client.teamTryouts.End(id))) throw new TeamError(GONE);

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

                    const member = guild.members.cache.get(tryout.userId);
                    const look = this.Look(
                        guild,
                        team ?? { name: "Team", players: [], roleId: null },
                        tryout,
                        { name: member?.displayName ?? tryout.userId, avatar: member?.displayAvatarURL({ extension: "png", size: 128 }) ?? null },
                        settings,
                        (await this.client.teamTryouts.OfTeam(tryout.teamId)).length
                    );

                    await thread.send(TryoutClosingMessage(look, settings) as never);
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

        logger.user(`🎯 Tryout ${tryout.id} auf ${guild.id} beendet`);

        return { tryout: { ...tryout, endedAt: Date.now() }, problems };
    }

    /** Das Team wird gelöscht: laufende Tryouts verlieren ihre Rechte im Tryout-Kanal, soweit er bleibt. Die Zeilen gehen per Cascade. */
    async DropTeam(guild: Guild, teamId: number): Promise<void> {
        for (const tryout of await this.client.teamTryouts.OfTeam(teamId)) {
            const channel = guild.channels.cache.get(tryout.channelId);

            if (channel && "permissionOverwrites" in channel) await channel.permissionOverwrites.delete(tryout.userId, "Team gelöscht").catch(() => undefined);
        }
    }

    /** Alle laufenden Tryouts mit Namen - für /tryouts und das Dashboard. */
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
                const teams = (await this.TeamsFor(guild, member)).filter((team) => !typed || team.name.toLowerCase().includes(typed) || team.tag.toLowerCase() === typed);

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

    /** /tryout list und /tryouts: die Tryouts, die diese Person verwalten darf. */
    async ListFor(guild: Guild, member: GuildMember) {
        await this.Open(guild);

        const entries: ITryoutEntry[] = [];

        for (const entry of await this.Active(guild)) {
            if (await this.MayEnd(guild, entry, member)) entries.push(entry);
        }

        return TryoutListMessage(entries);
    }

    /** Das Panel /tryout message - nur für „Server verwalten“. */
    async Panel(guild: Guild, member: GuildMember) {
        if (!this.IsAdmin(guild, member)) throw new TeamError("Die Texte ändern darf nur, wer „Server verwalten“ hat.");

        return TryoutPanelMessage((await this.client.teamService.Settings(guild.id)).tryout, "welcome");
    }

    /* ----------------------------------------------------------
       Knöpfe, Auswahl und Fenster
       ---------------------------------------------------------- */
    async Handle(interaction: TryoutInteraction): Promise<void> {
        const ref = ReadTryoutId(interaction.customId);
        const guild = interaction.guild;
        const member = interaction.member as GuildMember | null;

        if (!ref || !guild || !member || !("permissions" in member)) return;

        const say = (text: string, tone: "ok" | "warn" | "info" = "info") => TryoutNote(text, tone);

        try {
            switch (ref.action) {
                case "end": {
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                    const tryout = await this.client.teamTryouts.Get(ref.id);

                    if (!tryout || tryout.guildId !== guild.id || tryout.endedAt !== null) return void (await interaction.editReply(this.Edit(say(GONE))));
                    if (!(await this.MayEnd(guild, tryout, member))) return void (await interaction.editReply(this.Edit(say("Dafür hast du kein Recht.", "warn"))));

                    const { problems } = await this.End(guild, ref.id);

                    return void (await interaction.editReply(this.Edit(say(problems.length ? `Das Tryout ist beendet. ${problems.join(" ")}` : "Das Tryout ist beendet.", problems.length ? "warn" : "ok"))));
                }

                case "ask": {
                    const tryout = (await this.Active(guild)).find((entry) => entry.id === ref.id);

                    if (!tryout) return void (await interaction.reply(say(GONE) as never));
                    if (!(await this.MayEnd(guild, tryout, member))) return void (await interaction.reply(say("Dafür hast du kein Recht.", "warn") as never));

                    return void (await interaction.reply(TryoutAskMessage(tryout) as never));
                }

                case "keep":
                    return void (await (interaction as ButtonInteraction).update(this.Edit(say("Das Tryout läuft weiter.")) as never));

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

    /** Antworten bearbeiten kennen keine Ephemeral-Flags. */
    private Edit(payload: { flags: number }): never {
        return { ...payload, flags: payload.flags & ~MessageFlags.Ephemeral } as never;
    }

    private async Panelled(interaction: TryoutInteraction, ref: NonNullable<ReturnType<typeof ReadTryoutId>>, guild: Guild, member: GuildMember): Promise<void> {
        if (!this.IsAdmin(guild, member)) return void (await interaction.reply(TryoutNote("Die Texte ändern darf nur, wer „Server verwalten“ hat.", "warn") as never));

        const settings = (await this.client.teamService.Settings(guild.id)).tryout;
        const kind: TryoutMessageKind = ref.kind ?? "welcome";

        if (ref.action === "sel" && interaction.isStringSelectMenu()) {
            const picked = TRYOUT_KINDS.find((entry) => entry === interaction.values[0]) ?? "welcome";

            return void (await interaction.update(this.Edit(TryoutPanelMessage(settings, picked)) as never));
        }

        if (ref.action === "edit" && interaction.isButton()) return void (await interaction.showModal(TryoutModal(kind, settings.messages[kind])));

        if (ref.action === "preview" && interaction.isButton()) {
            const roleId = (await this.client.teamService.Teams(guild.id)).find((team) => team.roleId)?.roleId ?? null;
            const look: ITryoutLook = {
                tryoutId: 0,
                userId: member.id,
                userName: member.displayName,
                userAvatar: member.displayAvatarURL({ extension: "png", size: 128 }),
                teamName: "Team Phoenix",
                staffId: member.id,
                server: guild.name,
                since: Date.now(),
                threadId: interaction.channelId ?? "0",
                pings: { roleId, userIds: [], more: 0 },
                activeCount: 2,
            };

            return void (await interaction.reply(TryoutPreviewMessage(settings, kind, look) as never));
        }

        if (ref.action === "reset" && interaction.isButton()) {
            const next = await this.SaveMessage(guild, member, kind, DefaultTryoutMessages()[kind]);

            if (kind === "channel") await this.RefreshInfos(guild);

            return void (await interaction.update(this.Edit(TryoutPanelMessage(next, kind)) as never));
        }

        if (ref.action === "modal" && interaction.isModalSubmit()) {
            const text = (id: string) => interaction.fields.getTextInputValue(id);
            const next = await this.SaveMessage(guild, member, kind, { title: text("title"), text: text("text"), footer: text("footer") });

            // Die Info im Kanal steht schon da: gleich neu schreiben.
            if (kind === "channel") await this.RefreshInfos(guild);
            const panel = this.Edit(TryoutPanelMessage(next, kind));

            return void (await (interaction.isFromMessage() ? interaction.update(panel as never) : interaction.reply(TryoutPanelMessage(next, kind) as never)));
        }
    }

    /** Speichert einen Text über denselben Weg wie das Dashboard (Grenzen, Säubern). */
    private async SaveMessage(guild: Guild, member: GuildMember, kind: TryoutMessageKind, text: ITryoutSettings["messages"][TryoutMessageKind]): Promise<ITryoutSettings> {
        const saved = await this.client.teamService.SaveSettings(guild, { tryout: { messages: { [kind]: text } } }, member);

        return saved.tryout;
    }
}

type ITeamSettingsTryout = ITryoutSettings;

export { TRYOUT_PREFIX };

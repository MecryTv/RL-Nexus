import {
    ButtonInteraction,
    Events,
    Guild,
    GuildMember,
    Interaction,
    LabelBuilder,
    MessageComponentInteraction,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
    TextInputBuilder,
    TextInputStyle,
    UserSelectMenuInteraction,
} from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import ComponentV2Builder from "../../builder/ComponentV2Builder";
import {
    ErrorView,
    InfoView,
    ITicketView,
    MessageView,
    PanelView,
    SummaryView,
    TicketValues,
    VaultView,
} from "../../builder/TicketPanel";
import { ITicketContext, NO_DATABASE, SlowmodeLabel, TicketError } from "../../services/TicketService";
import { ParseDate, ParseTime, ZonedDate } from "../../services/RunnableService";
import {
    AskId,
    ParseTicketId,
    PRIORITIES,
    PRIORITY_LABELS,
    SLOWMODE_STEPS,
    TICKET_PREFIX,
    TicketNumber,
    TicketPriority,
} from "../../constants/Tickets";
import { ITicketSystem } from "../../interfaces/services/tickets/ITicket";
import logger from "../../utils/logger";
import { AnswerSource, QuestionModal, ReadAnswers } from "../../services/tickets/TicketQuestions";

/** Eine Antwort, die nur der Klickende sieht. */
function Reply(view: ITicketView) {
    return { ...view, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral };
}

/** Dieselbe Ansicht als Ersatz einer bestehenden Nachricht - update kennt kein Ephemeral. */
function Edit(view: ITicketView) {
    return { ...view, flags: MessageFlags.IsComponentsV2 as const };
}

/**
 * Alles, was im Ticket-System angeklickt wird: Panel, Aktions-Menü, die
 * Nachfragen dazu und die Knöpfe in der DM bei ModMail. Der Assistent von
 * /ticket setup hat sein eigenes Präfix und seinen eigenen Handler.
 */
export default class TicketHandler extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.InteractionCreate,
            description: "Bedient Ticket-Panel, Aktions-Menü und die DM-Knöpfe",
            once: false,
        });
    }

    async Execute(interaction: Interaction): Promise<void> {
        const isComponent = interaction.isMessageComponent();

        if (!isComponent && !interaction.isModalSubmit()) return;
        if (!interaction.customId.startsWith(`${TICKET_PREFIX}:`)) return;

        const [, action, argument] = interaction.customId.split(":");

        try {
            // W-0157: Ohne Datenbank geht hier nichts - eine Absage statt einer Fehlermeldung an die Entwickler.
            if (!this.client.databaseService.Ready) throw new TicketError(NO_DATABASE);

            // W-0156: die Fragen vor dem Öffnen - kein Ticket-Bezug, eigener Weg.
            if (interaction.isModalSubmit() && action === "ask") await this.Submit(interaction);
            else if (interaction.isModalSubmit()) await this.Modal(interaction, action, argument);
            else await this.Component(interaction, action, argument);
        } catch (error) {
            if (error instanceof TicketError) {
                await this.Fail(interaction, error.message);

                return;
            }

            const normalized = error instanceof Error ? error : new Error(String(error));

            await this.Fail(interaction, "Das hat nicht geklappt. Ich habe es den Entwicklern gemeldet.");
            await this.client.guardian.ReportError(normalized, interaction, `Ticket Error: ${interaction.customId}`);
        }
    }

    /* ----------------------------------------------------------
       Knöpfe und Menüs
       ---------------------------------------------------------- */
    private async Component(interaction: MessageComponentInteraction, action: string, argument: string): Promise<void> {
        if (action === "open") return this.Open(interaction);
        if (action === "dm" && interaction.isButton()) return this.StartDirect(interaction);
        if (action === "act" && interaction.isStringSelectMenu()) return this.Action(interaction, Number(argument));
        if (action === "dmclose" && interaction.isButton()) return this.CloseFromDirect(interaction);
        if (action === "dmguild" && interaction.isStringSelectMenu()) return this.DirectGuild(interaction);
        if (action === "dmopt" && interaction.isStringSelectMenu()) return this.OpenFromDirect(interaction, argument, interaction.values[0]);
        if (action === "adduser" && interaction.isUserSelectMenu()) return this.Members(interaction, Number(argument), true);
        if (action === "removeuser" && interaction.isUserSelectMenu()) return this.Members(interaction, Number(argument), false);

        if (!interaction.isStringSelectMenu()) return;

        const value = interaction.values[0];
        const service = this.client.ticketService;

        if (action === "transfer") {
            return this.Run(interaction, Number(argument), async (context, member) => {
                await service.Transfer(context, member, value);

                return `🔁 Verschoben nach **${context.config.options.find((option) => option.id === value)?.name ?? value}**.`;
            });
        }

        if (action === "priority") {
            return this.Run(interaction, Number(argument), async (context, member) => {
                const priority = value as TicketPriority;

                await service.SetPriority(context, member, priority);

                return `${PRIORITY_LABELS[priority].emoji} Priorität steht auf **${PRIORITY_LABELS[priority].name}**.`;
            });
        }

        if (action === "slowmode") {
            return this.Run(interaction, Number(argument), async (context, member) => {
                await service.SetSlowmode(context, member, Number(value));

                return `⏱️ Slowmode: **${SlowmodeLabel(Number(value))}**.`;
            });
        }
    }

    /** Panel-Klick: Knopf mit System und Option in der customId oder Auswahlmenü. */
    private async Open(interaction: MessageComponentInteraction): Promise<void> {
        const select = interaction.isStringSelectMenu();
        const { systemId, argument } = ParseTicketId(interaction.customId, select);
        const optionId = select ? interaction.values[0] : (argument ?? "");
        const guild = interaction.guild;

        if (!guild) return;

        // Discord merkt sich die Auswahl im Menü, bis die Nachricht neu kommt -
        // sonst ließe sich dieselbe Option kein zweites Mal wählen.
        if (await this.Ask(interaction, guild, systemId, optionId)) {
            if (interaction.isStringSelectMenu()) void this.ResetPanel(interaction);

            return;
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        if (interaction.isStringSelectMenu()) void this.ResetPanel(interaction);

        try {
            const system = await this.client.ticketService.ResolveSystem(guild.id, systemId);
            const ticket = await this.client.ticketService.Open(guild, interaction.user, system.id, optionId);

            await interaction.editReply(
                Edit(
                    InfoView(
                        ticket.contact === "modmail"
                            ? `📬 Dein Ticket ${TicketNumber(ticket.number, ticket.code)} ist offen. Schreib mir einfach hier per DM weiter.`
                            : `🎫 Dein Ticket ${TicketNumber(ticket.number, ticket.code)} steht bereit: <#${ticket.channelId}>`,
                        "#35e07f"
                    )
                )
            );
        } catch (error) {
            await this.Refuse(interaction, error);
        }
    }

    /** "Ticket per DM starten" im ModMail-Panel: Der Server steht fest - die DM fragt nach dem Thema. */
    private async StartDirect(interaction: ButtonInteraction): Promise<void> {
        const guild = interaction.guild;

        if (!guild) return;

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
            const channelId = await this.client.ticketService.OfferDirect(guild, interaction.user);
            const builder = new ComponentV2Builder({ accentColor: "#35e07f" })
                .text("📬 Schau in deine DMs, dort wählst du dein Thema.")
                .buttons({ url: `https://discord.com/channels/@me/${channelId}`, label: "Zur DM", emoji: "📬" });

            await interaction.editReply(Edit({ components: [builder.build()], files: [] }));
        } catch (error) {
            await this.Refuse(interaction, error);
        }
    }

    /**
     * Warum ein Ticket nicht aufgeht - Gesperrte sehen die Absage des Servers statt eines Fehlers.
     * W-0157: system - das System, um das es geht (per DM das ModMail-System); ohne aus dem Panel.
     */
    private async Refuse(
        interaction: MessageComponentInteraction | ModalSubmitInteraction,
        error: unknown,
        guild: Guild | null = interaction.guild,
        system: ITicketSystem | null = null
    ): Promise<void> {
        if (!(error instanceof TicketError) || !guild) throw error;

        if (error.doc) {
            const config = system ?? (await this.PanelSystem(interaction, guild));
            const values = TicketValues(guild, config, { user: interaction.user });

            await this.Answer(interaction, await MessageView(this.client, guild, config, error.doc, values));

            return;
        }

        await this.Answer(interaction, ErrorView(error.message));
    }

    /**
     * W-0156: Hat das Thema Fragen, kommt zuerst das Modal. Es muss die erste
     * Antwort auf den Klick sein (vor jedem defer) - deshalb laufen die schnellen
     * Prüfungen vorher, und eine Absage kommt statt des Modals.
     * true: Modal oder Absage sind raus, sonst geht es normal weiter.
     */
    private async Ask(interaction: MessageComponentInteraction, guild: Guild, systemId: number | null, optionId: string): Promise<boolean> {
        const service = this.client.ticketService;
        const system = await service.ResolveSystem(guild.id, systemId).catch(() => null);
        const option = system?.options.find((entry) => entry.id === optionId);

        // W-0157 (Review): ein altes Thema nur mit Hinweistexten öffnet ohne Modal - eins ohne Eingabefeld nimmt Discord nicht sicher an.
        if (!system || !option?.questions.some((question) => question.kind !== "info")) return false;

        try {
            await service.Check(guild, interaction.user, system, option, true);
        } catch (error) {
            // Kein Modal mehr - also erst quittieren, die Absage braucht ihre Zeit.
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            await this.Refuse(interaction, error, guild, system);

            return true;
        }

        await interaction.showModal(QuestionModal(AskId(system.id, option.id), option.modalTitle ?? option.name, option.questions));

        return true;
    }

    /**
     * W-0156: Das Modal ist abgeschickt. Seit dem Öffnen kann sich alles
     * geändert haben - gesperrt, Grenze erreicht, Thema gelöscht -, deshalb
     * prüft es alles noch einmal, bevor das Ticket entsteht.
     */
    private async Submit(interaction: ModalSubmitInteraction): Promise<void> {
        const { systemId, argument } = ParseTicketId(interaction.customId);

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const service = this.client.ticketService;
        // Im Server steht der Server fest; per DM (ModMail) sagt ihn das System.
        const stored = systemId === null ? null : await this.client.ticketSystems.Get(systemId);
        const guild = interaction.guild ?? (stored ? this.client.guilds.cache.get(stored.guildId) : undefined) ?? null;

        // W-0157: Per DM sagt nur das System den Server - ist es schon aufgeräumt, gibt es nichts mehr zu öffnen.
        if (!guild && systemId !== null && !stored) throw new TicketError("Dieses Ticket-System gibt es nicht mehr.");
        if (!guild) throw new TicketError("Diesen Server erreiche ich gerade nicht.");

        const system = await service.ResolveSystem(guild.id, systemId);
        const option = system.options.find((entry) => entry.id === argument);

        if (!option) throw new TicketError("Diese Option gibt es nicht mehr, das Panel ist wohl veraltet.");

        try {
            await service.Check(guild, interaction.user, system, option);
        } catch (error) {
            await this.Refuse(interaction, error, guild, system);

            return;
        }

        const { answers, files } = ReadAnswers(AnswerSource(interaction), option.questions);
        const ticket = await service.Open(guild, interaction.user, system.id, option.id, answers, files);
        const text =
            ticket.contact === "modmail"
                ? `📬 Dein Ticket ${TicketNumber(ticket.number, ticket.code)} ist offen. Schreib mir einfach hier per DM weiter.`
                : `🎫 Dein Ticket ${TicketNumber(ticket.number, ticket.code)} steht bereit: <#${ticket.channelId}>`;

        await interaction.editReply(Edit(InfoView(text, "#35e07f")));

        if (ticket.contact === "modmail") {
            // Die Themenwahl in der DM zeigt jetzt, dass es geklappt hat.
            await interaction.message?.edit(Edit(InfoView(`✅ Ticket ${TicketNumber(ticket.number, ticket.code)} auf **${guild.name}** ist offen.`, "#35e07f"))).catch(() => undefined);
            await service.FlushPending(interaction.user, ticket);
        }
    }

    /** W-0156: das System des geklickten Panels; ohne passendes das erste des Servers. */
    private async PanelSystem(interaction: MessageComponentInteraction | ModalSubmitInteraction, guild: Guild): Promise<ITicketSystem> {
        const { systemId } = ParseTicketId(interaction.customId, interaction.isStringSelectMenu());

        return this.client.ticketService.ResolveSystem(guild.id, systemId).catch(() => this.client.ticketSystems.First(guild.id));
    }

    private async ResetPanel(interaction: StringSelectMenuInteraction): Promise<void> {
        const guild = interaction.guild;

        if (!guild) return;

        // W-0157: Das Menü eines gelöschten Systems bleibt stehen - nicht mit dem ersten System überschreiben.
        const { systemId } = ParseTicketId(interaction.customId, true);
        const config = await this.client.ticketService.ResolveSystem(guild.id, systemId).catch(() => null);

        if (config?.style !== "select") return;

        const view = await PanelView(this.client, guild, config);

        await interaction.message.edit({ ...view, attachments: [], allowedMentions: { parse: [] } }).catch(() => undefined);
    }

    /* ----------------------------------------------------------
       Das Aktions-Menü im Ticket
       ---------------------------------------------------------- */
    private async Action(interaction: StringSelectMenuInteraction, ticketId: number): Promise<void> {
        const service = this.client.ticketService;
        const context = await service.Context(ticketId, interaction.guildId);
        const member = await this.Member(interaction);
        const action = interaction.values[0];

        // Schließen darf auch der Ersteller - alles andere nur das Team. Geprüft
        // wird vor jedem Modal und jeder Nachfrage, nicht erst danach.
        if (action !== "close" && !service.IsStaff(member, context)) throw new TicketError("Das darf nur das Team.");

        // Sonst zeigt das Menü die zuletzt gewählte Aktion weiter an. Wer seine
        // Nachricht ohnehin selbst neu zeichnet, bekommt keine zweite Anfrage
        // dazwischen, die mit altem Stand zuletzt ankommen könnte.
        if (!["claim", "unclaim", "freeze"].includes(action)) void service.Refresh(context);

        switch (action) {
            case "close":
                return this.AskText(interaction, "close", ticketId, {
                    title: "Ticket schließen",
                    label: "Grund",
                    hint: "Optional, steht in der Abschluss-Nachricht",
                    id: "reason",
                    required: false,
                    max: 300,
                });

            case "staff_note":
                return this.AskText(interaction, "note", ticketId, {
                    title: "Team-Notiz",
                    label: "Notiz",
                    hint: "Nur fürs Team, der User sieht sie nie",
                    id: "note",
                    required: true,
                    max: 1000,
                    long: true,
                });

            case "blacklist":
                return this.AskText(interaction, "blacklist", ticketId, {
                    title: "User sperren",
                    label: "Grund",
                    hint: "Der User kann danach keine Tickets mehr öffnen, das Ticket wird geschlossen.",
                    id: "reason",
                    required: false,
                    max: 300,
                });

            case "schedule_meeting":
                return this.AskSchedule(interaction, ticketId);

            case "add_user":
            case "remove_user": {
                const add = action === "add_user";

                await interaction.reply(
                    Reply({
                        components: [
                            new ComponentV2Builder({ accentColor: "#00afff" })
                                .text(add ? "Wen soll ich zum Ticket hinzufügen?" : "Wen soll ich aus dem Ticket entfernen?")
                                .userSelect({
                                    customId: `${TICKET_PREFIX}:${add ? "adduser" : "removeuser"}:${ticketId}`,
                                    placeholder: add ? "User hinzufügen …" : "User entfernen …",
                                })
                                .build(),
                        ],
                        files: [],
                    })
                );

                return;
            }

            case "transfer": {
                const others = context.config.options.filter((option) => option.id !== context.ticket.optionId);

                if (others.length === 0) throw new TicketError("Es gibt keine andere Option, in die das Ticket passt.");

                await interaction.reply(
                    Reply({
                        components: [
                            new ComponentV2Builder({ accentColor: "#00afff" })
                                .text("Wohin soll das Ticket?")
                                .select({
                                    customId: `${TICKET_PREFIX}:transfer:${ticketId}`,
                                    placeholder: "Option wählen …",
                                    options: others.slice(0, 25).map((option) => ({
                                        label: option.name,
                                        value: option.id,
                                        description: option.description || undefined,
                                        emoji: option.emoji ?? undefined,
                                    })),
                                })
                                .build(),
                        ],
                        files: [],
                    })
                );

                return;
            }

            case "priority": {
                await interaction.reply(
                    Reply({
                        components: [
                            new ComponentV2Builder({ accentColor: "#00afff" })
                                .text("Wie dringend ist das Ticket?")
                                .select({
                                    customId: `${TICKET_PREFIX}:priority:${ticketId}`,
                                    placeholder: "Priorität wählen …",
                                    options: PRIORITIES.map((priority) => ({
                                        label: PRIORITY_LABELS[priority].name,
                                        value: priority,
                                        emoji: PRIORITY_LABELS[priority].emoji,
                                        default: context.ticket.priority === priority,
                                    })),
                                })
                                .build(),
                        ],
                        files: [],
                    })
                );

                return;
            }

            case "slowmode": {
                await interaction.reply(
                    Reply({
                        components: [
                            new ComponentV2Builder({ accentColor: "#00afff" })
                                .text(
                                    context.ticket.contact === "modmail"
                                        ? "Wie schnell darf der User schreiben? Bei ModMail bremst der Bot das Weiterleiten."
                                        : "Wie schnell darf im Ticket geschrieben werden?"
                                )
                                .select({
                                    customId: `${TICKET_PREFIX}:slowmode:${ticketId}`,
                                    placeholder: "Slowmode wählen …",
                                    options: SLOWMODE_STEPS.map((seconds) => ({
                                        label: SlowmodeLabel(seconds),
                                        value: String(seconds),
                                        default: context.ticket.slowmode === seconds,
                                    })),
                                })
                                .build(),
                        ],
                        files: [],
                    })
                );

                return;
            }

            // Diese vier reden mehrfach mit Discord, bevor sie fertig sind - länger
            // als die drei Sekunden, die Discord auf eine erste Antwort wartet.
            case "claim":
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                await service.Claim(context, member);

                return this.Done(interaction, "✅ Du bearbeitest das Ticket jetzt.");

            case "unclaim":
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                await service.Unclaim(context, member);

                return this.Done(interaction, "↩️ Das Ticket wartet wieder auf das Team.");

            case "freeze": {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                const frozen = await service.ToggleFreeze(context, member);

                return this.Done(interaction, frozen ? "🥶 Das Ticket ist eingefroren." : "🔓 Das Ticket ist wieder offen.");
            }

            case "anonymous_mode": {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                const on = await service.ToggleAnonymous(context, member);

                return this.Done(
                    interaction,
                    on
                        ? "🛡️ Anonymer Modus an: Deine Nachrichten in diesem Ticket erscheinen unter dem Team-Alias."
                        : "🛡️ Anonymer Modus aus: Du schreibst wieder unter deinem Namen."
                );
            }

            case "tldr_summary": {
                if (!service.IsStaff(member, context)) throw new TicketError("Das darf nur das Team.");

                await interaction.reply(Reply(SummaryView(context.config, context.ticket)));

                return;
            }

            case "media_vault": {
                await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                const items = await service.Vault(context, member);

                await interaction.editReply(Edit(VaultView(context.ticket, items)));

                return;
            }

            default:
                throw new TicketError("Diese Aktion kenne ich nicht.");
        }
    }

    /* ----------------------------------------------------------
       Nachfragen
       ---------------------------------------------------------- */
    private async Members(interaction: UserSelectMenuInteraction, ticketId: number, add: boolean): Promise<void> {
        await interaction.deferUpdate();

        const service = this.client.ticketService;
        const context = await service.Context(ticketId, interaction.guildId);
        const member = await this.Member(interaction);
        const user = interaction.users.first();

        if (!user) throw new TicketError("Da war niemand ausgewählt.");

        if (add) await service.AddUser(context, member, user);
        else await service.RemoveUser(context, member, user);

        await this.Done(interaction, add ? `➕ ${user} ist jetzt im Ticket.` : `➖ ${user} ist nicht mehr im Ticket.`);
    }

    /** Eine Auswahl, die eine Aktion auslöst und die Nachfrage danach ersetzt. */
    private async Run(
        interaction: StringSelectMenuInteraction,
        ticketId: number,
        work: (context: ITicketContext, member: GuildMember) => Promise<string>
    ): Promise<void> {
        await interaction.deferUpdate();

        const context = await this.client.ticketService.Context(ticketId, interaction.guildId);
        const member = await this.Member(interaction);

        await this.Done(interaction, await work(context, member));
    }

    private async AskText(
        interaction: StringSelectMenuInteraction,
        action: string,
        ticketId: number,
        field: { title: string; label: string; hint: string; id: string; required: boolean; max: number; long?: boolean }
    ): Promise<void> {
        await interaction.showModal(
            new ModalBuilder()
                .setCustomId(`${TICKET_PREFIX}:${action}:${ticketId}`)
                .setTitle(field.title)
                .addLabelComponents(
                    new LabelBuilder()
                        .setLabel(field.label)
                        .setDescription(field.hint)
                        .setTextInputComponent(
                            new TextInputBuilder()
                                .setCustomId(field.id)
                                .setStyle(field.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
                                .setRequired(field.required)
                                .setMaxLength(field.max)
                        )
                )
        );
    }

    private async AskSchedule(interaction: StringSelectMenuInteraction, ticketId: number): Promise<void> {
        const field = (id: string, label: string, hint: string, required: boolean, max: number, placeholder?: string) =>
            new LabelBuilder()
                .setLabel(label)
                .setDescription(hint)
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId(id)
                        .setStyle(TextInputStyle.Short)
                        .setRequired(required)
                        .setMaxLength(max)
                        .setPlaceholder(placeholder ?? "")
                );

        await interaction.showModal(
            new ModalBuilder()
                .setCustomId(`${TICKET_PREFIX}:schedule:${ticketId}`)
                .setTitle("Termin vereinbaren")
                .addLabelComponents(
                    field("date", "Datum", "TT.MM.JJJJ", true, 10, "24.12.2026"),
                    field("time", "Uhrzeit", "HH:MM in deutscher Zeit", true, 5, "18:30"),
                    field("note", "Notiz", "Optional, worum es im Gespräch geht", false, 300)
                )
        );
    }

    /* ----------------------------------------------------------
       Modals
       ---------------------------------------------------------- */
    private async Modal(interaction: ModalSubmitInteraction, action: string, argument: string): Promise<void> {
        // Schließen und Sperren reden mehrfach mit Discord - erst quittieren.
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const service = this.client.ticketService;
        const context = await service.Context(Number(argument), interaction.guildId);
        const member = await this.Member(interaction);

        if (action === "close") {
            await service.Close(context, member, interaction.fields.getTextInputValue("reason"));

            return this.Done(interaction, "🔒 Ticket geschlossen.");
        }

        if (action === "note") {
            await service.AddNote(context, member, interaction.fields.getTextInputValue("note"));

            return this.Done(interaction, "📝 Notiz gespeichert. Nur das Team sieht sie.");
        }

        if (action === "blacklist") {
            await service.Blacklist(context, member, interaction.fields.getTextInputValue("reason"));

            return this.Done(interaction, "🚫 User gesperrt und Ticket geschlossen.");
        }

        if (action === "schedule") {
            const date = ParseDate(interaction.fields.getTextInputValue("date"));
            const time = ParseTime(interaction.fields.getTextInputValue("time"));

            if (!date || !time) throw new TicketError("Datum oder Uhrzeit passen nicht: TT.MM.JJJJ und HH:MM.");

            const at = ZonedDate(date.year, date.month, date.day, time.hours, time.minutes).getTime();

            await service.Schedule(context, member, at, interaction.fields.getTextInputValue("note"));

            return this.Done(interaction, `📅 Termin steht: <t:${Math.floor(at / 1000)}:F>`);
        }
    }

    /* ----------------------------------------------------------
       ModMail in der DM
       ---------------------------------------------------------- */
    /** Ältere DMs tragen noch einen Knopf zum Schließen. Bei ModMail schließt aber nur das Team. */
    private async CloseFromDirect(interaction: ButtonInteraction): Promise<void> {
        await this.Answer(
            interaction,
            InfoView("🔒 Schließen kann nur das Team. Schreib einfach hier, wenn sich dein Anliegen erledigt hat, dann schließt es das Ticket.")
        );
    }

    /** Server gewählt - jetzt das Thema, auch wenn es nur eins gibt. */
    private async DirectGuild(interaction: StringSelectMenuInteraction): Promise<void> {
        const guild = this.client.guilds.cache.get(interaction.values[0]);

        if (!guild) throw new TicketError("Diesen Server erreiche ich gerade nicht.");

        await interaction.update(Edit(await this.client.ticketService.TopicPicker(guild, interaction.user)));
    }

    private async OpenFromDirect(interaction: StringSelectMenuInteraction, guildId: string, optionId: string): Promise<void> {
        const guild = this.client.guilds.cache.get(guildId);

        if (!guild) throw new TicketError("Diesen Server erreiche ich gerade nicht.");

        const modmail = await this.client.ticketSystems.ModMailOf(guild.id);

        // W-0156: Fragen? Dann das Modal - auch in der DM vor jedem defer.
        if (modmail && (await this.Ask(interaction, guild, modmail.id, optionId))) return;

        await interaction.deferUpdate();

        try {
            const system = modmail;

            if (!system) throw new TicketError("Auf diesem Server laufen Tickets nicht per DM.");

            const ticket = await this.client.ticketService.Open(guild, interaction.user, system.id, optionId);

            await interaction.message.edit(
                Edit(InfoView(`✅ Ticket ${TicketNumber(ticket.number, ticket.code)} auf **${guild.name}** ist offen.`, "#35e07f"))
            );

            await this.client.ticketService.FlushPending(interaction.user, ticket);
        } catch (error) {
            // W-0157 (Review): wie mit Fragen - Gesperrte sehen den Text des ModMail-Systems.
            await this.Refuse(interaction, error, guild, modmail);
        }
    }

    /* ----------------------------------------------------------
       Kleinkram
       ---------------------------------------------------------- */
    private async Member(interaction: MessageComponentInteraction | ModalSubmitInteraction): Promise<GuildMember> {
        if (interaction.member instanceof GuildMember) return interaction.member;

        const guild = interaction.guild;

        if (!guild) throw new TicketError("Diese Aktion geht nur auf dem Server selbst.");

        const member = await guild.members.fetch(interaction.user.id).catch(() => null);

        if (!member) throw new TicketError("Ich finde dich auf diesem Server nicht.");

        return member;
    }

    /**
     * Antwortet dorthin, wo die Interaktion gerade steht: nach einem defer wird
     * dessen Platzhalter ersetzt (bzw. die Nachfrage bei deferUpdate), sonst
     * kommt eine neue ephemere Antwort.
     */
    private async Answer(interaction: MessageComponentInteraction | ModalSubmitInteraction, view: ITicketView): Promise<void> {
        if (interaction.deferred && !interaction.replied) await interaction.editReply(Edit(view));
        else if (interaction.replied) await interaction.followUp(Reply(view));
        else await interaction.reply(Reply(view));
    }

    private async Done(interaction: MessageComponentInteraction | ModalSubmitInteraction, text: string): Promise<void> {
        await this.Answer(interaction, InfoView(text, "#35e07f"));
    }

    private async Fail(interaction: MessageComponentInteraction | ModalSubmitInteraction, text: string): Promise<void> {
        try {
            await this.Answer(interaction, ErrorView(text));
        } catch (problem) {
            logger.warn(`🎫 Fehlermeldung nicht zustellbar: ${String(problem)}`);
        }
    }
}

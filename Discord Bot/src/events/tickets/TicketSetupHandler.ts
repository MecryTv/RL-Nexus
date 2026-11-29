import {
    ChannelSelectMenuInteraction,
    Events,
    Interaction,
    LabelBuilder,
    MessageComponentInteraction,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    PermissionFlagsBits,
    RoleSelectMenuInteraction,
    StringSelectMenuBuilder,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import BotClient from "../../client/BotClient";
import Event from "../../structures/Event";
import ComponentV2Builder from "../../builder/ComponentV2Builder";
import { ISetupState, SetupPage, SetupStates, SetupView } from "../../builder/TicketSetupPanel";
import { TicketError } from "../../services/TicketService";
import {
    MESSAGE_KEYS,
    MESSAGE_LABELS,
    PANEL_STATES,
    SETUP_PREFIX,
    TicketAction,
    TicketMessageKey,
} from "../../constants/Tickets";
import { IMessageBlock, IMessageDoc } from "../../interfaces/builder/IMessageDoc";
import { ITicketConfig, ITicketOption, ITicketQuestion, ITicketSystem, QuestionKind } from "../../interfaces/services/tickets/ITicket";
import { QUESTION_KINDS } from "../../constants/Tickets";
import { TEMPLATE_IDS, TEMPLATE_LABELS, TicketTemplate } from "../../constants/TicketTemplates";
import { ChoiceMax, KIND_LABELS, ParseChoices, ParseLength, QuestionTextModal } from "../../builder/TicketSetupQuestions";
import { AnswerLines, AnswerSource, QuestionDefaults, QuestionModal, ReadAnswers, SwitchKind } from "../../services/tickets/TicketQuestions";

/** Der erste Textbaustein - das ist der Text, den die Kurzfassung bearbeitet. */
function FirstText(doc: IMessageDoc): string {
    const block = doc.blocks.find((entry) => entry.type === "text");

    return block?.type === "text" ? block.body : "";
}

function FirstImage(doc: IMessageDoc): string {
    const block = doc.blocks.find((entry) => entry.type === "image");

    return block?.type === "image" ? block.images[0] ?? "" : "";
}

/**
 * Kurzfassung in ein Dokument zurückschreiben: Text und Bild ersetzen genau
 * ihren Baustein, alles andere aus dem Dashboard bleibt stehen.
 */
function ApplyShort(doc: IMessageDoc, text: string, accent: string, image: string): IMessageDoc {
    const blocks: IMessageBlock[] = [...doc.blocks];
    const textIndex = blocks.findIndex((block) => block.type === "text");

    if (textIndex >= 0) blocks[textIndex] = { type: "text", body: text };
    else if (text) blocks.unshift({ type: "text", body: text });

    const imageIndex = blocks.findIndex((block) => block.type === "image");

    if (!image && imageIndex >= 0) blocks.splice(imageIndex, 1);
    else if (image && imageIndex >= 0) blocks[imageIndex] = { type: "image", images: [image] };
    else if (image) blocks.push({ type: "image", images: [image] });

    return { ...(accent ? { accent } : {}), blocks };
}

/**
 * Der Assistent hinter /ticket setup. Er schreibt über denselben TicketService
 * wie das Dashboard - es gibt keine zweite Stelle, die Einstellungen prüft.
 */
export default class TicketSetupHandler extends Event {
    constructor(client: BotClient) {
        super(client, {
            name: Events.InteractionCreate,
            description: "Bedient den Einrichtungs-Assistenten von /ticket setup",
            once: false,
        });
    }

    async Execute(interaction: Interaction): Promise<void> {
        const isComponent = interaction.isMessageComponent();

        if (!isComponent && !interaction.isModalSubmit()) return;
        if (!interaction.customId.startsWith(`${SETUP_PREFIX}:`)) return;

        const [, action, argument] = interaction.customId.split(":");

        try {
            if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
                throw new TicketError("Dafür brauchst du „Server verwalten“.");
            }

            if (interaction.isModalSubmit()) await this.Modal(interaction, action, argument);
            else await this.Component(interaction, action);
        } catch (error) {
            if (error instanceof TicketError) {
                await this.Fail(interaction, error.message);

                return;
            }

            const normalized = error instanceof Error ? error : new Error(String(error));

            await this.Fail(interaction, "Das hat nicht geklappt. Ich habe es den Entwicklern gemeldet.");
            await this.client.guardian.ReportError(normalized, interaction, `Ticket-Setup: ${interaction.customId}`);
        }
    }

    /* ----------------------------------------------------------
       Klicks
       ---------------------------------------------------------- */
    private async Component(interaction: MessageComponentInteraction, action: string): Promise<void> {
        const state = this.State(interaction.message.id);
        const guild = interaction.guild!;
        const service = this.client.ticketService;

        state.notice = null;

        // Alles außer den Modals erst quittieren: Speichern legt im Forum
        // unter Umständen Tags an und zieht das Panel nach - das dauert länger als
        // die drei Sekunden, die Discord auf eine erste Antwort wartet.
        if (!["add", "edit", "msg", "sysnew", "qtext", "qadd", "qtest", "qtitle"].includes(action)) await interaction.deferUpdate();

        // W-0156: die Startseite mit allen Systemen.
        if (action === "sys" && interaction.isStringSelectMenu()) {
            Object.assign(state, { systemId: Number(interaction.values[0]), page: "start", optionId: null, questionId: null, confirmDelete: false });

            return this.Show(interaction, state);
        }

        if (action === "sysnew" && interaction.isButton()) return this.AskSystem(interaction);

        if (action === "sysback") {
            Object.assign(state, { page: "systems", confirmDelete: false });

            return this.Show(interaction, state);
        }

        const config = await this.System(guild.id, state);

        if (action === "sysdup") {
            const copy = await service.CreateSystem(guild, { name: `${config.name} (Kopie)`.slice(0, 40), emoji: config.emoji, template: null, copyOf: config.id });

            Object.assign(state, { systemId: copy.id, page: "start", optionId: null, confirmDelete: false });
            state.notice = `📑 „${copy.name}“ steht, mit allen Themen und Fragen. Ein Panel hat die Kopie noch nicht.`;

            return this.Show(interaction, state);
        }

        if (action === "sysdel") {
            if (!state.confirmDelete) {
                state.confirmDelete = true;
                state.notice = "Noch ein Klick auf „Wirklich löschen?“ löscht das System. Offene Tickets laufen zu Ende, das Panel verschwindet.";

                return this.Show(interaction, state);
            }

            await service.DeleteSystem(guild, config.id);
            Object.assign(state, { systemId: null, page: "systems", optionId: null, confirmDelete: false });
            state.notice = `🗑️ „${config.name}“ ist gelöscht.`;

            return this.Show(interaction, state);
        }

        // W-0156: die Fragen eines Themas.
        const option = config.options.find((entry) => entry.id === state.optionId) ?? null;
        const question = option?.questions.find((entry) => entry.id === state.questionId) ?? null;

        if (action === "q") {
            if (!option) throw new TicketError("Wähle zuerst eine Option aus.");

            Object.assign(state, { page: "questions", questionId: option.questions[0]?.id ?? null });

            return this.Show(interaction, state);
        }

        if (action === "qback") {
            state.page = "options";

            return this.Show(interaction, state);
        }

        if (action === "qpick" && interaction.isStringSelectMenu()) {
            state.questionId = interaction.values[0];

            return this.Show(interaction, state);
        }

        if (action === "qkind" && interaction.isStringSelectMenu()) {
            const kind = interaction.values[0] as QuestionKind;

            if (!QUESTION_KINDS.includes(kind)) throw new TicketError("Diese Feldart kenne ich nicht.");

            await this.Questions(state, config, (questions) => questions.map((entry) => (entry.id === state.questionId ? SwitchKind(entry, kind) : entry)), `Feldart: ${KIND_LABELS[kind].name}.`);

            return this.Show(interaction, state);
        }

        if (action === "qreq" || action === "qmulti") {
            await this.Questions(state, config, (questions) =>
                questions.map((entry) => {
                    if (entry.id !== state.questionId) return entry;
                    if (action === "qreq") return { ...entry, required: !entry.required, min: entry.kind === "file" || entry.kind === "checkboxes" || entry.multiple ? (entry.required ? 0 : Math.max(1, entry.min)) : entry.min };

                    const multiple = !entry.multiple;

                    return { ...entry, multiple, max: multiple ? entry.choices.length : 1, min: entry.required ? 1 : 0 };
                })
            );

            return this.Show(interaction, state);
        }

        if (action === "qup") {
            await this.Questions(state, config, (questions) => {
                const index = questions.findIndex((entry) => entry.id === state.questionId);

                if (index > 0) [questions[index - 1], questions[index]] = [questions[index]!, questions[index - 1]!];

                return questions;
            });

            return this.Show(interaction, state);
        }

        if (action === "qdel") {
            const index = option?.questions.findIndex((entry) => entry.id === state.questionId) ?? -1;

            await this.Questions(state, config, (questions) => questions.filter((entry) => entry.id !== state.questionId), "🗑️ Frage gelöscht.");
            state.questionId = option?.questions.filter((entry) => entry.id !== state.questionId)[Math.max(0, index - 1)]?.id ?? null;

            return this.Show(interaction, state);
        }

        if (action === "qtext" && interaction.isButton()) {
            if (!question) throw new TicketError("Wähle zuerst eine Frage aus.");

            return interaction.showModal(QuestionTextModal(`${SETUP_PREFIX}:qtextsubmit:${question.id}`, question));
        }

        if (action === "qadd" && interaction.isStringSelectMenu()) {
            const kind = interaction.values[0] as QuestionKind;

            if (!QUESTION_KINDS.includes(kind)) throw new TicketError("Diese Feldart kenne ich nicht.");

            // Erst beim Absenden entsteht die Frage - Abbrechen lässt nichts zurück.
            return interaction.showModal(QuestionTextModal(`${SETUP_PREFIX}:qnew:${kind}`, QuestionDefaults(kind)));
        }

        if (action === "qtest" && interaction.isButton()) {
            if (!option?.questions.length) throw new TicketError("Dieses Thema hat noch keine Fragen.");

            return interaction.showModal(QuestionModal(`${SETUP_PREFIX}:qtestsubmit`, option.modalTitle ?? option.name, option.questions));
        }

        if (action === "qtitle" && interaction.isButton()) {
            if (!option) throw new TicketError("Wähle zuerst eine Option aus.");

            const input = new TextInputBuilder().setCustomId("title").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(45);

            if (option.modalTitle) input.setValue(option.modalTitle);

            return interaction.showModal(
                new ModalBuilder()
                    .setCustomId(`${SETUP_PREFIX}:qtitlesubmit`)
                    .setTitle("Titel des Modals")
                    .addLabelComponents(new LabelBuilder().setLabel("Titel").setDescription(`Leer: der Name des Themas („${option.name}“)`.slice(0, 100)).setTextInputComponent(input))
            );
        }

        if (action === "page" && interaction.isStringSelectMenu()) {
            state.page = interaction.values[0] as SetupPage;

            return this.Show(interaction, state);
        }

        if (action === "contact") {
            await this.Patch(guild.id, { contact: config.contact === "direct" ? "modmail" : "direct" }, state);

            return this.Show(interaction, state);
        }

        if (action === "surface") {
            await this.Patch(guild.id, { surface: config.surface === "channel" ? "forum" : "channel" }, state);

            return this.Show(interaction, state);
        }

        if (action === "style") {
            await this.Patch(guild.id, { style: config.style === "buttons" ? "select" : "buttons" }, state);

            return this.Show(interaction, state);
        }

        if (action === "role" && interaction.isRoleSelectMenu()) {
            await this.Patch(guild.id, { supportRoleId: this.Role(interaction) }, state);

            return this.Show(interaction, state);
        }

        if (action === "forum" && interaction.isChannelSelectMenu()) {
            await this.Patch(guild.id, { forumId: this.Channel(interaction) }, state);

            return this.Show(interaction, state);
        }

        if (action === "limit" && interaction.isStringSelectMenu()) {
            await this.Patch(guild.id, { limit: Number(interaction.values[0]) }, state);

            return this.Show(interaction, state);
        }

        if (action === "delete" && interaction.isStringSelectMenu()) {
            await this.Patch(guild.id, { deleteAfter: Number(interaction.values[0]) }, state);

            return this.Show(interaction, state);
        }

        if (action === "actions" && interaction.isStringSelectMenu()) {
            await this.Patch(guild.id, { actions: interaction.values as TicketAction[] }, state);

            return this.Show(interaction, state);
        }

        if (action === "trsave") {
            await this.Patch(guild.id, { transcripts: { ...config.transcripts, enabled: !config.transcripts.enabled } }, state);

            return this.Show(interaction, state);
        }

        if (action === "trdm") {
            await this.Patch(guild.id, { transcripts: { ...config.transcripts, dm: !config.transcripts.dm } }, state);

            return this.Show(interaction, state);
        }

        if (action === "trchan" && interaction.isChannelSelectMenu()) {
            await this.Patch(guild.id, { transcripts: { ...config.transcripts, channelId: this.Channel(interaction) } }, state);

            return this.Show(interaction, state);
        }

        if (action === "trnone") {
            await this.Patch(guild.id, { transcripts: { ...config.transcripts, channelId: null } }, state, "Kein Log-Kanal mehr.");

            return this.Show(interaction, state);
        }

        if (action === "pick" && interaction.isStringSelectMenu()) {
            state.optionId = interaction.values[0];

            return this.Show(interaction, state);
        }

        if (action === "cat" && interaction.isChannelSelectMenu()) {
            return this.Option(interaction, state, config, (option) => ({ ...option, categoryId: this.Channel(interaction) }));
        }

        if (action === "optrole" && interaction.isRoleSelectMenu()) {
            return this.Option(interaction, state, config, (option) => ({ ...option, supportRoleId: this.Role(interaction) }));
        }

        if (action === "up") {
            const index = config.options.findIndex((option) => option.id === state.optionId);

            if (index <= 0) throw new TicketError("Die Option steht schon ganz oben.");

            const options = [...config.options];

            [options[index - 1], options[index]] = [options[index], options[index - 1]];

            await this.Patch(guild.id, { options }, state, "⬆️ Reihenfolge geändert.");

            return this.Show(interaction, state);
        }

        if (action === "del") {
            const options = config.options.filter((option) => option.id !== state.optionId);

            if (options.length === config.options.length) throw new TicketError("Wähle zuerst eine Option aus.");

            state.optionId = null;

            await this.Patch(guild.id, { options }, state, "🗑️ Option gelöscht. Offene Tickets bleiben, wo sie sind.");

            return this.Show(interaction, state);
        }

        if (action === "panelchan" && interaction.isChannelSelectMenu()) {
            state.panelChannelId = this.Channel(interaction);

            return this.Show(interaction, state);
        }

        if (action === "send") {
            const channelId = state.panelChannelId ?? config.panel.channelId;

            if (!channelId) throw new TicketError("Wähle zuerst einen Kanal.");

            const { url, state: placed } = await this.client.ticketService.SendPanel(guild, config.id, channelId);

            state.notice = `📮 ${PANEL_STATES[placed].text.replace("{channel}", `<#${channelId}>`)} [Ansehen](${url})`;

            return this.Show(interaction, state);
        }

        if (action === "unpanel") {
            const removed = await this.client.ticketService.RemovePanel(guild, config.id);

            state.notice = removed ? "🗑️ Panel entfernt." : "Es stand kein Panel mehr da, jetzt ist es auch vergessen.";

            return this.Show(interaction, state);
        }

        if (action === "add" && interaction.isButton()) return this.AskOption(interaction, null);

        if (action === "edit" && interaction.isButton()) {
            const option = config.options.find((entry) => entry.id === state.optionId);

            if (!option) throw new TicketError("Wähle zuerst eine Option aus.");

            return this.AskOption(interaction, option);
        }

        if (action === "msg" && interaction.isStringSelectMenu()) {
            const key = interaction.values[0] as TicketMessageKey;

            if (!MESSAGE_KEYS.includes(key)) throw new TicketError("Diese Nachricht kenne ich nicht.");

            return this.AskMessage(interaction, key, config);
        }
    }

    /* ----------------------------------------------------------
       Modals
       ---------------------------------------------------------- */
    private async Modal(interaction: ModalSubmitInteraction, action: string, argument: string): Promise<void> {
        const guild = interaction.guild!;
        const state = this.State(interaction.message?.id ?? "");

        state.notice = null;

        // W-0156: Testen antwortet nur dem Klickenden - die Ansicht bleibt, wie sie ist.
        if (action === "qtestsubmit") return this.TestAnswer(interaction, await this.System(guild.id, state), state);

        if (interaction.isFromMessage()) await interaction.deferUpdate();

        if (action === "sysnewsubmit") {
            const template = interaction.fields.getStringSelectValues("template")[0] ?? "empty";
            const copy = template.startsWith("copy:") ? Number(template.slice(5)) : null;
            const created = await this.client.ticketService.CreateSystem(guild, {
                name: interaction.fields.getTextInputValue("name"),
                emoji: interaction.fields.getTextInputValue("emoji").trim() || null,
                template: copy === null && (TEMPLATE_IDS as readonly string[]).includes(template) ? (template as TicketTemplate) : null,
                copyOf: copy,
            });

            Object.assign(state, { systemId: created.id, page: "start", optionId: null, confirmDelete: false });
            state.notice = `✅ „${created.name}“ steht. Richte es ein und schick dann das Panel.`;

            return this.Show(interaction, state);
        }

        const config = await this.System(guild.id, state);

        if (action === "qtextsubmit" || action === "qnew") {
            const option = config.options.find((entry) => entry.id === state.optionId);

            if (!option) throw new TicketError("Dieses Thema gibt es nicht mehr.");

            const base = action === "qnew" ? QuestionDefaults(argument as QuestionKind) : option.questions.find((entry) => entry.id === argument);

            if (!base) throw new TicketError("Diese Frage gibt es nicht mehr.");

            const edited = this.ReadQuestion(interaction, base);

            await this.Questions(
                state,
                config,
                (questions) => (action === "qnew" ? [...questions, edited] : questions.map((entry) => (entry.id === edited.id ? edited : entry))),
                action === "qnew" ? "➕ Frage hinzugefügt." : "✏️ Frage gespeichert."
            );
            state.questionId = edited.id;

            return this.Show(interaction, state);
        }

        if (action === "qtitlesubmit") {
            const title = interaction.fields.getTextInputValue("title").trim();
            const options = config.options.map((entry) => (entry.id === state.optionId ? { ...entry, modalTitle: title || null } : entry));

            await this.Patch(guild.id, { options }, state, "🏷️ Titel gespeichert.");

            return this.Show(interaction, state);
        }

        if (action === "opt") {
            const name = interaction.fields.getTextInputValue("name").trim();
            const description = interaction.fields.getTextInputValue("description").trim();
            const emoji = interaction.fields.getTextInputValue("emoji").trim();

            if (!name) throw new TicketError("Die Option braucht einen Namen.");
            if (emoji && !this.client.ticketService.CleanEmoji(emoji)) {
                throw new TicketError("Das Emoji kenne ich nicht. Nimm ein Standard-Emoji oder eins von diesem Server.");
            }

            const existing = config.options.find((option) => option.id === argument);
            const patched: ITicketOption = existing
                ? { ...existing, name, description, emoji: emoji || null }
                : {
                      id: "",
                      name,
                      // Leer heißt: Clean() leitet das Kürzel aus dem Namen ab.
                      code: "",
                      description,
                      emoji: emoji || null,
                      categoryId: null,
                      tagId: null,
                      supportRoleId: null,
                      opened: null,
                      questions: [],
                      modalTitle: null,
                  };

            const options = existing
                ? config.options.map((option) => (option.id === existing.id ? patched : option))
                : [...config.options, patched];

            const saved = await this.Patch(guild.id, { options }, state, existing ? "✏️ Option gespeichert." : "➕ Option angelegt.");

            state.optionId = existing ? existing.id : saved.options[saved.options.length - 1]?.id ?? null;

            return this.Show(interaction, state);
        }

        if (action === "msgedit") {
            const key = argument as TicketMessageKey;

            if (!MESSAGE_KEYS.includes(key)) throw new TicketError("Diese Nachricht kenne ich nicht.");

            const doc = ApplyShort(
                config.messages[key],
                interaction.fields.getTextInputValue("text").trim(),
                interaction.fields.getTextInputValue("accent").trim(),
                interaction.fields.getTextInputValue("image").trim()
            );

            await this.Patch(guild.id, { messages: { ...config.messages, [key]: doc } }, state, `✉️ ${MESSAGE_LABELS[key]} gespeichert.`);

            return this.Show(interaction, state);
        }
    }

    private async AskOption(interaction: MessageComponentInteraction, option: ITicketOption | null): Promise<void> {
        const field = (id: string, label: string, hint: string, value: string, required: boolean, max: number) =>
            new LabelBuilder()
                .setLabel(label)
                .setDescription(hint)
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId(id)
                        .setStyle(TextInputStyle.Short)
                        .setRequired(required)
                        .setMaxLength(max)
                        .setValue(value)
                );

        await interaction.showModal(
            new ModalBuilder()
                .setCustomId(`${SETUP_PREFIX}:opt:${option?.id ?? ""}`)
                .setTitle(option ? "Option bearbeiten" : "Option hinzufügen")
                .addLabelComponents(
                    field("name", "Name", "Steht auf dem Knopf bzw. im Menü", option?.name ?? "", true, 80),
                    field("description", "Beschreibung", "Kurzer Satz, nur im Auswahlmenü sichtbar", option?.description ?? "", false, 100),
                    field("emoji", "Emoji", "Standard-Emoji oder ein Server-Emoji wie <:name:123>", option?.emoji ?? "", false, 64)
                )
        );
    }

    private async AskMessage(
        interaction: MessageComponentInteraction,
        key: TicketMessageKey,
        config: ITicketConfig
    ): Promise<void> {
        const doc = config.messages[key];

        await interaction.showModal(
            new ModalBuilder()
                .setCustomId(`${SETUP_PREFIX}:msgedit:${key}`)
                .setTitle(MESSAGE_LABELS[key].slice(0, 45))
                .addLabelComponents(
                    new LabelBuilder()
                        .setLabel("Text")
                        .setDescription("Markdown und Platzhalter wie {user} oder {ticket.id}")
                        .setTextInputComponent(
                            new TextInputBuilder()
                                .setCustomId("text")
                                .setStyle(TextInputStyle.Paragraph)
                                .setRequired(true)
                                .setMaxLength(2000)
                                .setValue(FirstText(doc).slice(0, 2000))
                        ),
                    new LabelBuilder()
                        .setLabel("Farbe")
                        .setDescription("Balken links, als #rrggbb")
                        .setTextInputComponent(
                            new TextInputBuilder()
                                .setCustomId("accent")
                                .setStyle(TextInputStyle.Short)
                                .setRequired(false)
                                .setMaxLength(7)
                                .setValue(doc.accent ?? "")
                        ),
                    new LabelBuilder()
                        .setLabel("Bild")
                        .setDescription("https-Adresse, Galerie-ID oder leer lassen")
                        .setTextInputComponent(
                            new TextInputBuilder()
                                .setCustomId("image")
                                .setStyle(TextInputStyle.Short)
                                .setRequired(false)
                                .setMaxLength(300)
                                .setValue(FirstImage(doc))
                        )
                )
        );
    }

    /* ----------------------------------------------------------
       W-0156: Systeme und Fragen
       ---------------------------------------------------------- */
    /** Das System, das der Assistent gerade bearbeitet - ohne Wahl das erste. */
    private async System(guildId: string, state: ISetupState): Promise<ITicketSystem> {
        const system = state.systemId === null ? await this.client.ticketSystems.First(guildId) : await this.client.ticketService.Own(guildId, state.systemId);

        state.systemId = system.id;

        return system;
    }

    /** Ändert die Fragen des gewählten Themas und speichert über den TicketService (der prüft sie). */
    private async Questions(state: ISetupState, config: ITicketSystem, change: (questions: ITicketQuestion[]) => ITicketQuestion[], notice?: string): Promise<void> {
        const option = config.options.find((entry) => entry.id === state.optionId);

        if (!option) throw new TicketError("Dieses Thema gibt es nicht mehr.");

        const options = config.options.map((entry) => (entry.id === option.id ? { ...entry, questions: change(structuredClone(option.questions)) } : entry));

        await this.Patch(state.guildId, { options }, state, notice);
    }

    /** Die Felder des Texte-Modals in eine Frage. Was nicht passt, lehnt sie mit Grund ab statt still. */
    private ReadQuestion(interaction: ModalSubmitInteraction, base: ITicketQuestion): ITicketQuestion {
        const read = (id: string): string | null => {
            try {
                return interaction.fields.getTextInputValue(id);
            } catch {
                return null;
            }
        };
        const next: ITicketQuestion = { ...structuredClone(base), label: (read("label") ?? base.label).trim() };

        if (!next.label) throw new TicketError("Die Frage braucht einen Text.");

        for (const key of ["description", "placeholder", "short"] as const) {
            const value = read(key);

            if (value !== null) next[key] = value.trim();
        }

        const length = read("length");

        if (length !== null && length.trim()) {
            const parsed = ParseLength(length);

            if (!parsed || parsed.max < 1 || parsed.min > parsed.max) throw new TicketError("Die Länge passt nicht. Schreib sie als von-bis, etwa 3-32.");

            Object.assign(next, parsed);
        }

        const choices = read("choices");

        if (choices !== null) {
            next.choices = ParseChoices(choices).slice(0, ChoiceMax(next.kind));

            if (next.choices.length < (next.kind === "radio" ? 2 : 1)) throw new TicketError(next.kind === "radio" ? "Eine Einfachauswahl braucht mindestens zwei Einträge." : "Die Auswahl braucht mindestens einen Eintrag.");

            next.max = next.multiple || next.kind === "checkboxes" ? Math.min(next.max || next.choices.length, next.choices.length) : 1;
        }

        const count = read("count");

        if (count !== null && count.trim()) next.max = Math.min(10, Math.max(1, Number(count) || 1));

        return next;
    }

    /** „👁 Testen“: die Antworten, wie sie im Ticket stünden - nur für den Klickenden, nichts wird gespeichert. */
    private async TestAnswer(interaction: ModalSubmitInteraction, config: ITicketSystem, state: ISetupState): Promise<void> {
        const option = config.options.find((entry) => entry.id === state.optionId);
        const { answers } = ReadAnswers(AnswerSource(interaction), option?.questions ?? []);
        const view = new ComponentV2Builder({ accentColor: "#00afff" })
            .text("### 👁 So stünde es im Ticket")
            .subtext("Testlauf, nichts gespeichert, kein Ticket geöffnet.")
            .separator()
            .text(answers.length ? AnswerLines(answers, 3000) : "Keine Antworten.");

        await interaction.reply({ ...view.toMessage({ ephemeral: true }) });
    }

    /** „Neues System“: Name, Emoji und womit es startet. */
    private async AskSystem(interaction: MessageComponentInteraction): Promise<void> {
        const systems = await this.client.ticketSystems.List(interaction.guildId!);
        const text = (id: string, label: string, hint: string, required: boolean, max: number) =>
            new LabelBuilder().setLabel(label).setDescription(hint).setTextInputComponent(new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setRequired(required).setMaxLength(max));
        const start = new StringSelectMenuBuilder()
            .setCustomId("template")
            .setRequired(true)
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(
                ...TEMPLATE_IDS.map((id) => ({ label: TEMPLATE_LABELS[id].name, value: id, description: TEMPLATE_LABELS[id].text, emoji: TEMPLATE_LABELS[id].emoji, default: id === "support" })),
                ...systems.slice(0, 20).map((system) => ({ label: `Kopie von ${system.name}`.slice(0, 100), value: `copy:${system.id}`, description: "Alle Themen und Fragen, ohne Panel", emoji: "📑" }))
            );

        await interaction.showModal(
            new ModalBuilder()
                .setCustomId(`${SETUP_PREFIX}:sysnewsubmit`)
                .setTitle("Neues Ticket-System")
                .addLabelComponents(
                    text("name", "Name", "Zum Auseinanderhalten, etwa Bewerbungen", true, 40),
                    text("emoji", "Emoji", "Ein Standard-Emoji oder leer", false, 64),
                    new LabelBuilder().setLabel("Start mit").setDescription("Vorlage oder Kopie, alles lässt sich danach ändern").setStringSelectMenuComponent(start)
                )
        );
    }

    /* ----------------------------------------------------------
       Kleinkram
       ---------------------------------------------------------- */
    private State(messageId: string): ISetupState {
        const state = SetupStates.get(messageId);

        if (!state) throw new TicketError("Der Assistent ist abgelaufen. Öffne ihn mit `/ticket setup` neu.");

        return state;
    }

    private Role(interaction: RoleSelectMenuInteraction): string | null {
        const role = interaction.roles.first();

        // @everyone steht im Menü für "keine eigene Rolle".
        return role && role.id !== interaction.guildId ? role.id : null;
    }

    private Channel(interaction: ChannelSelectMenuInteraction): string | null {
        return interaction.channels.first()?.id ?? null;
    }

    private async Patch(
        guildId: string,
        patch: Partial<ITicketConfig>,
        state: ISetupState,
        notice?: string
    ): Promise<ITicketConfig> {
        const guild = this.client.guilds.cache.get(guildId)!;
        const config = await this.client.ticketService.Save(guild, (await this.System(guildId, state)).id, patch);

        if (notice) state.notice = notice;

        return config;
    }

    private async Option(
        interaction: MessageComponentInteraction,
        state: ISetupState,
        config: ITicketConfig,
        change: (option: ITicketOption) => ITicketOption
    ): Promise<void> {
        const current = config.options.find((option) => option.id === state.optionId);

        if (!current) throw new TicketError("Wähle zuerst eine Option aus.");

        const options = config.options.map((option) => (option.id === current.id ? change(option) : option));

        await this.Patch(interaction.guildId!, { options }, state, "✅ Option gespeichert.");

        return this.Show(interaction, state);
    }

    private async Show(interaction: MessageComponentInteraction | ModalSubmitInteraction, state: ISetupState): Promise<void> {
        const guild = interaction.guild!;
        const view = await SetupView(this.client, guild, state);
        const payload = { ...view, flags: MessageFlags.IsComponentsV2 as const };

        if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
        else if (interaction.isModalSubmit()) await interaction.reply({ ...view, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
        else await interaction.update(payload);

        if (interaction.message) SetupStates.set(interaction.message.id, state);
    }

    private async Fail(interaction: MessageComponentInteraction | ModalSubmitInteraction, text: string): Promise<void> {
        const view = {
            ...new ComponentV2Builder({ accentColor: "Red" }).text(`❌ ${text}`).toMessage({ ephemeral: true }),
        };

        if (interaction.replied || interaction.deferred) await interaction.followUp(view).catch(() => undefined);
        else await interaction.reply(view).catch(() => undefined);
    }
}

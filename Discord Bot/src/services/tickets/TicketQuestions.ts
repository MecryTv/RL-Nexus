/**
 * W-0156: Fragen vor dem Öffnen eines Tickets - prüfen, als Modal bauen,
 * Antworten lesen und für die Eröffnung aufbereiten. Ohne Discord-Verbindung
 * und ohne Datenbank, damit CheckTickets alles davon direkt prüfen kann.
 */
import {
    CheckboxBuilder,
    CheckboxGroupBuilder,
    escapeMarkdown,
    FileUploadBuilder,
    LabelBuilder,
    ModalBuilder,
    ModalSubmitInteraction,
    parseEmoji,
    RadioGroupBuilder,
    StringSelectMenuBuilder,
    TextDisplayBuilder,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import { CHOICE_GROUP_MAX, QUESTION_KINDS, QUESTION_LIMITS } from "../../constants/Tickets";
import { SENSITIVE } from "../../constants/Sensitive";
import { ITicketAnswer, ITicketChoice, ITicketQuestion, QuestionKind } from "../../interfaces/services/tickets/ITicket";
import { TicketError } from "../TicketService";

/** Eine Datei aus dem Modal, wie Discord sie liefert. */
export interface IAnswerFile {
    name: string;
    url: string;
    size: number;
    contentType: string | null;
}

/** Was ein abgeschicktes Modal hergibt - für CheckTickets ohne Discord nachzubauen. */
export interface IAnswerSource {
    text(id: string): string | null;
    values(id: string): string[];
    checked(id: string): boolean;
    files(id: string): IAnswerFile[];
}

const CHOICE_KINDS: readonly QuestionKind[] = ["select", "radio", "checkboxes"];
const MULTI_KINDS: readonly QuestionKind[] = ["checkboxes"];

function IsRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function Text(value: unknown, max: number): string {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function Int(value: unknown, min: number, max: number, fallback: number): number {
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;

    return Number.isInteger(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

/** Ein Emoji, wie Discord es in einer Auswahl nimmt: ein Unicode-Zeichen oder <:name:id>. */
function BasicEmoji(value: unknown): string | null {
    if (typeof value !== "string") return null;

    const text = value.trim();

    if (/^<a?:\w{2,32}:\d{17,20}>$/.test(text)) return text;

    return text.length > 0 && text.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text) && !/[\s<>:\w]/.test(text) ? text : null;
}

function ChoicesOf(kind: QuestionKind, input: unknown, emoji: (value: unknown) => string | null): ITicketChoice[] {
    if (!CHOICE_KINDS.includes(kind) || !Array.isArray(input)) return [];

    const max = kind === "select" ? QUESTION_LIMITS.choices : CHOICE_GROUP_MAX;
    const seen = new Set<string>();
    const choices: ITicketChoice[] = [];

    for (const raw of input) {
        if (!IsRecord(raw)) continue;

        const label = Text(raw.label, QUESTION_LIMITS.choiceText);

        // Der Name ist der Wert im Modal - zweimal derselbe ginge bei Discord nicht durch.
        if (!label || seen.has(label)) continue;

        seen.add(label);
        choices.push({ label, emoji: emoji(raw.emoji), description: Text(raw.description, QUESTION_LIMITS.choiceText) });

        if (choices.length >= max) break;
    }

    return choices;
}

/**
 * Die Fragen eines Themas, wie sie gespeichert werden dürfen: höchstens 5,
 * gekürzt auf Discords Grenzen, unbrauchbare fallen weg. Fragen nach
 * Passwörtern oder Zahlungsdaten lehnt sie ab (SENSITIVE).
 */
export function CleanQuestions(input: unknown, emoji: (value: unknown) => string | null = BasicEmoji): ITicketQuestion[] {
    if (!Array.isArray(input)) return [];

    const seen = new Set<string>();
    const questions: ITicketQuestion[] = [];

    for (const raw of input) {
        if (questions.length >= QUESTION_LIMITS.fields) break;
        if (!IsRecord(raw)) continue;

        const kind = raw.kind === undefined ? "short" : (QUESTION_KINDS as readonly unknown[]).includes(raw.kind) ? (raw.kind as QuestionKind) : null;

        if (!kind) continue;

        const info = kind === "info";
        const label = Text(raw.label, info ? QUESTION_LIMITS.info : QUESTION_LIMITS.label);

        if (!label) continue;

        const choices = ChoicesOf(kind, raw.choices, emoji);

        // Eine Auswahl ohne Möglichkeiten wäre eine Sackgasse; Discord will bei Punkten mindestens zwei.
        if (CHOICE_KINDS.includes(kind) && choices.length === 0) continue;
        if (kind === "radio" && choices.length < 2) continue;

        const base = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(raw.id) ? raw.id : `q${questions.length + 1}`;
        let id = base;

        for (let suffix = 2; seen.has(id); suffix++) id = `${base.slice(0, 28)}-${suffix}`;

        seen.add(id);

        const multiple = kind === "select" && raw.multiple === true;
        // Ein einzelner Haken lässt sich in Discord nicht erzwingen - Ja/Nein ist nie Pflicht.
        const required = kind === "checkbox" || info ? false : typeof raw.required === "boolean" ? raw.required : true;
        let min = 0;
        let max = 0;

        if (kind === "short" || kind === "long") {
            max = Int(raw.max, 1, QUESTION_LIMITS.text, kind === "short" ? 100 : 1000);
            min = Int(raw.min, 0, max, 0);
        } else if (multiple || MULTI_KINDS.includes(kind)) {
            max = Int(raw.max, 1, choices.length, choices.length);
            min = Math.max(required ? 1 : 0, Int(raw.min, 0, max, required ? 1 : 0));
        } else if (kind === "select" || kind === "radio") {
            min = required ? 1 : 0;
            max = 1;
        } else if (kind === "checkbox") {
            max = 1;
        } else if (kind === "file") {
            max = Int(raw.max, 1, QUESTION_LIMITS.files, 1);
            min = required ? Math.max(1, Int(raw.min, 1, max, 1)) : 0;
        }

        const question: ITicketQuestion = {
            id,
            kind,
            label,
            description: info ? "" : Text(raw.description, QUESTION_LIMITS.description),
            placeholder: kind === "short" || kind === "long" || kind === "select" ? Text(raw.placeholder, QUESTION_LIMITS.placeholder) : "",
            required,
            min,
            max,
            multiple,
            choices,
            short: info ? "" : Text(raw.short, QUESTION_LIMITS.short),
        };

        const texts = [question.label, question.description, question.placeholder, question.short, ...choices.flatMap((choice) => [choice.label, choice.description])];

        if (texts.some((text) => SENSITIVE.test(text))) {
            throw new TicketError(
                "Fragen dürfen nicht nach Passwort, Token, Zwei-Faktor-Code oder Zahlungsdaten fragen. So etwas sieht nach Phishing aus, und Discord wie Google warnen dann vor RL Nexus."
            );
        }

        questions.push(question);
    }

    return questions;
}

/** Eine neue Frage einer Feldart, wie sie die Bearbeitung anlegt. */
export function QuestionDefaults(kind: QuestionKind): ITicketQuestion {
    const choices: ITicketChoice[] = CHOICE_KINDS.includes(kind)
        ? [
              { label: "Option 1", emoji: null, description: "" },
              { label: "Option 2", emoji: null, description: "" },
          ]
        : [];
    const [cleaned] = CleanQuestions([
        {
            id: `q${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`,
            kind,
            label: kind === "info" ? "Bitte lies das kurz, bevor du absendest." : "Neue Frage",
            choices,
            required: kind === "checkboxes" || kind === "file" ? false : undefined,
        },
    ]);

    return cleaned!;
}

/** Das Modal mit den Fragen eines Themas - Felder in der Reihenfolge der Fragen. */
export function QuestionModal(customId: string, title: string, questions: ITicketQuestion[]): ModalBuilder {
    const modal = new ModalBuilder().setCustomId(customId).setTitle(title.slice(0, QUESTION_LIMITS.modalTitle) || "Ticket");
    const option = (choice: ITicketChoice) => ({ label: choice.label, value: choice.label, ...(choice.description ? { description: choice.description } : {}) });

    for (const question of questions.slice(0, QUESTION_LIMITS.fields)) {
        if (question.kind === "info") {
            modal.addTextDisplayComponents(new TextDisplayBuilder().setContent(question.label));
            continue;
        }

        const label = new LabelBuilder().setLabel(question.label);

        if (question.description) label.setDescription(question.description);

        if (question.kind === "short" || question.kind === "long") {
            const input = new TextInputBuilder()
                .setCustomId(question.id)
                .setStyle(question.kind === "long" ? TextInputStyle.Paragraph : TextInputStyle.Short)
                .setRequired(question.required)
                .setMaxLength(question.max);

            if (question.min > 0) input.setMinLength(question.min);
            if (question.placeholder) input.setPlaceholder(question.placeholder);

            label.setTextInputComponent(input);
        } else if (question.kind === "select") {
            const menu = new StringSelectMenuBuilder()
                .setCustomId(question.id)
                .setRequired(question.required)
                .setMinValues(question.multiple ? question.min : question.required ? 1 : 0)
                .setMaxValues(question.multiple ? question.max : 1)
                .addOptions(question.choices.map((choice) => ({ ...option(choice), ...(choice.emoji ? { emoji: parseEmoji(choice.emoji) ?? undefined } : {}) })));

            if (question.placeholder) menu.setPlaceholder(question.placeholder);

            label.setStringSelectMenuComponent(menu);
        } else if (question.kind === "radio") {
            label.setRadioGroupComponent(new RadioGroupBuilder().setCustomId(question.id).setRequired(question.required).addOptions(question.choices.map(option)));
        } else if (question.kind === "checkboxes") {
            label.setCheckboxGroupComponent(
                new CheckboxGroupBuilder()
                    .setCustomId(question.id)
                    .setRequired(question.required)
                    .setMinValues(question.min)
                    .setMaxValues(question.max)
                    .addOptions(question.choices.map(option))
            );
        } else if (question.kind === "checkbox") {
            label.setCheckboxComponent(new CheckboxBuilder().setCustomId(question.id));
        } else {
            label.setFileUploadComponent(new FileUploadBuilder().setCustomId(question.id).setRequired(question.required).setMinValues(question.min).setMaxValues(question.max));
        }

        modal.addLabelComponents(label);
    }

    return modal;
}

/** Ein abgeschicktes Modal als IAnswerSource. Fehlende Felder sind leer statt eines Fehlers. */
export function AnswerSource(interaction: ModalSubmitInteraction): IAnswerSource {
    const fields = interaction.fields;
    const attempt = <T>(read: () => T, fallback: T): T => {
        try {
            return read() ?? fallback;
        } catch {
            return fallback;
        }
    };

    return {
        text: (id) => attempt(() => fields.getTextInputValue(id) || null, null),
        values: (id) =>
            attempt(
                () => [...fields.getStringSelectValues(id)],
                attempt(
                    () => {
                        const value = fields.getRadioGroup(id);

                        return value ? [value] : [];
                    },
                    attempt(() => [...fields.getCheckboxGroup(id)], [] as string[])
                )
            ),
        checked: (id) => attempt(() => fields.getCheckbox(id), false),
        files: (id) =>
            attempt(
                () => [...(fields.getUploadedFiles(id)?.values() ?? [])].map((file) => ({ name: file.name, url: file.url, size: file.size, contentType: file.contentType })),
                [] as IAnswerFile[]
            ),
    };
}

/**
 * Die Antworten in der Reihenfolge der Fragen. Was zu keiner Frage mehr passt
 * (die Fragen haben sich seit dem Öffnen des Modals geändert), fällt weg -
 * genauso Einträge, die es nicht mehr gibt.
 */
export function ReadAnswers(source: IAnswerSource, questions: ITicketQuestion[]): { answers: ITicketAnswer[]; files: IAnswerFile[] } {
    const answers: ITicketAnswer[] = [];
    const files: IAnswerFile[] = [];

    for (const question of questions) {
        const label = question.short || question.label;

        if (question.kind === "short" || question.kind === "long") {
            const value = source.text(question.id)?.trim();

            if (value) answers.push({ id: question.id, label, value: value.slice(0, QUESTION_LIMITS.text) });
        } else if (CHOICE_KINDS.includes(question.kind)) {
            const picked = source
                .values(question.id)
                .map((value) => question.choices.find((choice) => choice.label === value))
                .filter((choice): choice is ITicketChoice => Boolean(choice))
                .map((choice) => (choice.emoji ? `${choice.emoji} ${choice.label}` : choice.label));

            if (picked.length === 0) continue;

            answers.push({ id: question.id, label, value: question.multiple || question.kind === "checkboxes" ? picked : picked[0]! });
        } else if (question.kind === "checkbox") {
            answers.push({ id: question.id, label, value: source.checked(question.id) });
        } else if (question.kind === "file") {
            const uploaded = source.files(question.id).slice(0, question.max || 1);

            if (uploaded.length === 0) continue;

            files.push(...uploaded);
            answers.push({ id: question.id, label, value: uploaded.map((file) => file.name).join(", "), files: uploaded.map((file) => file.name) });
        }
    }

    return { answers, files };
}

function ValueText(answer: ITicketAnswer): string {
    if (typeof answer.value === "boolean") return answer.value ? "Ja" : "Nein";

    return escapeMarkdown(Array.isArray(answer.value) ? answer.value.join(", ") : answer.value);
}

/**
 * Die Antworten als Text für die Eröffnung: je Antwort der Kurzname fett und
 * darunter der Wert. Passt es nicht in room Zeichen, kürzt sie zuerst den
 * längsten Wert - die Fragen bleiben immer ganz.
 */
export function AnswerLines(answers: ITicketAnswer[], room: number): string {
    const entries = answers.map((answer) => ({ label: answer.label, value: ValueText(answer) }));
    const render = () => entries.map((entry) => `**${entry.label}**\n${entry.value}`).join("\n");
    let text = render();

    while (text.length > room) {
        const longest = entries.reduce((a, b) => (b.value.length > a.value.length ? b : a), entries[0]!);

        if (longest.value.length <= 2) break;

        longest.value = `${longest.value.slice(0, Math.max(1, longest.value.length - (text.length - room) - 1))}…`;
        text = render();
    }

    return text.length > room ? `${text.slice(0, room - 1)}…` : text;
}

/** Welche Dateien ins Ticket passen. Zu große stehen dort nur mit Namen. */
export function FilePlan(files: IAnswerFile[], limitBytes: number): { upload: IAnswerFile[]; tooBig: string[] } {
    const upload: IAnswerFile[] = [];
    const tooBig: string[] = [];
    let total = 0;

    // W-0157 (Review): zusammen höchstens die Grenze - discord.js lädt jede Datei erst
    // in den Speicher - und höchstens 10 Dateien, mehr nimmt Discord je Nachricht nicht.
    for (const file of files) {
        if (upload.length < 10 && total + file.size <= limitBytes) {
            upload.push(file);
            total += file.size;
        } else {
            tooBig.push(file.name);
        }
    }

    return { upload, tooBig };
}

/**
 * Eine andere Feldart für dieselbe Frage (Discord-Assistent): Text,
 * Beschreibung und Kurzname bleiben, Grenzen und Einträge passen sich an.
 */
export function SwitchKind(question: ITicketQuestion, kind: QuestionKind): ITicketQuestion {
    const defaults = QuestionDefaults(kind);
    const [cleaned] = CleanQuestions([
        {
            ...question,
            kind,
            choices: CHOICE_KINDS.includes(kind) ? (question.choices.length >= 2 ? question.choices : defaults.choices) : [],
            min: defaults.min,
            max: defaults.max,
            multiple: false,
            required: kind === "checkbox" || kind === "info" ? false : question.required,
        },
    ]);

    return cleaned ?? { ...defaults, id: question.id };
}

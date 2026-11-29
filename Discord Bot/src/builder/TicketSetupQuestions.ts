/**
 * W-0156: die Fragen eines Themas in /ticket setup (Entwurf Runde 2, D1):
 * oben alle Fragen als Liste, darunter die gewählte mit Menüs und Knöpfen.
 * Texte ändert ein Modal, das nur fragt, was zur Feldart passt.
 */
import { LabelBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import ComponentV2Builder from "./ComponentV2Builder";
import { ITicketView } from "./TicketPanel";
import { CHOICE_GROUP_MAX, QUESTION_KINDS, QUESTION_LIMITS, SETUP_PREFIX } from "../constants/Tickets";
import { ITicketChoice, ITicketQuestion, ITicketSystem, QuestionKind } from "../interfaces/services/tickets/ITicket";

export const KIND_LABELS: Record<QuestionKind, { name: string; emoji: string; hint: string }> = {
    short: { name: "Kurzer Text", emoji: "🔤", hint: "Name, Epic-ID, Zahl" },
    long: { name: "Langer Text", emoji: "📝", hint: "Beschreibung, Begründung" },
    select: { name: "Auswahlliste", emoji: "🔽", hint: "bis 25 Einträge zum Aufklappen" },
    radio: { name: "Einfachauswahl", emoji: "🔘", hint: "sichtbare Punkte" },
    checkboxes: { name: "Mehrfachauswahl", emoji: "☑️", hint: "sichtbare Haken" },
    checkbox: { name: "Ja/Nein", emoji: "✅", hint: "ein Haken" },
    file: { name: "Datei", emoji: "📎", hint: "Bild oder Datei hochladen" },
    info: { name: "Hinweistext", emoji: "ℹ️", hint: "nur zum Lesen" },
};

const EMOJI = /^(<a?:\w{2,32}:\d{17,20}>|\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*|(?:\p{Regional_Indicator}){2})$/u;

/** Einträge im Modal: einer pro Zeile, „💎 Grand Champion | GC I bis III“. */
export function ParseChoices(text: string): ITicketChoice[] {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const [left = "", ...rest] = line.split("|");
            const [first = "", ...words] = left.trim().split(/\s+/);
            const emoji = words.length && EMOJI.test(first) ? first : null;

            return { label: (emoji ? words.join(" ") : left.trim()).trim(), emoji, description: rest.join("|").trim() };
        })
        .filter((choice) => choice.label);
}

export function FormatChoices(choices: ITicketChoice[]): string {
    return choices.map((choice) => `${choice.emoji ? `${choice.emoji} ` : ""}${choice.label}${choice.description ? ` | ${choice.description}` : ""}`).join("\n");
}

/** „3-32“ oder nur „32“ (dann ab 0). Alles andere: null. */
export function ParseLength(text: string): { min: number; max: number } | null {
    const range = /^\s*(\d{1,4})\s*[-–]\s*(\d{1,4})\s*$/.exec(text);

    if (range) return { min: Number(range[1]), max: Number(range[2]) };

    const single = /^\s*(\d{1,4})\s*$/.exec(text);

    return single ? { min: 0, max: Number(single[1]) } : null;
}

function Field(id: string, label: string, hint: string, value: string, options: { required?: boolean; max: number; long?: boolean }): LabelBuilder {
    const input = new TextInputBuilder()
        .setCustomId(id)
        .setStyle(options.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setRequired(options.required ?? false)
        .setMaxLength(options.max);

    if (value) input.setValue(value.slice(0, options.max));

    return new LabelBuilder().setLabel(label).setDescription(hint).setTextInputComponent(input);
}

/** Das Texte-Modal einer Frage - höchstens 5 Felder, je nach Feldart. */
export function QuestionTextModal(customId: string, question: ITicketQuestion): ModalBuilder {
    const modal = new ModalBuilder().setCustomId(customId).setTitle(`${KIND_LABELS[question.kind].name} bearbeiten`.slice(0, 45));

    if (question.kind === "info") {
        return modal.addLabelComponents(Field("label", "Text", "Steht im Modal über den Fragen", question.label, { required: true, max: QUESTION_LIMITS.info, long: true }));
    }

    const fields = [
        Field("label", "Frage", `Bis ${QUESTION_LIMITS.label} Zeichen`, question.label, { required: true, max: QUESTION_LIMITS.label }),
        Field("description", "Beschreibung", "Steht klein unter der Frage, optional", question.description, { max: QUESTION_LIMITS.description }),
    ];

    if (question.kind === "short" || question.kind === "long" || question.kind === "select") {
        fields.push(Field("placeholder", "Platzhalter", "Grau im leeren Feld, optional", question.placeholder, { max: QUESTION_LIMITS.placeholder }));
    }

    if (question.kind === "short" || question.kind === "long") {
        fields.push(Field("length", "Länge", "Zeichen von bis, etwa 3-32", `${question.min}-${question.max}`, { max: 9 }));
    } else if (question.kind === "select" || question.kind === "radio" || question.kind === "checkboxes") {
        fields.push(Field("choices", "Einträge", "Einer pro Zeile, Beschreibung nach |", FormatChoices(question.choices), { required: true, max: 4000, long: true }));
    } else if (question.kind === "file") {
        fields.push(Field("count", "Anzahl Dateien", "Höchstens, 1 bis 10", String(question.max || 1), { max: 2 }));
    }

    fields.push(Field("short", "Kurzname im Ticket", "Statt der ganzen Frage, optional", question.short, { max: QUESTION_LIMITS.short }));

    return modal.addLabelComponents(...fields);
}

/** Die Fragen-Ansicht eines Themas. */
export function QuestionsView(system: ITicketSystem, optionId: string | null, questionId: string | null, notice: string | null): ITicketView {
    const option = system.options.find((entry) => entry.id === optionId);
    const builder = new ComponentV2Builder({ accentColor: "#ff1e2d" });

    if (!option) {
        builder.title("❓ | Fragen", "Dieses Thema gibt es nicht mehr.").buttons({ customId: `${SETUP_PREFIX}:qback`, label: "Zum Thema", emoji: "⬅️" });

        return { components: [builder.build()], files: [] };
    }

    const questions = option.questions;
    const index = questions.findIndex((question) => question.id === questionId);
    const chosen = index >= 0 ? questions[index]! : null;

    builder.title(
        `❓ | Fragen · ${option.emoji && !option.emoji.startsWith("<") ? `${option.emoji} ` : ""}${option.name}`,
        `${system.name} · Modal „${option.modalTitle ?? option.name}“ · ${questions.length} von ${QUESTION_LIMITS.fields} Feldern`
    );

    if (notice) builder.subtext(notice);

    builder
        .separator()
        .text(
            questions.length
                ? questions.map((question, position) => `${position + 1}. ${KIND_LABELS[question.kind].emoji} **${question.label.slice(0, 80)}** · ${KIND_LABELS[question.kind].name} · ${question.required ? "Pflicht" : "optional"}`).join("\n")
                : "Noch keine Frage. Ohne Fragen öffnet das Ticket wie bisher sofort."
        );

    if (questions.length) {
        builder.select({
            customId: `${SETUP_PREFIX}:qpick`,
            placeholder: "Frage wählen …",
            options: questions.map((question) => ({
                label: question.label.slice(0, 100),
                value: question.id,
                emoji: KIND_LABELS[question.kind].emoji,
                description: `${KIND_LABELS[question.kind].name} · ${question.required ? "Pflicht" : "optional"}`,
                default: question.id === chosen?.id,
            })),
        });
    }

    if (chosen) {
        const lines = [`### ${KIND_LABELS[chosen.kind].emoji} ${chosen.label.slice(0, 200)}`];

        if (chosen.description) lines.push(chosen.description);
        if (chosen.choices.length) lines.push(`-# Einträge: ${chosen.choices.map((choice) => `${choice.emoji ? `${choice.emoji} ` : ""}${choice.label}`).join(" · ")}`.slice(0, 1000));
        if (chosen.short) lines.push(`-# Im Ticket als „${chosen.short}“`);

        builder
            .separator()
            .text(lines.join("\n"))
            .select({
                customId: `${SETUP_PREFIX}:qkind`,
                placeholder: "Feldart …",
                options: QUESTION_KINDS.map((kind) => ({ label: `Feldart: ${KIND_LABELS[kind].name}`, value: kind, emoji: KIND_LABELS[kind].emoji, description: KIND_LABELS[kind].hint, default: kind === chosen.kind })),
            })
            .buttons(
                { customId: `${SETUP_PREFIX}:qtext`, label: "Texte", emoji: "✏️", tone: "primary" },
                { customId: `${SETUP_PREFIX}:qreq`, label: `Pflicht: ${chosen.required ? "an" : "aus"}`, emoji: "🔁", disabled: chosen.kind === "checkbox" || chosen.kind === "info" },
                ...(chosen.kind === "select" ? [{ customId: `${SETUP_PREFIX}:qmulti`, label: `Mehrere: ${chosen.multiple ? "an" : "aus"}`, emoji: "🔁" }] : []),
                { customId: `${SETUP_PREFIX}:qup`, label: "Nach oben", emoji: "⬆️", disabled: index === 0 },
                { customId: `${SETUP_PREFIX}:qdel`, label: "Löschen", emoji: "🗑️", tone: "danger" }
            );
    }

    const full = questions.length >= QUESTION_LIMITS.fields;

    builder
        .separator()
        .select({
            customId: `${SETUP_PREFIX}:qadd`,
            placeholder: full ? `Mehr als ${QUESTION_LIMITS.fields} Felder nimmt Discord nicht` : "➕ Frage hinzufügen …",
            disabled: full,
            options: QUESTION_KINDS.map((kind) => ({ label: KIND_LABELS[kind].name, value: kind, emoji: KIND_LABELS[kind].emoji, description: KIND_LABELS[kind].hint })),
        })
        .buttons(
            { customId: `${SETUP_PREFIX}:qtest`, label: "Testen", emoji: "👁️", disabled: questions.length === 0 },
            { customId: `${SETUP_PREFIX}:qtitle`, label: "Modal-Titel", emoji: "🏷️" },
            { customId: `${SETUP_PREFIX}:qback`, label: "Zum Thema", emoji: "⬅️" }
        );

    return { components: [builder.build()], files: [] };
}

/** Wie viele Einträge eine Feldart höchstens hat. */
export function ChoiceMax(kind: QuestionKind): number {
    return kind === "select" ? QUESTION_LIMITS.choices : CHOICE_GROUP_MAX;
}

/**
 * W-0156: die Logik des Fragen-Studios ohne DOM - hinzufügen, verschieben,
 * duplizieren, löschen, Feldart wechseln, Beispiel-Antworten. CheckStudio
 * prüft sie direkt. Die Typen spiegeln ITicketQuestion im Bot.
 */

export type QuestionKind = "short" | "long" | "select" | "radio" | "checkboxes" | "checkbox" | "file" | "info";

export interface IChoice {
    label: string;
    emoji: string | null;
    description: string;
}

export interface IQuestion {
    id: string;
    kind: QuestionKind;
    label: string;
    description: string;
    placeholder: string;
    required: boolean;
    min: number;
    max: number;
    multiple: boolean;
    choices: IChoice[];
    short: string;
}

export interface IAnswer {
    id: string;
    label: string;
    value: string | string[] | boolean;
}

/** Discord nimmt höchstens 5 Felder in ein Modal. */
export const MAX_FIELDS = 5;

/** Die Feldarten links im Studio - Name, Zeichen und ein kurzer Hinweis. */
export const KINDS: { kind: QuestionKind; label: string; mark: string; hint: string }[] = [
    { kind: "short", label: "Kurzer Text", mark: "Aa", hint: "Name, Epic-ID" },
    { kind: "long", label: "Langer Text", mark: "¶", hint: "Beschreibung, Begründung" },
    { kind: "select", label: "Auswahlliste", mark: "▾", hint: "bis 25 Einträge" },
    { kind: "radio", label: "Einfachauswahl", mark: "◉", hint: "Punkte, sichtbar" },
    { kind: "checkboxes", label: "Mehrfachauswahl", mark: "☑", hint: "Haken, sichtbar" },
    { kind: "checkbox", label: "Ja/Nein", mark: "✓", hint: "ein Haken" },
    { kind: "file", label: "Datei", mark: "⇪", hint: "Bild oder Datei" },
    { kind: "info", label: "Hinweistext", mark: "i", hint: "nur zum Lesen" },
];

const CHOICE_KINDS: readonly QuestionKind[] = ["select", "radio", "checkboxes"];

function freshId(): string {
    return `q${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`;
}

function twoChoices(): IChoice[] {
    return [
        { label: "Option 1", emoji: null, description: "" },
        { label: "Option 2", emoji: null, description: "" },
    ];
}

/** Grenzen und Einträge passend zur Feldart - Text und Beschreibung bleiben. */
export function switchKind(question: IQuestion, kind: QuestionKind): IQuestion {
    const choices = CHOICE_KINDS.includes(kind) ? (question.choices.length >= 2 ? question.choices : twoChoices()) : [];
    const text = kind === "short" || kind === "long";

    return {
        ...question,
        kind,
        choices,
        placeholder: text || kind === "select" ? question.placeholder : "",
        multiple: kind === "select" ? question.multiple : false,
        // Ein einzelner Haken lässt sich in Discord nicht erzwingen, ein Hinweis ist keine Frage.
        required: kind === "checkbox" || kind === "info" ? false : kind === "checkboxes" || kind === "file" ? question.required && question.kind === kind : question.required,
        min: text ? 0 : kind === "select" || kind === "radio" ? 1 : 0,
        max: kind === "short" ? 100 : kind === "long" ? 1000 : kind === "checkboxes" ? choices.length : 1,
        short: kind === "info" ? "" : question.short,
    };
}

export function newQuestion(kind: QuestionKind): IQuestion {
    return switchKind(
        { id: freshId(), kind: "short", label: kind === "info" ? "Bitte lies das kurz, bevor du absendest." : "Neue Frage", description: "", placeholder: "", required: true, min: 0, max: 100, multiple: false, choices: [], short: "" },
        kind
    );
}

export function canAdd(questions: IQuestion[]): boolean {
    return questions.length < MAX_FIELDS;
}

export function addQuestion(questions: IQuestion[], kind: QuestionKind): IQuestion[] {
    return canAdd(questions) ? [...questions, newQuestion(kind)] : questions;
}

/** Eine Stelle nach oben (-1) oder unten (1). Am Rand bleibt alles, wie es ist. */
export function moveQuestion(questions: IQuestion[], index: number, delta: number): IQuestion[] {
    const target = index + delta;

    if (target < 0 || target >= questions.length) return questions;

    const next = [...questions];
    const [moved] = next.splice(index, 1);

    next.splice(target, 0, moved!);

    return next;
}

export function duplicateQuestion(questions: IQuestion[], index: number): IQuestion[] {
    const source = questions[index];

    if (!source || !canAdd(questions)) return questions;

    const next = [...questions];

    next.splice(index + 1, 0, { ...structuredClone(source), id: freshId() });

    return next;
}

export function removeQuestion(questions: IQuestion[], index: number): IQuestion[] {
    return questions.filter((_, position) => position !== index);
}

/** Antworten, wie sie im Ticket stünden - für die Ansichten „Ausgefüllt“ und „Im Ticket“. */
export function sampleAnswers(questions: IQuestion[]): IAnswer[] {
    return questions
        .filter((question) => question.kind !== "info")
        .map((question) => {
            const label = question.short || question.label;
            const pick = (choice: IChoice | undefined) => (choice ? `${choice.emoji ? `${choice.emoji} ` : ""}${choice.label}` : "");

            if (question.kind === "checkbox") return { id: question.id, label, value: true };
            if (question.kind === "checkboxes") return { id: question.id, label, value: question.choices.slice(0, 2).map(pick) };
            if (question.kind === "select" || question.kind === "radio") return { id: question.id, label, value: pick(question.choices[Math.min(1, question.choices.length - 1)]) };
            if (question.kind === "file") return { id: question.id, label, value: "screenshot.png" };

            return { id: question.id, label, value: question.kind === "long" ? "Ich spiele seit vier Jahren 3v3 und suche ein festes Team." : "MecryTv" };
        });
}

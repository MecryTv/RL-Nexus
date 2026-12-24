import { LabelBuilder, MessageCreateOptions, ModalBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import ComponentV2Builder from "./ComponentV2Builder";
import { PEAK_MAX, PEAK_MAX_FIELDS, PEAK_MIN, PEAK_PREFIX } from "../constants/PeakAsk";
import { PlaylistSlot } from "../interfaces/services/teams/ITeams";
import { EPIC_NAME_MAX, Fmt, Quote, ShortTeam } from "../services/teams/PeakAsk";
import { SafeText } from "../utils/safetext";

/**
 * Peak-DM (J-0072): Abfrage, Fenster, Bestätigung, Fehler, Erinnerung, „bereits
 * eingetragen“ und der Hinweis im Team-Kanal. Texte und Farben nach design/vorgaben.md K1–K14.
 * Jede Nachricht trägt allowedMentions { parse: [] }.
 */
const BLUE = 0x5865f2;
const GREEN = 0x57f287;
const YELLOW = 0xfee75c;
const DAY = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit" });

/** customId des Epic-Felds im Fenster (die Peak-Felder heißen 1v1, 2v2, 3v3). */
export const EPIC_FIELD = "epic";

const Name = (name: string): string => `**${SafeText(ShortTeam(name))}**`;

function Message(card: ComponentV2Builder): MessageCreateOptions {
    return { ...card.toMessage(), allowedMentions: { parse: [] } };
}

/** „**A**“, „**A** und **B**“, „**A**, **B** und **C**“. */
export function TeamList(names: readonly string[]): string {
    const bold = names.map(Name);

    return bold.length > 1 ? `${bold.slice(0, -1).join(", ")} und ${bold[bold.length - 1]}` : (bold[0] ?? "");
}

export function Range(): string {
    return `${Fmt(PEAK_MIN)} bis ${Fmt(PEAK_MAX)}`;
}

function Server(name: string): string | undefined {
    return name ? SafeText(name) : undefined;
}

/** Wert je Modus als eine Zeile: „**2v2** 1.450 · **3v3** 1.612“. */
function Values(modes: readonly PlaylistSlot[], peaks: Partial<Record<PlaylistSlot, number | null>>): string {
    return modes.flatMap((slot) => (typeof peaks[slot] === "number" ? [`**${slot}** ${Fmt(peaks[slot] as number)}`] : [])).join(" · ");
}

/* ----------------------------------------------------------
   Abfrage und Erinnerung
   ---------------------------------------------------------- */
export function AskDm(input: { askId: number; teams: readonly string[]; server: string; modes: readonly PlaylistSlot[]; withButton?: boolean; reminder?: boolean; cards?: boolean; epic?: boolean; by?: string; roleLabel?: string; missing?: readonly PlaylistSlot[] }): MessageCreateOptions {
    const card = new ComponentV2Builder({ accentColor: BLUE });
    // J-0073: Fehlt der Epic-Name, steht er an erster Stelle und wird bei Prime gesucht.
    const epic = input.epic === true;
    const lines = (example: boolean): string[] => [...(epic ? [example ? "**Epic-Name**: dein Name in Rocket League" : "**Epic-Name**"] : []), ...input.modes.map((slot) => (example ? `**${slot}**: deine höchste MMR, z. B. ${Fmt(1450)}` : `**${slot}**`))];
    const what = epic ? "dein Epic-Name und deine Peak Ranks" : "deine Peak Ranks";

    if (input.reminder) {
        card.text(`Für deinen Platz im Team ${TeamList(input.teams)} fehlen noch ${what}${input.cards === false ? "" : ", danach bekommst du die Team-Rolle"}:`).list(lines(false));
    } else if (input.cards === false) {
        // Wer schon im Kader stand: nur der fehlende Peak, keine Willkommenskarte.
        card.title("🎮 Peak Ranks fehlen", Server(input.server))
            .text(`Für die Team-MMR im Team ${TeamList(input.teams)} fehlen noch ${what}:`)
            .list(lines(true))
            .subtext(`Zahl von ${Range()}. Ohne Eingabe bleibt dein Platz im Kader bestehen. Ändern kannst du die Werte später mit „Peaks ändern“.`);
    } else {
        // J-0075 (Entwurf A mit der Zwei-Schritte-Liste aus B): wer eingetragen hat, was noch fehlt, danach kommt die Team-Rolle.
        const title = input.teams.length === 1 ? `🎮 Willkommen im Team ${SafeText(ShortTeam(input.teams[0]))}` : "🎮 Willkommen im Kader";
        const missing = input.missing ?? input.modes;
        const peaks = missing.length ? `Peaks eintragen (${missing.join(", ")})` : "";
        const first = epic ? (peaks ? `Epic-Namen und ${peaks}` : "Epic-Namen eintragen") : peaks;
        const who = input.by ? `<@${input.by}> hat dich` : "Du wurdest";
        const as = input.roleLabel ? ` als **${SafeText(input.roleLabel)}**` : "";
        const where = input.teams.length > 1 ? ` von ${TeamList(input.teams)}` : "";

        card.title(title, Server(input.server))
            .text(`${who}${as} in den Kader${where} eingetragen. Zwei Schritte noch:`)
            .list([first, "Die Team-Rolle bekommst du danach automatisch."], { ordered: true })
            .subtext(missing.length ? `Peak = deine höchste MMR im Modus, von ${Range()}.` : "Mit dem Epic-Namen finden wir dich in der Lobby.");
    }

    if (input.withButton !== false) card.buttons({ customId: `${PEAK_PREFIX}:ask:${input.askId}`, label: epic && !(input.missing ?? input.modes).length ? "Epic-Namen eintragen" : "Peaks eintragen", tone: "primary" });

    return Message(card);
}

export function ReminderDm(input: { askId: number; teams: readonly string[]; modes: readonly PlaylistSlot[]; firstAt: number; epic?: boolean; role?: boolean }): MessageCreateOptions {
    const card = new ComponentV2Builder({ accentColor: BLUE })
        .text(`Für deinen Platz im Team ${TeamList(input.teams)} fehlen noch ${input.epic ? "dein Epic-Name und deine Peak Ranks" : "deine Peak Ranks"}${input.role ? ", danach bekommst du die Team-Rolle" : ""}:`)
        .list([...(input.epic ? ["**Epic-Name**"] : []), ...input.modes.map((slot) => `**${slot}**`)])
        .subtext(`Erste Nachricht am ${DAY.format(input.firstAt)}.`)
        .buttons({ customId: `${PEAK_PREFIX}:ask:${input.askId}`, label: "Peaks eintragen", tone: "primary" });

    return Message(card);
}

/* ----------------------------------------------------------
   Fenster
   ---------------------------------------------------------- */
export function PeakModal(input: { askId: number; teams: readonly string[]; modes: readonly PlaylistSlot[]; values: Partial<Record<PlaylistSlot, string | number | null>>; epic?: { value: string } }): ModalBuilder {
    const modal = new ModalBuilder()
        .setCustomId(`${PEAK_PREFIX}:modal:${input.askId}`)
        .setTitle(input.epic ? "Dein Epic-Name und deine Peaks" : "Deine Peak Ranks")
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${TeamList(input.teams)} · ${input.epic ? "trag deinen Epic-Namen und je Modus deine höchste MMR ein." : "trag je Modus deine höchste MMR ein."}`));

    // J-0073: Das Epic-Feld steht vor den Peaks. Pflicht; Prime sucht den Namen beim Absenden.
    if (input.epic) {
        const field = new TextInputBuilder().setCustomId(EPIC_FIELD).setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(EPIC_NAME_MAX).setPlaceholder("Dein Name in Rocket League");

        if (input.epic.value) field.setValue(input.epic.value.slice(0, EPIC_NAME_MAX));

        modal.addLabelComponents(new LabelBuilder().setLabel("Epic-Name").setDescription("Dein Epic-Name, so wie er in Rocket League steht").setTextInputComponent(field));
    }

    for (const slot of input.modes.slice(0, PEAK_MAX_FIELDS)) {
        const given = input.values[slot];
        const field = new TextInputBuilder().setCustomId(slot).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(5).setPlaceholder("z. B. 1450");

        if (given !== undefined && given !== null && String(given) !== "") field.setValue(String(given).slice(0, 5));

        modal.addLabelComponents(new LabelBuilder().setLabel(`Peak ${slot}`).setDescription(`Deine höchste MMR im ${slot}, ${Range()}`).setTextInputComponent(field));
    }

    // Discord erlaubt fünf Teile im Fenster: mit Epic-Feld und drei Peaks ist das der Text oben plus vier Felder, der Fußtext entfällt.
    return input.epic && input.modes.slice(0, PEAK_MAX_FIELDS).length >= 3 ? modal : modal.addTextDisplayComponents(new TextDisplayBuilder().setContent("Du kannst die Werte später ändern."));
}

/* ----------------------------------------------------------
   Antworten
   ---------------------------------------------------------- */
/** Grün, Knopf „Peaks ändern“: die Abfrage-Karte wird zur Bestätigung. */
export function SavedDm(input: { askId: number; teams: readonly string[]; server: string; modes: readonly PlaylistSlot[]; peaks: Partial<Record<PlaylistSlot, number | null>>; value: number | null; welcomeChannelId: string | null; epicName?: string }): MessageCreateOptions {
    const shown = (["1v1", "2v2", "3v3"] as const).filter((slot) => input.modes.includes(slot) || typeof input.peaks[slot] === "number");
    const card = new ComponentV2Builder({ accentColor: GREEN })
        .title("✅ Peaks gespeichert", Server(input.server))
        .text(`Das steht jetzt für ${TeamList(input.teams)} im Kader:`)
        .list(shown.map((slot) => (typeof input.peaks[slot] === "number" ? `**${slot}** ${Fmt(input.peaks[slot] as number)}` : `**${slot}** nicht eingetragen`)));

    if (input.value !== null) card.text(`Dein Team-MMR: **${Fmt(input.value)}**`);
    if (input.epicName) card.text(`Epic-Name gefunden: **${SafeText(input.epicName)}**`);

    card.subtext(`${input.welcomeChannelId ? `Deine Willkommenskarte steht in <#${input.welcomeChannelId}>. ` : ""}Quelle: deine Angabe.`).buttons({ customId: `${PEAK_PREFIX}:edit:${input.askId}`, label: "Peaks ändern", tone: "secondary" });

    return Message(card);
}

/** Gelb, Knopf „Noch einmal“ - nichts wurde gespeichert. */
export function ErrorDm(input: { askId: number; errors: readonly { slot: PlaylistSlot; text: string }[]; empty: boolean }): MessageCreateOptions {
    const card = new ComponentV2Builder({ accentColor: YELLOW }).title("⚠️ Nichts gespeichert");

    if (input.empty) card.text("Du hast nichts eingetragen.");
    else card.text(input.errors.map((error) => `**${error.slot}**: ${error.text}`).join("\n"));

    card.subtext(`Erlaubt ist eine ganze Zahl von ${Range()}. Richtige Eingaben bleiben stehen.`).buttons({ customId: `${PEAK_PREFIX}:ask:${input.askId}`, label: "Noch einmal", tone: "primary" });

    return Message(card);
}

/** Gelb, Knopf „Noch einmal“ - nichts wurde gespeichert, weil der Epic-Name nicht bestätigt wurde. */
export function EpicErrorDm(input: { askId: number; kind: "empty" | "invalid" | "unknown" | "taken" | "down"; name?: string; text?: string }): MessageCreateOptions {
    const text = {
        empty: "Trag deinen Epic-Namen ein.",
        invalid: input.text ?? "Dieser Epic-Name geht nicht.",
        unknown: `Epic-Name nicht gefunden${input.name ? `: ${Quote(input.name)}` : ""}. Prüf die Schreibweise und probier es noch einmal.`,
        taken: "Dieses Epic-Konto ist schon mit einem anderen Discord-Konto verknüpft.",
        down: "Prüfung gerade nicht möglich, bitte später erneut. Dein Platz im Kader bleibt bestehen.",
    }[input.kind];
    const card = new ComponentV2Builder({ accentColor: YELLOW }).title("⚠️ Nichts gespeichert").text(text);

    card.subtext(input.kind === "down" ? "Es wurde nichts gespeichert. Über denselben Knopf kannst du es später erneut versuchen." : "Es wurde nichts gespeichert, auch keine Peaks.").buttons({ customId: `${PEAK_PREFIX}:ask:${input.askId}`, label: "Noch einmal", tone: "primary" });

    return Message(card);
}

function Note(text: string, color: number, askId?: number): MessageCreateOptions {
    const card = new ComponentV2Builder({ accentColor: color }).text(text);

    if (askId !== undefined) card.buttons({ customId: `${PEAK_PREFIX}:ask:${askId}`, label: "Noch einmal", tone: "primary" });

    return Message(card);
}

/** Wortlaut wie TooManyReply im Epic-Namen; ohne Knopf. */
export function TooManyReply(): MessageCreateOptions {
    return Note("Das waren viele Versuche hintereinander. Probier es in ein paar Minuten noch einmal. Dein Platz im Kader bleibt bestehen.", YELLOW);
}

export function FailedReply(askId: number): MessageCreateOptions {
    return Note("Das hat nicht geklappt. Probier es gleich noch einmal.", YELLOW, askId);
}

/** Schon erledigt: Grün, ohne Knopf. */
export function DoneReply(modes: readonly PlaylistSlot[], peaks: Partial<Record<PlaylistSlot, number | null>>, value: number | null = null): MessageCreateOptions {
    const shown = (["1v1", "2v2", "3v3"] as const).filter((slot) => modes.includes(slot) || typeof peaks[slot] === "number");

    return Note(`Schon erledigt, danke. Eingetragen: ${Values(shown, peaks)}.${value !== null ? ` Dein Team-MMR: **${Fmt(value)}**.` : ""}`, GREEN);
}

export function GoneReply(team: string): MessageCreateOptions {
    return Note(`Du bist nicht mehr im Team ${Name(team)}. Dazu musst du nichts mehr eintragen.`, YELLOW);
}

/** Im Team-Kanal, wenn die DM nicht ankam: ohne Namen, ohne Ping, ohne Werte. */
export function ClosedNote(): MessageCreateOptions {
    return { content: "-# Ein neu eingetragenes Teammitglied hat keine DMs offen und ist deshalb noch nicht offiziell im Team. Epic-Name und Peak Ranks lassen sich im Dashboard beim Spieler eintragen, danach wird er offiziell.", allowedMentions: { parse: [] } };
}

/** Für eine Frage, die es nicht mehr gibt oder die jemand anderem gehört: wie bei „Schon erledigt“. */
export function AlreadyReply(): MessageCreateOptions {
    return Note("Schon erledigt, danke.", GREEN);
}

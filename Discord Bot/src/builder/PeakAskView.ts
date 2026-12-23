import { LabelBuilder, MessageCreateOptions, ModalBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import ComponentV2Builder from "./ComponentV2Builder";
import { PEAK_MAX, PEAK_MAX_FIELDS, PEAK_MIN, PEAK_PREFIX } from "../constants/PeakAsk";
import { PlaylistSlot } from "../interfaces/services/teams/ITeams";
import { Average, Fmt, ShortTeam } from "../services/teams/PeakAsk";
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
export function AskDm(input: { askId: number; teams: readonly string[]; server: string; modes: readonly PlaylistSlot[]; withButton?: boolean; reminder?: boolean; cards?: boolean }): MessageCreateOptions {
    const card = new ComponentV2Builder({ accentColor: BLUE });

    if (input.reminder) {
        card.text(`Für deinen Platz im Team ${TeamList(input.teams)} fehlen noch deine Peak Ranks:`).list(input.modes.map((slot) => `**${slot}**`));
    } else if (input.cards === false) {
        // Wer schon im Kader stand: nur der fehlende Peak, keine Willkommenskarte.
        card.title("🎮 Peak Ranks fehlen", Server(input.server))
            .text(`Für die Team-MMR im Team ${TeamList(input.teams)} fehlen noch deine Peak Ranks:`)
            .list(input.modes.map((slot) => `**${slot}**: deine höchste MMR, z. B. ${Fmt(1450)}`))
            .subtext(`Zahl von ${Range()}. Ohne Eingabe bleibt dein Platz im Kader bestehen. Ändern kannst du die Werte später mit „Peaks ändern“.`);
    } else {
        const title = input.teams.length === 1 ? `🎮 Willkommen im Team ${SafeText(ShortTeam(input.teams[0]))}` : "🎮 Willkommen im Kader";

        card.title(title, Server(input.server))
            .text(`Du bist jetzt als Spieler im Kader${input.teams.length > 1 ? ` von ${TeamList(input.teams)}` : ""}. Trag deine Peak Ranks ein, damit der Kader stimmt:`)
            .list(input.modes.map((slot) => `**${slot}**: deine höchste MMR, z. B. ${Fmt(1450)}`))
            .subtext(`Zahl von ${Range()}. Ohne Eingabe bleibt dein Platz im Kader bestehen. Deine Willkommenskarte steht im Teamkanal, sobald alle Peaks eingetragen sind. Ändern kannst du die Werte später mit „Peaks ändern“.`);
    }

    if (input.withButton !== false) card.buttons({ customId: `${PEAK_PREFIX}:ask:${input.askId}`, label: "Peaks eintragen", tone: "primary" });

    return Message(card);
}

export function ReminderDm(input: { askId: number; teams: readonly string[]; modes: readonly PlaylistSlot[]; firstAt: number }): MessageCreateOptions {
    const card = new ComponentV2Builder({ accentColor: BLUE })
        .text(`Für deinen Platz im Team ${TeamList(input.teams)} fehlen noch deine Peak Ranks:`)
        .list(input.modes.map((slot) => `**${slot}**`))
        .subtext(`Erste Nachricht am ${DAY.format(input.firstAt)}.`)
        .buttons({ customId: `${PEAK_PREFIX}:ask:${input.askId}`, label: "Peaks eintragen", tone: "primary" });

    return Message(card);
}

/* ----------------------------------------------------------
   Fenster
   ---------------------------------------------------------- */
export function PeakModal(input: { askId: number; teams: readonly string[]; modes: readonly PlaylistSlot[]; values: Partial<Record<PlaylistSlot, string | number | null>> }): ModalBuilder {
    const modal = new ModalBuilder()
        .setCustomId(`${PEAK_PREFIX}:modal:${input.askId}`)
        .setTitle("Deine Peak Ranks")
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${TeamList(input.teams)} · trag je Modus deine höchste MMR ein.`));

    for (const slot of input.modes.slice(0, PEAK_MAX_FIELDS)) {
        const given = input.values[slot];
        const field = new TextInputBuilder().setCustomId(slot).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(5).setPlaceholder("z. B. 1450");

        if (given !== undefined && given !== null && String(given) !== "") field.setValue(String(given).slice(0, 5));

        modal.addLabelComponents(new LabelBuilder().setLabel(`Peak ${slot}`).setDescription(`Deine höchste MMR im ${slot}, ${Range()}`).setTextInputComponent(field));
    }

    return modal.addTextDisplayComponents(new TextDisplayBuilder().setContent("Du kannst die Werte später ändern."));
}

/* ----------------------------------------------------------
   Antworten
   ---------------------------------------------------------- */
/** Grün, Knopf „Peaks ändern“: die Abfrage-Karte wird zur Bestätigung. */
export function SavedDm(input: { askId: number; teams: readonly string[]; server: string; modes: readonly PlaylistSlot[]; peaks: Partial<Record<PlaylistSlot, number | null>>; welcomeChannelId: string | null }): MessageCreateOptions {
    const shown = (["1v1", "2v2", "3v3"] as const).filter((slot) => input.modes.includes(slot) || typeof input.peaks[slot] === "number");
    const average = Average(Object.fromEntries(shown.map((slot) => [slot, input.peaks[slot]])));
    const card = new ComponentV2Builder({ accentColor: GREEN })
        .title("✅ Peaks gespeichert", Server(input.server))
        .text(`Das steht jetzt für ${TeamList(input.teams)} im Kader:`)
        .list(shown.map((slot) => (typeof input.peaks[slot] === "number" ? `**${slot}** ${Fmt(input.peaks[slot] as number)}` : `**${slot}** nicht eingetragen`)));

    if (average !== null) card.text(`Durchschnitt: **${Fmt(average)}**`);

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
export function DoneReply(modes: readonly PlaylistSlot[], peaks: Partial<Record<PlaylistSlot, number | null>>): MessageCreateOptions {
    const average = Average(peaks);
    const shown = (["1v1", "2v2", "3v3"] as const).filter((slot) => modes.includes(slot) || typeof peaks[slot] === "number");

    return Note(`Schon erledigt, danke. Eingetragen: ${Values(shown, peaks)}.${average !== null ? ` Durchschnitt: **${Fmt(average)}**.` : ""}`, GREEN);
}

export function GoneReply(team: string): MessageCreateOptions {
    return Note(`Du bist nicht mehr im Team ${Name(team)}. Dazu musst du nichts mehr eintragen.`, YELLOW);
}

/** Im Team-Kanal, wenn die DM nicht ankam: ohne Namen, ohne Ping, ohne Werte. */
export function ClosedNote(): MessageCreateOptions {
    return { content: "-# Ein neues Teammitglied hat keine DMs offen. Die Peak Ranks lassen sich im Dashboard beim Spieler eintragen.", allowedMentions: { parse: [] } };
}

/** Im Team-Kanal, wenn der Kader voll ist: ohne Namen, ohne Ping. */
export function FullNote(max: number): MessageCreateOptions {
    return { content: `-# Ein Mitglied hat die Team-Rolle bekommen, der Kader ist aber mit ${Fmt(max)} Spielern voll. Es wurde nicht eingetragen.`, allowedMentions: { parse: [] } };
}

/** Für eine Frage, die es nicht mehr gibt oder die jemand anderem gehört: wie bei „Schon erledigt“. */
export function AlreadyReply(): MessageCreateOptions {
    return Note("Schon erledigt, danke.", GREEN);
}

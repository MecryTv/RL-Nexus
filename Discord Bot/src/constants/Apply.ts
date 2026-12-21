import { DASHBOARD_PATH } from "./Dashboard";
import { ApplyHint, ApplyListStatus, ApplySort } from "../interfaces/services/apply/IApplyApi";
import { ApplyMode, ApplyStatus, ApplyTarget, IApplyForm, IApplyQuestion, IApplySettings, IFormSettings, QuestionKind } from "../interfaces/services/apply/IApply";

/**
 * Apply System: Grenzen, Vorgaben und die Beschriftungen. Siehe docs/Apply.md.
 */
export const APPLY_MODULE = "apply";

/** Der Anfang der Custom-IDs: apply:ja:<bewerbung> und apply:nein:<bewerbung>. */
export const APPLY_PREFIX = "apply";

/**
 * Der Anfang der IDs für alles, was zum Bewerben in Discord gehört (Panel,
 * Fenster, DM). Ein eigener Anfang, damit nichts davon als Entscheidung gilt.
 */
export const APPLY_FLOW_PREFIX = "applyflow";

export const APPLY_MODES: readonly ApplyMode[] = ["web", "modal", "dm"];

/** Grenzen von Discord für ein Fenster (Modal). */
export const MODAL_FIELDS = 5;
export const MODAL_TITLE = 45;
export const MODAL_LABEL = 45;
export const MODAL_TEXT = 100;

/** Bis zu so vielen Formularen hat das Panel je einen Knopf, darüber ein Menü. */
export const PANEL_SECTIONS = 5;

/** So lange bleibt eine halbe Bewerbung liegen, gerechnet ab der letzten Aktivität. */
export const DRAFT_TTL = 30 * 60_000;

export const MAX_CHOICES = 10;
export const MAX_NAME = 80;
export const MAX_LABEL = 200;
export const MAX_HINT = 200;
export const MAX_DESCRIPTION = 1000;
export const MAX_ANSWER = 1024;
export const MAX_NOTE = 500;

/** Wie viele Bewerbungen eine Liste auf einmal zeigt. */
export const PAGE_SIZE = 25;

export const KIND_LABELS: Record<QuestionKind, string> = {
    short: "Kurze Antwort",
    long: "Langer Text",
    choice: "Auswahl",
};

export const STATUS_LABELS: Record<ApplyStatus, string> = {
    open: "Offen",
    accepted: "Angenommen",
    declined: "Abgelehnt",
};

/** Wer ohne Prüferrecht an eine Bewerbung will - an der Karte und im Dashboard (Plan 30). */
export const STAFF_ONLY = "Bewerbungen sieht und bearbeitet nur das Staff-Team.";

/** Die Bestätigung nach dem Abschicken, auf jedem Weg gleich (Plan 30). */
export const RECEIVED = "Deine Bewerbung ist bei uns eingegangen. Das Staff-Team wird sich bei dir melden.";

/**
 * Ein Tag als Datum, das in Discord und auf der Webseite gleich zu lesen ist.
 * W-0083: <t:…> stand auf der Webseite roh im Hinweis.
 */
function Day(ms: number): string {
    return new Date(ms).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
}

/** W-0083: Die noch offene Bewerbung mit Formular und Datum - ohne beides hält man die Meldung für einen Fehler. */
export function OpenText(form: string, createdAt: number): string {
    return `Deine Bewerbung für „${form}“ vom ${Day(createdAt)} ist noch offen. Warte die Antwort ab.`;
}

/** Die Pause nach einer Absage: wann abgelehnt, wie lang die Pause, ab wann es wieder geht (free, in Millisekunden). */
export function CooldownText(form: string, declinedAt: number, days: number, free: number): string {
    return `Deine Bewerbung für „${form}“ wurde am ${Day(declinedAt)} abgelehnt. Nach einer Absage gilt hier eine Pause von ${days} Tagen. Ab dem ${Day(free)} kannst du dich wieder bewerben.`;
}

export function DefaultFormSettings(): IFormSettings {
    return {
        channelId: null,
        acceptRole: null,
        pingRoles: [],
        dm: true,
        cooldownDays: 30,
        minAccountDays: 0,
        requireRole: null,
        decisions: true,
    };
}

/** J-0069: Der Satz, wenn ein Formular keine Entscheidungen zulässt (Dashboard, Knopf in Discord). */
/** Die Antwort, wenn eine Bewerbung schon entschieden ist (Dashboard und Knopf in Discord). */
export const DECIDED_ALREADY = "Darüber ist schon entschieden.";

export const DECISIONS_OFF = "Bei diesem Formular wird hier nicht angenommen oder abgelehnt. Die Bewerbungen sind nur zum Ansehen da.";

export const APPLY_TARGETS: readonly ApplyTarget[] = ["shared", "channel"];

/** So heißt ein eigener Kanal, wenn der Server nichts anderes einstellt. */
export const DEFAULT_CHANNEL_NAME = "bewerbung-{user}";
export const MAX_CHANNEL_NAME = 100;

export function DefaultApplySettings(): IApplySettings {
    return {
        mode: "web",
        panel: { channelId: null, messageId: null },
        reviewRoles: [],
        reviewUsers: [],
        channelId: null,
        open: true,
        // Plan 30: ab Werk wie bisher - die Karte geht in den Sammelkanal.
        target: "shared",
        categoryId: null,
        channelName: DEFAULT_CHANNEL_NAME,
        transcriptChannelId: null,
        testerId: null,
    };
}

/**
 * Der Name eines eigenen Kanals: Platzhalter einsetzen, dann so, wie Discord
 * Textkanäle schreibt - klein, ohne Leer- und Sonderzeichen. Bleibt nichts
 * übrig, heißt er nach der Nummer.
 */
export function ChannelName(pattern: string, input: { user: string; id: number; form: string }): string {
    const name = pattern
        .replace(/\{user\}/g, input.user)
        .replace(/\{nummer\}/g, String(input.id))
        .replace(/\{formular\}/g, input.form)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_-]+/gu, "-")
        .replace(/-+/g, "-")
        .slice(0, MAX_CHANNEL_NAME)
        // Erst nach dem Kürzen: fällt der Schnitt auf einen Bindestrich, soll er nicht am Ende stehen.
        .replace(/^-+|-+$/g, "");

    return name || `bewerbung-${input.id}`;
}

/** Die Fragen, mit denen ein frisches Formular anfängt. */
export function DefaultQuestions(): IApplyQuestion[] {
    return [
        { id: "q1", label: "Wie heißt du und wie alt bist du?", hint: "Vorname reicht", kind: "short", choices: [], required: true, max: 200 },
        { id: "q2", label: "Warum willst du das machen?", hint: "Ein paar Sätze genügen", kind: "long", choices: [], required: true, max: 1024 },
        { id: "q3", label: "Wie viel Zeit hast du in der Woche?", hint: "", kind: "choice", choices: ["Unter 5 Stunden", "5 bis 10 Stunden", "Mehr als 10 Stunden"], required: true, max: 200 },
    ];
}

export function DefaultForm(): Pick<IApplyForm, "name" | "description" | "emoji" | "open" | "questions" | "settings"> {
    return {
        name: "",
        description: "",
        emoji: null,
        open: true,
        questions: DefaultQuestions(),
        settings: DefaultFormSettings(),
    };
}

/** Eine neue Frage-ID, die es im Formular noch nicht gibt. */
export function NextQuestionId(questions: IApplyQuestion[]): string {
    const taken = new Set(questions.map((question) => question.id));

    for (let index = 1; index <= questions.length + 1; index++) {
        if (!taken.has(`q${index}`)) return `q${index}`;
    }

    return `q${Date.now()}`;
}

/** Die Adresse, unter der sich jemand bewerben kann. Im Dev-Modus mit Praefix. */
export function ApplyLink(base: string, guildId: string): string {
    return `${base}${DASHBOARD_PATH}/bewerben/${guildId}`;
}

/* ----------------------------------------------------------
   J-0067: Liste, Suche, Detail
   ---------------------------------------------------------- */

/** Offen und so lange ohne Entscheidung (oder mit offenem Mod-Fall): „Dringend“. */
export const URGENT_DAYS = 7;

/** Ein Discord-Konto, das jünger ist, gilt in der Liste als neu. */
export const NEW_ACCOUNT_DAYS = 30;

export const MAX_SEARCH = 100;
export const MAX_PAGE_SIZE = 100;

export const APPLY_SORTS: readonly ApplySort[] = ["open", "urgency", "new", "old", "decided"];
export const APPLY_HINTS: readonly ApplyHint[] = ["open_case", "new_account", "declined_before", "team_member"];

/**
 * Die Statusnamen: im Schema und im Code gibt es genau open, accepted und
 * declined. Die Oberfläche und Entwürfe sagen „denied“ und „pending“ - beides
 * wird beim Lesen auf die echten Namen gelegt, gespeichert wird nie etwas anderes.
 * undefined: kein (gültiger) Filter; „all“ ist ein eigener Wert für die Zähler.
 */
export function ParseStatus(value: unknown): ApplyListStatus | undefined {
    const text = typeof value === "string" ? value.trim().toLowerCase() : "";

    switch (text) {
        case "open":
        case "pending":
            return "open";
        case "accepted":
        case "approved":
            return "accepted";
        case "declined":
        case "denied":
        case "rejected":
            return "declined";
        case "all":
            return "all";
        default:
            return undefined;
    }
}

/** Für LIKE: Backslash, % und _ gelten als Text, nicht als Muster. Gehört zu jedem LIKE mit ESCAPE '\\'. */
export function EscapeLike(text: string): string {
    return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** Wann ein Discord-Konto entstand - steckt in den oberen Bits der ID. */
export function SnowflakeTime(id: string): number {
    if (!/^\d{1,20}$/.test(id)) return 0;

    return Number((BigInt(id) >> 22n) + 1_420_070_400_000n);
}

/**
 * Wie ein U-Code geschrieben wird (models/UserCodes): „U-“, vier oder fünf
 * Zeichen aus dem Crockford-Alphabet ohne I, L, O und U. Eingabe darf klein sein.
 */
export const USER_CODE = /^U-([0-9A-HJKMNP-TV-Z]{4,5})$/i;

/** Das Datum aus einem Parameter: Millisekunden oder YYYY-MM-DD (UTC, bei „to“ bis Tagesende). */
export function ParseWhen(value: unknown, endOfDay = false): number | null {
    const text = typeof value === "string" ? value.trim() : "";

    if (/^\d{9,15}$/.test(text)) return Number(text);

    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        const time = Date.parse(`${text}T00:00:00Z`);

        return Number.isNaN(time) ? null : time + (endOfDay ? 86_400_000 - 1 : 0);
    }

    return null;
}

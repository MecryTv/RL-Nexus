import type { IMoveText, ITeamMoveSettings } from "../interfaces/services/teams/ITeamMove.js";

/**
 * Team Move (J-0034): Vorgabe, Ablaufzeiten und das Säubern der Einstellungen.
 * Bot und Dashboard lesen von hier; die Datei wird mit ins Frontend gebündelt,
 * deshalb ohne Node und discord.js. Siehe docs/Teams.md.
 */

/** Der Anfang der Custom-IDs: tmove:<aktion>:<user>:<anfrage>[:<menü>]. */
export const TEAM_MOVE_PREFIX = "tmove";

export const MOVE_MODES: readonly ITeamMoveSettings["mode"][] = ["auto", "accept"];

export const MOVE_DELIVERIES: readonly ITeamMoveSettings["delivery"][] = ["voice", "dm"];

/** Nach wie vielen Sekunden eine Anfrage verfallen kann - mehr Werte gibt es nicht. */
export const MOVE_TIMEOUTS: readonly number[] = [60, 120, 300, 600];

/** So lange bleibt ein fertiges Ergebnis stehen. */
export const MOVE_RESULT_MS = 30_000;

/** So lange nach Abbrechen, Ablehnen oder Verlassen gibt es für diese Person keine neue Anfrage. */
export const MOVE_COOLDOWN_MS = 30_000;

/** Wie lang die bearbeitbaren Texte höchstens sein dürfen. */
export const MOVE_TEXT_MAX = 400;
export const MOVE_FOOTER_MAX = 120;
/** So viele Teammitglieder pingt eine Anfrage; der Rest steht als „+N weitere“ ohne Ping da. */
export const MOVE_MAX_PINGS = 25;
/** Höchstens so viele grüne Punkte im Bild. */
export const MOVE_MAX_DOTS = 8;

export type MoveMessageKind = "choose" | "ask";

export const MOVE_KINDS: readonly MoveMessageKind[] = ["choose", "ask"];

export function DefaultMoveMessages(): ITeamMoveSettings["messages"] {
    return {
        choose: { text: "{user}, wohin soll es gehen? Wähle ein Team, ich frage dort für dich nach.", footer: "{server} · {timeout}" },
        ask: { text: "{user} möchte zu {team}. Wer von euch gerade im Voice ist, darf entscheiden.", footer: "{server} · läuft ab in {timeout}" },
    };
}

/** Die Platzhalter der Texte; sample: Beispiel für die Vorschau im Dashboard. */
export const MOVE_PLACEHOLDERS: readonly { key: string; label: string; sample: string; kinds: readonly MoveMessageKind[] }[] = [
    { key: "user", label: "Wer wartet (im Chat als Erwähnung, in der DM als Name)", sample: "@Max", kinds: ["choose", "ask"] },
    { key: "team", label: "Das gewählte Team", sample: "Team Phoenix", kinds: ["ask"] },
    { key: "server", label: "Name des Servers", sample: "RL Nexus", kinds: ["choose", "ask"] },
    { key: "guild", label: "Wie {server}", sample: "RL Nexus", kinds: ["choose", "ask"] },
    { key: "timeout", label: "Wie lange die Anfrage offen bleibt", sample: "2 Minuten", kinds: ["choose", "ask"] },
    { key: "members", label: "Die Teammitglieder im Voice (gepingt, höchstens 25)", sample: "@Lea @Tom", kinds: ["ask"] },
    { key: "members_count", label: "Wie viele Teammitglieder im Voice sitzen", sample: "2", kinds: ["ask"] },
];

/**
 * Setzt die Platzhalter ein. Was die Nachricht nicht kennt ({team} in der
 * Teamauswahl), bleibt leer; was gar kein Platzhalter ist, bleibt stehen.
 */
export function FillMove(template: string, kind: MoveMessageKind, values: Record<string, string>): string {
    return template.replace(/\{([a-z_]+)\}/g, (whole, key: string) => {
        const known = MOVE_PLACEHOLDERS.find((entry) => entry.key === key);

        if (!known) return whole;

        return known.kinds.includes(kind) ? (values[key] ?? "") : "";
    });
}

export function DefaultTeamMove(): ITeamMoveSettings {
    return { enabled: false, waitChannelId: null, mode: "accept", timeoutSeconds: 120, delivery: "voice", image: true, messages: DefaultMoveMessages() };
}

/**
 * Die Texte: was fehlt oder kein Text ist, bleibt beim alten Wert. Ein leerer
 * Text wird der Standard, eine leere Fußzeile bleibt leer (keine Fußzeile).
 */
export function MoveMessagesOf(input: unknown, previous: Partial<ITeamMoveSettings["messages"]> | undefined): ITeamMoveSettings["messages"] {
    const fallback = DefaultMoveMessages();
    const raw = input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const one = (kind: MoveMessageKind): IMoveText => {
        const old: IMoveText = { ...fallback[kind], ...previous?.[kind] };
        const entry = raw[kind];

        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return old;

        const { text, footer } = entry as Record<string, unknown>;

        return {
            text: typeof text === "string" ? text.replace(/\r\n?/g, "\n").trim().slice(0, MOVE_TEXT_MAX) || fallback[kind].text : old.text,
            footer: typeof footer === "string" ? footer.replace(/\s+/g, " ").trim().slice(0, MOVE_FOOTER_MAX) : old.footer,
        };
    };

    return { choose: one("choose"), ask: one("ask") };
}

/** „1 Minute“, „5 Minuten“. */
export function MoveMinutes(seconds: number): string {
    const minutes = Math.round(seconds / 60);

    return minutes === 1 ? "1 Minute" : `${minutes} Minuten`;
}

/** Die Zeiten, die bis zur Grenze des Servers (teams.maxMoveTimeoutSeconds) wählbar sind. */
export function AllowedTimeouts(max: number): number[] {
    const allowed = MOVE_TIMEOUTS.filter((value) => value <= max);

    return allowed.length ? allowed : [MOVE_TIMEOUTS[0]!];
}

/** Die Zeit, die gilt: über der Grenze die längste erlaubte darunter. */
export function CappedTimeout(seconds: number, max: number): number {
    const allowed = AllowedTimeouts(max);

    return seconds <= max ? seconds : allowed[allowed.length - 1]!;
}

/**
 * Was fehlt oder nicht passt, bleibt beim alten Wert. max: was der Server laut
 * Admin Dashboard höchstens einstellen darf; liegt die Wahl darüber, gilt die
 * längste erlaubte Zeit darunter.
 */
export function TeamMoveOf(input: unknown, previous: ITeamMoveSettings = DefaultTeamMove(), max: number = Math.max(...MOVE_TIMEOUTS)): ITeamMoveSettings {
    if (input === null || typeof input !== "object" || Array.isArray(input)) return previous;

    const raw = input as Partial<Record<keyof ITeamMoveSettings, unknown>>;
    const wait = raw.waitChannelId;

    return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : previous.enabled,
        waitChannelId: wait === undefined ? previous.waitChannelId : typeof wait === "string" && /^\d{1,20}$/.test(wait) ? wait : null,
        mode: MOVE_MODES.find((mode) => mode === raw.mode) ?? previous.mode,
        timeoutSeconds: typeof raw.timeoutSeconds === "number" && MOVE_TIMEOUTS.includes(raw.timeoutSeconds) ? CappedTimeout(raw.timeoutSeconds, max) : previous.timeoutSeconds,
        // Alte Daten ohne delivery: Warte-Voice-Chat wie bisher.
        delivery: MOVE_DELIVERIES.find((delivery) => delivery === raw.delivery) ?? previous.delivery ?? "voice",
        image: typeof raw.image === "boolean" ? raw.image : (previous.image ?? true),
        messages: MoveMessagesOf(raw.messages, previous.messages),
    };
}

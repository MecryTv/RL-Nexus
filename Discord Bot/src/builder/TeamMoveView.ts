import { AttachmentBuilder, MessageFlags } from "discord.js";
import ComponentV2Builder from "./ComponentV2Builder";
import { DefaultMoveMessages, FillMove, MOVE_MAX_PINGS, MoveMinutes, TEAM_MOVE_PREFIX } from "../constants/TeamMove";
import type { ITeamMoveSettings } from "../interfaces/services/teams/ITeamMove";
import { MAX_MENU_TEAMS } from "../constants/Teams";

/**
 * Team Move (J-0034): die Nachrichten im Chat des Warte-Voice und des
 * Team-Voice. Texte und Farben aus dem Entwurf (Variante B).
 */

const RED = "#ff1e2d";
const YELLOW = "#f0b232";
const BLUE = "#00afff";
const GREEN = "#23a55a";
const GREY = "#80848e";

export type MoveAction = "pick" | "cancel" | "accept" | "deny";

const ACTIONS: readonly MoveAction[] = ["pick", "cancel", "accept", "deny"];

/** Wem die Nachricht gehört und zu welcher Anfrage - alte Knöpfe treffen so keine neue. */
export interface IMoveRef {
    userId: string;
    token: string;
}

export function MoveId(action: MoveAction, ref: IMoveRef, menu?: number): string {
    return [TEAM_MOVE_PREFIX, action, ref.userId, ref.token, menu].filter((part) => part !== undefined).join(":");
}

export function ReadMoveId(customId: string): ({ action: MoveAction } & IMoveRef) | null {
    const [prefix, action, userId, token] = customId.split(":");

    if (prefix !== TEAM_MOVE_PREFIX || !ACTIONS.includes(action as MoveAction) || !userId || !token) return null;

    return { action: action as MoveAction, userId, token };
}

export interface IMoveTeam {
    id: number;
    name: string;
}

/** Ein Menü fasst 25 Einträge - darüber gibt es mehrere, „Teams 1 – 25“, „Teams 26 – 41“ … */
export function MoveMenus(teams: IMoveTeam[], single = "Team wählen"): { placeholder: string; teams: IMoveTeam[] }[] {
    const menus: { placeholder: string; teams: IMoveTeam[] }[] = [];

    for (let start = 0; start < teams.length; start += MAX_MENU_TEAMS) {
        const part = teams.slice(start, start + MAX_MENU_TEAMS);

        menus.push({ placeholder: teams.length > MAX_MENU_TEAMS ? `Teams ${start + 1} – ${start + part.length}` : single, teams: part });
    }

    return menus;
}

/**
 * Anzeige- und Teamnamen sind fremder Text: jedes Markdown-Zeichen wird
 * maskiert, damit weder Formatierung noch `[Text](https://…)` als Link erscheint.
 * Nicht escapeMarkdown: dessen maskedLink erwischt nur den ersten Link einer
 * Zeile und lässt einen Backslash davor die Maskierung aufheben.
 */
export function Name(name: string): string {
    return name.replace(/[\\`*_~|[\]]/g, "\\$&");
}

function Until(at: number): string {
    return `<t:${Math.floor(at / 1000)}:R>`;
}

/** Der Name der Bilddatei an der Karte. */
export const MOVE_IMAGE_FILE = "team-move.png";

/** Was an Discord geht. files nur mit Bild. */
export interface IMovePayload {
    components: ReturnType<ComponentV2Builder["build"]>[];
    flags: typeof MessageFlags.IsComponentsV2;
    allowedMentions: { users: string[]; parse: never[] };
    files?: AttachmentBuilder[];
}

/** Gepingt wird nur, wen `ping` nennt. */
function Message(card: ComponentV2Builder, ping: string[] = [], image: Buffer | null = null): IMovePayload {
    const payload: IMovePayload = { components: [card.build()], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { users: ping, parse: [] } };

    if (image) payload.files = [new AttachmentBuilder(image, { name: MOVE_IMAGE_FILE })];

    return payload;
}

/** Worauf sich die Texte der Teamauswahl und der Anfrage beziehen. */
export interface IMoveLook {
    server: string;
    /** Der Anzeigename des Wartenden - in der DM steht er statt der Erwähnung. */
    userName: string;
    /** Die Auswahl geht per DM: {user} ist dann der Name, keine Erwähnung. */
    dm: boolean;
    timeoutSeconds: number;
    settings: Pick<ITeamMoveSettings, "messages">;
}

/** Wer in der Anfrage genannt wird: gepingt (höchstens 25), dazu wie viele nur als „+N weitere“ erscheinen. */
export interface IMoveWho {
    ids: string[];
    more: number;
}

/** Die erwähnten Teammitglieder aus allen im Voice: die ersten 25 mit Ping, der Rest nur gezählt. */
export function MoveWho(ids: string[]): IMoveWho {
    return { ids: ids.slice(0, MOVE_MAX_PINGS), more: Math.max(0, ids.length - MOVE_MAX_PINGS) };
}

function Mentions(who: IMoveWho): string {
    return [...who.ids.map((id) => `<@${id}>`), ...(who.more ? [`+${who.more} weitere`] : [])].join(" ");
}

const NO_LOOK: IMoveLook = { server: "", userName: "", dm: false, timeoutSeconds: 120, settings: { messages: DefaultMoveMessages() } };

/** Die Fußzeile unter Ergebnis, Status und Fehler: der Server. */
function Footed(card: ComponentV2Builder, server?: string): ComponentV2Builder {
    return server ? card.subtext(Name(server)) : card;
}

function Menus(card: ComponentV2Builder, ref: IMoveRef, teams: IMoveTeam[], single: string, cancel = "Anfrage abbrechen"): ComponentV2Builder {
    MoveMenus(teams, single).forEach((menu, index) => {
        card.select({
            customId: MoveId("pick", ref, index),
            placeholder: menu.placeholder,
            options: menu.teams.map((team) => ({ label: team.name.slice(0, 100) || `Team ${team.id}`, value: String(team.id) })),
        });
    });

    return card.buttons({ customId: MoveId("cancel", ref), label: cancel });
}

/**
 * Die erste Frage (Entwurf D): Bild, Text, Team-Menü, „Abbrechen“, Fußzeile.
 * Nur sie pingt den Gefragten, und nur im Chat. Ohne Bild bleibt der Text
 * gleich, dann steht „Team Move“ als Überschrift davor.
 */
export function MoveChooseMessage(ref: IMoveRef, teams: IMoveTeam[], look: IMoveLook = NO_LOOK, image: Buffer | null = null): IMovePayload {
    const { text, footer } = look.settings.messages.choose;
    const values = { user: look.dm ? Name(look.userName) : `<@${ref.userId}>`, server: Name(look.server), guild: Name(look.server), timeout: MoveMinutes(look.timeoutSeconds) };
    const card = new ComponentV2Builder({ accentColor: RED });

    if (image) card.image(`attachment://${MOVE_IMAGE_FILE}`, `Team Move: ${look.userName} wählt ein Team`);
    else card.heading("🎧 Team Move", 3);

    card.text(FillMove(text, "choose", values));
    Menus(card, ref, teams, "Team wählen", "Abbrechen");

    const line = FillMove(footer, "choose", values);

    if (line) card.subtext(line);

    return Message(card, look.dm ? [] : [ref.userId], image);
}

export type MoveRetry = "denied" | "timeout" | "empty";

/** Es hat nicht geklappt, aber man darf neu wählen. */
export function MoveRetryMessage(ref: IMoveRef, teams: IMoveTeam[], reason: MoveRetry, team: string, timeoutSeconds: number, server?: string) {
    const views = {
        denied: { color: RED, title: "✖ Abgelehnt", text: `${Name(team)} kann dich gerade nicht aufnehmen.`, menu: "Anderes Team wählen" },
        timeout: { color: GREY, title: "⌛ Keine Antwort", text: `${Name(team)} hat ${MoveMinutes(timeoutSeconds)} nicht reagiert.`, menu: "Team wählen" },
        empty: { color: YELLOW, title: "🔇 Niemand da", text: `Bei ${Name(team)} sitzt gerade niemand im Voice.`, menu: "Anderes Team wählen" },
    } as const;
    const view = views[reason];
    const card = new ComponentV2Builder({ accentColor: view.color }).heading(view.title, 3).text(view.text).separator();

    return Message(Menus(Footed(card, server), ref, teams, view.menu));
}

export function MoveWaitingMessage(ref: IMoveRef, team: string, expiresAt: number, server?: string) {
    return Message(
        Footed(new ComponentV2Builder({ accentColor: YELLOW })
            .heading(`⏳ Warte auf ${Name(team)}`, 3)
            .text("Deine Anfrage ist raus. Bleib im Warteraum.")
            .subtext(`Läuft ab ${Until(expiresAt)}`), server)
            .buttons({ customId: MoveId("cancel", ref), label: "Anfrage abbrechen" })
    );
}

/**
 * Die Anfrage im Chat des Team-Voice (Entwurf D): oben die Teammitglieder im
 * Voice (gepingt, höchstens 25), dann Bild, Text, „Annehmen“, „Ablehnen“ und
 * die Fußzeile. Wer im Voice sitzt, bestimmt der Aufrufer (`who`).
 */
export function MoveAskMessage(ref: IMoveRef, team: string, look: IMoveLook = NO_LOOK, who: IMoveWho = { ids: [], more: 0 }, image: Buffer | null = null): IMovePayload {
    const { text, footer } = look.settings.messages.ask;
    const values = {
        user: `<@${ref.userId}>`,
        team: `**${Name(team)}**`,
        server: Name(look.server),
        guild: Name(look.server),
        timeout: MoveMinutes(look.timeoutSeconds),
        members: Mentions(who),
        members_count: String(who.ids.length + who.more),
    };
    const card = new ComponentV2Builder({ accentColor: RED });
    const top = Mentions(who);

    if (top) card.text(top);
    if (image) card.image(`attachment://${MOVE_IMAGE_FILE}`, `Team Move: ${look.userName} möchte zu ${team}`);
    else card.heading("🚪 Jemand klopft an", 3);

    card.text(FillMove(text, "ask", values)).buttons({ customId: MoveId("accept", ref), label: "Annehmen", tone: "success" }, { customId: MoveId("deny", ref), label: "Ablehnen", tone: "danger" });

    const line = FillMove(footer, "ask", values);

    if (line) card.subtext(line);

    return Message(card, who.ids, image);
}

export function MoveDoneMessage(userId: string, team: string, acceptedBy: string | null, server?: string) {
    const card = new ComponentV2Builder({ accentColor: GREEN }).heading("✅ Verschoben", 3).text(`<@${userId}> → **${Name(team)}**`);

    if (acceptedBy) card.subtext(`Angenommen von ${Name(acceptedBy)}`);

    return Message(Footed(card, server));
}

export type MoveProblem = "rights" | "full" | "chat" | "failed";

export function MoveFailedMessage(problem: MoveProblem, server?: string) {
    const texts: Record<MoveProblem, string> = {
        rights: "Mir fehlen Rechte in diesem Voice. Sag bitte einem Admin Bescheid.",
        full: "Der Voice des Teams ist voll.",
        chat: "Ich kann im Chat dieses Voice nicht schreiben. Sag bitte einem Admin Bescheid.",
        failed: "Das Verschieben hat nicht geklappt. Betritt den Warteraum noch einmal.",
    };

    return Message(Footed(new ComponentV2Builder({ accentColor: RED }).heading("⚠ Verschieben nicht möglich", 3).text(texts[problem]), server));
}

/** Ersatz für eine alte Nachricht, die sich nicht löschen lässt: ohne Menü und Knöpfe. */
export function MoveExpiredMessage() {
    return Message(new ComponentV2Builder({ accentColor: GREY }).text("⌛ Anfrage abgelaufen."));
}

/** Nur für den, der geklickt hat. */
export function MoveNote(text: string) {
    return new ComponentV2Builder({ accentColor: RED }).text(text).toMessage({ ephemeral: true });
}

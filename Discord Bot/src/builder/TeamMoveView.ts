import { MessageFlags } from "discord.js";
import ComponentV2Builder from "./ComponentV2Builder";
import { MoveMinutes, TEAM_MOVE_PREFIX } from "../constants/TeamMove";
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

/** Gepingt wird nur, wen `ping` nennt. */
function Message(card: ComponentV2Builder, ping: string[] = []) {
    return { components: [card.build()], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { users: ping, parse: [] } };
}

function Menus(card: ComponentV2Builder, ref: IMoveRef, teams: IMoveTeam[], single: string): ComponentV2Builder {
    MoveMenus(teams, single).forEach((menu, index) => {
        card.select({
            customId: MoveId("pick", ref, index),
            placeholder: menu.placeholder,
            options: menu.teams.map((team) => ({ label: team.name.slice(0, 100) || `Team ${team.id}`, value: String(team.id) })),
        });
    });

    return card.buttons({ customId: MoveId("cancel", ref), label: "Anfrage abbrechen" });
}

/** Die erste Frage. Nur sie pingt den Gefragten. */
export function MoveChooseMessage(ref: IMoveRef, teams: IMoveTeam[]) {
    const card = new ComponentV2Builder({ accentColor: RED }).heading("🎧 Team Move", 3).text(`<@${ref.userId}>, zu welchem Team willst du?`);

    return Message(Menus(card, ref, teams, "Team wählen"), [ref.userId]);
}

export type MoveRetry = "denied" | "timeout" | "empty";

/** Es hat nicht geklappt, aber man darf neu wählen. */
export function MoveRetryMessage(ref: IMoveRef, teams: IMoveTeam[], reason: MoveRetry, team: string, timeoutSeconds: number) {
    const views = {
        denied: { color: RED, title: "✖ Abgelehnt", text: `${Name(team)} kann dich gerade nicht aufnehmen.`, menu: "Anderes Team wählen" },
        timeout: { color: GREY, title: "⌛ Keine Antwort", text: `${Name(team)} hat ${MoveMinutes(timeoutSeconds)} nicht reagiert.`, menu: "Team wählen" },
        empty: { color: YELLOW, title: "🔇 Niemand da", text: `Bei ${Name(team)} sitzt gerade niemand im Voice.`, menu: "Anderes Team wählen" },
    } as const;
    const view = views[reason];
    const card = new ComponentV2Builder({ accentColor: view.color }).heading(view.title, 3).text(view.text).separator();

    return Message(Menus(card, ref, teams, view.menu));
}

export function MoveWaitingMessage(ref: IMoveRef, team: string, expiresAt: number) {
    return Message(
        new ComponentV2Builder({ accentColor: YELLOW })
            .heading(`⏳ Warte auf ${Name(team)}`, 3)
            .text("Deine Anfrage ist raus. Bleib im Warteraum.")
            .subtext(`Läuft ab ${Until(expiresAt)}`)
            .buttons({ customId: MoveId("cancel", ref), label: "Anfrage abbrechen" })
    );
}

/** Die Anfrage im Chat des Team-Voice. */
export function MoveAskMessage(ref: IMoveRef, team: string, expiresAt: number) {
    return Message(
        new ComponentV2Builder({ accentColor: BLUE })
            .heading("🚪 Jemand klopft an", 3)
            .text(`<@${ref.userId}> wartet und möchte zu **${Name(team)}**.`)
            .separator()
            .buttons({ customId: MoveId("accept", ref), label: "Annehmen", tone: "success" }, { customId: MoveId("deny", ref), label: "Ablehnen", tone: "danger" })
            .subtext(`Jedes Teammitglied darf entscheiden · läuft ab ${Until(expiresAt)}`)
    );
}

export function MoveDoneMessage(userId: string, team: string, acceptedBy: string | null) {
    const card = new ComponentV2Builder({ accentColor: GREEN }).heading("✅ Verschoben", 3).text(`<@${userId}> → **${Name(team)}**`);

    if (acceptedBy) card.subtext(`Angenommen von ${Name(acceptedBy)}`);

    return Message(card);
}

export type MoveProblem = "rights" | "full" | "chat" | "failed";

export function MoveFailedMessage(problem: MoveProblem) {
    const texts: Record<MoveProblem, string> = {
        rights: "Mir fehlen Rechte in diesem Voice. Sag bitte einem Admin Bescheid.",
        full: "Der Voice des Teams ist voll.",
        chat: "Ich kann im Chat dieses Voice nicht schreiben. Sag bitte einem Admin Bescheid.",
        failed: "Das Verschieben hat nicht geklappt. Betritt den Warteraum noch einmal.",
    };

    return Message(new ComponentV2Builder({ accentColor: RED }).heading("⚠ Verschieben nicht möglich", 3).text(texts[problem]));
}

/** Ersatz für eine alte Nachricht, die sich nicht löschen lässt: ohne Menü und Knöpfe. */
export function MoveExpiredMessage() {
    return Message(new ComponentV2Builder({ accentColor: GREY }).text("⌛ Anfrage abgelaufen."));
}

/** Nur für den, der geklickt hat. */
export function MoveNote(text: string) {
    return new ComponentV2Builder({ accentColor: RED }).text(text).toMessage({ ephemeral: true });
}

import { MessageFlags } from "discord.js";
import ComponentV2Builder from "./ComponentV2Builder";
import { Name } from "./TeamMoveView";
import { ENROLL_PREFIX } from "../constants/TeamEnroll";
import { MAX_MENU_TEAMS, ROLE_LABELS } from "../constants/Teams";
import { TeamRole } from "../interfaces/services/teams/ITeams";
import type { PlaylistSlot } from "../interfaces/services/teams/ITeams";

/**
 * „Ins Team eintragen“ (J-0075, Entwurf A „Eine Karte je Schritt“): Components V2, eine Karte je Schritt, alles ephemer.
 * Farben und Marken wie Team Move (design/vorgaben.md, Abschnitt B4/C).
 */
const RED = "#ff1e2d";
const BLUE = "#00afff";
const GREEN = "#23a55a";
const YELLOW = "#f0b232";
const GREY = "#80848e";

export type EnrollAction = "pick" | "role" | "ok" | "cancel" | "toteam" | "torole";

const ACTIONS: readonly EnrollAction[] = ["pick", "role", "ok", "cancel", "toteam", "torole"];

/** Wem die Karte gehört, wen sie betrifft, und zu welcher Sitzung - eine alte Karte trifft nie eine neue. */
export interface IEnrollRef {
    actorId: string;
    targetId: string;
    token: string;
}

export function EnrollId(action: EnrollAction, ref: IEnrollRef, menu?: number): string {
    return [ENROLL_PREFIX, action, ref.actorId, ref.targetId, ref.token, menu].filter((part) => part !== undefined).join(":");
}

export function ReadEnrollId(customId: string): ({ action: EnrollAction } & IEnrollRef) | null {
    const [prefix, action, actorId, targetId, token] = customId.split(":");

    if (prefix !== ENROLL_PREFIX || !ACTIONS.includes(action as EnrollAction) || !actorId || !targetId || !token) return null;

    return { action: action as EnrollAction, actorId, targetId, token };
}

/** Was an Discord geht: ephemer wird beim Antworten durch Discord übernommen, nur eine neue Nachricht braucht das Flag selbst. */
export interface IEnrollPayload {
    components: ReturnType<ComponentV2Builder["build"]>[];
    flags: typeof MessageFlags.IsComponentsV2;
    allowedMentions: { parse: never[] };
}

function Message(card: ComponentV2Builder): IEnrollPayload {
    return { components: [card.build()], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] } };
}

function Until(at: number): string {
    return `Läuft ab <t:${Math.floor(at / 1000)}:R>`;
}

function Person(targetId: string, display: string): string {
    return `Person: <@${targetId}> · ${Name(display)}`;
}

/** Ein Team im Menü: die Belegung kommt aus TeamService.ListForMenu. */
export interface IEnrollTeam {
    id: number;
    name: string;
    tag: string;
    taken: number;
    max: number;
    full: boolean;
    roleReady: boolean;
}

/** Die Beschreibung im Teammenü: Belegung, bei vollem Kader und fehlender Team-Rolle der Grund (höchstens 100 Zeichen). */
export function TeamHint(team: IEnrollTeam): string {
    const tag = team.tag ? `${team.tag} · ` : "";

    if (team.full) return `${tag}Kader voll (${team.taken}/${team.max})`.slice(0, 100);
    if (!team.roleReady) return `${tag}Keine Team-Rolle`.slice(0, 100);

    return `${tag}${team.taken}/${team.max} Spieler`.slice(0, 100);
}

/** Ein Menü fasst 25 Einträge: darüber gibt es mehrere, „Teams 1 – 25“, „Teams 26 – 40“. */
export function TeamMenus<T>(teams: T[], single = "Team wählen"): { placeholder: string; teams: T[] }[] {
    const menus: { placeholder: string; teams: T[] }[] = [];

    for (let start = 0; start < teams.length; start += MAX_MENU_TEAMS) {
        const part = teams.slice(start, start + MAX_MENU_TEAMS);

        menus.push({ placeholder: teams.length > MAX_MENU_TEAMS ? `Teams ${start + 1} – ${start + part.length}` : single, teams: part });
    }

    return menus;
}

/** Schritt 1: Team wählen. selected: das schon gewählte Team (bei „Zurück“). */
export function TeamStep(ref: IEnrollRef, display: string, teams: IEnrollTeam[], expiresAt: number, selected?: number): IEnrollPayload {
    const card = new ComponentV2Builder({ accentColor: RED }).heading("Ins Team eintragen", 3).text(`${Person(ref.targetId, display)}\nWähl das Team, in das die Person soll.`);

    TeamMenus(teams).forEach((menu, index) => {
        card.select({
            customId: EnrollId("pick", ref, index),
            placeholder: menu.placeholder,
            minValues: 1,
            maxValues: 1,
            options: menu.teams.map((team) => ({ label: team.name.slice(0, 100) || `Team ${team.id}`, value: String(team.id), description: TeamHint(team), ...(team.id === selected ? { default: true } : {}) })),
        });
    });

    return Message(card.buttons({ customId: EnrollId("cancel", ref), label: "Abbrechen", tone: "secondary" }).subtext(Until(expiresAt)));
}

/** Eine Aufgabe im Menü. */
export interface IEnrollRole {
    role: TeamRole;
    /** Der Hinweis: sonst der Satz aus RoleHint, bei einer schon besetzten Einzelrolle der Verweis darauf. */
    hint: string;
}

/** Schritt 2: Aufgabe wählen. */
export function RoleStep(ref: IEnrollRef, teamName: string, roles: IEnrollRole[], expiresAt: number, selected?: TeamRole): IEnrollPayload {
    return Message(
        new ComponentV2Builder({ accentColor: RED })
            .heading("Rolle wählen", 3)
            .text(`Person: <@${ref.targetId}> → Team **${Name(teamName)}**`)
            .select({
                customId: EnrollId("role", ref),
                placeholder: "Rolle wählen",
                minValues: 1,
                maxValues: 1,
                options: roles.map((entry) => ({ label: ROLE_LABELS[entry.role], value: entry.role, description: entry.hint.slice(0, 100), ...(entry.role === selected ? { default: true } : {}) })),
            })
            .buttons({ customId: EnrollId("toteam", ref), label: "Zurück", tone: "secondary" }, { customId: EnrollId("cancel", ref), label: "Abbrechen", tone: "secondary" })
            .subtext(Until(expiresAt))
    );
}

/** Was der Person noch fehlt, in Worten für den Hinweis der Bestätigung. */
export interface IEnrollMissing {
    modes: PlaylistSlot[];
    epic: boolean;
}

/** „Peaks“, „den Epic-Namen“ oder „Peaks und Epic-Namen“ - mit der Präposition „für“ davor. */
export function MissingWords(missing: IEnrollMissing): string {
    if (missing.epic && missing.modes.length) return "Peaks und Epic-Namen";
    if (missing.epic) return "den Epic-Namen";

    return "Peaks";
}

/** Schritt 3: Bestätigung mit dem Kader vorher und nachher und dem Hinweis, was als Nächstes passiert. */
export function ConfirmStep(ref: IEnrollRef, input: { teamName: string; role: TeamRole; taken: number; max: number; missing: IEnrollMissing; expiresAt: number }): IEnrollPayload {
    const lacking = input.missing.epic || input.missing.modes.length > 0;
    const hint = lacking
        ? `Die Person bekommt eine DM für ${MissingWords(input.missing)}. Der Platz ist ab jetzt belegt, die Team-Rolle folgt nach dem Eintragen. Bis dahin zählt die Person nicht in die Team-MMR.`
        : "Die Person ist sofort offiziell im Team.";

    return Message(
        new ComponentV2Builder({ accentColor: BLUE })
            .heading("Eintragen bestätigen", 3)
            .text(`**Person**  <@${ref.targetId}>\n**Team**  ${Name(input.teamName)}\n**Rolle**  ${ROLE_LABELS[input.role]}\n**Kader**  ${input.taken}/${input.max} → ${input.taken + 1}/${input.max} Spieler`)
            .separator()
            .text(hint)
            .buttons({ customId: EnrollId("torole", ref), label: "Zurück", tone: "secondary" }, { customId: EnrollId("cancel", ref), label: "Abbrechen", tone: "secondary" }, { customId: EnrollId("ok", ref), label: "Eintragen", tone: "success" })
            .subtext(Until(input.expiresAt))
    );
}

/* ----------------------------------------------------------
   Ergebnis
   ---------------------------------------------------------- */
/** Sofort offiziell. */
export function DoneCard(input: { targetId: string; role: TeamRole; teamName: string; server: string }): IEnrollPayload {
    return Message(new ComponentV2Builder({ accentColor: GREEN }).heading("✅ Eingetragen", 3).text(`<@${input.targetId}> ist jetzt **${ROLE_LABELS[input.role]}** im Team **${Name(input.teamName)}**.`).subtext(Name(input.server)));
}

/** Ausstehend: Peaks oder Epic-Name fehlen. dm: ob die DM rausging (sonst der Ausweg über das Dashboard). */
export function PendingCard(input: { targetId: string; role: TeamRole; teamName: string; missing: IEnrollMissing; dm: "sent" | "closed" | "failed"; taken: number; max: number }): IEnrollPayload {
    const both = input.missing.epic && input.missing.modes.length > 0;
    const title = both ? "⏳ Eingetragen, Angaben fehlen" : input.missing.epic ? "⏳ Eingetragen, Epic-Name fehlt" : "⏳ Eingetragen, Peaks fehlen";
    const what = both ? "Epic-Name und Peaks fehlen noch." : input.missing.epic ? "Der Epic-Name fehlt noch." : "Die Peaks fehlen noch.";
    const sent = input.dm === "sent";
    const card = new ComponentV2Builder({ accentColor: YELLOW })
        .heading(title, 3)
        .text(`<@${input.targetId}> steht als **${ROLE_LABELS[input.role]}** im Kader von **${Name(input.teamName)}**. ${what} ${sent ? "Die Person hat eine DM bekommen; die Team-Rolle folgt nach dem Eintragen." : "Die Team-Rolle folgt nach dem Eintragen."}`);

    if (!sent) card.text(`Die DM ging nicht raus. ${input.missing.epic && !input.missing.modes.length ? "Der Epic-Name lässt sich" : "Die Peaks lassen sich"} im Dashboard beim Spieler eintragen.${input.dm === "failed" ? " Oder versuch es in ein paar Minuten noch einmal." : ""}`);

    return Message(card.subtext(`Der Platz ist belegt (${input.taken}/${input.max}). Zählt erst nach der Eingabe in die Team-MMR.`));
}

/** Eine Karte mit Überschrift und Satz, optional mit „Anderes Team wählen“. */
function Notice(input: { color: `#${string}`; title: string; text: string; again?: IEnrollRef }): IEnrollPayload {
    const card = new ComponentV2Builder({ accentColor: input.color }).heading(input.title, 3).text(input.text);

    if (input.again) card.buttons({ customId: EnrollId("toteam", input.again), label: "Anderes Team wählen", tone: "secondary" });

    return Message(card);
}

/** Fehler und Grenzfälle F1 bis F10, ohne IDs und Rohtext von Discord. */
export function Refusal(text: string, again?: IEnrollRef): IEnrollPayload {
    return Notice({ color: RED, title: "⚠ Eintragen nicht möglich", text, ...(again ? { again } : {}) });
}

export const NO_RIGHTS = "Das dürfen nur Server-Staff sowie Captains, Co-Captains und Manager im eigenen Team.";
/** Das Server-Team darf nach der Rollenhierarchie in kein Team eintragen (die Team-Rollen liegen über seiner höchsten Rolle oder „Rollen verwalten“ fehlt). */
export const NO_HIERARCHY = "Du brauchst „Rollen verwalten“ und eine Rolle über der Team-Rolle.";
export const OWN_TEAM_ONLY = "Du kannst nur ins eigene Team eintragen und nur als Stamm, Ersatz, Trial oder Coach.";
export const NO_TEAMS = "Es gibt noch keine Teams. Lege zuerst im Dashboard ein Team an.";
export const GONE_PERSON = "Die Person ist nicht mehr auf dem Server.";
export const BOT_TARGET = "Bots lassen sich nicht in ein Team eintragen.";
export const SOMETHING_WRONG = "Da ging etwas schief. Versuch es gleich nochmal.";

export function NoTeamsCard(): IEnrollPayload {
    return Notice({ color: GREY, title: "Ins Team eintragen", text: NO_TEAMS });
}

/** F2: Kader voll. */
export function FullCard(ref: IEnrollRef, team: string, max: number): IEnrollPayload {
    return Refusal(`Das Team **${Name(team)}** ist voll (${max}/${max}). Wähl ein anderes Team oder erhöhe die Grenze in den Einstellungen.`, ref);
}

/** F3: schon im Team. */
export function KnownCard(ref: IEnrollRef, input: { targetId: string; role: TeamRole; team: string; pending: boolean }): IEnrollPayload {
    return Notice({ color: YELLOW, title: "⚠ Schon im Team", text: `<@${input.targetId}> ist schon **${ROLE_LABELS[input.role]}** bei **${Name(input.team)}**${input.pending ? " (ausstehend)" : ""}.`, again: ref });
}

/** F5: Der Bot darf die Rolle nicht vergeben. kept: der Eintrag steht trotzdem im Kader (die Rolle scheiterte erst danach). */
export function RoleRefusal(roleName: string, kept: boolean): IEnrollPayload {
    return Refusal(`Mir fehlen Rechte für die Rolle **${Name(roleName)}**. Sag bitte einem Admin Bescheid. Die Person ist ${kept ? "trotzdem im Kader eingetragen" : "nicht eingetragen"}.`);
}

/** F6: abgelaufen, alle Komponenten weg. */
export function ExpiredCard(): IEnrollPayload {
    return Notice({ color: GREY, title: "⌛ Abgelaufen", text: "Die Auswahl ist abgelaufen. Starte „Ins Team eintragen“ noch einmal." });
}

export function CancelledCard(): IEnrollPayload {
    return Notice({ color: GREY, title: "Abgebrochen", text: "Es wurde niemand eingetragen." });
}

/** F11: fremde Bedienung - als neue ephemere Nachricht an den, der geklickt hat. */
export function NotYoursReply(): IEnrollPayload & { flags: number } {
    return { ...Message(new ComponentV2Builder({ accentColor: GREY }).text("Das ist nicht deine Auswahl.")), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral } as never;
}

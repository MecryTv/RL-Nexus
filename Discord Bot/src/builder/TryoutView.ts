import { LabelBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from "discord.js";
import ComponentV2Builder from "./ComponentV2Builder";
import { Name } from "./TeamMoveView";
import {
    DefaultTryoutMessages,
    FillTryout,
    TRYOUT_FOOTER_MAX,
    TRYOUT_KIND_LABELS,
    TRYOUT_KINDS,
    TRYOUT_PLACEHOLDERS,
    TRYOUT_PREFIX,
    TRYOUT_TEXT_MAX,
    TRYOUT_TITLE_MAX,
} from "../constants/Tryout";
import type { ITryoutEntry, ITryoutSettings, TryoutMessageKind } from "../interfaces/services/teams/ITryout";
import type { ITryoutPings } from "../services/teams/Tryout";

/**
 * Tryouts (J-0044): die Nachrichten im Thread, die Antworten auf /tryout und
 * /tryouts und das Panel /tryout message. Texte und Farben aus dem Entwurf
 * (Variante B, Container).
 */

const RED = "#ff1e2d";
const GREEN = "#23a55a";
const BLUE = "#00afff";
const GREY = "#80848e";

export type TryoutAction = "end" | "ask" | "keep" | "sel" | "edit" | "preview" | "reset" | "modal";

const ACTIONS: readonly TryoutAction[] = ["end", "ask", "keep", "sel", "edit", "preview", "reset", "modal"];

export function TryoutId(action: TryoutAction, id: number, kind?: TryoutMessageKind): string {
    return [TRYOUT_PREFIX, action, id, kind].filter((part) => part !== undefined).join(":");
}

export function ReadTryoutId(customId: string): { action: TryoutAction; id: number; kind: TryoutMessageKind | null } | null {
    const [prefix, action, id, kind] = customId.split(":");

    if (prefix !== TRYOUT_PREFIX || !ACTIONS.includes(action as TryoutAction) || !/^\d{1,10}$/.test(id ?? "")) return null;

    return { action: action as TryoutAction, id: Number(id), kind: TRYOUT_KINDS.find((entry) => entry === kind) ?? null };
}

/** Was Discord bekommt. */
export interface ITryoutPayload {
    components: unknown[];
    flags: number;
    allowedMentions: { users: string[]; roles: string[]; parse: never[] };
}

function Payload(card: ComponentV2Builder, users: string[] = [], roles: string[] = [], ephemeral = false): ITryoutPayload {
    return {
        components: [card.build()],
        flags: ephemeral ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral : MessageFlags.IsComponentsV2,
        allowedMentions: { users, roles, parse: [] },
    };
}

/** Worauf sich die Platzhalter beziehen. */
export interface ITryoutLook {
    tryoutId: number;
    userId: string;
    userName: string;
    userAvatar: string | null;
    teamName: string;
    staffId: string;
    server: string;
    since: number;
    threadId: string;
    pings: ITryoutPings;
    /** Wie viele Tryouts des Teams gerade laufen. */
    activeCount: number;
}

export function TryoutValues(look: ITryoutLook): Record<string, string> {
    const members = [...(look.pings.roleId ? [`<@&${look.pings.roleId}>`] : []), ...look.pings.userIds.map((id) => `<@${id}>`), ...(look.pings.more ? [`+${look.pings.more} weitere`] : [])];

    return {
        user: `<@${look.userId}>`,
        team: `**${Name(look.teamName)}**`,
        staff: `<@${look.staffId}>`,
        members: members.join(" "),
        server: Name(look.server),
        since: `<t:${Math.floor(look.since / 1000)}:d>`,
        thread: `<#${look.threadId}>`,
        active_count: String(look.activeCount),
    };
}

/** Worauf sich die Info-Nachricht im Tryout-Kanal bezieht: nur das Team, kein einzelnes Tryout. */
export interface IChannelLook {
    teamName: string;
    server: string;
    activeCount: number;
}

/** Die Info-Nachricht im Kanal: Titel, Text, Fußzeile, ohne Knöpfe und ohne Ping (eine je Team, wird bearbeitet). */
export function TryoutChannelMessage(look: IChannelLook, settings: Pick<ITryoutSettings, "messages">): ITryoutPayload {
    const message = settings.messages.channel;
    const values = { team: `**${Name(look.teamName)}**`, server: Name(look.server), active_count: String(look.activeCount) };
    const card = new ComponentV2Builder({ accentColor: RED });
    const title = FillTryout(message.title, values);
    const footer = FillTryout(message.footer, values);

    if (title) card.heading(title, 3);

    card.text(FillTryout(message.text, values) || "​");

    if (footer) card.subtext(footer);

    return Payload(card);
}

/** Pings oben: der Tryout-User und das Team (Rolle oder Führung). */
function Top(look: ITryoutLook): string {
    return [`<@${look.userId}>`, ...(look.pings.roleId ? [`<@&${look.pings.roleId}>`] : []), ...look.pings.userIds.map((id) => `<@${id}>`)].join(" ");
}

function Body(card: ComponentV2Builder, look: ITryoutLook, message: ITryoutSettings["messages"][TryoutMessageKind]): ComponentV2Builder {
    const values = TryoutValues(look);
    const title = FillTryout(message.title, values);
    const text = FillTryout(message.text, values);

    if (title) card.heading(title, 3);
    if (look.userAvatar) card.section(text, { type: "thumbnail", url: look.userAvatar, description: look.userName });
    else card.text(text);

    return card;
}

/** Die Begrüßung im Thread: Pings, Titel, Text mit Avatar, Fußzeile und „Tryout beenden“. */
export function TryoutWelcomeMessage(look: ITryoutLook, settings: Pick<ITryoutSettings, "messages">): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: RED }).text(Top(look));

    Body(card, look, settings.messages.welcome);
    card.buttons({ customId: TryoutId("end", look.tryoutId), label: "Tryout beenden", tone: "danger" });

    const footer = FillTryout(settings.messages.welcome.footer, TryoutValues(look));

    if (footer) card.subtext(footer);

    return Payload(card, [look.userId, ...look.pings.userIds], look.pings.roleId ? [look.pings.roleId] : []);
}

/** Der Abschluss im Thread, ohne Knopf und ohne Ping. */
export function TryoutClosingMessage(look: ITryoutLook, settings: Pick<ITryoutSettings, "messages">): ITryoutPayload {
    const card = Body(new ComponentV2Builder({ accentColor: GREY }), look, settings.messages.closing);
    const footer = FillTryout(settings.messages.closing.footer, TryoutValues(look));

    if (footer) card.subtext(footer);

    return Payload(card);
}

/** Ein Hinweis, nur für die Person. */
export function TryoutNote(text: string, tone: "ok" | "warn" | "info" = "info"): ITryoutPayload {
    const heading = tone === "ok" ? "✅" : tone === "warn" ? "⚠" : "ℹ️";

    return Payload(new ComponentV2Builder({ accentColor: tone === "ok" ? GREEN : tone === "warn" ? RED : BLUE }).text(`${heading} ${text}`), [], [], true);
}

/** Die Antwort auf /tryout add: „Zum Thread“ und „Sofort beenden“. */
export function TryoutCreatedMessage(look: ITryoutLook, threadUrl: string): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: GREEN })
        .heading("✅ Tryout angelegt", 3)
        .text(`<@${look.userId}> ist jetzt im Tryout bei **${Name(look.teamName)}**.`)
        .buttons({ url: threadUrl, label: "Zum Thread" }, { customId: TryoutId("end", look.tryoutId), label: "Sofort beenden", tone: "danger" });

    return Payload(card, [], [], true);
}

/** Wie lange her, als Discord-Zeit („vor 2 Tagen“). */
function Ago(at: number): string {
    return `<t:${Math.floor(at / 1000)}:R>`;
}

/** Höchstens so viele Einträge in einer Nachricht - Discord erlaubt 40 Bausteine. */
export const TRYOUT_LIST_MAX = 7;

/** /tryouts: je Eintrag „Thread“ (Link) und „Beenden“ (fragt nach). */
export function TryoutListMessage(entries: ITryoutEntry[]): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: RED }).heading(`🎯 Aktive Tryouts (${entries.length})`, 3);

    if (!entries.length) return Payload(card.text("Gerade läuft kein Tryout."), [], [], true);

    entries.slice(0, TRYOUT_LIST_MAX).forEach((entry, index) => {
        if (index) card.separator();

        card.text(`**${Name(entry.userName)}** · ${Name(entry.teamName)}\n-# seit ${Ago(entry.createdAt)} · von ${Name(entry.staffName)}`).buttons(
            { url: entry.threadUrl, label: "Thread" },
            { customId: TryoutId("ask", entry.id), label: "Beenden", tone: "danger" }
        );
    });

    if (entries.length > TRYOUT_LIST_MAX) card.subtext(`+${entries.length - TRYOUT_LIST_MAX} weitere im Dashboard`);
    else card.subtext("„Beenden“ fragt vorher nach · nur für dich sichtbar");

    return Payload(card, [], [], true);
}

/** Die Rückfrage vor dem Beenden. */
export function TryoutAskMessage(entry: Pick<ITryoutEntry, "id" | "userName" | "teamName">): ITryoutPayload {
    const card = new ComponentV2Builder({ accentColor: YELLOW_ACCENT })
        .heading("Tryout beenden?", 3)
        .text(`**${Name(entry.userName)}** · ${Name(entry.teamName)}: Der Zugang zum Kanal wird entfernt und der Thread geschlossen.`)
        .buttons({ customId: TryoutId("end", entry.id), label: "Ja, beenden", tone: "danger" }, { customId: TryoutId("keep", entry.id), label: "Abbrechen", tone: "secondary" });

    return Payload(card, [], [], true);
}

const YELLOW_ACCENT = "#f0b232";

/** Das Panel /tryout message: Auswahl, die Texte, Bearbeiten, Vorschau, Standard. */
export function TryoutPanelMessage(settings: Pick<ITryoutSettings, "messages">, kind: TryoutMessageKind): ITryoutPayload {
    const message = settings.messages[kind];
    const card = new ComponentV2Builder({ accentColor: RED })
        .heading("✏️ Tryout-Texte", 3)
        .text("Wähle, was du ändern willst. Die Vorschau siehst du danach hier.")
        .select({
            customId: TryoutId("sel", 0),
            placeholder: "Text wählen",
            options: TRYOUT_KINDS.map((entry) => ({ label: TRYOUT_KIND_LABELS[entry], value: entry, default: entry === kind })),
        })
        .text(`**Titel:** ${message.title || "–"}\n**Text:** ${message.text}\n**Fußzeile:** ${message.footer || "–"}`)
        .buttons(
            { customId: TryoutId("edit", 0, kind), label: "Bearbeiten", tone: "primary" },
            { customId: TryoutId("preview", 0, kind), label: "Vorschau", tone: "secondary" },
            { customId: TryoutId("reset", 0, kind), label: "Standard", tone: "secondary" }
        )
        .subtext(`Platzhalter: ${TRYOUT_PLACEHOLDERS.map((entry) => `{${entry.key}}`).join(" ")}`);

    return Payload(card, [], [], true);
}

/** Das Fenster zum Bearbeiten: Titel, Text, Fußzeile. */
export function TryoutModal(kind: TryoutMessageKind, message: ITryoutSettings["messages"][TryoutMessageKind]): ModalBuilder {
    const input = (id: string, style: TextInputStyle, max: number, value: string, required: boolean) =>
        new TextInputBuilder().setCustomId(id).setStyle(style).setMaxLength(max).setRequired(required).setValue(value.slice(0, max));

    return new ModalBuilder()
        .setCustomId(TryoutId("modal", 0, kind))
        .setTitle(`${TRYOUT_KIND_LABELS[kind]} bearbeiten`.slice(0, 45))
        .addLabelComponents(
            new LabelBuilder().setLabel("Titel").setTextInputComponent(input("title", TextInputStyle.Short, TRYOUT_TITLE_MAX, message.title, false)),
            new LabelBuilder()
                .setLabel(kind === "welcome" ? "Begrüßung" : kind === "channel" ? "Info-Text" : "Text")
                .setDescription(`Platzhalter: ${TRYOUT_PLACEHOLDERS.map((entry) => `{${entry.key}}`).join(" ")}`.slice(0, 100))
                .setTextInputComponent(input("text", TextInputStyle.Paragraph, TRYOUT_TEXT_MAX, message.text, true)),
            new LabelBuilder().setLabel("Fußzeile").setTextInputComponent(input("footer", TextInputStyle.Short, TRYOUT_FOOTER_MAX, message.footer, false))
        );
}

/** Die Vorschau: wie die Nachricht mit Beispielwerten aussieht, ohne zu pingen. */
export function TryoutPreviewMessage(settings: Pick<ITryoutSettings, "messages">, kind: TryoutMessageKind, look: ITryoutLook): ITryoutPayload {
    const payload = kind === "channel" ? TryoutChannelMessage(look, settings) : kind === "welcome" ? TryoutWelcomeMessage(look, settings) : TryoutClosingMessage(look, settings);

    return { ...payload, flags: payload.flags | MessageFlags.Ephemeral, allowedMentions: { users: [], roles: [], parse: [] } };
}

export { DefaultTryoutMessages };

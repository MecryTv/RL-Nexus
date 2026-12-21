/**
 * J-0067: Was die Bewerbungsseiten des Dashboards ohne DOM wissen müssen -
 * der Zustand der Liste in der Adresse, die Abfrage an den Server, die Gruppen
 * der Liste, die Hinweise einer Zeile, Zeiten und Texte. Ohne DOM und ohne
 * Laufzeit-Importe, damit npm run check:dashboard es prüfen kann. Die Seiten
 * dazu stehen in pages/GuildApplyInbox.ts und pages/GuildApplyDetail.ts.
 *
 * Adresse: /guild/<id>/applications?status=offen&q=lanix&bewerbung=14
 * Ohne bewerbung die Liste, mit bewerbung die große Seite (so zeigt es auch die
 * globale Suche, utils/guildsearch.ts). Die Filter bleiben in beiden stehen,
 * darum findet „Zurück“ die Liste wieder, wie man sie verlassen hat.
 */
import type { ApplyHint, ApplySort, IApplyRowInfo, IApplyRowRank } from "../../../interfaces/services/apply/IApplyApi";

export type ViewStatus = "open" | "accepted" | "declined" | "all";
export type ViewRange = "" | "today" | "7" | "30";

export interface IApplyView {
    status: ViewStatus;
    q: string;
    /** Formular-ID, 0 für alle. */
    form: number;
    range: ViewRange;
    /** "" alle, "none" ohne Prüfer, sonst die Discord-ID. */
    reviewer: string;
    hints: ApplyHint[];
    sort: ApplySort;
    page: number;
}

export const DAY = 86_400_000;
export const MAX_QUERY = 100;
export const SORTS: readonly [ApplySort, string][] = [
    ["urgency", "Dringlichkeit"],
    ["new", "Neueste zuerst"],
    ["old", "Älteste zuerst"],
    ["open", "Offene zuerst, dann neueste"],
    ["decided", "Zuletzt entschieden"],
];
export const HINTS: readonly [ApplyHint, string][] = [
    ["open_case", "Offener Mod-Fall"],
    ["new_account", "Neues Konto"],
    ["declined_before", "Früher abgelehnt"],
    ["team_member", "Team-Mitglied"],
];
export const RANGES: readonly [ViewRange, string][] = [
    ["", "Alle Zeit"],
    ["today", "Heute"],
    ["7", "7 Tage"],
    ["30", "30 Tage"],
];

/** In der Adresse deutsch, an den Server englisch (wie ParseStatus dort). */
const STATUS_URL: Record<ViewStatus, string> = { open: "offen", accepted: "angenommen", declined: "abgelehnt", all: "alle" };
const STATUS_READ: Record<string, ViewStatus> = {
    offen: "open",
    open: "open",
    angenommen: "accepted",
    accepted: "accepted",
    abgelehnt: "declined",
    declined: "declined",
    alle: "all",
    all: "all",
};
const SNOWFLAKE = /^\d{17,20}$/;

export function defaultView(): IApplyView {
    return { status: "open", q: "", form: 0, range: "", reviewer: "", hints: [], sort: "urgency", page: 1 };
}

/** Der Zustand aus der Adresse. Was nicht stimmt, fällt auf die Voreinstellung zurück. */
export function parseView(search: string): IApplyView {
    const query = new URLSearchParams(search);
    const view = defaultView();
    const status = STATUS_READ[(query.get("status") ?? "").toLowerCase()];
    const range = query.get("zeit") ?? "";
    const reviewer = (query.get("pruefer") ?? "").trim();
    const sort = query.get("sort") ?? "";
    const form = Number(query.get("formular"));
    const page = Number(query.get("seite"));

    if (status) view.status = status;

    view.q = (query.get("q") ?? "").trim().slice(0, MAX_QUERY);
    view.form = Number.isInteger(form) && form > 0 ? form : 0;
    view.range = RANGES.some(([value]) => value === range) ? (range as ViewRange) : "";
    view.reviewer = reviewer === "none" || SNOWFLAKE.test(reviewer) ? reviewer : "";
    view.hints = (query.get("hinweis") ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry, index, all): entry is ApplyHint => HINTS.some(([value]) => value === entry) && all.indexOf(entry) === index);
    view.sort = SORTS.some(([value]) => value === sort) ? (sort as ApplySort) : "urgency";
    view.page = Number.isInteger(page) && page > 1 ? Math.min(page, 100_000) : 1;

    return view;
}

/** Hat die Adresse einen Status gesetzt? Ohne ihn darf die Seite auf „Alle“ ausweichen, wenn nichts offen ist. */
export function hasStatus(search: string): boolean {
    return STATUS_READ[(new URLSearchParams(search).get("status") ?? "").toLowerCase()] !== undefined;
}

/** Die Nummer aus ?bewerbung=, sonst null. Nur positive Zahlen bis 10 Stellen (wie die Route). */
export function detailId(search: string): number | null {
    const value = new URLSearchParams(search).get("bewerbung") ?? "";

    return /^\d{1,10}$/.test(value) && Number(value) > 0 ? Number(value) : null;
}

/** Die Adresse zum Zustand (ohne „?“): nur, was von der Voreinstellung abweicht, dazu optional die Nummer der offenen Bewerbung. */
export function viewSearch(view: IApplyView, id: number | null = null): string {
    const query = new URLSearchParams();
    const base = defaultView();

    if (id !== null) query.set("bewerbung", String(id));
    if (view.status !== base.status) query.set("status", STATUS_URL[view.status]);
    if (view.q) query.set("q", view.q);
    if (view.form) query.set("formular", String(view.form));
    if (view.range) query.set("zeit", view.range);
    if (view.reviewer) query.set("pruefer", view.reviewer);
    if (view.hints.length) query.set("hinweis", view.hints.join(","));
    if (view.sort !== base.sort) query.set("sort", view.sort);
    if (view.page > 1) query.set("seite", String(view.page));

    return query.toString();
}

/** Weicht etwas von der Voreinstellung ab (Status, Suche, Formular, Zeitraum, Prüfer, Hinweise, Sortierung)? Die Seite zählt nicht. */
export function isFiltered(view: IApplyView): boolean {
    const base = defaultView();

    return view.status !== base.status || view.q !== "" || view.form !== 0 || view.range !== "" || view.reviewer !== "" || view.hints.length > 0 || view.sort !== base.sort;
}

/** Wie viele Filter gesetzt sind - für „Filter (2)“ auf schmalen Schirmen. Der Status hat seine eigenen Reiter und zählt nicht mit. */
export function filterCount(view: IApplyView): number {
    return (view.form ? 1 : 0) + (view.range ? 1 : 0) + (view.reviewer ? 1 : 0) + view.hints.length + (view.sort !== defaultView().sort ? 1 : 0);
}

/** Die Abfrage an den Server (Parameter von IApplyListQuery). Die Seite nur, wenn sie gebraucht wird: die große Seite fragt nur nach den Nachbarn. */
export function apiQuery(view: IApplyView, now: number, withPage = true): string {
    const query = new URLSearchParams();

    query.set("status", view.status);

    if (view.q) query.set("q", view.q);
    if (view.form) query.set("form", String(view.form));

    if (view.range === "today") query.set("from", String(berlinMidnight(now)));
    else if (view.range) query.set("days", view.range);

    if (view.reviewer) query.set("reviewer", view.reviewer);
    if (view.hints.length) query.set("hint", view.hints.join(","));

    query.set("sort", view.sort);

    if (withPage && view.page > 1) query.set("page", String(view.page));

    return query.toString();
}

/* ----------------------------------------------------------
   Zeit
   ---------------------------------------------------------- */
const WALL = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
});
const STAMP = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
const DAY_ONLY = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });

/** Die Wanduhr in Berlin als UTC-Zahl. */
function wall(ms: number): number {
    const parts = Object.fromEntries(WALL.formatToParts(ms).map((part) => [part.type, part.value]));

    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
}

/** Der Beginn des heutigen Tages in Berlin, in Millisekunden - der Zeitraum „Heute“ (wie BerlinMidnight im Server). */
export function berlinMidnight(now: number): number {
    const clock = wall(now);
    const day = Math.floor(clock / DAY) * DAY;
    const guess = day - (clock - Math.floor(now / 1000) * 1000);

    return day - (wall(guess) - Math.floor(guess / 1000) * 1000);
}

/** 11.11.2026, 19:40 */
export function stamp(ms: number): string {
    return STAMP.format(ms);
}

export function dayOf(ms: number): string {
    return DAY_ONLY.format(ms);
}

export function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
}

/** „wartet 3 Tage“, „wartet 5 Std.“ - und ob es heiß ist (ab urgentDays rot). */
export function waiting(ms: number, urgentDays: number): { text: string; hot: boolean } {
    const hot = ms >= urgentDays * DAY;

    if (ms >= DAY) return { text: `wartet ${plural(Math.floor(ms / DAY), "Tag", "Tage")}`, hot };
    if (ms >= 3_600_000) return { text: `wartet ${Math.floor(ms / 3_600_000)} Std.`, hot };

    return { text: `wartet ${Math.max(1, Math.floor(ms / 60_000))} Min.`, hot };
}

/** Das Alter eines Kontos: „12 Tage“, „5 M“, „2 J 4 M“. */
export function ageText(created: number, now: number): string {
    if (!created || created > now) return "unbekannt";

    const days = Math.floor((now - created) / DAY);

    if (days < 60) return plural(days, "Tag", "Tage");

    const months = Math.floor(days / 30.4375);

    return months < 12 ? `${months} M` : `${Math.floor(months / 12)} J${months % 12 ? ` ${months % 12} M` : ""}`;
}

/* ----------------------------------------------------------
   Zeilen der Liste
   ---------------------------------------------------------- */
export interface IRowLike {
    id: number;
    status: "open" | "accepted" | "declined";
    info: IApplyRowInfo;
}

export interface IApplyGroup<T extends IRowLike> {
    key: "urgent" | "waiting" | "decided" | "flat";
    title: string;
    hint: string;
    rows: T[];
}

/**
 * Dringend (offen, Mod-Fall oder zu lange), Wartet (die übrigen offenen) und
 * Zuletzt entschieden. Nur bei Dringlichkeit und „Offene zuerst“ - bei den
 * Sortierungen nach Datum stünde die Gruppierung gegen die Reihenfolge, dann
 * eine einzige Liste.
 */
export function groupRows<T extends IRowLike>(rows: readonly T[], sort: ApplySort, urgentDays: number): IApplyGroup<T>[] {
    if (!rows.length) return [];

    if (sort !== "urgency" && sort !== "open") return [{ key: "flat", title: "Bewerbungen", hint: "", rows: [...rows] }];

    const urgent = rows.filter((row) => row.status === "open" && row.info.urgent);
    const waitingRows = rows.filter((row) => row.status === "open" && !row.info.urgent);
    const decided = rows.filter((row) => row.status !== "open");

    return (
        [
            { key: "urgent", title: "Dringend", hint: `Mod-Fall oder über ${plural(urgentDays, "Tag", "Tage")}`, rows: urgent },
            { key: "waiting", title: "Wartet", hint: "", rows: waitingRows },
            { key: "decided", title: "Zuletzt entschieden", hint: "", rows: decided },
        ] satisfies IApplyGroup<T>[]
    ).filter((group) => group.rows.length > 0);
}

export interface IHintChip {
    key: string;
    text: string;
    tone: "bad" | "warn" | "mute" | "staff";
    title: string;
}

/** Die Hinweise einer Zeile, in der Reihenfolge ihrer Dringlichkeit: offene Fälle, neues Konto, frühere Ablehnungen, Team. */
export function hintChips(info: IApplyRowInfo, now: number): IHintChip[] {
    const chips: IHintChip[] = [];

    if (info.openCases > 0) chips.push({ key: "cases", text: plural(info.openCases, "offener Fall", "offene Fälle"), tone: "bad", title: "Noch geltende Mod-Fälle" });

    if (info.newAccount) {
        const days = info.accountCreatedAt ? Math.max(0, Math.floor((now - info.accountCreatedAt) / DAY)) : 0;

        chips.push({ key: "new", text: `Konto ${plural(days, "Tag", "Tage")}`, tone: "warn", title: "Das Discord-Konto ist neu" });
    }

    if (info.declinedBefore > 0) chips.push({ key: "declined", text: `${info.declinedBefore}× abgelehnt`, tone: "mute", title: "Frühere abgelehnte Bewerbungen auf diesem Server" });

    for (const team of info.teams) chips.push({ key: `team-${team.id}`, text: `Team: ${team.name}`, tone: "staff", title: `Mitglied im Team ${team.name}${team.tag ? ` [${team.tag}]` : ""}` });

    return chips;
}

/** Mehr als drei: die ersten zwei zeigen, der Rest als „+N“ mit allen im title. */
export function limitChips(chips: readonly IHintChip[]): { shown: IHintChip[]; more: number; title: string } {
    if (chips.length <= 3) return { shown: [...chips], more: 0, title: "" };

    return { shown: chips.slice(0, 2), more: chips.length - 2, title: chips.map((chip) => chip.text).join(", ") };
}

/** Der Rang einer Zeile: „Diamond II“ (Tier trägt die Stufe schon), dazu die Liste. */
export function rowRank(rank: IApplyRowRank | null): { text: string; list: string; title: string } | null {
    if (!rank) return null;

    return { text: rank.tierName, list: rank.playlist, title: `Bester gespeicherter Rang, ${rank.playlist}${rank.division ? `, Division ${rank.division}` : ""}, ${rank.mmr} MMR` };
}

/** Die Farbe des Balkens links: Mod-Fall und Dringendes rot, Wartendes gelb, Angenommenes grün, Abgelehntes rot. */
export function barOf(row: IRowLike): "loss" | "warn" | "live" {
    if (row.status === "accepted") return "live";
    if (row.status === "declined") return "loss";

    return row.info.urgent || row.info.openCases > 0 ? "loss" : "warn";
}

/** Der Anfangsbuchstabe für den Rückfall des Avatars. */
export function initials(name: string): string {
    return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}

/* ----------------------------------------------------------
   Texte
   ---------------------------------------------------------- */
export interface ITextPart {
    text: string;
    /** Gesetzt bei einem Link (nur http und https). */
    url?: string;
    /** Gesetzt bei einem Treffer der Suche. */
    mark?: boolean;
}

/** Text in Stücke mit und ohne Link. Nur http(s), ein Satzzeichen am Ende gehört nicht zum Link. */
export function linkParts(text: string): ITextPart[] {
    const parts: ITextPart[] = [];
    const pattern = /https?:\/\/[^\s<>"'`]+/gi;
    let last = 0;

    for (const match of text.matchAll(pattern)) {
        let url = match[0];
        const at = match.index ?? 0;

        while (/[.,;:!?)\]}»”’]$/.test(url) && !(url.endsWith(")") && url.includes("("))) url = url.slice(0, -1);

        if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) continue;

        if (at > last) parts.push({ text: text.slice(last, at) });

        parts.push({ text: url, url });
        last = at + url.length;
    }

    if (last < text.length) parts.push({ text: text.slice(last) });

    return parts;
}

/** Treffer einer Suche im Text markieren, Groß und klein egal. Leere Suche: ein Stück. */
export function markParts(text: string, needle: string): ITextPart[] {
    const wanted = needle.trim().toLowerCase();
    const lower = text.toLowerCase();

    if (!wanted || lower.length !== text.length) return [{ text }];

    const parts: ITextPart[] = [];
    let from = 0;

    for (let at = lower.indexOf(wanted); at !== -1; at = lower.indexOf(wanted, from)) {
        if (at > from) parts.push({ text: text.slice(from, at) });

        parts.push({ text: text.slice(at, at + wanted.length), mark: true });
        from = at + wanted.length;
    }

    if (from < text.length) parts.push({ text: text.slice(from) });

    return parts.length ? parts : [{ text }];
}

/** Wie oft die Suche im Text vorkommt. */
export function countMarks(text: string, needle: string): number {
    return markParts(text, needle).filter((part) => part.mark).length;
}

export interface IMentions {
    users: Record<string, string>;
    roles: Record<string, { name: string; color: string | null }>;
    channels: Record<string, string>;
}

/** <@id>, <@&id> und <#id> mit dem Namen ersetzen, den das Transcript kennt. */
export function mentionText(content: string, mentions: Partial<IMentions> | undefined): string {
    return content
        .replace(/<@!?(\d{1,20})>/g, (_all, id: string) => (mentions?.users?.[id] ? `@${mentions.users[id]}` : "@unbekannt"))
        .replace(/<@&(\d{1,20})>/g, (_all, id: string) => (mentions?.roles?.[id] ? `@${mentions.roles[id].name}` : "@Rolle"))
        .replace(/<#(\d{1,20})>/g, (_all, id: string) => (mentions?.channels?.[id] ? `#${mentions.channels[id]}` : "#Kanal"));
}

/** Dateigröße für Menschen: 2,4 MB. */
export function bytes(size: number): string {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} KB`;

    return `${(size / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
}

/** ATTACHMENT_HOSTS aus src/constants/Transcripts.ts - der Client kann von dort nicht importieren, check:dashboard vergleicht beide. */
export const ATTACHMENT_HOSTS = ["cdn.discordapp.com", "media.discordapp.net"];

/** Der Schlüssel eines Anhangs in transcript.media (AttachmentKey im Server): der Pfad, nur von den bekannten Hosts. */
export function attachmentKey(url: string): string | null {
    if (!URL.canParse(url)) return null;

    const parsed = new URL(url);

    if (parsed.protocol !== "https:" || !ATTACHMENT_HOSTS.includes(parsed.hostname)) return null;

    return /^\/(ephemeral-)?attachments\//.test(parsed.pathname) ? parsed.pathname : null;
}

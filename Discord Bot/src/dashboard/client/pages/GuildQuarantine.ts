/**
 * Abschnitt: Quarantäne (J-0050 Nachtrag B).
 *
 * Die Fallakten von Anti Villain als eigene Kategorie in der Leiste, direkt neben
 * dem Protokoll. Die Knöpfe „Freigeben“, „War kein Hack“ und „Bannen“ wirken
 * sofort. Die Daten kommen vom selben Endpunkt wie Anti Villain; was festhält
 * und wie, stellt man weiter dort ein. Siehe docs/AntiVillain.md.
 */

import { BASE } from "../core/Base.js";
import { icon, need } from "../core/Dom.js";
import { toast } from "../core/Toast.js";
import { api, button, confirmButton, el, face, loading, WHEN } from "../core/Ui.js";

type Level = "locker" | "normal" | "streng";

export interface ICase {
    id: number;
    userId: string;
    name: string;
    avatar: string | null;
    accountAt: number | null;
    score: number;
    hits: { guard: string; points: number; detail: string; at: number }[];
    timeline: { at: number; text: string }[];
    partial: string[];
    deleted: number;
    incidentId: number | null;
    createdAt: number;
}

interface IDeleted {
    channelId: string;
    at: number;
    text: string;
    files: string[];
}

/** Der Teil der Anti-Villain-Antwort, den diese Seite braucht. */
interface IPayload {
    settings: { level: Level };
    cases: ICase[];
    /** W-0011: Staff mit Freigabe, aber ohne das extra Ja - die Fälle sind privat. */
    casesLocked?: boolean;
    readiness: { aboveBot: string[] };
    guards: { id: string; name: string }[];
    levels: Record<Level, { report: number; hold: number | null }>;
    limits: { trustDays?: number };
    guild: { channels: { id: string; name: string }[] };
}

const TIME = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });

/** „seit 12 Minuten“, „seit 3 Stunden“, „seit 2 Tagen“. */
export function since(at: number): string {
    const minutes = Math.max(1, Math.round((Date.now() - at) / 60_000));

    if (minutes < 60) return `seit ${minutes} ${minutes === 1 ? "Minute" : "Minuten"}`;

    const hours = Math.round(minutes / 60);

    return hours < 48 ? `seit ${hours} ${hours === 1 ? "Stunde" : "Stunden"}` : `seit ${Math.round(hours / 24)} Tagen`;
}

/** Wie alt ein Discord-Account ist. */
function age(at: number): string {
    const days = Math.floor((Date.now() - at) / 86_400_000);

    if (days < 1) return "heute angelegt";
    if (days < 60) return `${days} ${days === 1 ? "Tag" : "Tage"} alt`;

    return days < 730 ? `${Math.floor(days / 30)} Monate alt` : `${Math.floor(days / 365)} Jahre alt`;
}

/** Adresse der Kategorie, für Verweise aus Anti Villain. */
export function quarantineHref(guildId: string): string {
    return `${BASE}/guild/${encodeURIComponent(guildId)}/quarantaene`;
}

export function renderQuarantine(guildId: string): void {
    const host = need<HTMLElement>("#quarantineBody");
    const note = need<HTMLElement>("#quarantineNote");
    const call = api(`${BASE}/api/guild/${encodeURIComponent(guildId)}/anti-villain`, note);

    let data: IPayload | null = null;
    // Aufgeklappte „Gelöschte ansehen“ je Fall - bleiben offen, wenn neu gezeichnet wird.
    const opened = new Map<number, IDeleted[]>();

    const guardName = (id: string): string => data!.guards.find((guard) => guard.id === id)?.name ?? id;

    function meter(score: number): HTMLElement {
        const { report, hold } = data!.levels[data!.settings.level];
        const fill = el("span", "avmeter__fill");
        const bar = el("div", "avmeter", fill);

        fill.style.width = `${Math.min(100, score)}%`;

        for (const mark of [report, hold]) {
            if (mark === null) continue;

            const line = el("span", "avmeter__mark");

            line.style.left = `${mark}%`;
            bar.append(line);
        }

        bar.setAttribute("role", "img");
        bar.setAttribute("aria-label", `Verdacht ${Math.min(100, score)} von 100${hold === null ? "" : `, Festhalten ab ${hold}`}`);

        return bar;
    }

    function deletedList(list: IDeleted[]): HTMLElement {
        const channel = (id: string): string => data!.guild.channels.find((entry) => entry.id === id)?.name ?? "gelöschter Kanal";

        if (!list.length) return el("p", "hintline", "Keine Nachrichten gespeichert.");

        return el(
            "ul",
            "avdeleted",
            ...list.map((message) =>
                el(
                    "li",
                    "",
                    el("small", "", `${WHEN.format(new Date(message.at))} · #${channel(message.channelId)}`),
                    message.text || "(nur Dateien)",
                    ...(message.files.length ? [el("small", "", message.files.join(", "))] : [])
                )
            )
        );
    }

    function caseCard(entry: ICase): HTMLElement {
        const tags = el("div", "avtags", ...entry.hits.map((hit) => el("span", "avtag", guardName(hit.guard), el("em", "", `+${hit.points}`))));

        if (!entry.hits.length && entry.incidentId !== null) tags.append(el("span", "avtag", "Aus einer Raid-Welle"));

        const who = el(
            "div",
            "avcase__who",
            el(
                "div",
                "avcase__id",
                face({ name: entry.name, avatar: entry.avatar }, "avcase__face"),
                el("div", "", el("b", "", entry.name), el("i", "", [entry.accountAt ? `Account ${age(entry.accountAt)}` : "", `festgehalten ${since(entry.createdAt)}`].filter(Boolean).join(" · ")))
            ),
            el("div", "avscore", el("div", "avscore__top", el("span", "", "Verdacht"), el("b", "", `${Math.min(100, entry.score)} / 100`)), meter(entry.score)),
            tags
        );

        if (entry.partial.length) who.append(el("div", "avtags", el("span", "avtag is-warn", icon("#i-warn"), `Nur teilweise: ${entry.partial.join(", ")} ${entry.partial.length === 1 ? "blieb" : "blieben"}`)));
        if (entry.timeline.some((step) => step.text.startsWith("Erledigt gedrückt"))) who.append(el("div", "avtags", el("span", "avtag is-ok", icon("#i-check"), "Passwort geändert, sagt die Person")));

        const steps = el(
            "ol",
            "avtl",
            ...entry.timeline.map((step) =>
                el(
                    "li",
                    "",
                    el("time", "", TIME.format(new Date(step.at))),
                    el("span", `avdot${step.text.startsWith("Erledigt") ? " is-ok" : step.text.startsWith("Festgehalten") ? " is-bot" : ""}`),
                    el("span", "", step.text)
                )
            )
        );

        const act = async (action: "release" | "trust" | "ban", done: string): Promise<void> => {
            const knobs = [...acts.querySelectorAll("button")];

            for (const knob of knobs) knob.disabled = true;

            const answer = await call<{ case: ICase }>("", { action, id: entry.id });

            for (const knob of knobs) knob.disabled = false;

            if (!answer) return;

            opened.delete(entry.id);
            toast("info", done, entry.name);
            // Lädt diese Seite, Anti Villain (Lage) und die Zahl an der Leiste neu.
            window.dispatchEvent(new CustomEvent("antivillain:raid"));
        };

        const release = button("btn btn--primary", icon("#i-unlock"), "Freigeben");
        const trust = button("btn btn--quiet", icon("#i-check"), "War kein Hack");
        const acts = el("div", "avcase__acts", release);

        release.addEventListener("click", () => void act("release", "Freigegeben"));
        trust.addEventListener("click", () => void act("trust", `Freigegeben und ${data!.limits.trustDays ?? 30} Tage vertraut`));

        if (entry.deleted) {
            const look = button("btn btn--quiet", icon("#i-eye"), `Gelöschte ansehen (${entry.deleted})`);

            look.id = `avdeleted-${entry.id}`;
            look.setAttribute("aria-expanded", String(opened.has(entry.id)));
            look.addEventListener("click", async () => {
                if (opened.has(entry.id)) {
                    opened.delete(entry.id);
                } else {
                    const answer = await call<{ deleted: IDeleted[] }>("", { action: "deleted", id: entry.id });

                    if (!answer) return;

                    opened.set(entry.id, answer.deleted);
                }

                paint(look.id);
            });
            acts.append(look);
        }

        acts.append(trust, confirmButton("btn btn--quiet is-danger", "#i-gavel", "Bannen", "Wirklich bannen?", () => act("ban", "Gebannt")));

        const main = el("div", "avcase__main", steps, acts);
        const list = opened.get(entry.id);

        if (list) main.append(deletedList(list));

        return el("article", "avcase", who, main);
    }

    function paint(focus?: string): void {
        if (!data) return;

        const { aboveBot } = data.readiness;
        const cases = data.casesLocked
            ? el("p", "avempty", icon("#i-lock"), "Privater Bereich: Die Fälle siehst du nur mit dem extra Ja für die privaten Bereiche.")
            : data.cases.length
              ? el("div", "avcases", ...data.cases.map(caseCard))
              : el("p", "avempty", icon("#i-shield-check"), "Niemand in Quarantäne.");

        host.replaceChildren(
            ...(aboveBot.length
                ? [el("div", "notice snnotice", icon("#i-warn"), el("span", "", `Über der Rolle des Bots stehen ${aboveBot.join(", ")}. Diese Rollen kann er beim Festhalten nicht abnehmen, zieh seine Rolle in Discord weiter nach oben.`))]
                : []),
            cases,
            el("p", "avwhy", el("b", "", "„War kein Hack“ "), `gibt frei und merkt sich das: Die Person zählt dann ${data.limits.trustDays ?? 30} Tage als vertraut, damit derselbe Fehlalarm nicht gleich wieder kommt.`)
        );

        if (focus) document.getElementById(focus)?.focus();
    }

    async function refresh(): Promise<void> {
        const answer = await call<IPayload>("");

        if (!answer) return;

        data = answer;
        paint();
    }

    // Ein Raid, eine Freigabe über die Karte im Meldekanal oder eine Änderung in Anti Villain: neu laden.
    window.addEventListener("antivillain:raid", () => void refresh());

    loading(host, 0);
    void refresh();
}

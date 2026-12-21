/**
 * J-0067: Die große Bewerbungsseite (?bewerbung=<Nr> auf /guild/<id>/applications).
 *
 * Zwei Spalten: links Kurzprofil, Antworten, Rang-Karte, Entscheidung, Verlauf und
 * Transcript, rechts das Nutzerprofil. Alles kommt aus GET .../apply/<Nr> (Vertrag:
 * interfaces/services/apply/IApplyApi.ts); die Rang-Karte (.../rank) und das Transcript
 * (.../transcript?format=json) werden getrennt geladen und dürfen einzeln scheitern.
 * Inhalte stehen nur über DOM und textContent da, nie als innerHTML.
 */
import { BASE } from "../core/Base.js";
import { icon } from "../core/Dom.js";
import { applyGet, applyPost, applyUrl } from "../core/ApplyApi.js";
import { avatar, linked, marked, pill, skeleton, statusPill, STATUS_TEXT, type ApplyState } from "../core/ApplyUi.js";
import { ageText, apiQuery, attachmentKey, bytes, countMarks, dayOf, IApplyView, mentionText, plural, stamp, viewSearch, waiting } from "../core/ApplyView.js";
import { ago, numbers } from "../core/Format.js";
import { toast } from "../core/Toast.js";
import { debounce, onApplyPulse, RESYNC } from "../core/Pulse.js";
import { button, confirmButton, el } from "../core/Ui.js";
import type {
    IApplyDetailAnswer,
    IApplyDetailResponse,
    IApplyListResponse,
    IApplyRankCard,
    IApplyRankEntry,
    IApplyRankResponse,
    IApplyStoredRank,
} from "../../../interfaces/services/apply/IApplyApi";

export interface IDetailContext {
    guildId: string;
    id: number;
    view: IApplyView;
    host: HTMLElement;
    urgentDays: number;
    /** Zurück in die Liste, mit den Filtern aus der Adresse. */
    back: () => void;
    /** Eine andere Bewerbung öffnen (replace: ohne neuen Eintrag im Verlauf, für Vor und Zurück in der Liste). */
    open: (id: number, replace?: boolean) => void;
}

export interface IDetailHandle {
    destroy: () => void;
    sync: (view: IApplyView) => void;
}

/** Was vom Transcript gebraucht wird (ITranscript, ohne die Typen von discord.js). */
interface ITx {
    messages: {
        id: string;
        at: number;
        content: string;
        author: { id: string; name: string; avatar: string | null; bot: boolean; team?: boolean };
        files: { name: string; size: number; type: string | null; url: string; width: number | null; height: number | null; description: string | null }[];
        stickers: { name: string; url: string }[];
    }[];
    mentions: { users: Record<string, string>; roles: Record<string, { name: string; color: string | null }>; channels: Record<string, string> };
    media: Record<string, string>;
    truncated: boolean;
}

const NOTE_MAX = 500;
const CHECKS: readonly [string, string][] = [
    ["read", "Antworten gelesen"],
    ["rank", "Rang geprüft"],
    ["profile", "Profil geprüft"],
    ["transcript", "Transcript angesehen"],
];
const SECTIONS: readonly [string, string][] = [
    ["answers", "Antworten"],
    ["profile", "Profil"],
    ["history", "Verlauf"],
    ["transcript", "Transcript"],
];

/** In einem Feld schreibt die Taste, und über einem offenen Fenster öffnet sich nichts (wie busy() in GuildSearch.ts). */
function typing(): boolean {
    return Boolean(document.activeElement?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) || document.querySelector("dialog[open], [aria-modal='true']") !== null || document.body.classList.contains("sg-locked");
}

function bestStored(ranks: IApplyStoredRank[]): IApplyStoredRank | null {
    return ranks.reduce<IApplyStoredRank | null>((best, entry) => (!best || entry.mmr > best.mmr ? entry : best), null);
}

function bestEntry(entries: IApplyRankEntry[]): IApplyRankEntry | null {
    return entries.filter((entry) => !entry.placement).reduce<IApplyRankEntry | null>((best, entry) => (!best || entry.mmr > best.mmr ? entry : best), null);
}

export function mountDetail(ctx: IDetailContext): IDetailHandle {
    const { guildId, id, host } = ctx;
    const abort = new AbortController();
    const root = el("div", "apd");
    const dialogs = new Set<HTMLDialogElement>();
    const checkKey = `rlnexus.apply.checks.${guildId}.${id}`;

    let view = ctx.view;
    let data: IApplyDetailResponse | null = null;
    let rank: IApplyRankResponse | null = null;
    let rankBusy = true;
    let rankError = "";
    let manualName = "";
    let rankTries = 0;
    let rankTimer: number | undefined;
    let transcript: ITx | null = null;
    let transcriptFailure = "";
    let transcriptStarted = false;
    let tx = { q: "", files: false, staff: false, at: 0 };
    let checked = new Set<string>();
    let noteDirty = false;
    let sending = false;
    let decisionError = "";
    let noteDraft = "";
    let conflict = false;
    /** Diese Seite hat gerade selbst entschieden - dann ist die Meldung dazu kein Konflikt. */
    let decidedHere = false;
    let removeHint = "";
    let destroyed = false;

    try {
        checked = new Set(JSON.parse(window.sessionStorage.getItem(checkKey) ?? "[]") as string[]);
    } catch {
        checked = new Set();
    }

    const head = el("header", "apd__head");
    const tabs = el("div", "apd__tabs");
    const left = el("div", "apd__left");
    const band = el("div", "apd__band");
    const kps = el("div", "apd__kps");
    const answers = el("section", "apd__panel");
    const rankBox = el("section", "apd__panel");
    const decision = el("section", "apd__panel apd__decision");
    const history = el("section", "apd__panel");
    const transcriptBox = el("section", "apd__panel");
    const profile = el("details", "apd__prof");
    const aside = el("aside", "apd__right", profile);
    const status = el("p", "sr");
    const fail = el("div", "apd__fail");
    const cols = el("div", "apd__cols", left, aside);

    answers.id = "antworten";
    rankBox.id = "rang";
    decision.id = "entscheidung";
    history.id = "verlauf";
    transcriptBox.id = "transcript";
    aside.setAttribute("aria-label", "Nutzerprofil");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    band.dataset.sec = "answers";
    kps.dataset.sec = "answers";
    answers.dataset.sec = "answers";
    rankBox.dataset.sec = "answers";
    decision.dataset.sec = "all";
    history.dataset.sec = "history";
    transcriptBox.dataset.sec = "transcript";
    aside.dataset.sec = "profile";
    left.append(band, kps, answers, rankBox, decision, history, transcriptBox);
    root.append(head, tabs, fail, cols, status);
    root.dataset.tab = "answers";

    // Das Profil ist breit offen und schmal in Reitern offen, dazwischen eingeklappt (Haltepunkte 1200 und 700).
    const open = window.matchMedia("(min-width: 1200px), (max-width: 699px)");
    const syncProfile = (): void => {
        profile.open = open.matches;
    };

    open.addEventListener("change", syncProfile);
    syncProfile();

    host.replaceChildren(root);
    paintSkeleton();

    /* ------------------------------------------------------------
       Laden
       ------------------------------------------------------------ */
    async function load(initial: boolean): Promise<void> {
        if (initial) paintSkeleton();

        const reply = await applyGet<IApplyDetailResponse>(applyUrl(guildId, `/${id}?${apiQuery(view, Date.now(), false)}`), abort.signal);

        if (destroyed || reply.aborted) return;

        if (!reply.ok || !reply.data) {
            paintFailure(reply.error, reply.status);

            return;
        }

        data = reply.data;
        paintAll();

        if (initial) {
            void loadRank(false);
            watchTranscript();
        }
    }

    /**
     * J-0069: Eine Meldung vom Server. Die Seite holt sich den Stand still nach und zeichnet nur neu, wenn sich Status,
     * Entscheidung oder die Erlaubnis zum Entscheiden geändert haben - sonst bliebe beim Tippen der Notiz der Fokus nicht.
     */
    async function refresh(): Promise<void> {
        if (destroyed || !data || sending) return;

        const before = data;
        const reply = await applyGet<IApplyDetailResponse>(applyUrl(guildId, `/${id}?${apiQuery(view, Date.now(), false)}`), abort.signal);

        if (destroyed || reply.aborted) return;

        if (!reply.ok || !reply.data) {
            // Weg ist weg; ein Netzfehler zwischendurch stört die Seite nicht.
            if (reply.status === 404) paintFailure(reply.error, reply.status);

            return;
        }

        const next = reply.data;
        const changed =
            next.decision.status !== before.decision.status || next.decision.at !== before.decision.at || next.decision.by !== before.decision.by || next.decisions !== before.decisions || next.decision.note !== before.decision.note;

        data = next;

        if (!changed) return;

        // Hat jemand anderes entschieden, während diese Seite offen war, sagt das Banner es.
        if (before.decision.status === "open" && next.decision.status !== "open" && !decidedHere) conflict = true;

        paintAll();
        status.textContent = next.decision.status !== before.decision.status ? `Status geändert: ${STATUS_TEXT[next.decision.status as ApplyState]}.` : "Die Bewerbung wurde aktualisiert.";
        void loadRemoveHint();
    }

    const refreshSoon = debounce(() => void refresh(), 300);
    const unlisten = onApplyPulse(guildId, (_kind, event) => {
        // Nummer 0 meint ein Formular, "resync" die Leitung nach einem Abbruch - beides kann diese Bewerbung betreffen.
        if (event.event === RESYNC || event.id === id || event.id === 0) refreshSoon();
    });

    function paintSkeleton(): void {
        head.replaceChildren(el("span", "apd__title", el("b", "", `Bewerbung #${id}`)));
        left.setAttribute("aria-busy", "true");
        fail.replaceChildren();
        cols.hidden = false;
        band.replaceChildren();
        kps.replaceChildren(...Array.from({ length: 6 }, () => el("div", "apd__kp", el("span", "sb apsk__line"))));

        for (const box of [answers, rankBox, decision, history, transcriptBox]) box.replaceChildren(skeleton(3, "apd__sk"));

        profile.replaceChildren(el("summary", "apd__profsum", icon("#i-user"), el("span", "", el("b", "", "Profil"))), el("div", "apd__profbody", skeleton(6, "apd__sk")));
    }

    function paintFailure(text: string, code: number): void {
        const back = button("btn btn--quiet", icon("#i-arrow"), "Zur Liste");
        const retry = button("btn btn--quiet", icon("#i-refresh"), "Erneut versuchen");
        const missing = code === 404;

        back.firstElementChild?.classList.add("is-flip");
        back.addEventListener("click", () => ctx.back());
        retry.addEventListener("click", () => void load(true));

        const box = el("div", "tkempty--big apx__state is-error", icon(missing ? "#i-search" : code === 403 ? "#i-lock" : "#i-warn"), el("b", "", missing ? "Diese Bewerbung gibt es nicht." : code === 403 ? "Dafür fehlt dir die Berechtigung." : "Die Bewerbung konnte nicht geladen werden."), el("span", "", text), el("div", "apd__acts", back, ...(missing || code === 403 ? [] : [retry])));

        box.setAttribute("role", "alert");
        head.replaceChildren();
        tabs.replaceChildren();
        cols.hidden = true;
        fail.replaceChildren(box);
    }

    function paintAll(): void {
        left.removeAttribute("aria-busy");
        fail.replaceChildren();
        cols.hidden = false;
        paintHead();
        paintTabs();
        paintBand();
        paintKps();
        paintAnswers();
        paintRank();
        paintDecision();
        paintHistory();
        paintTranscript();
        paintProfile();
    }

    /* ------------------------------------------------------------
       Kopf, Reiter, Warnband, Kurzprofil
       ------------------------------------------------------------ */
    function listAddress(): string {
        const search = viewSearch(view, null);

        return `${window.location.pathname}${search ? `?${search}` : ""}`;
    }

    /** Wer eine ungespeicherte Notiz hat, bestätigt das Verlassen. */
    function leave(run: () => void): void {
        if (noteDirty && !window.confirm("Die Notiz ist noch nicht gespeichert. Seite trotzdem verlassen?")) return;

        run();
    }

    function paintHead(): void {
        if (!data) return;

        const { submission, neighbors, decision: result } = data;
        const back = el("a", "btn btn--quiet snitem__edit apd__back", icon("#i-arrow"), "Bewerbungen");

        back.firstElementChild?.classList.add("is-flip");
        back.href = listAddress();
        back.addEventListener("click", (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;

            event.preventDefault();
            leave(() => ctx.back());
        });

        const title = el("h1", "apd__title", el("b", "", submission.userName), el("span", "", ` #${submission.id}${data.form ? ` · ${data.form.name}` : ""}`));
        const wait = data.waitingMs === null ? null : waiting(data.waitingMs, ctx.urgentDays);
        const items: Node[] = [back, avatar(submission.userName, data.profile.discord.avatarUrl), title, statusPill(result.status)];

        if (wait) items.push(el("span", wait.hot ? "apx__wait is-hot" : "apx__wait", wait.text.replace("wartet", "wartet seit")));

        items.push(el("span", "apd__sp"));

        if (neighbors.index !== null) {
            const previous = button("btn btn--quiet snitem__edit apd__nav", icon("#i-arrow"));
            const next = button("btn btn--quiet snitem__edit apd__nav", icon("#i-arrow"));

            previous.firstElementChild?.classList.add("is-flip");
            previous.setAttribute("aria-label", "Vorherige Bewerbung (K)");
            next.setAttribute("aria-label", "Nächste Bewerbung (J)");
            previous.disabled = neighbors.prev === null;
            next.disabled = neighbors.next === null;
            previous.addEventListener("click", () => neighbors.prev !== null && leave(() => ctx.open(neighbors.prev!)));
            next.addEventListener("click", () => neighbors.next !== null && leave(() => ctx.open(neighbors.next!)));
            items.push(el("div", "apd__pager", previous, el("span", "", `${neighbors.index} von ${neighbors.total}`), next));
        }

        if (result.status === "open" && data.decisions) {
            const jump = el("a", "btn btn--quiet snitem__edit", "Zur Entscheidung");

            jump.href = "#entscheidung";
            jump.addEventListener("click", (event) => {
                event.preventDefault();
                decision.scrollIntoView({ block: "center" });
                decision.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
            });
            items.push(jump);
        }

        if (submission.channelId) {
            const discord = el("a", "btn btn--quiet snitem__edit", icon("#i-external"), "In Discord");

            discord.href = `https://discord.com/channels/${encodeURIComponent(guildId)}/${encodeURIComponent(submission.channelId)}`;
            discord.target = "_blank";
            discord.rel = "noopener noreferrer";
            items.push(discord);
        }

        head.replaceChildren(...items);
    }

    function paintTabs(): void {
        tabs.setAttribute("role", "tablist");
        tabs.setAttribute("aria-label", "Bereich der Bewerbung");
        tabs.replaceChildren(
            ...SECTIONS.map(([key, label]) => {
                const tab = button("apd__tab", label);

                tab.setAttribute("role", "tab");
                tab.setAttribute("aria-selected", String(root.dataset.tab === key));
                tab.addEventListener("click", () => {
                    root.dataset.tab = key;
                    paintTabs();
                });

                return tab;
            })
        );
    }

    function paintBand(): void {
        if (!data || !data.warnings.length) return band.replaceChildren();

        const parts: string[] = [];
        let cases = 0;

        for (const warning of data.warnings) {
            if (warning.kind === "open_cases") {
                cases = warning.value;
                parts.push(`${warning.value === 1 ? "Ein offener Mod-Fall" : `Offene Mod-Fälle (${warning.value})`}`);
            } else if (warning.kind === "new_account") parts.push(`Konto erst ${warning.value} ${warning.value === 1 ? "Tag" : "Tage"} alt`);
            else if (warning.kind === "declined_before") parts.push(`${warning.value}× früher abgelehnt`);
            else parts.push("Nicht (mehr) auf dem Server");
        }

        const box = el("div", `apd__banner${cases ? "" : " is-warn"}`, icon(cases ? "#i-gavel" : "#i-warn"), el("span", "", el("b", "", `${parts.join(" · ")}.`), " Vor der Entscheidung das Profil prüfen."));

        box.setAttribute("role", "status");

        if (cases) {
            const link = el("a", "", "Zur Moderation");

            link.href = `${BASE}/guild/${encodeURIComponent(guildId)}/moderation`;
            box.append(link);
        }

        band.replaceChildren(box);
    }

    function kp(label: string, value: string, tone = ""): HTMLElement {
        const text = el("b", tone ? `is-${tone}` : "", value);

        text.title = value;

        return el("div", "apd__kp", el("span", "lbl", label), text);
    }

    function paintKps(): void {
        if (!data) return;

        const { profile: info } = data;
        const created = info.discord.accountCreatedAt;
        const fresh = data.warnings.some((warning) => warning.kind === "new_account");
        const best = rank?.card ? bestEntry(rank.card.ranks) : null;
        const stored = bestStored(info.ranks);
        const rankText = best ? best.tierName : stored ? stored.tierName : "–";
        const cases = info.modCases;

        kps.replaceChildren(
            kp(best ? "Rang (Prime)" : "Rang", rankText),
            kp("Konto", created ? ageText(created, Date.now()) : "unbekannt", fresh ? "warn" : ""),
            kp("Level", info.level ? String(info.level.level) : "–"),
            kp("Mod-Fälle", cases.restricted ? (cases.total ? `${cases.total} (keine Berechtigung)` : "keine") : cases.total ? `${cases.open ? `${cases.open} offen / ` : ""}${cases.total}` : "keine", cases.open ? "bad" : ""),
            kp("Frühere", info.earlier.total ? (info.earlier.declined ? `${info.earlier.declined}× abgelehnt` : `${info.earlier.total} Bewerbung${info.earlier.total === 1 ? "" : "en"}`) : "–"),
            kp("Team", info.teams.length ? info.teams.map((team) => team.name).join(", ") : "–")
        );
        kps.setAttribute("role", "group");
        kps.setAttribute("aria-label", "Kurzprofil");
    }

    /* ------------------------------------------------------------
       Antworten
       ------------------------------------------------------------ */
    function heading(text: string, small = "", symbol = ""): HTMLElement {
        return el("h2", "apd__h", ...(symbol ? [icon(symbol)] : []), el("span", "", text), ...(small ? [el("small", "", small)] : []));
    }

    function answerOf(entry: IApplyDetailAnswer): HTMLElement {
        const long = entry.value.length > 520 || entry.value.split("\n").length > 8;
        const text = el("p", `apd__a${long ? " is-clamped" : ""}`);

        if (entry.value.trim()) text.append(...linked(entry.value));
        else text.append(el("em", "", "Nicht beantwortet"));

        const box = el("div", "apd__qa", el("span", "lbl", entry.label), text);

        if (long) {
            const more = button("apd__more", "Mehr anzeigen");

            more.setAttribute("aria-expanded", "false");
            more.addEventListener("click", () => {
                const expanded = text.classList.toggle("is-clamped") === false;

                more.setAttribute("aria-expanded", String(expanded));
                more.textContent = expanded ? "Weniger anzeigen" : "Mehr anzeigen";
            });
            box.append(more);
        }

        const slot = el("div", "apd__slot");

        slot.dataset.answer = entry.id;
        box.append(slot);

        return box;
    }

    function paintAnswers(): void {
        if (!data) return;

        answers.replaceChildren(
            heading("Antworten", data.form ? `Formular „${data.form.name}“` : "Formular gelöscht", "#i-clipboard"),
            ...(data.answers.length ? data.answers.map(answerOf) : [el("p", "tkempty", "Keine Fragen im Formular.")]),
            ...(data.ignoredHosts.length ? [el("p", "hintline", `Adressen fremder Seiten (${data.ignoredHosts.join(", ")}) wurden für die Rangabfrage nicht benutzt.`)] : [])
        );
        paintSlots();
    }

    /** Was unter einer Antwort steht: der erkannte Tracker-Link und der Vergleich der Rangangabe mit Prime. */
    function paintSlots(): void {
        if (!data) return;

        for (const slot of answers.querySelectorAll<HTMLElement>(".apd__slot")) {
            const answerId = slot.dataset.answer ?? "";
            const items: HTMLElement[] = [];
            const source = data.rankSource;

            if (source && source.answerId === answerId) {
                const jump = button("btn btn--quiet snitem__edit", icon("#i-down"), "Zu den Rängen");

                jump.addEventListener("click", () => rankBox.scrollIntoView({ block: "start" }));
                items.push(
                    el(
                        "div",
                        "apd__trk",
                        icon("#i-link"),
                        el(
                            "div",
                            "",
                            el("b", "", source.kind === "tracker" ? "Tracker-Link erkannt" : "Epic-Name erkannt", " ", pill(`${source.platform === "epic" ? "Epic" : source.platform}: ${source.name}`, "ok", "#i-check")),
                            ...(source.url ? [el("span", "apd__trkurl", source.url.replace(/^https:\/\//, ""))] : []),
                            el("small", "", "Die Ränge unten kommen direkt von Prime, nicht aus dem Tracker.")
                        ),
                        jump
                    )
                );
            }

            const compare = rank?.comparison;

            if (compare?.claim && compare.claim.answerId === answerId && compare.result !== "unknown" && compare.actual) {
                const actual = `${compare.actual.tierName}${compare.actual.division ? ` Div ${compare.actual.division}` : ""} (${compare.actual.playlist})`;

                items.push(compare.result === "match" ? pill(`Passt zu Prime: ${actual}`, "ok", "#i-check") : pill(`Prime: ${actual}`, "warn", "#i-warn", compare.result === "higher" ? "Die Angabe liegt über dem Rang bei Prime." : "Die Angabe liegt unter dem Rang bei Prime."));
            }

            slot.replaceChildren(...items);
        }
    }

    /* ------------------------------------------------------------
       Rang-Karte (getrennt geladen)
       ------------------------------------------------------------ */
    async function loadRank(refresh: boolean): Promise<void> {
        window.clearTimeout(rankTimer);
        rankBusy = true;
        rankError = "";
        paintRank();

        const query = new URLSearchParams();

        if (manualName) query.set("name", manualName);
        if (refresh) query.set("refresh", "1");

        const reply = await applyGet<IApplyRankResponse>(applyUrl(guildId, `/${id}/rank${query.size ? `?${query}` : ""}`), abort.signal);

        if (destroyed || reply.aborted) return;

        rankBusy = false;

        if (!reply.ok || !reply.data) {
            rankError = reply.error;
            paintRank();

            return;
        }

        rank = reply.data;

        // Prime rechnet noch: nach der genannten Zeit noch einmal fragen, nicht öfter als achtmal.
        if (rank.state === "loading" && rank.retryAfterMs !== null && rankTries < 8) {
            rankTries++;
            rankBusy = true;
            rankTimer = window.setTimeout(() => void loadRank(false), Math.min(10_000, Math.max(500, rank!.retryAfterMs ?? 1500)));
        } else rankTries = 0;

        paintRank();
        paintKps();
        paintSlots();
    }

    function banner(tone: "warn" | "bad", symbol: string, bold: string, text: string, ...actions: HTMLElement[]): HTMLElement {
        const box = el("div", `apd__banner${tone === "warn" ? " is-warn" : ""}`, icon(symbol), el("span", "", el("b", "", bold), " ", text), ...actions);

        box.setAttribute("role", "status");

        return box;
    }

    function nameForm(placeholder: string, label: string): HTMLElement {
        const input = el("input", "text apd__name");
        const go = button("btn btn--quiet snitem__edit", label);

        input.type = "text";
        input.maxLength = 200;
        input.placeholder = placeholder;
        input.setAttribute("aria-label", "Epic-Name oder Tracker-Link");

        const submit = (): void => {
            const value = input.value.trim();

            if (!value) return void input.focus();

            manualName = value;
            rankTries = 0;
            void loadRank(true);
        };

        go.addEventListener("click", submit);
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                submit();
            }
        });

        return el("div", "apd__nameform", input, go);
    }

    function entryCard(entry: IApplyRankEntry, best: boolean): HTMLElement {
        const level = entry.placement ? `Platzierung ${entry.placementMatches}/10` : entry.tierName;
        const streak = entry.streak > 0 ? el("span", "apd__up", `▲ ${entry.streak} ${entry.streak === 1 ? "Sieg" : "Siege"}`) : entry.streak < 0 ? el("span", "apd__dn", `▼ ${-entry.streak} ${entry.streak === -1 ? "Niederlage" : "Niederl."}`) : null;
        const bar = el("div", "apd__bar", el("i"));

        (bar.firstElementChild as HTMLElement).style.width = `${Math.min(100, Math.round((Math.max(0, entry.tier) * 100) / 22))}%`;
        bar.setAttribute("aria-hidden", "true");

        return el(
            "div",
            `apd__rk${best ? " is-best" : ""}`,
            el("span", "lbl", entry.label),
            el("b", "apd__rkt", level),
            el("span", "apd__rkd", entry.divisionName && !entry.placement ? `Division ${entry.divisionName}` : " "),
            bar,
            el("div", "apd__rkm", el("span", "mono", `${numbers.format(entry.mmr)} MMR`), el("span", "", `${numbers.format(entry.matches)} Spiele`), ...(streak ? [streak] : []))
        );
    }

    function cardBody(card: IApplyRankCard): HTMLElement[] {
        const best = bestEntry(card.ranks);
        const top = el("div", "apd__chips", pill(rank?.source ? `${rank.source.kind === "tracker" ? "Aus Tracker-Link" : rank.source.kind === "manual" ? "Von Hand" : "Aus der Antwort"}: ${card.name}` : card.name, "ok", "#i-check"), pill(card.platform === "epic" ? "Epic" : card.platform), pill(`Reward-Level ${card.seasonLevel}`), ...card.linked.map((entry) => pill(`${entry.platform}: ${entry.name}`)));
        const more = (title: string, rows: [string, string][]): HTMLElement =>
            el("div", "", el("div", "lbl apd__sub", title), ...rows.map(([label, value]) => el("div", "apd__mini", el("span", "", label), el("b", "", value))));
        const extras: [string, string][] = card.extras.map((entry) => [entry.label, entry.placement ? "Platzierung" : entry.tierName]);

        if (card.tournament) extras.push(["Turnier", card.tournament.placement ? "Platzierung" : card.tournament.tierName]);

        const sections: HTMLElement[] = [top, el("div", "apd__rkgrid", ...card.ranks.map((entry) => entryCard(entry, best !== null && entry.key === best.key)))];

        if (extras.length || card.stats.length) sections.push(el("div", "apd__two", more("Weitere Modi", extras), more("Karriere", card.stats.map((entry): [string, string] => [entry.label, numbers.format(entry.value)]))));

        if (card.club) sections.push(el("div", "apd__club", el("span", "lbl", "Ingame-Club"), el("b", "", `${card.club.name}${card.club.tag ? ` [${card.club.tag}]` : ""}`), el("span", "", `${card.club.members} Mitglieder${card.club.averageMMR ? ` · Ø ${numbers.format(card.club.averageMMR)} MMR` : ""}${card.club.playerIsMember ? " · Spieler ist Mitglied" : ""}`)));

        return sections;
    }

    function paintRank(): void {
        const small = rank?.card && rank.storedAt ? `Prime · Abruf ${stamp(rank.storedAt)}` : "Prime";
        const children: HTMLElement[] = [heading("Rang und Spielerdaten", small, "#i-gamepad")];

        rankBox.setAttribute("aria-busy", String(rankBusy));

        if (rankBusy && !rank?.card) {
            children.push(skeleton(4, "apd__sk"), el("p", "hintline", "Prime wird abgefragt …"));
            rankBox.replaceChildren(...children);

            return;
        }

        if (rankError && !rank) {
            const retry = button("btn btn--quiet snitem__edit", icon("#i-refresh"), "Erneut versuchen");

            retry.addEventListener("click", () => void loadRank(false));
            children.push(banner("warn", "#i-warn", "Die Rang-Karte konnte nicht geladen werden.", rankError, retry));
            rankBox.replaceChildren(...children);

            return;
        }

        if (!rank) {
            rankBox.replaceChildren(...children);

            return;
        }

        const refresh = button("btn btn--quiet snitem__edit", icon("#i-refresh"), rank.state === "ok" ? "Neu abrufen" : "Erneut versuchen");

        refresh.disabled = rankBusy;
        refresh.addEventListener("click", () => void loadRank(true));

        if (rankError) children.push(banner("warn", "#i-warn", "Neu abrufen ging nicht.", rankError));

        if (rank.state === "no_link") {
            children.push(el("div", "tkempty--big apx__state", icon("#i-link"), el("b", "", "Kein Tracker-Link, kein Epic-Name gefunden."), el("span", "", "Epic-Name oder Tracker-Link von Hand eintragen, dann holt Prime die Ränge."), nameForm("Epic-Name oder Tracker-Link einfügen", "Abrufen")));
        } else if (rank.state === "not_found") {
            children.push(banner("warn", "#i-warn", `„${rank.source?.name ?? manualName}“ gibt es bei Prime nicht.`, rank.message ?? "Epic-Name falsch geschrieben oder Konto privat?"), el("div", "apd__acts", nameForm("Anderen Namen prüfen", "Prüfen"), ...(rank.trackerUrl ? [trackerLink(rank.trackerUrl)] : [])));
        } else if (rank.state === "denied") {
            children.push(banner("bad", "#i-lock", "Prime lehnt den Zugang ab.", rank.message ?? "Der Schlüssel ist abgelaufen oder ungültig."), ...(rank.card ? cardBody(rank.card) : []));
        } else if (rank.state === "prime_down" && !rank.card) {
            children.push(banner("warn", "#i-warn", "Prime ist gerade nicht erreichbar.", rank.message ?? "Es liegt noch kein gespeicherter Stand vor.", refresh));
        } else if (rank.state === "loading" && !rank.card) {
            children.push(banner("warn", "#i-clock", "Prime rechnet noch.", "Die Antwort steht noch aus. Gleich noch einmal versuchen.", refresh));
        } else if (rank.card) {
            if (rank.stale) children.push(banner("warn", "#i-warn", `Stand von ${rank.storedAt ? stamp(rank.storedAt) : "früher"}.`, "Prime antwortet nicht, die Werte sind echt, aber alt.", refresh));

            const body = cardBody(rank.card);

            if (!rank.stale) body[0].append(el("span", "apd__sp"), refresh);

            children.push(...body);

            if (rank.comparison?.result === "higher" || rank.comparison?.result === "lower") {
                const claim = rank.comparison.claim;

                children.push(banner("warn", "#i-warn", "Die Rangangabe weicht von Prime ab.", `${claim?.text ? `„${claim.text}“ ` : ""}${rank.comparison.tierDiff !== null ? `(${rank.comparison.tierDiff > 0 ? "+" : ""}${rank.comparison.tierDiff} Stufen)` : ""}`));
            }
        }

        rankBox.replaceChildren(...children);
    }

    function trackerLink(url: string): HTMLElement {
        const anchor = el("a", "btn btn--quiet snitem__edit", icon("#i-external"), "Tracker öffnen");

        anchor.href = /^https:\/\//i.test(url) ? url : "#";
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";

        return anchor;
    }

    /* ------------------------------------------------------------
       Entscheidung
       ------------------------------------------------------------ */
    function saveChecks(): void {
        try {
            window.sessionStorage.setItem(checkKey, JSON.stringify([...checked]));
        } catch {
            // Ohne Speicher gelten die Häkchen nur, solange die Seite offen ist.
        }
    }

    function paintDecision(): void {
        if (!data) return;

        const result = data.decision;
        const state = result.status as ApplyState;
        const children: HTMLElement[] = [];

        decision.style.setProperty("--top", `var(--${state === "open" ? "warn" : state === "accepted" ? "live" : "loss"})`);
        children.push(heading("Entscheidung", data.waitingMs !== null ? waiting(data.waitingMs, ctx.urgentDays).text.replace("wartet", "offen seit") : ""));

        if (state !== "open") {
            const by = result.byName ?? "unbekannt";

            noteDirty = false;

            children.push(
                el(
                    "div",
                    "apd__banner is-warn",
                    icon("#i-check"),
                    el("span", "", el("b", "", conflict ? `Bereits von ${by} entschieden.` : `${STATUS_TEXT[state]} von ${by}${result.at ? ` am ${stamp(result.at)}` : ""}.`), conflict ? ` ${STATUS_TEXT[state]}${result.at ? ` am ${stamp(result.at)}` : ""}. Deine Notiz wurde nicht gesendet.` : "")
                ),
                ...(result.note ? [el("div", "apd__qa", el("span", "lbl", "Notiz und Begründung"), el("p", "apd__a", result.note))] : []),
                el("p", "hintline", removeHint || "Entfernen löscht die Bewerbung. Danach kann sich die Person neu bewerben."),
                (() => {
                    const drop = confirmButton("btn btn--quiet", "#i-trash", "Entfernen", "Wirklich entfernen?", removeSubmission);

                    return el("div", "apd__acts", drop);
                })()
            );
            decision.replaceChildren(...children);

            return;
        }

        // J-0069: Bei „nur ansehen“ steht hier nur der Hinweis - keine Notiz, keine Knöpfe, keine Tasten A und R.
        if (!data.decisions) {
            noteDirty = false;
            decision.replaceChildren(...children, el("div", "apd__banner is-warn", icon("#i-lock"), el("span", "", el("b", "", "Nur zum Ansehen."), " Bei diesem Formular wird nicht angenommen oder abgelehnt.")));

            return;
        }

        const chips = el("div", "apd__chk");

        chips.setAttribute("role", "group");
        chips.setAttribute("aria-label", "Vor der Entscheidung geprüft (nur für dich, wird nicht gespeichert)");

        for (const [key, label] of CHECKS) {
            const on = checked.has(key);
            const entry = button(`apd__check${on ? " is-on" : ""}`, icon(on ? "#i-check" : "#i-plus"), label);

            entry.setAttribute("aria-pressed", String(on));
            entry.addEventListener("click", () => {
                if (checked.has(key)) checked.delete(key);
                else checked.add(key);

                saveChecks();
                paintDecision();
                decision.querySelector<HTMLElement>(`[data-check="${key}"]`)?.focus();
            });
            entry.dataset.check = key;
            chips.append(entry);
        }

        for (const warning of data.warnings) {
            if (warning.kind === "open_cases") chips.append(pill(`${warning.value} offene Mod-${warning.value === 1 ? "Fall" : "Fälle"}`, "bad", "#i-warn"));
            else if (warning.kind === "new_account") chips.append(pill(`Konto ${warning.value} ${warning.value === 1 ? "Tag" : "Tage"}`, "warn", "#i-clock"));
        }

        const note = el("textarea", "text apd__note");
        const counter = el("small", "apd__count", `0 / ${NOTE_MAX}`);
        const error = el("p", "apd__err");
        const accept = button("btn btn--quiet apd__yes", icon("#i-check"), "Annehmen ", el("kbd", "apd__kbd", "A"));
        const decline = button("btn btn--quiet apd__no", icon("#i-x"), "Ablehnen ", el("kbd", "apd__kbd", "R"));
        const label = el("label", "lbl apd__lbl", "Notiz und Begründung (kommt mit der Nachricht an die Person, bei Ablehnung Pflicht)");

        note.id = "apd-note";
        note.rows = 4;
        note.maxLength = NOTE_MAX;
        note.value = noteDraft;
        note.placeholder = "Kurze Begründung";
        label.htmlFor = note.id;
        error.id = "apd-note-err";
        error.setAttribute("role", "alert");
        error.textContent = decisionError;
        error.hidden = !decisionError;
        counter.textContent = `${note.value.length} / ${NOTE_MAX}`;
        note.addEventListener("input", () => {
            noteDraft = note.value;
            noteDirty = note.value.trim() !== "";
            counter.textContent = `${note.value.length} / ${NOTE_MAX}`;

            if (decisionError) {
                decisionError = "";
                error.hidden = true;
                note.removeAttribute("aria-invalid");
            }
        });
        accept.addEventListener("click", () => ask("accepted"));
        decline.addEventListener("click", () => ask("declined"));
        accept.disabled = sending;
        decline.disabled = sending;

        if (decisionError) {
            note.setAttribute("aria-invalid", "true");
            note.setAttribute("aria-describedby", error.id);
        }

        decision.setAttribute("aria-busy", String(sending));
        children.push(chips, label, note, el("div", "apd__noteline", error, counter), el("div", "apd__acts", accept, decline));
        decision.replaceChildren(...children);
    }

    function ask(next: "accepted" | "declined"): void {
        if (!data || sending || !data.decisions || data.decision.status !== "open") return;

        const text = noteDraft.trim();

        if (next === "declined" && !text) {
            decisionError = "Beim Ablehnen fehlt die Begründung. Die Person bekommt sie mit der Nachricht.";
            paintDecision();
            decision.querySelector<HTMLElement>("textarea")?.focus();

            return;
        }

        const dialog = el("dialog", "apd__dlg");
        const yes = button(`btn btn--quiet ${next === "accepted" ? "apd__yes" : "apd__no"}`, icon(next === "accepted" ? "#i-check" : "#i-x"), next === "accepted" ? "Annehmen" : "Ablehnen");
        const cancel = button("btn btn--quiet", "Abbrechen");
        const trigger = document.activeElement as HTMLElement | null;
        const title = el("h2", "", `${data.submission.userName} ${next === "accepted" ? "annehmen" : "ablehnen"}?`);

        dialog.setAttribute("aria-labelledby", "apd-dlg-title");
        title.id = "apd-dlg-title";
        dialog.append(
            title,
            el("p", "", `${data.form?.name ?? "Bewerbung"} #${data.submission.id}. ${next === "accepted" ? "Je nach Formular bekommt die Person die Rolle und eine Nachricht." : "Je nach Formular bekommt die Person eine Nachricht mit der Begründung."}`),
            ...(text ? [el("blockquote", "apd__quote", text)] : []),
            el("div", "apd__acts", yes, cancel)
        );
        document.body.append(dialog);
        dialogs.add(dialog);
        cancel.addEventListener("click", () => dialog.close());
        dialog.addEventListener("close", () => {
            dialogs.delete(dialog);
            dialog.remove();
            trigger?.focus?.({ preventScroll: true });
        });
        yes.addEventListener("click", () => {
            dialog.close();
            void send(next, text);
        });
        dialog.showModal();
        yes.focus();
    }

    async function send(next: "accepted" | "declined", text: string): Promise<void> {
        sending = true;
        decidedHere = true;
        decisionError = "";
        paintDecision();

        const reply = await applyPost<{ ok: boolean }>(applyUrl(guildId), { action: "decide", id, status: next, note: text });

        sending = false;

        if (destroyed) return;

        if (!reply.ok) {
            decidedHere = false;

            // Hat jemand anders schon entschieden, zeigt die Seite den Stand und sperrt die Knöpfe.
            if (/schon entschieden/i.test(reply.error)) {
                conflict = true;
                await load(false);

                return;
            }

            decisionError = reply.error || "Die Entscheidung ging nicht durch.";
            paintDecision();
            decision.querySelector<HTMLElement>("textarea")?.focus();

            return;
        }

        noteDirty = false;
        noteDraft = "";
        toast("info", next === "accepted" ? "Angenommen" : "Abgelehnt", "Die Person bekommt Bescheid, wenn das Formular es vorsieht.");
        status.textContent = `Bewerbung ${next === "accepted" ? "angenommen" : "abgelehnt"}.`;
        await load(false);
        void loadRemoveHint();
    }

    async function removeSubmission(): Promise<void> {
        const reply = await applyPost<{ left: string[] }>(applyUrl(guildId), { action: "remove", id });

        if (!reply.ok || !reply.data) {
            decisionError = reply.error;
            toast("warn", "Entfernen ging nicht", reply.error);

            return;
        }

        toast("info", reply.data.left.length ? "Entfernt, aber …" : "Entfernt", reply.data.left.length ? reply.data.left.join(" ") : "Die Person kann sich jetzt neu bewerben.");
        noteDirty = false;
        ctx.back();
    }

    /** Der Hinweis zum Entfernen kennt die Rolle des Formulars - die steht nur in der Liste, darum ein eigener Abruf. */
    async function loadRemoveHint(): Promise<void> {
        if (!data || data.decision.status === "open") return;

        type ListExtras = IApplyListResponse & { guild?: { roles?: { id: string; name: string }[] } };

        const reply = await applyGet<ListExtras>(applyUrl(guildId, `?status=all&q=${encodeURIComponent(`#${id}`)}&limit=5`), abort.signal);

        if (destroyed || !reply.ok || !reply.data) return;

        const row = reply.data.submissions.find((entry) => entry.id === id);
        const form = reply.data.forms.find((entry) => entry.id === row?.formId);
        const roleName = form?.settings.acceptRole ? reply.data.guild?.roles?.find((entry) => entry.id === form.settings.acceptRole)?.name : null;

        if (data.decision.status === "accepted") {
            removeHint = roleName
                ? row?.keepsRole
                    ? `Entfernen löscht die Bewerbung. Die Rolle @${roleName} bleibt, weil eine andere angenommene Bewerbung sie vergibt. Danach kann sich die Person neu bewerben.`
                    : `Entfernen zieht die Rolle @${roleName} ab und löscht die Bewerbung. Danach kann sich die Person neu bewerben.`
                : "Entfernen löscht die Bewerbung. Danach kann sich die Person neu bewerben.";
        } else removeHint = "Entfernen löscht die Bewerbung. Die Pause nach der Absage fällt damit weg.";

        paintDecision();
    }

    /* ------------------------------------------------------------
       Verlauf
       ------------------------------------------------------------ */
    function paintHistory(): void {
        if (!data) return;

        const tone = (kind: string): string => (kind === "submitted" ? "warn" : kind === "note" ? "blue" : kind === "transcript" ? "purple-soft" : kind === "decided" ? (data!.decision.status === "accepted" ? "live" : "loss") : "text-3");
        const items = [...data.history].sort((a, b) => b.at - a.at).map((entry) => {
            const line = el("li", "", entry.text, el("small", "", `${stamp(entry.at)} · ${entry.by}`));

            line.style.setProperty("--c", `var(--${tone(entry.kind)})`);
            line.title = ago(entry.at);

            return line;
        });

        history.replaceChildren(heading("Verlauf", "", "#i-clock"), el("ol", "apd__tl", ...items));
    }

    /* ------------------------------------------------------------
       Transcript: erst laden, wenn es in Sicht kommt
       ------------------------------------------------------------ */
    function watchTranscript(): void {
        if (!data || data.transcript.state !== "stored") return;

        if (!("IntersectionObserver" in window)) return void loadTranscript();

        const observer = new IntersectionObserver((entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;

            observer.disconnect();
            void loadTranscript();
        }, { rootMargin: "300px" });

        observer.observe(transcriptBox);
        abort.signal.addEventListener("abort", () => observer.disconnect());
    }

    async function loadTranscript(): Promise<void> {
        if (!data?.transcript.jsonUrl || transcriptStarted) return;

        transcriptStarted = true;
        paintTranscript();

        const reply = await applyGet<ITx>(data.transcript.jsonUrl, abort.signal);

        if (destroyed || reply.aborted) return;

        if (!reply.ok || !reply.data) transcriptFailure = reply.error || "Das Transcript konnte nicht geladen werden.";
        else transcript = reply.data;

        paintTranscript();
    }

    function messageOf(entry: ITx["messages"][number], base: string, info: ITx): HTMLElement {
        const time = el("small", "", stamp(entry.at));
        const who = el("div", "apd__mh", el("b", "", entry.author.name), ...(entry.author.bot ? [pill("Bot", "staff")] : entry.author.team ? [pill("Staff", "staff")] : []), time);
        const text = el("p", "apd__mt");
        const body = el("div", "", who, text);
        const content = mentionText(entry.content, info.mentions);

        text.dataset.raw = content;
        text.append(...marked(content, tx.q));

        if (!content) text.hidden = true;

        for (const file of entry.files) {
            const key = attachmentKey(file.url);
            const stored = key ? info.media[key] : undefined;
            const src = stored ? `${base}/${encodeURIComponent(stored)}` : null;
            const image = (file.type ?? "").startsWith("image/") || /\.(png|jpe?g|gif|webp|avif)$/i.test(file.name);

            if (!src) {
                body.append(el("p", "apd__gone", icon("#i-paperclip"), `Anhang nicht mehr verfügbar: ${file.name}`));
            } else if (image) {
                const picture = el("img", "apd__img");
                const open = button("apd__thumb", picture);

                picture.src = src;
                picture.alt = file.description || file.name;
                picture.loading = "lazy";
                picture.decoding = "async";

                if (file.width && file.height) {
                    picture.width = file.width;
                    picture.height = file.height;
                }

                open.setAttribute("aria-label", `${file.name} groß ansehen`);
                open.addEventListener("click", () => zoom(src, file.description || file.name));
                body.append(open);
            } else {
                const download = el("a", "btn btn--quiet snitem__edit", icon("#i-download"), "Herunterladen");

                download.href = src;
                download.download = file.name;
                body.append(el("div", "apd__file", icon("#i-paperclip"), el("b", "", file.name), el("small", "", bytes(file.size)), download));
            }
        }

        const box = el("div", "apd__msg", avatar(entry.author.name, entry.author.avatar?.startsWith("https://") ? entry.author.avatar : null, "apav apav--sm"), body);

        box.dataset.id = entry.id;
        box.dataset.files = String(entry.files.length + entry.stickers.length);
        box.dataset.staff = String(Boolean(entry.author.team || entry.author.bot));

        return box;
    }

    function zoom(src: string, name: string): void {
        const dialog = el("dialog", "apd__dlg apd__dlg--img");
        const picture = el("img", "");
        const close = button("btn btn--quiet", icon("#i-x"), "Schließen");
        const trigger = document.activeElement as HTMLElement | null;

        picture.src = src;
        picture.alt = name;
        dialog.setAttribute("aria-label", name);
        dialog.append(picture, el("div", "apd__acts", close));
        document.body.append(dialog);
        dialogs.add(dialog);
        close.addEventListener("click", () => dialog.close());
        dialog.addEventListener("click", (event) => event.target === dialog && dialog.close());
        dialog.addEventListener("close", () => {
            dialogs.delete(dialog);
            dialog.remove();
            trigger?.focus?.({ preventScroll: true });
        });
        dialog.showModal();
        close.focus();
    }

    function paintTranscript(): void {
        if (!data) return;

        const info = data.transcript;
        const children: HTMLElement[] = [heading("Kanal-Transcript", info.channelName ? `#${info.channelName} · ${info.messages} Nachrichten · ${info.files} Anhänge` : "", "#i-scroll")];

        transcriptBox.setAttribute("aria-busy", String(info.state === "stored" && !transcript && !transcriptFailure));

        if (info.state !== "stored") {
            const link = info.channelId ? el("a", "btn btn--quiet snitem__edit", icon("#i-external"), "Kanal in Discord") : null;

            if (link) {
                link.href = `https://discord.com/channels/${encodeURIComponent(guildId)}/${encodeURIComponent(info.channelId!)}`;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
            }

            children.push(el("div", "tkempty--big apx__state", icon("#i-scroll"), el("b", "", "Noch kein Transcript."), el("span", "", info.state === "live" ? "Der Kanal ist noch offen. Das Transcript entsteht, wenn er geschlossen wird." : "Für diese Bewerbung wurde kein Transcript gespeichert."), ...(link ? [link] : [])));
            transcriptBox.replaceChildren(...children);

            return;
        }

        const full = info.pageUrl ? el("a", "btn btn--quiet snitem__edit", icon("#i-external"), "Vollbild öffnen") : null;
        const download = info.downloadUrl ? el("a", "btn btn--quiet snitem__edit", icon("#i-download"), "Herunterladen") : null;

        if (full) full.href = info.pageUrl!;
        if (download) download.href = info.downloadUrl!;

        if (transcriptFailure) {
            const retry = button("btn btn--quiet snitem__edit", icon("#i-refresh"), "Erneut versuchen");

            retry.addEventListener("click", () => {
                transcriptStarted = false;
                transcriptFailure = "";
                void loadTranscript();
            });
            children.push(banner("warn", "#i-warn", "Das Transcript konnte nicht geladen werden.", transcriptFailure, retry), ...(full ? [el("div", "apd__acts", full)] : []));
            transcriptBox.replaceChildren(...children);

            return;
        }

        if (!transcript) {
            children.push(...Array.from({ length: 4 }, () => skeleton(2, "apd__sk")));
            transcriptBox.replaceChildren(...children);

            return;
        }

        const search = el("input", "text apd__tq");
        const count = el("span", "apd__tc");
        const filesOnly = button("btn btn--quiet snitem__edit", "Nur Anhänge");
        const staffOnly = button("btn btn--quiet snitem__edit", "Nur Staff");
        const list = el("div", "apd__tlist");
        const bar = el("div", "apd__tbar", search, filesOnly, staffOnly, count, ...(full ? [full] : []), ...(download ? [download] : []));
        const base = info.pageUrl ?? "";
        const messages = transcript.messages.map((entry) => messageOf(entry, base, transcript!));
        let marks: HTMLElement[] = [];

        search.type = "search";
        search.placeholder = "Im Verlauf suchen";
        search.maxLength = 100;
        search.value = tx.q;
        search.setAttribute("aria-label", "Im Verlauf suchen");
        list.tabIndex = 0;
        list.setAttribute("role", "region");
        list.setAttribute("aria-label", "Transcript, scrollbar");
        list.append(...messages);

        const apply = (): void => {
            const needle = tx.q.trim();
            let total = 0;
            let shown = 0;

            transcript!.messages.forEach((entry, index) => {
                const box = messages[index];
                const text = box.querySelector<HTMLElement>(".apd__mt")!;
                const content = text.dataset.raw ?? "";
                const hits = needle ? countMarks(content, needle) + entry.files.filter((file) => file.name.toLowerCase().includes(needle.toLowerCase())).length : 0;
                const visible = (!tx.files || box.dataset.files !== "0") && (!tx.staff || box.dataset.staff === "true") && (!needle || hits > 0);

                box.hidden = !visible;
                text.replaceChildren(...marked(content, needle));

                if (visible) shown++;
                if (visible) total += countMarks(content, needle);
            });

            marks = [...list.querySelectorAll<HTMLElement>(".apd__msg:not([hidden]) mark")];
            tx.at = Math.min(tx.at, Math.max(0, marks.length - 1));
            marks.forEach((mark, index) => mark.classList.toggle("is-cur", index === tx.at));
            filesOnly.setAttribute("aria-pressed", String(tx.files));
            staffOnly.setAttribute("aria-pressed", String(tx.staff));
            count.textContent = needle ? (total ? `${tx.at + 1} von ${total}` : "Keine Treffer") : `${shown} von ${messages.length}`;
            count.setAttribute("aria-live", "polite");

            if (!shown) list.replaceChildren(el("p", "tkempty", "Nichts im Transcript passt zu den Filtern."), ...messages);
            else if (list.firstElementChild?.tagName === "P") list.firstElementChild.remove();
        };
        const step = (by: number): void => {
            if (!marks.length) return;

            tx.at = (tx.at + by + marks.length) % marks.length;
            marks.forEach((mark, index) => mark.classList.toggle("is-cur", index === tx.at));
            marks[tx.at].scrollIntoView({ block: "nearest" });
            count.textContent = `${tx.at + 1} von ${marks.length}`;
        };

        search.addEventListener("input", () => {
            tx.q = search.value;
            tx.at = 0;
            apply();
        });
        search.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                step(event.shiftKey ? -1 : 1);
            } else if (event.key === "Escape" && search.value) {
                event.stopPropagation();
                search.value = "";
                tx.q = "";
                apply();
            }
        });
        filesOnly.addEventListener("click", () => {
            tx.files = !tx.files;
            apply();
        });
        staffOnly.addEventListener("click", () => {
            tx.staff = !tx.staff;
            apply();
        });
        children.push(
            ...(transcript.truncated ? [el("p", "hintline is-warn", "Das Transcript ist gekürzt: die ältesten Nachrichten fehlen.")] : []),
            el("div", "apd__tx", bar, list)
        );
        transcriptBox.replaceChildren(...children);
        apply();
    }

    /* ------------------------------------------------------------
       Nutzerprofil
       ------------------------------------------------------------ */
    function section(symbol: string, title: string, openNow: boolean, summary: Node[], ...body: Node[]): HTMLElement {
        const box = el("details", "apd__sec");
        const head = el("summary", "", icon(symbol), title, el("span", "apd__cnt", ...summary));

        box.open = openNow;
        box.append(head, el("div", "apd__sb", ...body));

        return box;
    }

    function kv(label: string, ...value: (Node | string)[]): HTMLElement {
        return el("div", "apd__kv", el("dt", "", label), el("dd", "", ...value));
    }

    function copyButton(text: string, label: string): HTMLButtonElement {
        const copy = button("copy", icon("#i-copy"));

        copy.setAttribute("aria-label", label);
        copy.addEventListener("click", async () => {
            await navigator.clipboard?.writeText(text).catch(() => undefined);
            copy.classList.add("is-done");
            window.setTimeout(() => copy.classList.remove("is-done"), 1400);
        });

        return copy;
    }

    function internal(href: string, onClick: () => void, ...children: (Node | string)[]): HTMLAnchorElement {
        const anchor = el("a", "apd__mini", ...children);

        anchor.href = href;
        anchor.addEventListener("click", (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;

            event.preventDefault();
            onClick();
        });

        return anchor;
    }

    function paintProfile(): void {
        if (!data) return;

        const { profile: info, submission } = data;
        const discord = info.discord;
        const now = Date.now();
        const fresh = data.warnings.some((warning) => warning.kind === "new_account");
        const name = discord.displayName ?? discord.username ?? submission.userName;
        const roles = discord.roles.slice(0, 6).map((role) => pill(role.name));
        const summaryLine = [bestStored(info.ranks)?.tierName ?? "Rang ?", info.teams.length ? info.teams[0].name : "kein Team", `Konto ${discord.accountCreatedAt ? ageText(discord.accountCreatedAt, now) : "?"}`, info.modCases.open ? `${info.modCases.open} offener Fall` : null].filter(Boolean).join(" · ");
        const summary = el("summary", "apd__profsum", icon("#i-user"), el("span", "", el("b", "", "Profil"), el("small", "", summaryLine)), icon("#i-chevron"));
        const stored = bestStored(info.ranks);

        if (discord.roles.length > 6) roles.push(pill(`+${discord.roles.length - 6}`, "mute", undefined, discord.roles.slice(6).map((role) => role.name).join(", ")));

        const sections: HTMLElement[] = [
            section(
                "#i-user",
                "Discord",
                true,
                [],
                el("div", "apd__who", avatar(name, discord.avatarUrl, "apav apav--lg"), el("div", "", el("b", "", name), ...(discord.username ? [el("small", "", `@${discord.username}`)] : []), el("div", "apd__id", el("span", "mono", discord.id), copyButton(discord.id, "ID kopieren")))),
                el(
                    "dl",
                    "apd__kvs",
                    kv("Konto", el("span", fresh ? "apd__warn" : "", discord.accountCreatedAt ? `${dayOf(discord.accountCreatedAt)} · ${ageText(discord.accountCreatedAt, now)}` : "unbekannt")),
                    ...(discord.userCode ? [kv("U-Code", el("span", "mono", discord.userCode))] : []),
                    kv("Server seit", discord.inGuild ? (discord.joinedAt ? dayOf(discord.joinedAt) : "unbekannt") : "nicht auf dem Server"),
                    ...(roles.length ? [kv("Rollen", el("span", "apd__chips", ...roles))] : [])
                )
            ),
            section(
                "#i-gamepad",
                "Rang (gespeichert)",
                true,
                stored ? [pill(stored.tierName, "rank")] : [],
                ...(info.ranks.length ? info.ranks.map((entry) => el("div", "apd__mini", el("span", "", entry.playlist), el("b", "", entry.tierName), el("small", "", `${numbers.format(entry.mmr)} MMR`))) : [el("p", "hintline", "Nicht verknüpft: es ist kein Rang gespeichert.")]),
                ...info.accounts.map((entry) => el("div", "apd__mini", el("span", "", entry.platform), el("b", "", entry.name ?? "–"), el("small", "", entry.verified ? "bestätigt" : "nicht bestätigt")))
            ),
            section(
                "#i-gavel",
                "Moderation",
                true,
                [...(info.modCases.open ? [pill(`${info.modCases.open} offen`, "bad")] : []), pill(`${info.modCases.total} gesamt`)],
                ...(info.modCases.restricted
                    ? [el("p", "hintline", `Keine Berechtigung: ${plural(info.modCases.total, "Fall", "Fälle")}${info.modCases.open ? `, davon ${info.modCases.open} offen` : ""}.`)]
                    : info.modCases.latest.length
                      ? info.modCases.latest.slice(0, 3).map((entry) => el("div", "apd__mini", entry.active ? pill("Offen", "bad") : pill("Erledigt", "mute"), el("span", "", `Fall #${entry.number} · ${entry.action}`), el("small", "", dayOf(entry.createdAt))))
                      : [el("p", "apd__ok", "Keine Fälle.")]),
                (() => {
                    if (info.modCases.restricted) return el("span", "");

                    const link = el("a", "aplink-out", "Zur Moderation", icon("#i-external"));

                    link.href = `${BASE}/guild/${encodeURIComponent(guildId)}/moderation`;

                    return el("div", "", link);
                })()
            ),
            section(
                "#i-stats",
                "Level",
                false,
                [el("span", "apd__cl", info.level ? `Level ${info.level.level} · ${numbers.format(info.level.xp)} XP` : "kein Eintrag")],
                kv("Aktivität", `${numbers.format(info.activity.messages30d)} Nachrichten in 30 Tagen`),
                ...(info.level?.rank ? [kv("Platz", `#${info.level.rank}`)] : [])
            ),
            section(
                "#i-users",
                "Teams und Tryouts",
                false,
                [pill(`${info.teams.length} ${info.teams.length === 1 ? "Team" : "Teams"}`), pill(`${info.tryouts.length} ${info.tryouts.length === 1 ? "Tryout" : "Tryouts"}`)],
                ...info.teams.map((team) => el("div", "apd__mini", pill(team.name, "staff"), el("small", "", team.role))),
                ...info.tryouts.map((entry) => el("div", "apd__mini", el("span", "", `Tryout ${entry.teamName}`), el("small", "", entry.result ?? "läuft"))),
                ...(info.teams.length || info.tryouts.length ? [] : [el("p", "hintline", "Weder Team noch Tryout.")])
            ),
            section(
                "#i-clipboard",
                "Frühere Bewerbungen",
                false,
                info.earlier.declined ? [pill(`${info.earlier.declined}× abgelehnt`, "mute")] : [pill(String(info.earlier.total))],
                ...(info.earlier.list.length
                    ? info.earlier.list.map((entry) => internal(`${window.location.pathname}?bewerbung=${entry.id}`, () => leave(() => ctx.open(entry.id, false)), el("span", "", `#${entry.id} ${entry.formName}`), el("small", "", statusPill(entry.status), ` ${dayOf(entry.createdAt)}`)))
                    : [el("p", "hintline", "Keine früheren Bewerbungen.")])
            ),
            section(
                "#i-ticket",
                "Tickets",
                false,
                [pill(String(info.tickets.total))],
                ...(info.tickets.restricted
                    ? [el("p", "hintline", `Keine Berechtigung: ${plural(info.tickets.total, "Ticket", "Tickets")}.`)]
                    : info.tickets.list.length
                    ? info.tickets.list.slice(0, 3).map((entry) => {
                          const line = [el("span", "", entry.label), el("small", "", `${entry.status} · ${dayOf(entry.createdAt)}`)];

                          if (!entry.transcriptUrl) return el("div", "apd__mini", ...line);

                          const anchor = el("a", "apd__mini", ...line);

                          anchor.href = entry.transcriptUrl;

                          return anchor;
                      })
                    : [el("p", "hintline", "Keine Tickets.")])
            ),
        ];

        profile.replaceChildren(summary, el("div", "apd__profbody", ...sections));
    }

    /* ------------------------------------------------------------
       Tastatur und Aufräumen
       ------------------------------------------------------------ */
    const onKey = (event: KeyboardEvent): void => {
        if (destroyed || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || !root.isConnected || root.offsetParent === null || typing()) return;

        const key = event.key.toLowerCase();

        if (key === "j" && data?.neighbors.next != null) leave(() => ctx.open(data!.neighbors.next!));
        else if (key === "k" && data?.neighbors.prev != null) leave(() => ctx.open(data!.neighbors.prev!));
        else if (key === "a") ask("accepted");
        else if (key === "r") ask("declined");
        else if (key === "escape") leave(() => ctx.back());
        else return;

        event.preventDefault();
    };
    const onUnload = (event: BeforeUnloadEvent): void => {
        if (!noteDirty) return;

        event.preventDefault();
        event.returnValue = "";
    };

    document.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onUnload);
    void load(true).then(() => loadRemoveHint());

    return {
        sync: (next) => {
            view = next;
        },
        destroy: () => {
            destroyed = true;
            unlisten();
            abort.abort();
            window.clearTimeout(rankTimer);
            document.removeEventListener("keydown", onKey);
            window.removeEventListener("beforeunload", onUnload);
            open.removeEventListener("change", syncProfile);

            for (const dialog of dialogs) dialog.remove();

            root.remove();
        },
    };
}

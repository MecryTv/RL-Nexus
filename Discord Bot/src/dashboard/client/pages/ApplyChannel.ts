/**
 * J-0069: Der Block „Kanal“ der Bewerbungsseite - der Verlauf des Bewerbungskanals wie in Live Tickets, mit Schreibfeld.
 *
 * Der Server rendert jede Nachricht (RenderLive: Embeds, Components V2, Antworten, Erwähnungen, Anhänge). Hier
 * steht dieses HTML in einem Shadow DOM, vorher bereinigt (core/SafeHtml.ts). Offene Bewerbungen mit eigenem Kanal
 * hören auf die Leitung der Bewerbungen (core/Pulse.ts: "message", "edit", "delete" mit der Nummer der Nachricht),
 * den Inhalt holt der Block über .../channel?only=<id> hinter denselben Rechten. Entschiedene lesen das gespeicherte
 * Transcript, ein Sammelkanal hat nur einen Hinweis. Nutzertext steht nie als HTML da, nur über textContent.
 */
import { icon } from "../core/Dom.js";
import { applyGet, applyPost, applyUrl } from "../core/ApplyApi.js";
import { skeleton, STATUS_TEXT, type ApplyState } from "../core/ApplyUi.js";
import { stamp } from "../core/ApplyView.js";
import { applyLinkUp } from "../core/Pulse.js";
import { parse } from "../core/SafeHtml.js";
import { button, el } from "../core/Ui.js";
import type { IApplyChatHistory, IApplyChatMessage, IApplyDetailResponse } from "../../../interfaces/services/apply/IApplyApi";

export interface IChannelContext {
    guildId: string;
    id: number;
    /** Der Abschnitt der Seite (transcriptBox); der Block füllt ihn. */
    box: HTMLElement;
    signal: AbortSignal;
    /** Ein Fehler beim Zeichnen oder Zustandswechsel soll Screenreader erreichen (die Statuszeile der Seite). */
    say: (text: string) => void;
}

export interface IChannel {
    /** Die Seite hat neue Daten (Status, Kanal): Kopf, Leiste und Schreibzone nachziehen, den Verlauf lassen. */
    update: (data: IApplyDetailResponse) => void;
    /** Der Block ist in Sicht: den Verlauf laden. */
    start: () => void;
    /** Eine Meldung der Leitung der Bewerbungen. */
    pulse: (event: Record<string, unknown>) => void;
    /** Steht im Schreibfeld ein Text, der noch nicht gesendet ist? */
    dirty: () => boolean;
    destroy: () => void;
}

// Wie Discord: dieselbe Person innerhalb von sieben Minuten ohne neuen Kopf.
const GROUP_MS = 7 * 60_000;
const NEAR_BOTTOM = 80;
const NOTE_KEY = "rlnexus.apply.chatnote";

// Was der Verlauf über das Aussehen des Transcripts hinaus braucht (im Shadow DOM, deshalb mit rohen Farben wie LIVE_CSS).
const EXTRA_CSS =
    ".more{display:block;margin:10px auto 2px;padding:7px 14px;border:0;border-radius:6px;background:#2b2d31;color:#dbdee1;font:inherit;font-size:13px;cursor:pointer}" +
    ".more:hover{background:#35373c}.more[hidden]{display:none}.more:focus-visible{outline:2px solid #00afff;outline-offset:2px}" +
    ".msg[hidden],.note[hidden]{display:none!important}" +
    ".note{margin:14px 16px;padding:12px 14px;border-radius:6px;background:#2b2d31;color:#b5bac1;font-size:14px}.note .more{display:inline-block;margin:8px 0 0}" +
    ".gone{margin:4px 16px;padding:4px 0;color:#949ba4;font-size:13px;font-style:italic}" +
    "mark.apdmark{background:#5865f255;color:inherit;font-weight:700;border-radius:2px}mark.apdmark.is-cur{outline:2px solid #00afff;outline-offset:1px}" +
    "@keyframes apdin{from{opacity:0}to{opacity:1}}.msg.is-new{animation:apdin .14s ease-out}" +
    "@media (prefers-reduced-motion:reduce){.msg.is-new{animation:none}}";

function remembered(): boolean {
    try {
        return window.sessionStorage.getItem(NOTE_KEY) === "1";
    } catch {
        return false;
    }
}

function remember(): void {
    try {
        window.sessionStorage.setItem(NOTE_KEY, "1");
    } catch {
        // Ohne Speicher steht der Hinweis nur für diese Seite weg.
    }
}

/** Alle Treffer in einem Teilbaum mit <mark> belegen - nur über Textknoten, nie über innerHTML. */
function markAll(root: Node, needle: string): HTMLElement[] {
    const lower = needle.toLowerCase();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    const found: HTMLElement[] = [];

    while (walker.nextNode()) nodes.push(walker.currentNode as Text);

    for (const node of nodes) {
        const low = node.data.toLowerCase();
        let at = low.indexOf(lower);

        if (at < 0) continue;

        const fragment = document.createDocumentFragment();
        let last = 0;

        while (at >= 0) {
            const mark = document.createElement("mark");

            mark.className = "apdmark";
            mark.textContent = node.data.slice(at, at + needle.length);
            fragment.append(node.data.slice(last, at), mark);
            found.push(mark);
            last = at + needle.length;
            at = low.indexOf(lower, last);
        }

        fragment.append(node.data.slice(last));
        node.replaceWith(fragment);
    }

    return found;
}

function clearMarks(root: ParentNode): void {
    for (const mark of root.querySelectorAll("mark.apdmark")) mark.replaceWith(document.createTextNode(mark.textContent ?? ""));

    (root as unknown as Node).normalize();
}

export function mountChannel(ctx: IChannelContext): IChannel {
    const { guildId, id, box } = ctx;
    const base = (rest: string): string => applyUrl(guildId, `/${id}${rest}`);

    let data: IApplyDetailResponse | null = null;
    let kind: string | null = null;
    let started = false;
    let loading = false;
    let loaded = false;
    let failure = "";
    let more = false;
    let truncated = false;
    let oldest: string | null = null;
    let lastAuthor: string | null = null;
    let lastAt = 0;
    let pinned = true;
    let fresh = 0;
    let hiddenNew = 0;
    let at = 0;
    let marks: HTMLElement[] = [];
    let posting = false;
    let sendError = "";
    let destroyed = false;
    const filter = { q: "", files: false, staff: false };
    const metas = new Map<string, IApplyChatMessage>();

    /* ------------------------------------------------------------
       Bausteine (einmal gebaut, beim Zeichnen nur nachgeführt)
       ------------------------------------------------------------ */
    const head = el("h2", "apd__h");
    const search = el("input", "text apd__tq");
    const filesOnly = button("btn btn--quiet snitem__edit", "Nur Anhänge");
    const staffOnly = button("btn btn--quiet snitem__edit", "Nur Staff");
    const count = el("span", "apd__tc");
    const dim = el("span", "apd__tc is-dim");
    const fullLink = el("a", "btn btn--quiet snitem__edit", icon("#i-external"), el("span", "", "Vollbild öffnen"));
    const downloadLink = el("a", "btn btn--quiet snitem__edit", icon("#i-download"), el("span", "", "Herunterladen"));
    const bar = el("div", "apd__tbar", search, filesOnly, staffOnly, count, dim, fullLink, downloadLink);
    const logHost = el("div", "apd__log");
    const shadow = logHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    const moreButton = el("button", "more", "Ältere Nachrichten laden");
    const log = el("div", "log");
    const filterEmpty = el("div", "note");
    const resetFilter = el("button", "more", "Filter zurücksetzen");
    const emptyNote = el("div", "note", "Noch keine Nachrichten im Kanal.");
    const freshButton = el("button", "ltfresh", icon("#i-down"), el("span", "", "Neue Nachrichten"));
    const wrap = el("div", "apd__logwrap", logHost, freshButton);
    const state = el("div", "apd__state");
    const status = el("p", "sr");

    // Die Schreibzone
    const intro = el("p", "ltact__note");
    const input = el("textarea", "text ltcompose__input");
    const counter = el("span", "ltcompose__count");
    const sendButton = el("button", "btn btn--primary ltcompose__send", icon("#i-arrow"), el("span", "", "Senden"));
    const hint = el("span", "", "Enter sendet, Shift+Enter macht eine neue Zeile. In Discord steht dein Name mit „via Dashboard“.");
    const problem = el("p", "apd__err");
    const draftNote = el("div", "apd__draft");
    const compose = el("div", "ltcompose", intro, el("div", "ltcompose__row", input, sendButton), el("p", "ltcompose__hint", hint, counter), problem);
    const readonly = el("div", "apd__ro");

    moreButton.type = "button";
    moreButton.hidden = true;
    resetFilter.type = "button";
    filterEmpty.hidden = true;
    emptyNote.hidden = true;
    filterEmpty.append(el("span", "", "Nichts im Verlauf passt zu den Filtern."), document.createElement("br"), resetFilter);
    shadow.append(style, moreButton, log, filterEmpty, emptyNote);
    logHost.setAttribute("role", "log");
    logHost.setAttribute("aria-live", "polite");
    logHost.setAttribute("aria-label", "Verlauf des Kanals");
    logHost.tabIndex = 0;
    freshButton.type = "button";
    freshButton.hidden = true;
    search.type = "search";
    search.placeholder = "Im Verlauf suchen";
    search.maxLength = 100;
    search.setAttribute("aria-label", "Im Verlauf suchen");
    staffOnly.title = "Nachrichten des Teams, ohne Bot";
    fullLink.title = "Vollbild öffnen";
    fullLink.setAttribute("aria-label", "Vollbild öffnen");
    downloadLink.title = "Herunterladen";
    downloadLink.setAttribute("aria-label", "Herunterladen");
    filesOnly.setAttribute("aria-pressed", "false");
    staffOnly.setAttribute("aria-pressed", "false");
    count.setAttribute("aria-live", "polite");
    dim.hidden = true;
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    input.rows = 1;
    input.setAttribute("aria-label", "Antwort an die Person");
    problem.setAttribute("role", "alert");
    problem.hidden = true;
    sendButton.type = "button";
    counter.hidden = true;
    draftNote.hidden = true;

    // Bis die Seite ihre Daten hat, steht ein Skelett da.
    state.append(skeleton(3, "apd__sk"));
    bar.hidden = true;
    wrap.hidden = true;
    compose.hidden = true;
    readonly.hidden = true;
    box.replaceChildren(head, bar, wrap, state, compose, draftNote, readonly, status);

    /* ------------------------------------------------------------
       Zeichnen: Kopf, Leiste, Schreibzone
       ------------------------------------------------------------ */
    function connected(): boolean {
        return applyLinkUp(guildId);
    }

    function writable(): boolean {
        return Boolean(data?.channel.writable && data.channel.kind === "live" && data.decision.status === "open");
    }

    /** Der Chip rechts im Kopf: Zustand immer mit Text und Symbol. */
    function chip(): HTMLElement {
        const info = data!.channel;
        const decided = data!.decision.status !== "open";
        const make = (text: string, tone: string, symbol?: string): HTMLElement => el("span", `ltlive apd__live${tone ? ` ${tone}` : ""}`, ...(symbol ? [icon(symbol)] : []), text);

        if (info.kind === "shared") return make("Sammelkanal", "is-info", "#i-message");
        if (info.kind === "none") return make("Kein Verlauf", "is-ro");
        if (failure) return make("Nicht geladen", "is-off");
        if (writable()) {
            if (!loaded) return make("Verbinde …", "is-load");

            return connected() ? make("Live", "") : make("Verbindung weg, verbinde neu …", "is-off");
        }

        return make(decided ? "Entschieden" : "Kanal geschlossen", "is-ro", "#i-archive");
    }

    function paintHead(): void {
        const info = data!.channel;
        const small =
            info.kind === "shared"
                ? `${info.channelName ? `#${info.channelName} · ` : ""}Sammelkanal`
                : info.channelName || data!.transcript.channelName
                  ? `#${info.channelName ?? data!.transcript.channelName} · ${metas.size || data!.transcript.messages} Nachrichten${data!.transcript.state === "stored" ? ` · ${data!.transcript.files} Anhänge` : ""}`
                  : "";

        head.replaceChildren(icon("#i-scroll"), el("span", "", "Kanal"), ...(small ? [el("small", "", small)] : []), chip());
    }

    function paintLinks(): void {
        const info = data!.transcript;

        // Ohne gespeichertes Transcript gibt es kein Ziel: lieber keinen Knopf als einen toten Link.
        fullLink.hidden = !info.pageUrl;
        downloadLink.hidden = !info.downloadUrl;

        if (info.pageUrl) fullLink.href = info.pageUrl;
        if (info.downloadUrl) {
            downloadLink.href = info.downloadUrl;
            downloadLink.setAttribute("download", "");
        }
    }

    function paintZone(): void {
        const info = data!.channel;
        const result = data!.decision;
        const decided = result.status !== "open";
        const shown = info.kind === "live" || info.kind === "stored";

        bar.hidden = !shown;
        wrap.hidden = !shown;
        state.hidden = false;
        state.replaceChildren();

        if (loading) state.append(skeleton(2, "apd__sk"), skeleton(2, "apd__sk"));
        else if (truncated && loaded) state.append(el("p", "hintline is-warn", "Das Transcript ist gekürzt: die ältesten Nachrichten fehlen."));

        compose.hidden = true;
        readonly.hidden = true;
        draftNote.hidden = true;

        if (info.kind === "shared") {
            const open = info.channelId ? el("a", "btn btn--quiet", icon("#i-external"), "Kanal in Discord") : null;

            if (open) {
                (open as HTMLAnchorElement).href = `https://discord.com/channels/${encodeURIComponent(guildId)}/${encodeURIComponent(info.channelId!)}`;
                (open as HTMLAnchorElement).target = "_blank";
                (open as HTMLAnchorElement).rel = "noopener noreferrer";
            }

            state.append(
                el(
                    "div",
                    "apd__trk apd__sam",
                    icon("#i-message"),
                    el("div", "", el("b", "", "Diese Bewerbung hat keinen eigenen Kanal"), el("small", "", `Die Antworten stehen im Sammelkanal ${info.channelName ? `#${info.channelName}` : ""}. Einen Verlauf und ein Schreibfeld gibt es hier nicht.`)),
                    ...(open ? [open] : [])
                )
            );

            return;
        }

        if (info.kind === "none") {
            state.append(el("div", "tkempty--big apx__state", icon("#i-scroll"), el("b", "", "Kein Verlauf."), el("span", "", decided ? "Für diese Bewerbung wurde kein Transcript gespeichert." : "Der Kanal dieser Bewerbung ist nicht mehr da.")));
            readonly.hidden = false;
            readonly.replaceChildren(icon("#i-archive"), el("div", "", decided ? "Der Kanal ist geschlossen. Der Verlauf ist nur zum Lesen." : "Hier lässt sich nichts schreiben."));

            return;
        }

        if (failure) {
            const retry = button("btn btn--quiet snitem__edit", icon("#i-refresh"), "Erneut versuchen");
            const banner = el("div", "apd__banner is-warn", icon("#i-warn"), el("span", "", el("b", "", "Der Verlauf konnte nicht geladen werden."), " ", failure), retry);

            retry.addEventListener("click", () => {
                failure = "";
                started = false;
                paint();
                begin();
            });
            banner.setAttribute("role", "status");
            state.append(banner);
        }

        if (writable()) {
            compose.hidden = false;
            input.maxLength = info.maxLength;
            input.placeholder = `Antwort als ${info.me || "Team"} …`;
            intro.hidden = remembered();
            intro.replaceChildren(icon("#i-info"), " Diese Nachricht sieht auch die Person, die sich beworben hat. Internes gehört in „Notiz für das Team“.");
            intro.firstElementChild?.setAttribute("style", "display:inline;vertical-align:-3px;margin-right:6px");
            paintCompose();

            return;
        }

        // Nur lesen: das Schreibfeld wird zum Band, ein angefangener Text bleibt als Entwurf stehen (nichts geht still verloren).
        readonly.hidden = false;
        readonly.replaceChildren(
            icon("#i-archive"),
            el(
                "div",
                "",
                decided
                    ? `Der Kanal ist geschlossen. Die Bewerbung wurde am ${result.at ? stamp(result.at) : "?"} von ${result.byName ?? "unbekannt"} ${STATUS_TEXT[result.status as ApplyState].toLowerCase()}. Der Verlauf ist nur zum Lesen.`
                    : "Der Kanal ist geschlossen. Der Verlauf ist nur zum Lesen."
            )
        );

        if (input.value.trim()) {
            draftNote.hidden = false;
            draftNote.replaceChildren(el("b", "", "Entwurf wird nicht gesendet"), document.createElement("br"), document.createTextNode(input.value));
        }
    }

    function paintCompose(): void {
        const ready = loaded && !failure;
        const link = connected();
        const text = input.value.trim();
        const limit = data!.channel.maxLength;

        input.disabled = !ready;
        input.setAttribute("aria-busy", String(!ready));
        sendButton.disabled = !ready || !link || posting || !text;
        sendButton.setAttribute("aria-busy", String(posting));
        sendButton.lastElementChild!.textContent = posting ? "Sende …" : "Senden";
        hint.textContent = ready && !link ? "Warte auf Verbindung …" : "Enter sendet, Shift+Enter macht eine neue Zeile. In Discord steht dein Name mit „via Dashboard“.";
        hint.classList.toggle("is-warn", ready && !link);
        (hint as HTMLElement).style.color = ready && !link ? "var(--warn)" : "";
        counter.hidden = input.value.length < limit * 0.9;
        counter.textContent = `${input.value.length} / ${limit}`;
        problem.hidden = !sendError;

        if (sendError) {
            const again = button("btn btn--quiet snitem__edit", "Erneut senden");

            again.addEventListener("click", () => void send());
            problem.replaceChildren(sendError, " ", again);
        }
    }

    function paint(): void {
        if (!data) return;

        paintHead();
        paintLinks();
        paintZone();
        paintCount();
    }

    /* ------------------------------------------------------------
       Verlauf
       ------------------------------------------------------------ */
    function elementOf(messageId: string): HTMLElement | null {
        return shadow.getElementById(`m-${messageId}`) as HTMLElement | null;
    }

    function matches(message: IApplyChatMessage, node: HTMLElement, needle: string): boolean {
        if (filter.files && message.files === 0) return false;
        if (filter.staff && !message.staff) return false;
        if (needle && !(node.textContent ?? "").toLowerCase().includes(needle.toLowerCase())) return false;

        return true;
    }

    /** Filter und Suche auf alle Nachrichten legen, Treffer markieren, den Zähler nachführen. */
    function applyFilter(): void {
        const needle = filter.q.trim();

        clearMarks(log);

        let shown = 0;
        let total = 0;

        for (const [messageId, message] of metas) {
            const node = elementOf(messageId);

            if (!node) continue;

            total++;

            const visible = matches(message, node, needle);

            node.hidden = !visible;

            if (visible) shown++;
        }

        marks = [];

        if (needle) for (const node of log.querySelectorAll<HTMLElement>(".msg:not([hidden])")) marks.push(...markAll(node, needle));

        at = Math.min(at, Math.max(0, marks.length - 1));
        marks.forEach((mark, index) => mark.classList.toggle("is-cur", index === at));
        filesOnly.setAttribute("aria-pressed", String(filter.files));
        staffOnly.setAttribute("aria-pressed", String(filter.staff));
        filterEmpty.hidden = !(total > 0 && shown === 0);
        emptyNote.hidden = !(loaded && total === 0 && !failure && !more);
        paintCount(shown, total);
    }

    function paintCount(shown = [...metas.keys()].filter((key) => elementOf(key) && !elementOf(key)!.hidden).length, total = metas.size): void {
        const needle = filter.q.trim();

        count.textContent = needle ? (marks.length ? `${at + 1} von ${marks.length}` : "Keine Treffer") : total === shown ? `${total} Nachrichten` : `${shown} von ${total}`;
        dim.hidden = hiddenNew === 0;
        dim.textContent = `+${hiddenNew} ausgeblendet`;
    }

    function step(by: number): void {
        if (!marks.length) return;

        at = (at + by + marks.length) % marks.length;
        marks.forEach((mark, index) => mark.classList.toggle("is-cur", index === at));
        marks[at].scrollIntoView({ block: "nearest" });
        paintCount();
    }

    function scrollToBottom(): void {
        logHost.scrollTop = logHost.scrollHeight;
        fresh = 0;
        freshButton.hidden = true;
        pinned = true;
    }

    function keep(message: IApplyChatMessage): void {
        metas.set(message.id, message);
    }

    function insert(messages: IApplyChatMessage[], where: "start" | "end"): void {
        const fragment = document.createDocumentFragment();

        for (const message of messages) {
            if (elementOf(message.id)) continue;

            fragment.append(parse(message.html));
            keep(message);
        }

        if (where === "start") log.prepend(fragment);
        else log.append(fragment);

        if (messages.length === 0) return;

        if (where === "start" || oldest === null) oldest = messages[0].id;

        if (where === "end") {
            const last = messages[messages.length - 1];

            lastAuthor = last.author;
            lastAt = last.at;
        }
    }

    /** Eine neue Nachricht von der Leitung: unten anhängen, mit oder ohne Kopf. */
    function append(message: IApplyChatMessage): void {
        if (elementOf(message.id)) return;

        const grouped = !message.reply && lastAuthor === message.author && message.at - lastAt < GROUP_MS;
        const fragment = parse(grouped ? message.compact : message.html);

        log.append(fragment);
        keep(message);
        lastAuthor = message.author;
        lastAt = message.at;

        const node = elementOf(message.id);

        if (!node) return;

        node.classList.add("is-new");

        const visible = matches(message, node, filter.q.trim());

        node.hidden = !visible;

        if (!visible) {
            hiddenNew++;
            paintCount();

            return;
        }

        if (filter.q.trim()) applyFilter();

        if (pinned) scrollToBottom();
        else {
            fresh++;
            freshButton.hidden = false;
            freshButton.lastElementChild!.textContent = fresh === 1 ? "1 neue Nachricht" : `${fresh} neue Nachrichten`;
        }

        paintCount();
        paintHead();
    }

    async function fetchHistory(query: string): Promise<IApplyChatHistory | null> {
        const reply = await applyGet<IApplyChatHistory>(base(`/channel${query}`), ctx.signal);

        if (destroyed || reply.aborted) return null;

        if (!reply.ok || !reply.data) {
            failure = reply.error || "Der Verlauf konnte nicht geladen werden.";

            return null;
        }

        return reply.data;
    }

    function reset(): void {
        log.replaceChildren();
        metas.clear();
        lastAuthor = null;
        lastAt = 0;
        oldest = null;
        fresh = 0;
        hiddenNew = 0;
        freshButton.hidden = true;
        moreButton.hidden = true;
        loaded = false;
    }

    /** Die letzten Nachrichten holen (erste Seite oder nach einer Lücke in der Leitung). */
    async function loadFirst(): Promise<void> {
        if (loading || !data) return;

        loading = true;
        failure = "";
        box.setAttribute("aria-busy", "true");
        paint();

        const result = await fetchHistory("");

        loading = false;
        box.setAttribute("aria-busy", "false");

        if (destroyed) return;

        if (!result) {
            started = false;
            paint();

            return;
        }

        kind = data.channel.kind;

        if (result.css) style.textContent = result.css + EXTRA_CSS;

        reset();
        insert(result.messages, "end");
        more = result.more;
        truncated = result.truncated;
        moreButton.hidden = !more;
        loaded = true;
        applyFilter();
        paint();
        scrollToBottom();
    }

    async function loadOlder(): Promise<void> {
        if (!oldest || moreButton.disabled) return;

        moreButton.disabled = true;

        const before = logHost.scrollHeight;
        const result = await fetchHistory(`?before=${encodeURIComponent(oldest)}`);

        moreButton.disabled = false;

        if (!result) {
            ctx.say(failure);
            failure = "";

            return;
        }

        insert(result.messages, "start");
        more = result.more;
        moreButton.hidden = !more;
        // Die Position bleibt: was vorher oben stand, steht danach noch dort.
        logHost.scrollTop += logHost.scrollHeight - before;
        applyFilter();
        paintHead();
    }

    /** Eine einzelne Nachricht nach einer Meldung: neu anhängen oder an Ort und Stelle ersetzen. */
    async function fetchOne(messageId: string, replace: boolean): Promise<void> {
        const result = await applyGet<IApplyChatHistory>(base(`/channel?only=${encodeURIComponent(messageId)}`), ctx.signal);

        if (destroyed || result.aborted || !result.ok || !result.data) return;

        const [message] = result.data.messages;

        if (!message) return;

        const existing = elementOf(message.id);

        if (existing && replace) {
            // Mit Kopf bleibt mit Kopf, ohne Kopf bleibt ohne (die Gruppierung steht schon).
            const next = parse(existing.classList.contains("msg--head") ? message.html : message.compact);

            existing.replaceWith(next);
            keep(message);
            applyFilter();

            return;
        }

        if (!existing) append(message);
    }

    /** Nach einer Lücke in der Leitung: die letzten Nachrichten neu lesen, Bekanntes ersetzen, Neues anhängen. */
    async function resync(): Promise<void> {
        if (!loaded || !data || data.channel.kind !== "live") return;

        const result = await fetchHistory("");

        if (!result) {
            failure = "";

            return;
        }

        for (const message of result.messages) {
            const existing = elementOf(message.id);

            if (existing) {
                existing.replaceWith(parse(existing.classList.contains("msg--head") ? message.html : message.compact));
                keep(message);
            } else append(message);
        }

        applyFilter();
    }

    function begin(): void {
        if (started || destroyed || !data) return;

        const info = data.channel;

        if (info.kind !== "live" && info.kind !== "stored") return paint();

        started = true;
        void loadFirst();
    }

    /* ------------------------------------------------------------
       Schreiben
       ------------------------------------------------------------ */
    function grow(): void {
        input.style.height = "auto";
        input.style.height = `${Math.min(180, Math.max(44, input.scrollHeight))}px`;
    }

    async function send(): Promise<void> {
        const text = input.value.trim();

        if (posting || !text || !writable() || !connected()) return;

        posting = true;
        sendError = "";
        paintCompose();

        const reply = await applyPost<{ ok: boolean }>(base("/send"), { content: text });

        posting = false;

        if (destroyed) return;

        if (!reply.ok) {
            // Der Text bleibt im Feld, der Grund steht direkt darunter.
            sendError = reply.error || "Die Nachricht ging nicht raus.";
            paintCompose();
            input.focus();

            return;
        }

        // Die Nachricht kommt über die Leitung, nie doppelt angelegt.
        input.value = "";
        grow();
        remember();
        intro.hidden = true;
        paintCompose();
        input.focus();
        pinned = true;
    }

    /* ------------------------------------------------------------
       Ereignisse
       ------------------------------------------------------------ */
    search.addEventListener("input", () => {
        filter.q = search.value;
        at = 0;
        hiddenNew = 0;
        applyFilter();
    });
    search.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
        } else if (event.key === "Escape" && search.value) {
            event.stopPropagation();
            search.value = "";
            filter.q = "";
            hiddenNew = 0;
            applyFilter();
        }
    });
    filesOnly.addEventListener("click", () => {
        filter.files = !filter.files;
        hiddenNew = 0;
        applyFilter();
    });
    staffOnly.addEventListener("click", () => {
        filter.staff = !filter.staff;
        hiddenNew = 0;
        applyFilter();
    });
    resetFilter.addEventListener("click", () => {
        filter.q = "";
        filter.files = false;
        filter.staff = false;
        search.value = "";
        hiddenNew = 0;
        applyFilter();
    });
    moreButton.addEventListener("click", () => void loadOlder());
    freshButton.addEventListener("click", scrollToBottom);
    logHost.addEventListener("scroll", () => {
        pinned = logHost.scrollHeight - logHost.scrollTop - logHost.clientHeight < NEAR_BOTTOM;

        if (pinned && fresh) {
            fresh = 0;
            freshButton.hidden = true;
        }
    });
    // Bilder öffnen groß in einem Fenster der Seite, nicht in einem neuen Tab.
    log.addEventListener("click", (event) => {
        const picture = (event.target as Element | null)?.closest("img");

        if (!picture || picture.classList.contains("emoji") || picture.closest(".av, .reply, .embed__footer, .embed__author")) return;

        const anchor = picture.closest("a");

        if (!anchor) return;

        event.preventDefault();
        zoom(picture.currentSrc || picture.src, picture.alt || "Bild");
    });
    input.addEventListener("input", () => {
        grow();
        sendError = "";
        paintCompose();
    });
    input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;

        event.preventDefault();
        void send();
    });
    sendButton.addEventListener("click", () => void send());

    const dialogs = new Set<HTMLDialogElement>();

    function zoom(src: string, name: string): void {
        const dialog = el("dialog", "apd__dlg apd__dlg--img");
        const picture = el("img", "");
        const close = button("btn btn--quiet", icon("#i-x"), "Schließen");
        const trigger = document.activeElement as HTMLElement | null;

        // Nur Bilder von dieser Seite oder von Discord - keine fremden Protokolle.
        if (!/^(https?:\/\/|\/)/i.test(src)) return;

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

    return {
        update(next) {
            const before = data;

            data = next;

            // Der Kanal ist zu und das Transcript da (oder umgekehrt): den Verlauf aus der neuen Quelle lesen.
            if (before && loaded && kind !== next.channel.kind && (next.channel.kind === "stored" || next.channel.kind === "live")) {
                started = false;
                reset();
                begin();
            }

            if (before && before.decision.status === "open" && next.decision.status !== "open" && input.value.trim()) ctx.say("Die Bewerbung ist entschieden. Der Entwurf im Schreibfeld wird nicht gesendet.");

            paint();
        },
        start: begin,
        pulse(event) {
            const name = String(event.event ?? "");

            if (name === "up" || name === "down") {
                if (data) {
                    paintHead();
                    if (writable() && loaded) paintCompose();
                }

                return;
            }

            if (name === "resync") return void resync();

            if (!loaded || !data || data.channel.kind !== "live") return;

            const messageId = typeof event.messageId === "string" ? event.messageId : "";

            if (!/^\d{17,20}$/.test(messageId)) return;

            if (name === "message") void fetchOne(messageId, false);
            else if (name === "edit") void fetchOne(messageId, true);
            else if (name === "delete") {
                const node = elementOf(messageId);

                if (!node) return;

                const gone = el("div", "gone", "Nachricht gelöscht");

                gone.id = `m-${messageId}`;
                node.replaceWith(gone);
                metas.delete(messageId);
                applyFilter();
            }
        },
        dirty: () => Boolean(input.value.trim()) && writable(),
        destroy() {
            destroyed = true;

            for (const dialog of dialogs) dialog.remove();

            dialogs.clear();
        },
    };
}

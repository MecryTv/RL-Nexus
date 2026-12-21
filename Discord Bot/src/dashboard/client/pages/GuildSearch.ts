/**
 * Suche der Serverseite (W-0055, J-0067): ein Fenster über der Seite, geöffnet mit der
 * rechten Umschalttaste, mit / oder Strg K, oder über „Suchen …“ in der Leiste.
 * Seiten und Module kommen bei jedem Öffnen aus den Links der Leiste - gefunden wird
 * nur, was man dort auch erreicht, also auch nur, was only erlaubt. Dazu Reiter für
 * Bewerbungen, Nutzer, Tickets, Teams und Fälle, die der Server liefert
 * (GET /api/guild/:id/search, routes/DashboardApiSearch). Treffer und Tastenlogik:
 * core/NavSearch.ts, die Eingabe mit Präfixen: core/SearchQuery.ts.
 */

import { CATEGORIES, MODULES } from "../constants/Modules.js";
import { url } from "../core/Base.js";
import { icon, need } from "../core/Dom.js";
import { browseNav, highlight, INavEntry, NavKind, searchNav, ShiftTap } from "../core/NavSearch.js";
import { IParsedSearch, parseSearch, SEARCH_KINDS, SEARCH_PREFIXES, SearchKind } from "../core/SearchQuery.js";
import { INav, ownerOf } from "./GuildNav.js";

const GROUP_NAMES: Record<NavKind, string> = { page: "Seiten", part: "Unterseiten", module: "Module", list: "Rollen-Listen", off: "Aus" };

type ServerKind = Exclude<SearchKind, "page">;
type Tab = "all" | SearchKind;

const TAB_NAMES: Record<Tab, string> = { all: "Alles", page: "Seiten", apply: "Bewerbungen", user: "Nutzer", ticket: "Tickets", team: "Teams", case: "Fälle" };
/** Für Screenreader: was für eine Art Treffer es ist. */
const KIND_NAMES: Record<SearchKind, string> = { page: "Seite", apply: "Bewerbung", user: "Nutzer", ticket: "Ticket", team: "Team", case: "Fall" };
const KIND_ICONS: Record<ServerKind, string> = { apply: "#i-clipboard", user: "#i-user-search", ticket: "#i-ticket", team: "#i-shield-users", case: "#i-gavel" };
/** Strg+1 bis Strg+6, in der Reihenfolge der Reiter nach „Alles“. */
const TABS: readonly Tab[] = ["all", ...SEARCH_KINDS];
/** Zustand eines Status-Chips - nie nur Farbe: der Text steht immer dabei. */
const STATES: Record<string, string> = { Offen: "warn", Angenommen: "ok", Abgelehnt: "bad", Geschlossen: "mute", Inaktiv: "mute" };
const TIPS: readonly { prefix: string; text: string }[] = [
    { prefix: "user", text: "nur Nutzer" },
    { prefix: "bew", text: "nur Bewerbungen" },
    { prefix: "ticket", text: "nur Tickets und Transcripts" },
    { prefix: "team", text: "nur Teams" },
    { prefix: "fall", text: "nur Mod-Fälle" },
    { prefix: "seite", text: "nur Seiten und Module" },
];
const DEBOUNCE_MS = 200;
const DATE = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });

interface IHit {
    id: string;
    title: string;
    sub?: string;
    small?: string;
    status?: string;
    at?: number;
    url: string;
    avatar?: string;
}

interface IGroup {
    type: ServerKind;
    count: number;
    more: boolean;
    items: IHit[];
    all: string;
}

interface IResponse {
    groups: IGroup[];
    allowed: Record<ServerKind, boolean>;
    failed: ServerKind[];
    short: boolean;
}

/** Eine wählbare Zeile: Seitentreffer, Inhaltstreffer, „Alle N anzeigen“ oder ein Tipp. */
interface IOption {
    key: string;
    open(newTab: boolean): void;
}

const areaName = (id: string | null | undefined): string | undefined => CATEGORIES.find((category) => category.id === id)?.name;

const serverKind = (tab: Tab): ServerKind | null => (tab === "all" || tab === "page" ? null : tab);

/** In einem Feld schreibt die Taste, und über einem offenen Fenster öffnet sich kein zweites - auch nicht über einem ohne <dialog> (StaffPrompt sperrt mit sg-locked). */
function busy(): boolean {
    const active = document.activeElement;

    return (
        Boolean(active?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) ||
        document.querySelector("dialog[open], [aria-modal='true']") !== null ||
        document.body.classList.contains("sg-locked")
    );
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);

    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;

    return node;
}

/** Text mit markierten Treffern - aus DOM-Knoten, nie als HTML. */
function marked(text: string, query: string, className?: string): HTMLElement {
    const span = element("span", className);

    for (const part of highlight(text, query)) {
        if (!part.mark) {
            span.append(part.text);
            continue;
        }

        span.append(element("mark", undefined, part.text));
    }

    return span;
}

/** canOff: ausgeschaltete Module mit anzeigen (nur wer den Server verwaltet, ohne only). */
export function bindNavSearch(canOff: boolean, nav: INav, guildId: string): { open(): void } {
    const side = need<HTMLElement>("#setSide");
    const find = need<HTMLButtonElement>("#navFind");
    const dialog = document.createElement("dialog");
    const bar = document.createElement("div");
    const chipBox = document.createElement("span");
    const input = document.createElement("input");
    const spinner = document.createElement("span");
    const tabs = document.createElement("div");
    const list = document.createElement("div");
    const live = document.createElement("p");
    const foot = document.createElement("div");
    const targets = new Map<INavEntry, HTMLAnchorElement>();
    let entries: INavEntry[] = [];
    let options: IOption[] = [];
    let active = 0;
    let before: HTMLElement | null = null;
    // Das Präfix vor dem Feld („user“, „>“) und der gewählte Reiter.
    let chip: string | null = null;
    let tab: Tab = "all";
    // Was der Server zuletzt gesagt hat, ob eine Anfrage läuft, und was schiefging.
    let remote: IResponse | null = null;
    let loading = false;
    let failure: string | null = null;
    let controller: AbortController | null = null;
    let timer = 0;

    dialog.className = "modal navfind navfind--wide";
    dialog.setAttribute("aria-label", "Suche");
    bar.className = "navfind__bar";
    chipBox.className = "navfind__chip-box";
    input.type = "text";
    input.className = "navfind__input";
    input.placeholder = "Seiten, Bewerbungen, Nutzer, Tickets … suchen";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 100;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-label", "Suchen");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", "navFindList");
    spinner.className = "navfind__spin";
    spinner.hidden = true;
    spinner.setAttribute("aria-hidden", "true");
    tabs.className = "navfind__tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Art der Treffer");
    list.className = "navfind__list";
    list.id = "navFindList";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Treffer");
    live.className = "navfind__live";
    live.setAttribute("aria-live", "polite");
    live.setAttribute("role", "status");
    foot.className = "navfind__foot";
    foot.innerHTML =
        "<span><kbd>↑</kbd> <kbd>↓</kbd> wählen</span><span><kbd>Enter</kbd> öffnen</span><span><kbd>Strg</kbd> <kbd>Enter</kbd> neuer Tab</span><span><kbd>Strg</kbd> <kbd>1</kbd>–<kbd>6</kbd> Reiter</span><span><kbd>Esc</kbd> schließen</span>";
    bar.append(icon("#i-search"), chipBox, input, spinner);
    dialog.append(bar, tabs, list, live, foot);
    document.body.append(dialog);

    function collect(): void {
        entries = [];
        targets.clear();

        const add = (entry: INavEntry, link: HTMLAnchorElement): void => {
            entries.push(entry);
            targets.set(entry, link);
        };

        for (const link of side.querySelectorAll<HTMLAnchorElement>("a[data-section]")) {
            const section = link.dataset.section ?? "";
            const liste = link.dataset.liste;

            if (link.hidden || liste === "neu") continue;

            const owner = ownerOf(section);
            const part = owner?.parts?.find((entry) => entry.id === section);
            const kind: NavKind = liste ? "list" : !owner ? "page" : part ? "part" : "module";

            add(
                {
                    section,
                    href: link.href,
                    name: link.title || (link.textContent ?? "").trim(),
                    kind,
                    icon: link.querySelector("use")?.getAttribute("href") ?? "#i-grid",
                    module: kind === "part" || kind === "list" ? owner?.name : undefined,
                    area: areaName(owner?.category),
                    text: kind === "list" ? undefined : (part ?? owner)?.description,
                    alone: link.classList.contains("is-alone"),
                },
                link
            );
        }

        const modules = side.querySelector<HTMLAnchorElement>('a[data-section="module"]');

        if (!canOff || !modules || modules.hidden) return;

        for (const module of MODULES) {
            const link = side.querySelector<HTMLAnchorElement>(`a[data-section="${module.id}"]:not(.is-sub)`);

            if (module.always || !link?.hidden) continue;

            add({ section: "module", href: modules.href, name: module.name, kind: "off", icon: module.icon, area: areaName(module.category), text: module.description }, modules);
        }
    }

    /* ----------------------------------------------------------
       Eingabe, Präfix und Reiter
       ---------------------------------------------------------- */
    const rawQuery = (): string => (chip === null ? "" : chip === ">" ? ">" : `${chip}:`) + input.value;
    const parsedNow = (): IParsedSearch => parseSearch(rawQuery());
    const shownTabs = (): Tab[] => TABS.filter((entry) => entry === "all" || entry === "page" || remote === null || remote.allowed[entry as ServerKind]);

    /** Der Server hat etwas zu suchen, wenn mehr als ein Zeichen da ist oder eine Nummer, ein Status. */
    function wantsRemote(parsed: IParsedSearch): boolean {
        if (parsed.kind === "page") return false;

        return parsed.text.length >= 2 || parsed.number !== null || parsed.status !== null;
    }

    function setChip(next: string | null): void {
        chip = next;
        chipBox.replaceChildren();

        if (chip === null) return;

        const label = element("span", "navfind__chip", chip === ">" ? "Seite" : chip);

        label.title = "Rücktaste entfernt den Filter";
        chipBox.append(label);
    }

    function setTab(next: Tab, fetchAgain = true): void {
        if (next === tab) return;

        tab = next;
        active = 0;

        // Ein Reiter ohne eigenen Filter gilt nicht mehr für das Präfix: user: bleibt nicht stehen, wenn man nach Teams schaltet.
        if (chip !== null && (SEARCH_PREFIXES[chip] ?? (chip === ">" ? "page" : undefined)) !== (next === "all" ? undefined : next)) setChip(null);

        render();

        // Andere Reiter zeigen andere Trefferzahlen je Gruppe, darum neu fragen.
        if (fetchAgain && wantsRemote(parsedNow())) schedule(0);
    }

    function switchBy(step: number): void {
        const visible = shownTabs();
        const next = visible[(visible.indexOf(tab) + step + visible.length) % visible.length];

        setTab(next);
    }

    /** Aus „user:lanix“ wird der Chip „user“ und der Rest im Feld. */
    function takePrefix(): void {
        if (chip !== null) return;

        const parsed = parseSearch(input.value);

        if (!parsed.kind || !parsed.prefix) return;

        input.value = input.value.replace(/^\s*(?:>|[^:\s]+:)\s*/, "");
        setChip(parsed.prefix);
        tab = parsed.kind;
    }

    /* ----------------------------------------------------------
       Anfrage an den Server
       ---------------------------------------------------------- */
    function schedule(delay = DEBOUNCE_MS): void {
        window.clearTimeout(timer);
        controller?.abort();

        const parsed = parsedNow();

        if (!wantsRemote(parsed)) {
            controller = null;
            loading = false;
            failure = null;

            // Was der Server zur alten Eingabe sagte, passt nicht mehr.
            remote = null;

            return;
        }

        loading = true;
        failure = null;
        timer = window.setTimeout(() => void fetchNow(), delay);
    }

    async function fetchNow(): Promise<void> {
        const mine = new AbortController();
        const parsed = parsedNow();
        const params = new URLSearchParams({ q: rawQuery() });
        const kind = serverKind(tab);

        if (kind) params.set("type", kind);

        controller?.abort();
        controller = mine;
        loading = true;
        render();

        try {
            const response = await fetch(url(`/api/guild/${encodeURIComponent(guildId)}/search?${params}`), { signal: mine.signal, headers: { Accept: "application/json" }, credentials: "same-origin" });

            if (mine.signal.aborted) return;

            if (response.ok) {
                remote = (await response.json()) as IResponse;
                failure = null;
            } else {
                failure =
                    response.status === 401
                        ? "Die Sitzung ist abgelaufen. Bitte neu anmelden."
                        : response.status === 429
                          ? "Zu viele Suchanfragen. Gleich noch einmal versuchen."
                          : response.status === 403
                            ? "Dafür fehlt dir die Berechtigung."
                            : "Die Suche ist gerade nicht erreichbar.";
            }
        } catch {
            if (mine.signal.aborted) return;

            failure = "Die Suche ist gerade nicht erreichbar.";
        }

        // Eine neuere Anfrage ist schon unterwegs - ihre Antwort zählt.
        if (controller !== mine) return;

        loading = false;
        // Wer inzwischen etwas anderes eingegeben hat, bekommt diese Antwort nicht mehr.
        if (parsedNow().text !== parsed.text) return;

        render();
    }

    /* ----------------------------------------------------------
       Zeichnen
       ---------------------------------------------------------- */
    function paint(): void {
        const rows = [...list.querySelectorAll<HTMLElement>("[role=option]")];

        for (const [index, option] of rows.entries()) option.setAttribute("aria-selected", String(index === active));

        const current = rows[active];

        input.setAttribute("aria-activedescendant", current ? current.id : "");
        current?.scrollIntoView({ block: "nearest" });
    }

    function addGroup(name: string, count?: string): HTMLElement {
        const head = element("div", "navfind__group", name);
        const group = element("div");
        const id = `navfind-group-${list.querySelectorAll("[role=group]").length}`;

        group.setAttribute("role", "group");
        group.setAttribute("aria-labelledby", id);
        head.id = id;
        head.setAttribute("role", "presentation");

        if (count) head.append(element("i", undefined, count));

        group.append(head);
        list.append(group);

        return group;
    }

    function addOption(group: HTMLElement, option: IOption, row: HTMLElement, label?: string): void {
        const index = options.length;

        row.id = `navfind-${index}`;
        row.classList.add("navfind__hit");
        row.setAttribute("role", "option");

        if (label) row.setAttribute("aria-label", label);

        // Der Fokus bleibt im Feld, sonst tippt man nach einem Klick ins Leere.
        row.addEventListener("mousedown", (event) => event.preventDefault());
        row.addEventListener("click", (event) => option.open(event.ctrlKey || event.metaKey));
        row.addEventListener("mousemove", () => {
            if (active === index) return;

            active = index;
            paint();
        });
        options.push(option);
        group.append(row);
    }

    function pageRow(hit: INavEntry, query: string): HTMLElement {
        const row = element("div");
        const where = element("small");

        where.textContent = hit.kind === "off" ? "aus · unter Module einschalten" : (hit.module ?? hit.area ?? "");
        row.append(icon(hit.icon), marked(hit.name, query, "navfind__t"), where);

        return row;
    }

    function pageOption(hit: INavEntry): IOption {
        return {
            key: `page:${hit.section}:${hit.name}`,
            open: (newTab) => {
                const target = targets.get(hit);

                if (newTab && target) {
                    window.open(target.href, "_blank", "noopener");

                    return;
                }

                if (target) before = target;

                close();
                target?.click();
            },
        };
    }

    function statusChip(text: string): HTMLElement {
        const chipEl = element("span", "navfind__state", text);

        chipEl.dataset.state = STATES[text] ?? "mute";

        return chipEl;
    }

    function remoteRow(group: ServerKind, hit: IHit, query: string): HTMLElement {
        const row = element("div");

        row.dataset.remote = "";
        const text = element("span", "navfind__text");
        const small = element("small");

        if (hit.avatar) {
            const avatar = element("img", "navfind__avatar");

            avatar.src = hit.avatar;
            avatar.alt = "";
            avatar.loading = "lazy";
            row.append(avatar);
        } else {
            row.append(icon(KIND_ICONS[group]));
        }

        text.append(marked(hit.title, query, "navfind__t"));

        if (hit.sub) text.append(marked(hit.sub, query, "navfind__sub"));

        row.append(text);

        if (hit.status) row.append(statusChip(hit.status));

        const when = hit.at ? DATE.format(new Date(hit.at)) : "";

        small.textContent = [hit.small, when].filter(Boolean).join(" · ");

        if (small.textContent) row.append(small);

        return row;
    }

    function remoteOption(hit: IHit): IOption {
        return {
            key: `hit:${hit.url}`,
            open: (newTab) => {
                const href = url(hit.url);

                if (newTab) {
                    window.open(href, "_blank", "noopener");

                    return;
                }

                close();
                window.location.assign(href);
            },
        };
    }

    function skeleton(group: HTMLElement): void {
        for (let line = 0; line < 2; line++) {
            const row = element("div", "navfind__skel");

            row.setAttribute("aria-hidden", "true");
            group.append(row);
        }
    }

    function warnLine(group: HTMLElement, text: string): void {
        const line = element("p", "navfind__warn");
        const retry = element("button", "navfind__retry", "Erneut versuchen");

        line.setAttribute("role", "alert");
        line.append(`${text} `);
        retry.type = "button";
        retry.addEventListener("mousedown", (event) => event.preventDefault());
        retry.addEventListener("click", () => {
            schedule(0);
            render();
            input.focus();
        });
        line.append(retry);
        group.append(line);
    }

    /** Die Seitentreffer. Im Reiter „Seiten“ je Art, in „Alles“ eine Gruppe mit höchstens fünf. */
    function renderPages(hits: INavEntry[], query: string, single: boolean): void {
        if (!hits.length) return;

        if (!single) {
            const group = addGroup("Seiten und Module", String(hits.length));

            for (const hit of hits.slice(0, 5)) addOption(group, pageOption(hit), pageRow(hit, query), `Seite, ${hit.name}`);

            if (hits.length > 5) addMore(group, "Seiten", hits.length, "page");

            return;
        }

        let kind: NavKind | null = null;
        let group: HTMLElement | null = null;

        for (const hit of hits) {
            if (!group || hit.kind !== kind) {
                kind = hit.kind;
                group = addGroup(GROUP_NAMES[hit.kind]);
            }

            addOption(group, pageOption(hit), pageRow(hit, query), `Seite, ${hit.name}`);
        }
    }

    function addMore(group: HTMLElement, name: string, count: number, target: Tab, more = false): void {
        const row = element("div", "navfind__more");

        row.append(element("span", undefined, `Alle ${count}${more ? "+" : ""} ${name} anzeigen`), icon("#i-arrow"));
        addOption(group, { key: `more:${target}`, open: () => setTab(target) }, row);
    }

    function renderGroup(data: IGroup, query: string, single: boolean): void {
        const group = addGroup(TAB_NAMES[data.type], `${data.count}${data.more ? "+" : ""}`);

        for (const hit of data.items) addOption(group, remoteOption(hit), remoteRow(data.type, hit, query), [KIND_NAMES[data.type], hit.title, hit.status].filter(Boolean).join(", "));

        if (!single && data.count > data.items.length) addMore(group, TAB_NAMES[data.type], data.count, data.type, data.more);

        // Mehr als der Reiter zeigt: die Liste der Seite hat den Rest.
        if (single && (data.more || data.count > data.items.length)) {
            const link = element("a", "navfind__more");

            link.href = url(data.all);
            link.append(element("span", undefined, `Weitere in der Liste öffnen`), icon("#i-arrow"));
            link.tabIndex = -1;
            addOption(group, { key: `list:${data.type}`, open: (newTab) => (newTab ? void window.open(link.href, "_blank", "noopener") : (close(), window.location.assign(link.href))) }, link);
        }
    }

    function tipsAndBrowse(area: string | undefined): void {
        const hits = browseNav(entries, area);

        // Ohne Eingabe: was in der Spalte des Bereichs steht, unter dem Namen des Bereichs.
        if ((tab === "all" || tab === "page") && hits.length) {
            const browse = addGroup(area ?? GROUP_NAMES.module);

            for (const hit of hits) addOption(browse, pageOption(hit), pageRow(hit, ""), `Seite, ${hit.name}`);
        }

        if (tab !== "all") return;

        const group = addGroup("Tipps");

        for (const tip of TIPS) {
            const row = element("div");
            const code = element("code", undefined, tip.prefix === "seite" ? ">" : `${tip.prefix}:`);

            row.append(icon("#i-search"), code, element("span", "navfind__sub", tip.text));
            addOption(
                group,
                {
                    key: `tip:${tip.prefix}`,
                    open: () => {
                        input.value = "";
                        setChip(tip.prefix === "seite" ? ">" : tip.prefix);
                        tab = tip.prefix === "seite" ? "page" : (SEARCH_PREFIXES[tip.prefix] ?? "all");
                        input.focus();
                        active = 0;
                        render();
                    },
                },
                row,
                `Tipp: ${tip.text}`
            );
        }

        const hint = element("p", "navfind__tip", "Nummer? Probiere #123. Eine U-ID wie U-7K3F oder eine Discord-ID findet genau diesen Nutzer.");

        group.append(hint);
    }

    function renderTabs(counts: Record<Tab, number | null>, more: Partial<Record<Tab, boolean>>): void {
        tabs.replaceChildren();

        for (const entry of shownTabs()) {
            const button = element("button", "navfind__tab");
            const count = counts[entry];

            button.type = "button";
            button.setAttribute("role", "tab");
            button.setAttribute("aria-selected", String(entry === tab));
            button.tabIndex = -1;
            button.append(TAB_NAMES[entry]);

            if (count !== null) {
                const number = element("span", "navfind__n", `${count}${more[entry] ? "+" : ""}`);

                button.append(number);
                button.setAttribute("aria-label", `${TAB_NAMES[entry]}, ${count}${more[entry] ? " und mehr" : ""} Treffer`);
            }

            const index = TABS.indexOf(entry);

            if (index >= 1) button.append(element("kbd", "navfind__key", `Strg ${index}`));

            button.addEventListener("mousedown", (event) => event.preventDefault());
            button.addEventListener("click", () => {
                setTab(entry);
                input.focus();
            });
            tabs.append(button);
        }
    }

    function render(): void {
        const parsed = parsedNow();
        const query = parsed.text;
        const typed = Boolean(query) || parsed.number !== null || parsed.status !== null;
        const area = areaName(nav.area());
        const pages = parsed.kind !== null && parsed.kind !== "page" ? [] : query ? searchNav(entries, query) : [];
        const previous = options[active]?.key;

        options = [];
        list.replaceChildren();
        list.setAttribute("aria-busy", String(loading));
        spinner.hidden = !loading;

        const groups = remote?.groups ?? [];
        const counts: Record<Tab, number | null> = { all: null, page: typed ? pages.length : null, apply: null, user: null, ticket: null, team: null, case: null };
        const moreFlags: Partial<Record<Tab, boolean>> = {};

        for (const group of groups) {
            counts[group.type] = group.count;
            moreFlags[group.type] = group.more;
        }

        // „Alles“ zählt alles, was die Reiter zählen - bis ein Zähler fehlt, weil noch nichts geladen ist.
        if (typed) counts.all = (counts.page ?? 0) + groups.reduce((sum, group) => sum + group.count, 0);

        renderTabs(counts, moreFlags);

        const wantsMore = wantsRemote(parsed);
        const fresh = wantsMore && remote !== null;
        const kind = serverKind(tab);

        if (!typed) {
            tipsAndBrowse(area);
        } else if (tab === "page") {
            renderPages(pages, query, true);
        } else if (kind !== null) {
            const group = groups.find((entry) => entry.type === kind);

            if (group && group.items.length) renderGroup(group, query, true);
        } else {
            // Treffen Nummer, U-Code oder ID, stehen die passenden Arten vorn.
            const lead = parsed.lead.length > 0;

            if (!lead) renderPages(pages, query, false);

            for (const group of groups) if (group.count > 0) renderGroup(group, query, false);

            if (lead) renderPages(pages, query, false);
        }

        // Inhalte laden oder sind gescheitert.
        const hasContent = options.length > 0;
        const waiting = loading && (!fresh || remote?.groups.length === 0 || kind !== null);

        if (typed && wantsMore && tab !== "page") {
            if (failure) {
                warnLine(addGroup(kind ? TAB_NAMES[tab] : "Inhalte"), failure);
            } else if (remote?.failed.length) {
                for (const failedKind of remote.failed) if (!kind || kind === failedKind) warnLine(addGroup(TAB_NAMES[failedKind]), `${TAB_NAMES[failedKind]} konnten nicht geladen werden.`);
            }

            if (waiting && !failure && !hasContent) skeleton(addGroup(kind ? TAB_NAMES[tab] : "Inhalte"));
            else if (loading && !failure && hasContent && kind === null) skeleton(addGroup("Inhalte"));
        }

        // Ein Präfix für eine Art, die man nicht sehen darf.
        const denied = kind !== null && remote !== null && !remote.allowed[kind];

        if (typed && !options.length && !loading && !failure && !(remote?.failed.length)) {
            const empty = element("div", "navfind__empty");

            if (denied) {
                empty.append(element("p", undefined, "Dafür fehlt dir die Berechtigung."));
            } else if (query.length < 2 && parsed.number === null && parsed.status === null && tab !== "page") {
                empty.append(element("p", undefined, "Mehr Zeichen für Inhalte: ab zwei Zeichen suchen Bewerbungen, Nutzer, Tickets, Teams und Fälle mit."));
            } else {
                empty.append(element("p", undefined, query ? `Nichts zu „${query}“ gefunden.` : "Nichts gefunden."));
                empty.append(element("p", "navfind__tip", "Mit user: nur Nutzer durchsuchen. Nummer? Probiere #123."));

                if (chip !== null) {
                    const widen = element("button", "navfind__retry", "Ohne Filter suchen");

                    widen.type = "button";
                    widen.addEventListener("mousedown", (event) => event.preventDefault());
                    widen.addEventListener("click", () => {
                        setChip(null);
                        setTab("all");
                        input.focus();
                    });
                    empty.append(widen);
                }
            }

            list.append(empty);
        }

        // Bei einem Zeichen suchen nur die Seiten - das sagt ein Hinweis unter den Treffern.
        if (typed && options.length && query.length < 2 && parsed.number === null && parsed.status === null && tab !== "page") list.append(element("p", "navfind__tip", "Mehr Zeichen für Inhalte."));

        if (!typed && !options.length) list.append(element("p", "navfind__empty", "Tipp los, um zu suchen."));

        // Die Auswahl bleibt auf dem Treffer, wenn Inhalte nachladen und er noch da ist.
        const kept = previous ? options.findIndex((option) => option.key === previous) : -1;

        active = kept >= 0 ? kept : Math.min(active, Math.max(options.length - 1, 0));

        live.textContent = failure ?? (loading ? "Suche läuft" : typed ? (options.length ? `${counts.all ?? options.length} Treffer` : "Keine Treffer") : "");
        paint();
    }

    function close(): void {
        if (!dialog.open) return;

        dialog.close();
    }

    function open(): void {
        // Ohne sichtbare Links gibt es nichts zu finden, der Knopf ist dann auch weg.
        if (dialog.open || find.hidden) return;

        before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        collect();
        controller?.abort();
        window.clearTimeout(timer);
        input.value = "";
        setChip(null);
        tab = "all";
        remote = null;
        loading = false;
        failure = null;
        active = 0;
        render();
        dialog.showModal();
        input.focus();
    }

    /** Tab: das angefangene Präfix zu Ende schreiben („us“ → „user:“). */
    function completePrefix(): boolean {
        if (chip !== null || !input.value) return false;

        const typed = input.value.trim().toLowerCase();
        const found = [...TIPS.map((tip) => tip.prefix), "user", "u", "case", "apply"].find((word) => word.startsWith(typed) && word !== typed);

        if (!found || !/^[a-zäöü]+$/.test(typed)) return false;

        input.value = `${found}:`;
        input.dispatchEvent(new Event("input"));

        return true;
    }

    input.addEventListener("input", () => {
        takePrefix();
        active = 0;
        render();
        schedule();
        // Der Spinner und das Warten stehen erst nach dem Planen fest.
        render();
    });
    input.addEventListener("keydown", (event) => {
        if (event.isComposing) return;

        const digit = /^[1-6]$/.test(event.key) ? Number(event.key) : null;

        if ((event.ctrlKey || event.metaKey) && !event.altKey && digit !== null) {
            event.preventDefault();

            const next = TABS[digit];

            if (shownTabs().includes(next)) setTab(next);

            return;
        }

        if ((event.ctrlKey || event.metaKey) && event.key === "0") {
            event.preventDefault();
            setTab("all");

            return;
        }

        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();

            if (!options.length) return;

            active = (active + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
            paint();
        } else if (event.key === "Home" && !input.value) {
            event.preventDefault();
            active = 0;
            paint();
        } else if (event.key === "End" && !input.value) {
            event.preventDefault();
            active = Math.max(options.length - 1, 0);
            paint();
        } else if (event.key === "Enter") {
            event.preventDefault();
            options[active]?.open(event.ctrlKey || event.metaKey);
        } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !input.value && !event.shiftKey) {
            // Im leeren Feld gibt es keinen Cursor zu bewegen - dann wechseln die Pfeile den Reiter.
            event.preventDefault();
            switchBy(event.key === "ArrowRight" ? 1 : -1);
        } else if (event.key === "Backspace" && !input.value && chip !== null) {
            event.preventDefault();
            setChip(null);
            tab = "all";
            active = 0;
            render();
            schedule();
        } else if (event.key === "Tab" && !event.shiftKey) {
            // Ein angefangenes Präfix wird fertig geschrieben, sonst bleibt der Fokus im Feld.
            event.preventDefault();
            completePrefix();
        } else if (event.key === "Escape" && (input.value || chip !== null)) {
            event.preventDefault();
            input.value = "";
            setChip(null);
            tab = "all";
            active = 0;
            schedule();
            render();
        }
    });
    // Klick neben das Fenster schließt es. Esc schließt <dialog> von selbst.
    dialog.addEventListener("click", (event) => {
        if (event.target === dialog) close();
    });
    dialog.addEventListener("close", () => {
        controller?.abort();
        window.clearTimeout(timer);
        before?.focus();
    });
    find.addEventListener("click", open);

    const tap = new ShiftTap();

    document.addEventListener("keydown", (event) => {
        // Gehalten wiederholt der Browser keydown - das darf die Uhr nicht neu stellen.
        if (event.repeat) return;

        tap.down(event.code, event.timeStamp, busy() || event.ctrlKey || event.altKey || event.metaKey);

        if (busy() || event.altKey) return;

        const slash = event.key === "/" && !event.ctrlKey && !event.metaKey;
        const k = event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey) && !event.shiftKey;

        if (!slash && !k) return;

        event.preventDefault();
        open();
    });
    document.addEventListener("keyup", (event) => {
        if (tap.up(event.code, event.timeStamp)) open();
    });
    // Umschalt-Klick markiert Text oder öffnet einen Link im neuen Fenster - das ist kein Tippen auf die Taste.
    document.addEventListener("pointerdown", () => tap.cancel(), true);

    return { open };
}

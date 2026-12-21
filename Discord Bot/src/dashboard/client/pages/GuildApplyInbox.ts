/**
 * J-0067: Die Bewerbungen im Dashboard - Reiter „Bewerbungen“ des Apply Systems.
 *
 * Zwei Ansichten unter einer Adresse (/guild/<id>/applications):
 *   Liste        „Posteingang“: Filterleiste links, rechts nach Dringlichkeit gruppiert.
 *   Bewerbung    ?bewerbung=<Nr>: die große Seite (GuildApplyDetail.ts). Das ist auch das
 *                Ziel der globalen Suche (utils/guildsearch.ts).
 * Filter und Suche stehen in der Adresse (core/ApplyView.ts), darum führt „Zurück“ in die
 * Liste, wie man sie verlassen hat. Der Vertrag zum Server: interfaces/services/apply/IApplyApi.ts.
 */
import { BASE } from "../core/Base.js";
import { icon, need } from "../core/Dom.js";
import { applyGet, applyUrl } from "../core/ApplyApi.js";
import { avatar, pill, skeleton, statusPill, withIcon } from "../core/ApplyUi.js";
import {
    apiQuery,
    barOf,
    detailId,
    filterCount,
    groupRows,
    hasStatus,
    HINTS,
    hintChips,
    IApplyView,
    isFiltered,
    limitChips,
    parseView,
    RANGES,
    rowRank,
    SORTS,
    stamp,
    viewSearch,
    waiting,
    defaultView,
    type ViewStatus,
} from "../core/ApplyView.js";
import { numbers } from "../core/Format.js";
import { button, el, select } from "../core/Ui.js";
import type { ApplyHint, ApplySort, IApplyListResponse, IApplyListRow } from "../../../interfaces/services/apply/IApplyApi";
import { mountDetail, IDetailHandle } from "./GuildApplyDetail.js";
import { debounce, LINK_DOWN, LINK_UP, onApplyPulse } from "../core/Pulse.js";

const DEBOUNCE_MS = 250;
const STATUS_TABS: readonly [ViewStatus, string][] = [
    ["all", "Alle"],
    ["open", "Offen"],
    ["accepted", "Angenommen"],
    ["declined", "Abgelehnt"],
];
const FILTER_NAMES = { status: "Status", q: "Suche", form: "Formular", range: "Zeitraum", reviewer: "Prüfer", hints: "Hinweis", sort: "Sortierung" } as const;

/** Prüfer-Namen, die diese Sitzung schon gesehen hat (der Vertrag liefert in counts nur die IDs). */
const NAMES = new Map<string, string>();

/** Die Adresse zu einem Zustand, auf der Seite der Bewerbungen. */
function addressOf(view: IApplyView, id: number | null): string {
    const search = viewSearch(view, id);

    return `${window.location.pathname}${search ? `?${search}` : ""}`;
}

export function mountApplications(guildId: string): void {
    const section = need<HTMLElement>("#applications");
    const host = need<HTMLElement>("#inboxBody");
    const note = need<HTMLElement>("#inboxNote");

    let view = parseView(window.location.search);
    let data: IApplyListResponse | null = null;
    let phase: "loading" | "ready" | "error" = "loading";
    let busy = false;
    let failure = { text: "", status: 0 };
    let controller: AbortController | null = null;
    let sequence = 0;
    let timer: number | undefined;
    let detail: IDetailHandle | null = null;
    let detailOf: number | null = null;
    let scrollAt = 0;
    let fallbackAllowed = !hasStatus(window.location.search);

    // Das Gerüst der Liste steht einmal da. Das Suchfeld bleibt dabei dasselbe Element, sonst verlöre es beim Tippen den Fokus.
    const search = el("input", "text apx__q");
    const stats = el("div", "apx__stats");
    const tabs = el("div", "apx__st");
    const facet = el("details", "apx__facet");
    const facetSummary = el("summary", "apx__facetsum");
    const facetBody = el("div", "apx__facetbody");
    const main = el("div", "apx__main");
    const live = el("p", "sr");
    const root = el(
        "div",
        "apx",
        stats,
        el("div", "apx__bar", el("label", "apx__find", icon("#i-search"), search), tabs),
        el("div", "apx__lay", facet, main),
        live
    );
    const wide = window.matchMedia("(min-width: 900px)");

    search.type = "search";
    search.placeholder = "Name, ID, #Nummer, Antwort, Epic-Name …";
    search.maxLength = 100;
    search.autocomplete = "off";
    search.spellcheck = false;
    search.setAttribute("aria-label", "Bewerbungen durchsuchen");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Status");
    facet.append(facetSummary, facetBody);
    facetBody.setAttribute("role", "group");
    facetBody.setAttribute("aria-label", "Filter");
    facet.open = wide.matches;
    wide.addEventListener("change", () => (facet.open = wide.matches));
    main.setAttribute("aria-live", "off");
    live.setAttribute("aria-live", "polite");
    live.setAttribute("role", "status");

    /* ------------------------------------------------------------
       Laden
       ------------------------------------------------------------ */
    /** quiet (J-0069, Live): ohne Ladezustand und ohne Fehlerseite - Filter, Suche, Seite und Fokus bleiben, wie sie sind. */
    async function load(quiet = false): Promise<void> {
        controller?.abort();

        const mine = ++sequence;
        const mineController = new AbortController();

        controller = mineController;

        if (!quiet) {
            busy = true;
            paintMain();
        }

        const reply = await applyGet<IApplyListResponse>(applyUrl(guildId, `?${apiQuery(view, Date.now())}`), mineController.signal);

        // Eine neuere Abfrage hat übernommen - diese Antwort ist veraltet.
        if (mine !== sequence || reply.aborted) return;

        busy = false;

        // Ein stiller Abruf, der scheitert, ändert nichts: die nächste Meldung oder ein Klick lädt wieder.
        if (quiet && (!reply.ok || !reply.data)) return;

        note.hidden = true;

        if (!reply.ok || !reply.data) {
            failure = { text: reply.error, status: reply.status };
            phase = "error";
            paintAll();

            return;
        }

        data = reply.data;
        phase = "ready";

        for (const row of data.submissions) if (row.decidedBy && row.decidedName) NAMES.set(row.decidedBy, row.decidedName);
        for (const [id, name] of Object.entries(data.counts.reviewerNames ?? {})) NAMES.set(id, name);

        // Nichts offen und kein Status gewählt: dann gleich alle zeigen, statt einer leeren Liste.
        if (!quiet && fallbackAllowed && view.status === "open" && data.open === 0 && data.counts.status.all > 0) {
            fallbackAllowed = false;
            view = { ...view, status: "all" };
            writeUrl(true);
            void load();

            return;
        }

        fallbackAllowed = false;
        live.textContent = `${numbers.format(data.total)} ${data.total === 1 ? "Bewerbung" : "Bewerbungen"}`;
        paintAll();
    }

    // J-0069: Meldungen vom Server (neu, geändert, entschieden, entfernt) laden die Liste still nach. Mehrere dicht
    // hintereinander zählen einmal. In der Bewerbung selbst kümmert sich deren Seite darum.
    const reload = debounce(() => {
        if (detailOf === null && host.contains(root) && here()) void load(true);
    });

    // Zustand der Leitung und Nachrichten in Bewerbungskanälen betreffen die Liste nicht (J-0069).
    onApplyPulse(guildId, (_kind, event) => {
        if (![LINK_UP, LINK_DOWN, "message", "edit", "delete"].includes(String(event.event))) reload();
    });

    function writeUrl(replace: boolean): void {
        const target = addressOf(view, null);

        if (target !== `${window.location.pathname}${window.location.search}`) window.history[replace ? "replaceState" : "pushState"](null, "", target);
    }

    /** Einen Filter ändern: Seite zurück auf 1, Adresse nachführen, neu laden. */
    function change(patch: Partial<IApplyView>, delay = false): void {
        view = { ...view, page: 1, ...patch };
        fallbackAllowed = false;
        writeUrl(true);
        paintBar();
        paintStats();
        paintFacet();
        window.clearTimeout(timer);

        if (delay) timer = window.setTimeout(() => void load(), DEBOUNCE_MS);
        else void load();
    }

    function reset(): void {
        view = defaultView();
        search.value = "";
        fallbackAllowed = false;
        writeUrl(true);
        paintBar();
        paintStats();
        paintFacet();
        void load();
    }

    /* ------------------------------------------------------------
       Zeichnen: der Fokus bleibt auf dem Element mit demselben data-fk
       ------------------------------------------------------------ */
    function keep(run: () => void): void {
        const key = (document.activeElement as HTMLElement | null)?.dataset?.fk;

        run();

        if (key) root.querySelector<HTMLElement>(`[data-fk="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    }

    function paintAll(): void {
        keep(() => {
            paintStats();
            paintBar();
            paintFacet();
            paintMain();
        });
    }

    function tile(label: string, value: string, sub: string, symbol: string, tone: string, press: (() => void) | null, pressed = false, fk = ""): HTMLElement {
        const inner = [icon(symbol), el("span", "apx__tilet", el("span", "apx__tilel", label), el("span", "apx__tilev", value)), el("span", "apx__tiles", sub)];
        const box = press ? button("apx__tile", ...inner) : el("div", "apx__tile", ...inner);

        box.style.setProperty("--stat", `var(--${tone})`);

        if (press) {
            box.setAttribute("aria-pressed", String(pressed));
            box.dataset.fk = fk;
            box.addEventListener("click", press);
        }

        return box;
    }

    function paintStats(): void {
        if (!data) {
            stats.replaceChildren(...Array.from({ length: 4 }, () => el("div", "apx__tile apx__tile--sk", el("span", "sb apsk__line"))));
            stats.setAttribute("aria-busy", "true");

            return;
        }

        const info = data.stats;
        const oldest = info.oldestOpenAt ? Math.max(0, Math.floor((Date.now() - info.oldestOpenAt) / 86_400_000)) : null;

        stats.removeAttribute("aria-busy");
        stats.replaceChildren(
            tile("Offen", numbers.format(info.open), oldest === null ? "" : oldest === 0 ? "älteste von heute" : `älteste ${oldest} ${oldest === 1 ? "Tag" : "Tage"}`, "#i-inbox", "warn", () => change({ status: "open" }), view.status === "open", "tile-open"),
            tile("Heute entschieden", numbers.format(info.decidedToday), "", "#i-check", "live", () => change({ status: "all", sort: "decided" }), view.status === "all" && view.sort === "decided", "tile-today"),
            tile("Annahmequote", info.acceptRate30d === null ? "–" : `${numbers.format(info.acceptRate30d)} %`, "30 Tage", "#i-chart-up", "blue", null),
            tile("Prüfer aktiv", numbers.format(info.activeReviewers7d), "7 Tage", "#i-shield-users", "purple", null)
        );
    }

    function paintBar(): void {
        if (search.value.trim() !== view.q && document.activeElement !== search) search.value = view.q;

        tabs.replaceChildren(
            ...STATUS_TABS.map(([value, label]) => {
                const count = data?.counts.status[value];
                const entry = button("apx__sb", label, ...(count === undefined ? [] : [el("span", "tab__count", numbers.format(count))]));

                entry.setAttribute("aria-pressed", String(view.status === value));
                entry.dataset.fk = `st-${value}`;
                entry.addEventListener("click", () => change({ status: value }));

                return entry;
            })
        );
    }

    function option(group: "radio" | "check", label: string, count: number | undefined, on: boolean, fk: string, pick: () => void): HTMLElement {
        const entry = button(`apx__opt${on ? " is-on" : ""}`, el("i", "apx__box", ...(on ? [icon("#i-check")] : [])), el("span", "apx__optl", label), ...(count === undefined ? [] : [el("b", "", numbers.format(count))]));

        entry.setAttribute("role", group === "radio" ? "radio" : "checkbox");
        entry.setAttribute("aria-checked", String(on));
        entry.dataset.fk = fk;
        entry.addEventListener("click", pick);

        return entry;
    }

    function block(title: string, role: "radiogroup" | "group", ...entries: HTMLElement[]): HTMLElement {
        const heading = el("h3", "apx__fh", title);
        const box = el("div", "apx__fb", heading, ...entries);

        box.setAttribute("role", role);
        box.setAttribute("aria-label", title);

        return box;
    }

    function reviewerName(id: string): string {
        return NAMES.get(id) ?? `Prüfer …${id.slice(-4)}`;
    }

    function paintFacet(): void {
        const filters = filterCount(view);

        facetSummary.replaceChildren(icon("#i-sliders"), `Filter${filters ? ` (${filters})` : ""}`, icon("#i-chevron"));

        if (!data) {
            facetBody.replaceChildren(skeleton(5, "apx__fsk"));

            return;
        }

        const counts = data.counts;
        const reviewers = Object.entries(counts.reviewers).sort((a, b) => b[1] - a[1]);

        // Ein gewählter Prüfer steht auch dann in der Liste, wenn er unter dem Status gerade 0 hat.
        if (view.reviewer && view.reviewer !== "none" && !reviewers.some(([id]) => id === view.reviewer)) reviewers.push([view.reviewer, 0]);

        facetBody.replaceChildren(
            block(
                "Formular",
                "radiogroup",
                option("radio", "Alle Formulare", undefined, view.form === 0, "f-0", () => change({ form: 0 })),
                ...data.forms.map((form) => option("radio", form.name, counts.forms[String(form.id)] ?? 0, view.form === form.id, `f-${form.id}`, () => change({ form: form.id })))
            ),
            block(
                "Zeitraum",
                "radiogroup",
                ...RANGES.map(([value, label]) => {
                    const count = value === "" ? counts.ranges.all : value === "today" ? counts.ranges.today : value === "7" ? counts.ranges.days7 : counts.ranges.days30;

                    return option("radio", label, count, view.range === value, `z-${value || "all"}`, () => change({ range: value }));
                })
            ),
            block(
                "Prüfer",
                "radiogroup",
                option("radio", "Alle Prüfer", undefined, view.reviewer === "", "p-all", () => change({ reviewer: "" })),
                option("radio", "Ohne Prüfer", counts.noReviewer, view.reviewer === "none", "p-none", () => change({ reviewer: "none" })),
                ...reviewers.map(([id, count]) => option("radio", reviewerName(id), count, view.reviewer === id, `p-${id}`, () => change({ reviewer: id })))
            ),
            block(
                "Hinweise",
                "group",
                ...HINTS.map(([value, label]) =>
                    option("check", label, counts.hints[value], view.hints.includes(value), `h-${value}`, () => change({ hints: view.hints.includes(value) ? view.hints.filter((entry: ApplyHint) => entry !== value) : [...view.hints, value] }))
                )
            ),
            (() => {
                const sort = select(
                    SORTS.map(([value, label]): [string, string] => [value, label]),
                    view.sort,
                    (value) => change({ sort: value as ApplySort }),
                    "Sortierung"
                );

                sort.dataset.fk = "sort";

                return el("div", "apx__fb", el("h3", "apx__fh", "Sortierung"), sort);
            })(),
            ...(isFiltered(view) ? [(() => {
                const clear = button("apx__reset", "Zurücksetzen");

                clear.dataset.fk = "reset";
                clear.addEventListener("click", reset);

                return clear;
            })()] : [])
        );
    }

    /* ------------------------------------------------------------
       Die Liste
       ------------------------------------------------------------ */
    function rowOf(row: IApplyListRow): HTMLElement {
        const form = data?.forms.find((entry) => entry.id === row.formId);
        const now = Date.now();
        const rank = rowRank(row.info.rank);
        const chips = limitChips(hintChips(row.info, now));
        const urgentDays = data?.urgentDays ?? 7;
        const meta = el("div", "apx__m", rank ? pill(rank.text, "rank", undefined, rank.title) : pill("Rang ?", "mute", undefined, "Kein Rang gespeichert, das Konto ist nicht verknüpft"));

        if (rank) meta.lastElementChild!.append(" ", el("span", "apx__list", rank.list));

        for (const chip of chips.shown) meta.append(pill(chip.text, chip.tone, chip.tone === "bad" ? "#i-gavel" : chip.tone === "warn" ? "#i-clock" : chip.tone === "staff" ? "#i-users" : undefined, chip.title));

        if (chips.more) meta.append(pill(`+${chips.more}`, "mute", undefined, chips.title));

        const when = el("span", "apx__when", `· ${stamp(row.createdAt)}`);

        if (row.status === "open") {
            const wait = waiting(now - row.createdAt, urgentDays);

            when.append(" · ", el("span", wait.hot ? "apx__wait is-hot" : "apx__wait", wait.text));
        } else if (row.decidedName) {
            when.append(` · ${row.status === "accepted" ? "angenommen" : "abgelehnt"} von ${row.decidedName}`);
        }

        meta.append(when);

        const href = addressOf(view, row.id);
        const open = el("a", "btn btn--quiet snitem__edit apx__go", icon("#i-eye"), "Ansehen");
        const name = form?.name ?? "gelöschtes Formular";

        open.href = href;
        open.setAttribute("aria-label", `Bewerbung #${row.id} von ${row.userName} ansehen`);
        open.dataset.fk = `go-${row.id}`;
        open.addEventListener("click", (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;

            event.preventDefault();
            go(row.id);
        });

        const item = el(
            "li",
            "apx__row",
            avatar(row.userName, null),
            el("div", "apx__body", el("div", "apx__t", el("b", "", row.userName), el("span", "", ` · ${name} · #${row.id}`)), meta),
            el("div", "apx__r", ...(row.status === "open" ? [] : [statusPill(row.status)]), open)
        );

        item.style.setProperty("--bar", `var(--${barOf(row)})`);
        // Die ganze Zeile ist klickbar; für Tastatur und Screenreader bleibt der Knopf das Ziel.
        item.addEventListener("click", (event) => {
            if ((event.target as HTMLElement).closest("a, button")) return;

            go(row.id);
        });

        return item;
    }

    function chips(): HTMLElement[] {
        const forms = data?.forms ?? [];
        const entries: { key: keyof typeof FILTER_NAMES; text: string; clear: () => void }[] = [];

        if (view.status !== "open") entries.push({ key: "status", text: STATUS_TABS.find(([value]) => value === view.status)![1], clear: () => change({ status: "open" }) });
        if (view.q) entries.push({ key: "q", text: `„${view.q}“`, clear: () => ((search.value = ""), change({ q: "" })) });
        if (view.form) entries.push({ key: "form", text: forms.find((form) => form.id === view.form)?.name ?? `#${view.form}`, clear: () => change({ form: 0 }) });
        if (view.range) entries.push({ key: "range", text: RANGES.find(([value]) => value === view.range)![1], clear: () => change({ range: "" }) });
        if (view.reviewer) entries.push({ key: "reviewer", text: view.reviewer === "none" ? "Ohne Prüfer" : reviewerName(view.reviewer), clear: () => change({ reviewer: "" }) });

        for (const hint of view.hints) entries.push({ key: "hints", text: HINTS.find(([value]) => value === hint)![1], clear: () => change({ hints: view.hints.filter((entry) => entry !== hint) }) });

        return entries.map((entry) => {
            const remove = button("apx__x", icon("#i-x"));

            remove.setAttribute("aria-label", `Filter ${FILTER_NAMES[entry.key]} entfernen`);
            remove.addEventListener("click", entry.clear);

            return el("span", "apx__fchip", `${FILTER_NAMES[entry.key]}: ${entry.text}`, remove);
        });
    }

    function stateBox(kind: "empty" | "error", symbol: string, title: string, text: string, ...actions: HTMLElement[]): HTMLElement {
        const box = el("div", `tkempty--big apx__state${kind === "error" ? " is-error" : ""}`, icon(symbol), el("b", "", title), el("span", "", text), ...actions);

        if (kind === "error") box.setAttribute("role", "alert");

        return box;
    }

    function pager(): HTMLElement | null {
        if (!data || data.total <= data.pageSize) return null;

        const pages = Math.ceil(data.total / data.pageSize);
        const previous = button("btn btn--quiet snitem__edit", "Zurück");
        const next = button("btn btn--quiet snitem__edit", "Weiter");

        previous.disabled = data.page <= 1;
        next.disabled = data.page >= pages;
        previous.addEventListener("click", () => turn(data!.page - 1));
        next.addEventListener("click", () => turn(data!.page + 1));
        previous.dataset.fk = "page-prev";
        next.dataset.fk = "page-next";

        const bar = el("nav", "apx__pager", previous, el("span", "", `Seite ${numbers.format(data.page)} von ${numbers.format(pages)} · ${numbers.format(data.total)} Bewerbungen`), next);

        bar.setAttribute("aria-label", "Seiten");

        return bar;
    }

    function turn(page: number): void {
        view = { ...view, page: Math.max(1, page) };
        writeUrl(true);
        void load();
        main.scrollIntoView({ block: "start", behavior: "auto" });
    }

    function paintMain(): void {
        main.setAttribute("aria-busy", String(busy || phase === "loading"));
        main.classList.toggle("is-busy", busy && phase === "ready");

        if (phase === "loading" && !data) {
            main.replaceChildren(el("div", "apx__rline", el("span", "", "Wird geladen …")), el("ul", "apx__rows", ...Array.from({ length: 6 }, () => el("li", "apx__row apx__row--sk", el("span", "sb apx__avsk"), skeleton(2)))));

            return;
        }

        if (phase === "error" && !data) {
            const retry = button("btn btn--quiet", ...withIcon("#i-refresh", "Erneut versuchen"));

            retry.addEventListener("click", () => {
                phase = "loading";
                void load();
            });
            main.replaceChildren(
                failure.status === 403
                    ? stateBox("error", "#i-lock", "Dafür fehlt dir die Berechtigung.", "Bewerbungen sehen Prüfer und wer den Server verwaltet.")
                    : stateBox("error", "#i-warn", "Bewerbungen konnten nicht geladen werden.", failure.text, retry)
            );

            return;
        }

        if (!data) return;

        const total = data.total;
        const all = data.counts.status.all;
        const line = el("div", "apx__rline", el("b", "", `${numbers.format(total)} ${total === 1 ? "Bewerbung" : "Bewerbungen"}${total < all ? ` von ${numbers.format(all)}` : ""}`), ...chips());

        if (busy) line.append(el("span", "apx__upd", "Aktualisiere …"));

        const children: HTMLElement[] = [line];

        if (phase === "error") {
            const alert = el("p", "apx__alert", icon("#i-warn"), `${failure.text} Die Liste zeigt den letzten Stand.`);

            alert.setAttribute("role", "alert");
            children.push(alert);
        }

        if (!data.submissions.length) children.push(emptyState(data));
        else {
            for (const group of groupRows(data.submissions, view.sort, data.urgentDays)) {
                const id = `apx-g-${group.key}`;
                const head = el("h3", `apx__gh is-${group.key}`, el("span", "", group.title), el("small", "", `${group.hint ? `${group.hint} · ` : ""}${group.rows.length}`));

                head.id = id;

                const rows = el("ul", "apx__rows", ...group.rows.map(rowOf));

                rows.setAttribute("aria-labelledby", id);
                children.push(el("section", "apx__grp", head, rows));
            }

            const bar = pager();

            if (bar) children.push(bar);
        }

        main.replaceChildren(...children);
    }

    function emptyState(current: IApplyListResponse): HTMLElement {
        const nothingAtAll = current.counts.status.all === 0 && current.counts.ranges.all === 0 && !isFiltered(view);

        if (nothingAtAll || (current.open === 0 && current.counts.status.all === 0 && !view.q && !view.form && !view.range && !view.reviewer && !view.hints.length && view.status === "all")) {
            const actions: HTMLElement[] = [];

            if (current.manage) {
                const settings = el("a", "btn btn--quiet", "Zu den Einstellungen");

                settings.href = `${BASE}/guild/${encodeURIComponent(guildId)}/apply`;
                settings.addEventListener("click", (event) => {
                    event.preventDefault();
                    window.history.pushState(null, "", settings.href);
                    window.dispatchEvent(new PopStateEvent("popstate"));
                });
                actions.push(settings);
            }

            return stateBox("empty", "#i-inbox", "Noch keine Bewerbungen.", "Sobald jemand über das Formular bewirbt, erscheint es hier.", ...actions);
        }

        if (view.status === "open" && !view.q && !view.form && !view.range && !view.reviewer && !view.hints.length) {
            const all = button("btn btn--quiet", "Alle anzeigen");

            all.addEventListener("click", () => change({ status: "all" }));

            return stateBox("empty", "#i-check", "Alles bearbeitet.", "Keine offenen Bewerbungen.", all);
        }

        const clear = button("btn btn--quiet", "Filter zurücksetzen");

        clear.addEventListener("click", reset);

        return stateBox(
            "empty",
            "#i-search",
            "Keine Treffer.",
            view.q ? `Nichts zu „${view.q}“ gefunden. Suche nach Name, ID oder #Nummer.` : "Mit diesen Filtern passt keine Bewerbung.",
            clear
        );
    }

    /* ------------------------------------------------------------
       Eingaben
       ------------------------------------------------------------ */
    search.addEventListener("input", () => {
        const text = search.value.trim().slice(0, 100);

        if (text === view.q) return;

        change({ q: text }, text !== "");
    });
    search.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            window.clearTimeout(timer);
            void load();
        } else if (event.key === "Escape" && search.value) {
            event.preventDefault();
            event.stopPropagation();
            search.value = "";
            change({ q: "" });
        }
    });

    /* ------------------------------------------------------------
       Wechsel zwischen Liste und Bewerbung
       ------------------------------------------------------------ */
    function go(id: number | null, replace = false): void {
        const target = addressOf(view, id);

        if (id !== null && detailOf === null) scrollAt = window.scrollY;

        window.history[replace ? "replaceState" : "pushState"](null, "", target);
        route();
    }

    function showList(): void {
        if (detail) {
            detail.destroy();
            detail = null;
            detailOf = null;
        }

        section.classList.remove("is-detail");
        host.replaceChildren(root);
        search.value = view.q;
        paintAll();
        void load();
        window.scrollTo(0, scrollAt);
    }

    function showDetail(id: number): void {
        detail?.destroy();
        section.classList.add("is-detail");
        detailOf = id;
        host.replaceChildren();
        detail = mountDetail({
            guildId,
            id,
            view,
            host,
            urgentDays: data?.urgentDays ?? 7,
            back: () => go(null),
            open: (next, replace = true) => go(next, replace),
        });
        window.scrollTo(0, 0);
    }

    let routed = { href: "", at: 0 };

    function route(): void {
        // Zurück löst popstate und guild:shown aus: derselbe Stand, nur einmal zeichnen.
        if (routed.href === window.location.href && Date.now() - routed.at < 150) {
            routed.at = Date.now();

            return;
        }

        routed = { href: window.location.href, at: Date.now() };

        const id = detailId(window.location.search);

        view = parseView(window.location.search);

        if (id !== null) {
            if (detailOf !== id) showDetail(id);
            else detail?.sync(view);

            return;
        }

        if (detailOf !== null || !host.contains(root)) showList();
        else {
            search.value = view.q;
            void load();
        }
    }

    // Zurück und Vorwärts des Browsers, und ein Klick in der Leiste zurück auf diesen Abschnitt.
    const here = (): boolean => /\/applications\/?$/.test(window.location.pathname);

    window.addEventListener("popstate", () => {
        if (here()) route();
    });
    window.addEventListener("guild:shown", (event) => {
        if ((event as CustomEvent<string>).detail === "applications") route();
    });

    paintStats();
    paintBar();
    paintFacet();
    paintMain();
    route();
}

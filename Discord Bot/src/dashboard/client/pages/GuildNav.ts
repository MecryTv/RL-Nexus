/**
 * Leiste der Serverseite (W-0055): links die Bereiche, daneben die Module des
 * gewählten Bereichs. Die Links selbst baut bindModules in Guild.ts, samt
 * hidden für „aus“ oder „darf nicht“ - hier wird nur entschieden, welcher
 * Bereich zu sehen ist. Teile eines Moduls stehen nicht in der Spalte, sie
 * sind Reiter auf der Seite. Spec: 2026-11-01-sidebar-design.md.
 */

import { CATEGORIES, IModule, MODULES } from "../constants/Modules.js";
import { icon, need } from "../core/Dom.js";
import { areaLine } from "../core/NavSearch.js";
import { INavMemory, navKey, readMemory, shownRecent, togglePin, touchRecent } from "../core/NavPins.js";
import { ModuleStatusState } from "../core/ModuleState.js";
import { clickSound } from "../core/Sound.js";

/** Kurz genug für die schmale Bereichsleiste. Der volle Name steht im Tooltip. */
export const AREA_SHORT: Record<string, string> = {
    always: "Immer",
    "rocket-league": "RL",
    community: "Community",
    support: "Support",
    moderation: "Mod",
    content: "Inhalte",
};

const AREA_ICON: Record<string, string> = {
    always: "#i-star",
    "rocket-league": "#i-gamepad",
    community: "#i-users",
    support: "#i-ticket",
    moderation: "#i-gavel",
    content: "#i-play",
};

/** Das Modul eines Abschnitts: das Modul selbst oder das, zu dem der Teil gehört. */
export function ownerOf(section: string): IModule | undefined {
    return MODULES.find((module) => module.id === section || module.parts?.some((part) => part.id === section));
}

/** Auf dem Handy scrollen Bereiche, Module und Reiter seitlich: den Eintrag in die Zeile holen. Nur die Zeile, nie die Seite. */
function reveal(row: HTMLElement | null, item: Element | null | undefined): void {
    if (!row || !item || !item.getClientRects().length || row.scrollWidth <= row.clientWidth) return;

    const at = item.getBoundingClientRect();
    const box = row.getBoundingClientRect();

    if (at.left < box.left) row.scrollLeft -= box.left - at.left + 8;
    else if (at.right > box.right) row.scrollLeft += at.right - box.right + 8;
}

export interface INav {
    /** Nach jeder Änderung an den Links: Zahlen neu, ein leer gewordener Bereich wird abgewählt. */
    refresh(): void;
    /** Der gewählte Bereich, null solange keiner Module hat. */
    area(): string | null;
    /** Status je Modul (Punkt in der Leiste, Chip im Seitenkopf), nur aus schon geladenen Daten. */
    status(next: Record<string, IModuleStatus>): void;
}

export interface IModuleStatus {
    state: ModuleStatusState;
    label: string;
}

export function bindNav(guildId: string): INav {
    const rail = need<HTMLElement>("#setRail");
    const nav = need<HTMLElement>("#setNav");
    const head = need<HTMLElement>("#navHead");
    const tabs = need<HTMLElement>("#modTabs");
    const cards = need<HTMLElement>("#moduleCards");
    const pinsBox = need<HTMLElement>("#navPins");
    const buttons = new Map<string, HTMLButtonElement>();
    let chosen: string | null = null;
    let section = "";
    let drawn = "";
    let states: Record<string, IModuleStatus> = {};
    // J-0064: angepinnte und zuletzt geöffnete Module, je Server im Browser.
    let memory: INavMemory = loadMemory();

    function loadMemory(): INavMemory {
        try {
            return readMemory(localStorage.getItem(navKey(guildId)));
        } catch {
            return readMemory(null);
        }
    }

    function storeMemory(): void {
        try {
            localStorage.setItem(navKey(guildId), JSON.stringify(memory));
        } catch {
            // Ohne Speicher gilt es nur für diese Sitzung.
        }
    }

    /** Der Link eines Moduls in der Spalte, solange man es sehen darf. */
    const moduleLink = (id: string): HTMLAnchorElement | null => {
        const link = nav.querySelector<HTMLAnchorElement>(`a[data-section="${id}"]:not(.is-sub)`);

        return link && !link.hidden ? link : null;
    };

    const group = (area: string): HTMLElement | null => nav.querySelector<HTMLElement>(`.setnav__group[data-area="${area}"]`);
    const visible = (area: string, selector: string): number => [...(group(area)?.querySelectorAll<HTMLAnchorElement>(selector) ?? [])].filter((link) => !link.hidden).length;
    // In der Spalte: die Module, und Teile, deren Modul man nicht sehen darf (is-alone).
    const modulesIn = (area: string): number => visible(area, "a[data-section]:not(.is-sub)");
    const aloneIn = (area: string): number => visible(area, "a.is-alone");
    const count = (area: string): number => modulesIn(area) + aloneIn(area);

    // Die Leiste klappt nicht mehr zu (W-0055); den alten Schlüssel nicht ewig liegen lassen.
    try {
        localStorage.removeItem("rlnexus.nav.folded");
    } catch {
        // Ohne Speicher (privates Fenster) gibt es auch nichts aufzuräumen.
    }

    for (const category of CATEGORIES) {
        const button = document.createElement("button");
        const label = document.createElement("span");
        const badge = document.createElement("span");
        const spoken = document.createElement("span");

        // Der Name kommt aus dem sichtbaren Text („RL“), der volle steht im Tooltip. Die Zahl liest der Screenreader als Satz.
        button.type = "button";
        button.className = "setrail__area";
        button.dataset.area = category.id;
        button.title = category.name;
        button.hidden = true;
        button.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-controls", "setNav");
        label.textContent = AREA_SHORT[category.id] ?? category.name;
        badge.className = "setrail__count";
        badge.setAttribute("aria-hidden", "true");
        spoken.className = "sr";
        button.append(icon(AREA_ICON[category.id] ?? "#i-grid"), label, badge, spoken);
        button.addEventListener("click", () => {
            select(category.id);
            clickSound("primary");
        });
        rail.append(button);
        buttons.set(category.id, button);
    }

    function select(area: string | null): void {
        const changed = area !== chosen;

        chosen = area;

        for (const [id, button] of buttons) button.setAttribute("aria-pressed", String(id === area));
        for (const box of nav.querySelectorAll<HTMLElement>(".setnav__group")) box.hidden = box.dataset.area !== area;

        // Auf dem Handy scrollt die Zeile der Bereiche seitlich. Nur bei einem neuen Bereich nachziehen,
        // sonst rutschen Übersicht und Module bei jedem Seitenwechsel aus dem Bild.
        if (changed) reveal(rail, area ? buttons.get(area) : undefined);

        const category = CATEGORIES.find((entry) => entry.id === area);

        if (!area || !category) return void head.replaceChildren();

        const name = document.createElement("b");
        const sub = document.createElement("small");

        name.textContent = category.name;
        sub.textContent = areaLine(modulesIn(area), aloneIn(area));
        head.replaceChildren(name, sub);
    }

    // Ein Teil ist offen: sein Modul steht markiert in der Spalte, damit man sieht, wo man ist.
    // Der Bereich der offenen Seite bleibt in der Bereichsleiste markiert, auch wenn gerade ein anderer gewählt ist.
    function mark(): void {
        for (const link of nav.querySelectorAll<HTMLAnchorElement>('a[aria-current="true"]')) link.removeAttribute("aria-current");

        const owner = ownerOf(section);

        if (owner && owner.id !== section) nav.querySelector<HTMLAnchorElement>(`a[data-section="${owner.id}"]:not(.is-sub)`)?.setAttribute("aria-current", "true");

        for (const [id, button] of buttons) {
            if (id === owner?.category) button.setAttribute("aria-current", "true");
            else button.removeAttribute("aria-current");
        }

        reveal(nav, nav.querySelector("a[aria-current]"));
    }

    /* ------------------------------------------------------------
       J-0064: Statuspunkt, Anpinnen, Angepinnt und Zuletzt
       ------------------------------------------------------------ */
    function dotFor(id: string): HTMLElement {
        const dot = document.createElement("i");
        const spoken = document.createElement("span");

        dot.className = "navdot";
        dot.dataset.id = id;
        dot.setAttribute("aria-hidden", "true");
        spoken.className = "sr";
        spoken.dataset.statusFor = id;

        const wrap = document.createElement("span");

        wrap.className = "navdot__wrap";
        wrap.append(dot, spoken);

        return wrap;
    }

    function pinButton(id: string): HTMLButtonElement {
        const pin = document.createElement("button");

        pin.type = "button";
        pin.className = "setnav__pin";
        pin.dataset.pin = id;
        pin.append(icon("#i-star"));
        pin.addEventListener("click", () => {
            memory = togglePin(memory, id);
            storeMemory();
            clickSound("primary");
            drawPins();
        });

        return pin;
    }

    /** Alle Knöpfe zu einem Modul tragen denselben Zustand: gedrückt heißt angepinnt. */
    function syncPins(): void {
        for (const pin of document.querySelectorAll<HTMLButtonElement>("#setSide .setnav__pin[data-pin], #modTabs .setnav__pin[data-pin]")) {
            const id = pin.dataset.pin ?? "";
            const name = MODULES.find((module) => module.id === id)?.name ?? id;
            const on = memory.pinned.includes(id);

            pin.setAttribute("aria-pressed", String(on));
            pin.setAttribute("aria-label", on ? `${name}: Anpinnen aufheben` : `${name} anpinnen`);
            pin.title = on ? "Anpinnen aufheben" : "Oben anpinnen";
        }
    }

    function applyStatus(): void {
        for (const dot of document.querySelectorAll<HTMLElement>("#setSide .navdot[data-id], #modTabs .navdot[data-id]")) {
            const status = states[dot.dataset.id ?? ""];

            dot.dataset.state = status?.state ?? "";
            dot.parentElement!.hidden = !status;
            dot.parentElement!.querySelector(".sr")!.textContent = status ? `, ${status.label}` : "";
            dot.parentElement!.title = status?.label ?? "";
        }

        for (const chip of document.querySelectorAll<HTMLElement>("#modTabs .modstate[data-id]")) {
            const status = states[chip.dataset.id ?? ""];

            chip.dataset.state = status?.state ?? "";
            chip.hidden = !status;
            chip.querySelector("b")!.textContent = status?.label ?? "";
        }
    }

    /** Je Modul in der Spalte: eine Zeile mit Link, Anpinn-Knopf und Statuspunkt. Der Link bleibt, was er war. */
    function decorate(): void {
        for (const link of nav.querySelectorAll<HTMLAnchorElement>("a[data-section]:not(.is-sub)")) {
            const id = link.dataset.section ?? "";
            let row = link.parentElement;

            if (!row?.classList.contains("setnav__row")) {
                row = document.createElement("div");
                row.className = "setnav__row";
                link.replaceWith(row);
                link.append(dotFor(id));
                row.append(link, pinButton(id));
            }

            row.hidden = link.hidden;
        }
    }

    function drawPins(): void {
        const active = document.activeElement as HTMLElement | null;
        const had = active && pinsBox.contains(active) ? { id: active.dataset.pin ?? active.dataset.section ?? "", pin: active.classList.contains("setnav__pin") } : null;
        const owner = ownerOf(section);
        const usable = (id: string): boolean => moduleLink(id) !== null;
        const groups: [string, string[]][] = [
            ["Angepinnt", memory.pinned.filter(usable)],
            ["Zuletzt", shownRecent(memory, usable)],
        ];

        pinsBox.replaceChildren();

        for (const [title, list] of groups) {
            if (list.length === 0) continue;

            const box = document.createElement("div");
            const head = document.createElement("h3");
            const body = document.createElement("div");

            box.className = "navpins__group";
            head.className = "navpins__title";
            head.id = `navpins-${title}`;
            head.textContent = title;
            body.setAttribute("role", "group");
            body.setAttribute("aria-labelledby", head.id);
            body.className = "navpins__list";

            for (const id of list) {
                const module = MODULES.find((entry) => entry.id === id);
                const link = moduleLink(id);

                if (!module || !link) continue;

                const row = document.createElement("div");
                const anchor = document.createElement("a");

                row.className = "setnav__row";
                anchor.href = link.href;
                anchor.dataset.section = id;
                anchor.append(icon(module.icon), module.name, dotFor(id));

                if (id === section) anchor.setAttribute("aria-current", "page");
                else if (id === owner?.id) anchor.setAttribute("aria-current", "true");

                row.append(anchor, pinButton(id));
                body.append(row);
            }

            box.append(head, body);
            pinsBox.append(box);
        }

        pinsBox.hidden = pinsBox.childElementCount === 0;
        syncPins();
        applyStatus();

        // Der Knopf, der den Fokus hatte, ist neu gebaut: dasselbe Ziel wieder anfassen.
        if (had) {
            const same = had.pin ? `.setnav__pin[data-pin="${had.id}"]` : `a[data-section="${had.id}"]`;

            (pinsBox.querySelector<HTMLElement>(same) ?? nav.querySelector<HTMLElement>(`.setnav__pin[data-pin="${had.id}"]`))?.focus();
        }
    }

    /**
     * Seitenkopf aller Modulseiten (J-0064): Name, Status, Anpinnen und, wo es
     * Teile gibt, die Reiter („Einstellungen | Nachrichten“). Hat ein Modul
     * nur einen sichtbaren Teil, steht der hinter dem Namen. Bleibt es dasselbe
     * Modul, wandert nur die Markierung - der Fokus bleibt auf dem Reiter.
     */
    function paintTabs(): void {
        const owner = ownerOf(section);
        const items = owner?.parts?.length ? [{ id: owner.id, name: "Einstellungen", icon: "#i-sliders" }, ...owner.parts] : [];
        const open = items.flatMap((item) => {
            const link = nav.querySelector<HTMLAnchorElement>(`a[data-section="${item.id}"]:not([data-liste])`);

            return link && !link.hidden ? [{ item, href: link.href }] : [];
        });
        const tabbed = open.length > 1;
        const part = !tabbed && owner && section !== owner.id ? (owner.parts?.find((entry) => entry.id === section)?.name ?? "") : "";
        const key = owner ? [owner.id, tabbed ? open.map(({ item }) => item.id).join(",") : "", part].join("|") : "";

        tabs.hidden = !key;
        cards.classList.toggle("is-tabbed", Boolean(key));

        if (key !== drawn) {
            drawn = key;
            tabs.replaceChildren();

            if (owner) {
                const bar = document.createElement("div");
                const title = document.createElement("h2");
                const chip = document.createElement("span");
                const mark = document.createElement("b");

                bar.className = "modbar";
                title.className = "modhead";
                title.tabIndex = -1;
                title.append(icon(owner.icon), owner.name);

                if (part) {
                    const sub = document.createElement("span");

                    sub.className = "modhead__part";
                    sub.textContent = `· ${part}`;
                    title.append(sub);
                }

                chip.className = "modstate";
                chip.dataset.id = owner.id;
                chip.hidden = true;
                chip.append(document.createElement("i"), mark);
                chip.firstElementChild!.setAttribute("aria-hidden", "true");
                chip.firstElementChild!.className = "navdot";
                chip.setAttribute("role", "status");

                bar.append(title, chip, pinButton(owner.id));
                tabs.append(bar);

                if (tabbed) {
                    const row = document.createElement("nav");

                    row.className = "modtabs__row";
                    row.setAttribute("aria-label", `${owner.name}: Seiten`);

                    for (const { item, href } of open) {
                        const tab = document.createElement("a");

                        tab.href = href;
                        tab.dataset.section = item.id;
                        tab.append(icon(item.icon), item.name);
                        row.append(tab);
                    }

                    tabs.append(row);
                }
            }

            syncPins();
            applyStatus();
        }

        for (const tab of tabs.querySelectorAll<HTMLAnchorElement>("a[data-section]")) {
            if (tab.dataset.section === section) tab.setAttribute("aria-current", "page");
            else tab.removeAttribute("aria-current");
        }

        reveal(tabs.querySelector<HTMLElement>(".modtabs__row"), tabs.querySelector('a[aria-current="page"]'));
    }

    /** Der erste Bereich in der Liste, der Module hat und den es noch gibt. */
    function pick(...wanted: (string | null | undefined)[]): string | null {
        return wanted.find((area): area is string => Boolean(area) && count(area!) > 0) ?? [...buttons.keys()].find((area) => count(area) > 0) ?? null;
    }

    function refresh(): void {
        decorate();

        // Ein Moderator mit only sieht etwa Live Tickets, aber nicht das Ticket System:
        // dann steht der Teil selbst in der Spalte, sonst käme er nirgends hin.
        for (const sub of nav.querySelectorAll<HTMLAnchorElement>("a.is-sub:not([data-liste])")) {
            const owner = ownerOf(sub.dataset.section ?? "");
            const main = owner ? nav.querySelector<HTMLAnchorElement>(`a[data-section="${owner.id}"]:not(.is-sub)`) : null;

            sub.classList.toggle("is-alone", !sub.hidden && main?.hidden === true);
        }

        for (const [area, button] of buttons) {
            const n = count(area);

            button.hidden = n === 0;
            button.querySelector(".setrail__count")!.textContent = String(n);
            button.querySelector(".sr")!.textContent = `, ${areaLine(modulesIn(area), aloneIn(area))}`;
        }

        // Ohne einen einzigen sichtbaren Link gibt es nichts zu suchen.
        const find = document.querySelector<HTMLElement>("#navFind");

        if (find) find.hidden = !document.querySelector("#setSide a[data-section]:not([hidden])");

        select(pick(chosen, ownerOf(section)?.category));
        mark();
        paintTabs();
        drawPins();
    }

    // Nach jedem Seitenwechsel steht der Bereich der offenen Seite. Auf Übersicht,
    // Module und Moderatoren bleibt der zuletzt gewählte.
    window.addEventListener("guild:shown", (event) => {
        section = (event as CustomEvent<string>).detail;

        // Zuletzt: das Modul der offenen Seite (nicht Übersicht, Module, Moderatoren).
        const owner = ownerOf(section);

        if (owner) {
            memory = touchRecent(memory, owner.id);
            storeMemory();
        }

        decorate();
        select(pick(ownerOf(section)?.category, chosen));
        mark();
        paintTabs();
        drawPins();
    });

    return {
        refresh,
        area: () => chosen,
        status(next) {
            states = next;
            applyStatus();
        },
    };
}

/**
 * J-0064: die feste Speicherleiste unten auf allen Modulseiten. Sie erscheint,
 * sobald der Speichern-Knopf der offenen Seite frei wird (ungespeicherte
 * Änderung), nennt die Seite und bietet Speichern und Verwerfen an.
 *
 * Es gibt keine zweite Speicherlogik: Speichern drückt den Knopf der Seite.
 * Verwerfen drückt, wo es einen gibt, deren „Verwerfen“, sonst lädt es die
 * Seite nach einer zweiten Bestätigung neu - der Stand der Seite kommt dann
 * wieder vom Bot. Tastatur: Tab erreicht beide Knöpfe, Strg+S speichert.
 */

import { icon } from "../core/Dom.js";
import { isDirty, isSaveLabel } from "../core/SaveBar.js";
import { clickSound } from "../core/Sound.js";
import { ownerOf } from "../pages/GuildNav.js";

const SAVE = ".mcsave .btn--primary, .lvsave .btn--primary, .rrsave .btn--primary, .sto-bt--primary";

function label(section: string): string {
    const owner = ownerOf(section);

    if (!owner) return document.getElementById(section)?.querySelector(".modhead")?.textContent?.trim() || "Diese Seite";

    const part = owner.id === section ? "" : owner.parts?.find((entry) => entry.id === section)?.name;

    return part ? `${owner.name} · ${part}` : owner.name;
}

export function bindSaveBar(): void {
    const bar = document.createElement("div");
    const text = document.createElement("p");
    const discard = document.createElement("button");
    const save = document.createElement("button");
    let section = "";
    let armed = false;
    let watching: MutationObserver | null = null;
    let confirming = false;

    bar.className = "savebar";
    bar.hidden = true;
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Ungespeicherte Änderungen");
    text.className = "savebar__text";
    text.setAttribute("role", "status");
    discard.type = "button";
    discard.className = "btn btn--quiet";
    save.type = "button";
    save.className = "btn btn--primary";
    save.append(icon("#i-check"), document.createTextNode("Speichern"));
    bar.append(text, discard, save);
    document.body.append(bar);

    const card = (): HTMLElement | null => (section ? document.getElementById(section) : null);

    const saveButtons = (): HTMLButtonElement[] =>
        [...(card()?.querySelectorAll<HTMLButtonElement>(SAVE) ?? [])].filter((button) => isSaveLabel(button.textContent ?? "") && button.getClientRects().length > 0);

    const discardButton = (): HTMLButtonElement | null =>
        [...(card()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((button) => /^\s*Verwerfen\s*$/.test(button.textContent ?? "") && !button.disabled && !bar.contains(button)) ?? null;

    function resetConfirm(): void {
        confirming = false;
        discard.textContent = "Verwerfen";
    }

    function evaluate(): void {
        const buttons = saveButtons();
        const result = isDirty(
            buttons.map((button) => ({ disabled: button.disabled, busy: button.classList.contains("is-busy") })),
            armed
        );

        armed = result.armed;

        const shown = result.dirty;

        if (shown === !bar.hidden) {
            if (shown) text.textContent = `Ungespeicherte Änderungen: ${label(section)}`;

            return;
        }

        // Der Fokus lag auf der Leiste, die gleich verschwindet: auf den Kopf der Seite holen, nicht ins Leere.
        if (!shown && bar.contains(document.activeElement)) document.querySelector<HTMLElement>("#modTabs .modhead, #moduleCards > section:not([hidden]) .modhead")?.focus();

        bar.hidden = !shown;
        resetConfirm();
        document.body.classList.toggle("has-savebar", shown);

        if (shown) text.textContent = `Ungespeicherte Änderungen: ${label(section)}`;
    }

    function attach(): void {
        watching?.disconnect();
        armed = false;
        resetConfirm();

        const target = card();

        if (target) {
            watching = new MutationObserver(evaluate);
            watching.observe(target, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled", "class", "hidden"] });
        }

        evaluate();
    }

    save.addEventListener("click", () => {
        const buttons = saveButtons();
        const button = buttons.find((entry) => !entry.disabled && !entry.classList.contains("is-busy"));

        // Läuft schon ein Speichern (ein Knopf ist beschäftigt), wird nicht noch einmal ausgelöst.
        if (!button || buttons.some((entry) => entry.classList.contains("is-busy"))) return evaluate();

        clickSound("primary");
        button.click();
        evaluate();
    });

    discard.textContent = "Verwerfen";
    discard.addEventListener("click", () => {
        const own = discardButton();

        if (own) {
            own.click();
            evaluate();

            return;
        }

        // Die Seite hat keinen eigenen Weg zurück: neu laden. Erst nach einer zweiten Bestätigung.
        if (!confirming) {
            confirming = true;
            discard.textContent = "Wirklich verwerfen?";

            return;
        }

        window.location.reload();
    });

    // Strg+S speichert, solange die Leiste da ist. Der Browser öffnet sonst „Seite speichern“.
    document.addEventListener("keydown", (event) => {
        if (bar.hidden || !(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;

        event.preventDefault();
        save.click();
    });

    // Esc nimmt die Bestätigung zurück.
    bar.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && confirming) {
            event.stopPropagation();
            resetConfirm();
        }
    });

    window.addEventListener("guild:shown", (event) => {
        section = (event as CustomEvent<string>).detail;
        attach();
    });
}

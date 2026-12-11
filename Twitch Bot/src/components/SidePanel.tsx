/* Nach Admin Dashboard/src/components/SidePanel.tsx. */
import { useEffect, useId, useLayoutEffect, useRef, type JSX, type ReactNode } from "react";
import { Button } from "./Button";
import { Icon } from "./Icon";
import styles from "./SidePanel.module.scss";

/** Der Fokus geht dahin zurück, wo er vor dem Öffnen war. Der Browser verliert das nach Rückfragen im Panel. */
function leave(dialog: HTMLDialogElement, opener: Element | null): void {
    dialog.close();
    if (opener instanceof HTMLElement) opener.focus();
}

/**
 * Ein Panel, das von rechts hereinkommt, zum Bearbeiten eines Eintrags neben
 * der Liste. Das native <dialog> bringt Fokusfalle und Escape mit. Änderungen
 * landen sofort im Entwurf der Seite, „Fertig“ schließt nur. Mit `footer`
 * speichert die Seite selbst, etwa beim Shop, wo jedes Speichern zu Stripe geht.
 */
export function SidePanel({
    open,
    title,
    extra,
    onClose,
    footer,
    children,
}: {
    readonly open: boolean;
    readonly title: string;
    /** Neben der Überschrift, etwa ein Schalter. */
    readonly extra?: ReactNode;
    /** Darf das Panel offen lassen, etwa um nach ungespeicherten Eingaben zu fragen. */
    readonly onClose: () => void;
    /** Ersetzt den Knopf „Fertig“, etwa durch Speichern und Abbrechen. */
    readonly footer?: ReactNode;
    readonly children: ReactNode;
}): JSX.Element {
    const ref = useRef<HTMLDialogElement>(null);
    const opener = useRef<Element>(null);
    const titleId = useId();

    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;

        if (open && !dialog.open) {
            opener.current = document.activeElement;
            dialog.showModal();
        }
        if (!open && dialog.open) leave(dialog, opener.current);
    }, [open]);

    // Verschwindet das Panel, ohne dass open sich ändert, bekäme sonst niemand den Fokus zurück.
    useLayoutEffect(() => {
        const dialog = ref.current;

        return () => {
            if (dialog?.open) leave(dialog, opener.current);
        };
    }, []);

    return (
        <dialog
            ref={ref}
            className={styles.panel}
            aria-labelledby={titleId}
            // React reicht cancel und close eines Dialogs im Panel (etwa einer Rückfrage) bis hierher durch. Nur die eigenen zählen.
            onCancel={(event) => {
                if (event.target !== event.currentTarget) return;
                event.preventDefault();
                onClose();
            }}
            onClose={(event) => {
                // Ein verspätetes close nach dem Wiederöffnen zählt nicht.
                if (event.target !== event.currentTarget || !open || event.currentTarget.open) return;

                // Chrome schließt nach mehreren Escape auch gegen preventDefault. Erst wieder auf, dann entscheidet die Seite.
                event.currentTarget.showModal();
                // Eine offene Rückfrage läge sonst darunter.
                for (const inner of event.currentTarget.querySelectorAll<HTMLDialogElement>("dialog[open]")) {
                    inner.close();
                    inner.showModal();
                }
                onClose();
            }}
        >
            <header className={styles.head}>
                <h2 id={titleId} className={styles.title}>
                    {title}
                </h2>
                {extra}
                <button type="button" className={styles.close} onClick={onClose}>
                    <Icon name="close" />
                    <span className="u-sr">Panel schließen</span>
                </button>
            </header>
            <div className={styles.body}>{open && children}</div>
            <footer className={styles.foot}>
                {footer ?? (
                    <Button variant="primary" onClick={onClose}>
                        Fertig
                    </Button>
                )}
            </footer>
        </dialog>
    );
}

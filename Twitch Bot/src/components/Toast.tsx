import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { Icon } from "./Icon";
import styles from "./Toast.module.scss";

type Show = (text: string, tone?: "ok" | "error") => void;

const ToastContext = createContext<Show>(() => undefined);

/** Kurze Bestätigung am unteren Rand, für Vorleser als Statusmeldung. */
// oxlint-disable-next-line react/only-export-components -- Hook und Anbieter gehören zusammen.
export function useToast(): Show {
    return useContext(ToastContext);
}

export function ToastProvider({ children }: { readonly children: ReactNode }): JSX.Element {
    const [toast, setToast] = useState<{ readonly text: string; readonly tone: "ok" | "error" } | null>(null);
    const timer = useRef<number>(undefined);
    const area = useRef<HTMLDivElement>(null);

    const show = useCallback<Show>((text, tone = "ok") => {
        window.clearTimeout(timer.current);
        setToast({ text, tone });
        timer.current = window.setTimeout(() => setToast(null), tone === "error" ? 5000 : 2200);
    }, []);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    // Als Popover liegt die Meldung auch über einem offenen Seitenblatt. Zu und wieder auf holt sie nach ganz oben.
    useEffect(() => {
        const element = area.current;
        if (!element?.showPopover) return;

        if (element.matches(":popover-open")) element.hidePopover();
        if (toast) element.showPopover();
    }, [toast]);

    const value = useMemo(() => show, [show]);

    return (
        <ToastContext.Provider value={value}>
            {children}
            <div ref={area} popover="manual" className={styles.area} role="status" aria-live="polite">
                {toast && (
                    <div className={`${styles.toast} ${styles[toast.tone]}`}>
                        <Icon name={toast.tone === "ok" ? "check" : "warning"} size={19} />
                        <span>{toast.text}</span>
                    </div>
                )}
            </div>
        </ToastContext.Provider>
    );
}

import { useEffect, type JSX, type ReactNode } from "react";
import styles from "./PageHead.module.scss";

/** Überschrift einer Seite, dahinter Hinweise, rechts Knöpfe. Setzt auch den Titel des Tabs. */
export function PageHead({ title, text, tag, children }: { readonly title: string; readonly text?: string; readonly tag?: ReactNode; readonly children?: ReactNode }): JSX.Element {
    useEffect(() => {
        document.title = `${title} · Ballcam`;
    }, [title]);

    return (
        <header className={styles.head}>
            <div>
                <h1>{title}</h1>
                {text && <p>{text}</p>}
            </div>
            {tag}
            {children && <div className={styles.actions}>{children}</div>}
        </header>
    );
}

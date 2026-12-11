import type { JSX, ReactNode } from "react";
import { Icon } from "./Icon";
import styles from "./Note.module.scss";

/** Ein Hinweis in der Seite, blau zur Erklärung, gelb zur Warnung. */
export function Note({ tone = "info", children, action }: { readonly tone?: "info" | "warn"; readonly children: ReactNode; readonly action?: ReactNode }): JSX.Element {
    return (
        <div className={tone === "warn" ? `${styles.note} ${styles.warn}` : styles.note}>
            <Icon name={tone === "warn" ? "warning" : "info"} size={20} />
            <div>{children}</div>
            {action}
        </div>
    );
}

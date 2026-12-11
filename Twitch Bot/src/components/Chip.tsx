import type { JSX, ReactNode } from "react";
import styles from "./Chip.module.scss";

export type ChipTone = "plain" | "red" | "blue" | "green" | "violet" | "warn";

export function Chip({ tone = "plain", title, children }: { readonly tone?: ChipTone; readonly title?: string; readonly children: ReactNode }): JSX.Element {
    return (
        <span className={`${styles.chip} ${styles[tone]}`} title={title}>
            {children}
        </span>
    );
}

import type { JSX } from "react";
import logo from "../assets/logo.webp";
import styles from "./Brand.module.scss";

/** Das N von RL Nexus mit „Ballcam“. `compact` zeigt nur das Zeichen. */
export function Brand({ large = false, compact = false }: { readonly large?: boolean; readonly compact?: boolean }): JSX.Element {
    return (
        <span className={large ? `${styles.brand} ${styles.large}` : styles.brand}>
            <img src={logo} alt={compact ? "Ballcam" : ""} width={54} height={54} />
            {!compact && (
                <span className={styles.text}>
                    <b>
                        Ball<em>cam</em>
                    </b>
                    <small>by RL Nexus</small>
                </span>
            )}
        </span>
    );
}

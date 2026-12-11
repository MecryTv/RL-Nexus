import type { JSX } from "react";
import { LinkButton } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { Panel } from "../../components/Panel";
import styles from "./EpicMissing.module.scss";

/** Ganz oben auf der Übersicht, solange kein Epic-Konto verbunden ist. Auch während des Streams. */
export function EpicMissing(): JSX.Element {
    return (
        <Panel as="section" className={styles.panel} accent="rgb(255 197 61 / 85%)">
            <span className={styles.icon}>
                <Icon name="warning" size={27} />
            </span>
            <div>
                <h2>Verbinde dein Epic-Konto</h2>
                <p>Ohne Epic-Konto kennt Ballcam deinen Rang nicht. Overlay und Rang-Befehle bleiben so lange leer.</p>
            </div>
            <LinkButton variant="primary" href="/api/link/epic">
                Bei Epic anmelden
            </LinkButton>
        </Panel>
    );
}

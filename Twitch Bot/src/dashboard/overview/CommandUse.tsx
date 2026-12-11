import type { JSX } from "react";
import type { IOverview } from "../../../shared/api";
import { Panel } from "../../components/Panel";
import styles from "./CommandUse.module.scss";

/** Die meistbenutzten Befehle des Streams als Balken. */
export function CommandUse({ data, className }: { readonly data: IOverview; readonly className: string }): JSX.Element {
    const most = Math.max(1, ...data.commands.map((command) => command.count));

    return (
        <Panel as="section" className={className}>
            <h2 className={styles.title}>{data.live ? "Befehle in diesem Stream" : "Befehle im letzten Stream"}</h2>
            {data.commands.length === 0 ? (
                <p className={styles.none}>{data.live ? "Noch hat niemand einen Befehl benutzt." : "Niemand hat einen Befehl benutzt."}</p>
            ) : (
                <ul className={styles.list}>
                    {data.commands.map(({ name, count }) => (
                        <li key={name}>
                            <code>!{name}</code>
                            <span className={styles.track} aria-hidden="true">
                                <i style={{ width: `${(count / most) * 100}%` }} />
                            </span>
                            <b>{count}</b>
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    );
}

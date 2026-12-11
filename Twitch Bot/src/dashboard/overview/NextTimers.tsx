import { useEffect, type JSX } from "react";
import { Link } from "react-router-dom";
import type { ITimer } from "../../../shared/api";
import { useLive } from "../../api/useEvents";
import { Panel } from "../../components/Panel";
import { useNow } from "../../components/useNow";
import { formatCountdown } from "../../format";
import { Loading } from "../Loading";
import styles from "./NextTimers.module.scss";

const SHOWN = 4;
/** Wie viele Nachrichten noch fehlen, ändert sich mit jeder im Chat. */
const RELOAD_MS = 20_000;

function missing(count: number): string {
    if (count === 0) return "bereit";

    return count === 1 ? "noch eine Nachricht im Chat" : `noch ${count} Nachrichten im Chat`;
}

/** Was als Nächstes von allein in den Chat geht. */
export function NextTimers({ live, className }: { readonly live: boolean; readonly className: string }): JSX.Element {
    const timers = useLive<readonly ITimer[]>("/api/timers", "timers", "me");
    const { reload } = timers;
    const now = useNow(1000);

    useEffect(() => {
        if (!live) return;

        const timer = window.setInterval(() => document.visibilityState === "visible" && reload(), RELOAD_MS);

        return () => window.clearInterval(timer);
    }, [live, reload]);

    return (
        <Panel as="section" className={className}>
            <h2 className={styles.title}>Nächste Timer</h2>
            <Loading state={timers}>
                {(list) => {
                    if (list.length === 0)
                        return (
                            <p className={styles.none}>
                                Noch kein Timer. <Link to="/timer?neu">Timer anlegen</Link>
                            </p>
                        );

                    const next = list.filter((timer) => timer.enabled).toSorted((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
                    if (next.length === 0) return <p className={styles.none}>Alle Timer sind aus.</p>;
                    if (!live) return <p className={styles.none}>Timer schreiben nur, während du live bist.</p>;

                    return (
                        <ul className={styles.list}>
                            {next.slice(0, SHOWN).map((timer) => (
                                <li key={timer.id}>
                                    <div>
                                        <b>{timer.name}</b>
                                        <small>{missing(timer.missing)}</small>
                                    </div>
                                    <span>{timer.dueAt === null ? "–" : formatCountdown(timer.dueAt - now)}</span>
                                </li>
                            ))}
                        </ul>
                    );
                }}
            </Loading>
        </Panel>
    );
}

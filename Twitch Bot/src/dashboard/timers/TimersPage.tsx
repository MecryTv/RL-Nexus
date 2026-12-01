import { useState, type JSX } from "react";
import { useSearchParams } from "react-router-dom";
import type { ITimer } from "../../../shared/api";
import { ApiError, api } from "../../api/client";
import { useLive } from "../../api/useEvents";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import { Switch } from "../../components/Switch";
import { useToast } from "../../components/Toast";
import { usePlaceholders } from "../commands/own";
import { Loading } from "../Loading";
import { useLimit } from "../me";
import { PageHead } from "../PageHead";
import { TimerPanel } from "./TimerPanel";
import styles from "./TimersPage.module.scss";

/** Die Timer als Karten, bearbeitet wird im Seitenblatt. */
export function TimersPage(): JSX.Element {
    const toast = useToast();
    const [params, setParams] = useSearchParams();
    const timers = useLive<readonly ITimer[]>("/api/timers", "timers");
    const placeholders = usePlaceholders();
    const [busy, setBusy] = useState<number | null>(null);

    const list = timers.data ?? [];
    const limit = useLimit("timers");
    const full = list.length >= limit;
    const editing = list.find((timer) => String(timer.id) === params.get("bearbeiten")) ?? null;
    const creating = params.has("neu") && timers.data !== null;

    const go = (next: Readonly<Record<string, string>>): void => setParams(next, { replace: true });

    const toggle = (timer: ITimer, enabled: boolean): void => {
        setBusy(timer.id);
        api(`/api/timers/${timer.id}`, { method: "PATCH", body: { enabled } })
            .then(() => {
                timers.reload();
                toast(`„${timer.name}“ ist ${enabled ? "an" : "aus"}`);
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(null));
    };

    return (
        <>
            <PageHead title="Timer" text="Schreiben von allein, wenn im Chat genug los ist">
                <Button variant="primary" disabled={full} title={full ? `Mehr als ${limit} Timer gehen nicht` : undefined} onClick={() => go({ neu: "" })}>
                    Neuer Timer
                </Button>
            </PageHead>

            <Loading state={timers}>
                {() =>
                    list.length === 0 ? (
                        <Panel className={styles.empty}>
                            <h2>Noch kein Timer</h2>
                            <p>Zum Beispiel alle 30 Minuten der Link zu deinem Discord, sobald seit dem letzten Mal zehn Nachrichten im Chat standen.</p>
                        </Panel>
                    ) : (
                        <ul className={styles.list}>
                            {list.map((timer) => (
                                <li key={timer.id}>
                                    <Panel className={timer.enabled ? styles.timer : `${styles.timer} ${styles.off}`}>
                                        <div className={styles.head}>
                                            <h2>
                                                <button type="button" onClick={() => go({ bearbeiten: String(timer.id) })}>
                                                    {timer.name}
                                                </button>
                                            </h2>
                                            <Switch bare label={`„${timer.name}“ an`} checked={timer.enabled} disabled={busy === timer.id} onChange={(enabled) => toggle(timer, enabled)} />
                                        </div>
                                        <p>{timer.text}</p>
                                        <div className={styles.foot}>
                                            <Chip tone="blue">alle {timer.everyMin} Min.</Chip>
                                            <Chip>{timer.minMessages > 0 ? `ab ${timer.minMessages} Nachrichten` : "immer"}</Chip>
                                            <Chip>nur live</Chip>
                                        </div>
                                    </Panel>
                                </li>
                            ))}
                        </ul>
                    )
                }
            </Loading>

            <TimerPanel open={editing !== null || creating} timer={editing} placeholders={placeholders} onClose={() => go({})} onChanged={timers.reload} />
        </>
    );
}

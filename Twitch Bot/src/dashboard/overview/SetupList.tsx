import type { JSX, ReactNode } from "react";
import type { IMe } from "../../../shared/api";
import { Button, LinkButton } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { Panel } from "../../components/Panel";
import { useBot } from "../bot";
import styles from "./SetupList.module.scss";

const LEFT = ["", "ein Schritt", "zwei Schritte", "drei Schritte", "vier Schritte"] as const;

interface IStep {
    readonly done: boolean;
    readonly title: string;
    readonly text: string;
    readonly action: ReactNode;
}

/** Was vor dem ersten Stream noch fehlt. */
export function SetupList({ me }: { readonly me: IMe }): JSX.Element | null {
    const bot = useBot();

    const steps: readonly IStep[] = [
        { done: true, title: "Mit Twitch angemeldet", text: me.name, action: null },
        {
            done: me.setup.epic,
            title: "Epic-Konto verbinden",
            text: me.epic ? (me.epic.name ?? "Verbunden") : "Damit der Rang vom richtigen Konto kommt.",
            action: (
                <LinkButton size="sm" variant="primary" href="/api/link/epic">
                    Bei Epic anmelden
                </LinkButton>
            ),
        },
        {
            done: me.setup.botOn,
            title: "Bot einschalten",
            text: "Am besten als Moderator.",
            action: (
                <Button size="sm" busy={bot.busy} onClick={() => bot.change(true)}>
                    Einschalten
                </Button>
            ),
        },
        {
            done: me.setup.obs,
            title: "Overlay in OBS",
            text: "Link als Browserquelle einfügen.",
            action: (
                <LinkButton size="sm" href="/overlays">
                    Karte aussuchen
                </LinkButton>
            ),
        },
    ];

    const done = steps.filter((step) => step.done).length;
    if (done === steps.length) return null;

    return (
        <Panel as="section" className={styles.panel} accent="rgb(0 175 255 / 70%)">
            <div className={styles.head}>
                <h2>Noch {LEFT[steps.length - done]} bis zum ersten Stream</h2>
                <Chip tone="blue">
                    {done} von {steps.length}
                </Chip>
            </div>
            <ol className={styles.list}>
                {steps.map((step, index) => (
                    <li key={step.title} className={step.done ? styles.done : undefined}>
                        {step.done ? <Chip tone="green">Erledigt</Chip> : <Chip>Schritt {index + 1}</Chip>}
                        <b>{step.title}</b>
                        <p>{step.text}</p>
                        {!step.done && step.action}
                    </li>
                ))}
            </ol>
        </Panel>
    );
}

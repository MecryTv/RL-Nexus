import { useState, type JSX, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { AUTH_HINTS, type AuthProblem, type IAuthState } from "../../shared/api";
import { ApiError, SIGNED_OUT, api } from "../api/client";
import { Backdrop } from "../components/Backdrop";
import { Brand } from "../components/Brand";
import { Button, LinkButton } from "../components/Button";
import { Chip } from "../components/Chip";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { Panel } from "../components/Panel";
import { useToast } from "../components/Toast";
import { ShowCase } from "./ShowCase";
import styles from "./LoginPage.module.scss";

/** Die Anmeldung, geteilt nach Entwurf 5. Solange die Beta läuft erst Discord, dann Twitch. */

const SITE = "https://nexus-emb.de";

const HINTS: Readonly<Record<AuthProblem, readonly [title: string, text: string]>> = {
    full: ["Die Beta ist gerade voll", "Sobald wieder ein Platz frei ist, geht es hier weiter. Frag auf dem Support Discord nach."],
    taken: ["Dieses Konto ist schon vergeben", "Dein Discord-Konto gehört schon zu einem anderen Twitch-Kanal. Melde dich mit dem Kanal von damals an."],
    cancelled: ["Die Anmeldung wurde abgebrochen", "Es wurde nichts gespeichert. Versuch es noch einmal."],
    unavailable: ["Die Anmeldung hat nicht geklappt", "Discord oder Twitch antwortet gerade nicht. Versuch es gleich noch einmal."],
    guild: ["Du bist nicht auf dem Support Discord", ""],
    role: ["Dir fehlt die Rolle Beta Tester", ""],
    blocked: ["Du bist für Ballcam gesperrt", "Wenn du das für einen Irrtum hältst, melde dich auf dem Support Discord."],
    paused: ["Dein Zugang ist gerade pausiert", "Dir fehlt im Moment eine der Rollen auf dem Support Discord. Hast du sie wieder, melde dich mit Discord an."],
    held: ["Dein Zugang ist gerade angehalten", "Deine Daten sind noch da. Auf dem Support Discord erfährst du, wie es weitergeht."],
    closed: ["Gerade kommt niemand Neues dazu", "Die Closed Beta nimmt im Moment keine neuen Streamer auf. Schau später wieder vorbei."],
};

type Tone = "active" | "done" | "error" | "locked";

function Step({ tone, number, title, tag, children }: { readonly tone: Tone; readonly number: number; readonly title: string; readonly tag?: ReactNode; readonly children: ReactNode }): JSX.Element {
    return (
        <Panel as="section" className={`${styles.step} ${styles[tone]}`}>
            <div className={styles.head}>
                <span className={styles.number}>{tone === "done" ? <Icon name="check" size={16} strokeWidth={3} /> : number}</span>
                <h2>{title}</h2>
                {tag}
            </div>
            {children}
        </Panel>
    );
}

function Big({ kind, href, children }: { readonly kind: "discord" | "twitch"; readonly href: string; readonly children: ReactNode }): JSX.Element {
    return (
        <a className={`${styles.big} ${styles[kind]}`} href={href}>
            <Icon name={kind === "discord" ? "discord" : "twitchMark"} size={22} />
            {children}
        </a>
    );
}

/** Nur mit npm run demo: hinein ohne Anmeldung. */
function Demo(): JSX.Element {
    const toast = useToast();
    const [busy, setBusy] = useState(false);

    const enter = (): void => {
        setBusy(true);
        api("/api/auth/demo", { method: "POST", body: {} })
            .then(() => window.dispatchEvent(new Event(SIGNED_OUT)))
            .catch((error: unknown) => {
                setBusy(false);
                toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error");
            });
    };

    return (
        <Panel as="section" className={`${styles.step} ${styles.active}`}>
            <div className={styles.head}>
                <h2>Demo</h2>
            </div>
            <p>Ein erfundener Stream, der sich alle anderthalb Minuten wiederholt. Ohne Discord, Twitch und Epic.</p>
            <div className={styles.go}>
                <button type="button" className={`${styles.big} ${styles.twitch}`} disabled={busy} onClick={enter}>
                    Demo ansehen
                </button>
            </div>
        </Panel>
    );
}

/** Wer ein Konto hat, aber gerade keinen Zugang, kann es hier löschen. */
function OwnAccount({ name }: { readonly name: string }): JSX.Element {
    const toast = useToast();
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);

    const remove = (): void => {
        setBusy(true);
        api("/api/auth/account", { method: "DELETE" })
            .then(() => {
                setAsking(false);
                toast("Dein Konto ist gelöscht");
                window.dispatchEvent(new Event(SIGNED_OUT));
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    return (
        <section className={styles.account}>
            <p>
                Zu dir gehört das Konto <b>{name}</b>. Du kannst es auch jetzt löschen.
            </p>
            <Button size="sm" variant="danger" onClick={() => setAsking(true)}>
                Konto löschen
            </Button>
            <ConfirmDialog open={asking} title="Konto löschen?" confirmLabel="Löschen" tone="danger" busy={busy} onCancel={() => setAsking(false)} onConfirm={remove}>
                <p>Overlays, Karten, Befehle, Timer, Streams und Ränge von {name} sind danach weg. Das lässt sich nicht zurücknehmen.</p>
            </ConfirmDialog>
        </section>
    );
}

export function LoginPage({ state }: { readonly state: IAuthState }): JSX.Element {
    const [params] = useSearchParams();
    // Bei offener Beta gibt es keinen Discord-Schritt, der Grund steht dann oben.
    const hint = AUTH_HINTS.find((value) => value === params.get("hinweis")) ?? (state.beta ? undefined : (state.problem ?? undefined));

    // Wohin nach der Anmeldung: der gemerkte Pfad oder die Seite, die gerade aufgerufen wurde.
    const target = params.get("to") ?? (window.location.pathname === "/" ? null : window.location.pathname);
    const to = target === null ? "" : `to=${encodeURIComponent(target)}`;
    const discord = `/api/auth/discord${to && `?${to}`}`;
    const twitch = `/api/auth/twitch${to && `?${to}`}`;
    const other = `/api/auth/discord?again=1${to && `&${to}`}`;

    const problem = state.step === "discord" ? state.problem : null;
    const invite = state.inviteUrl;

    const who = state.discord && (
        <div className={styles.who}>
            {state.discord.avatar ? <img src={state.discord.avatar} alt="" width={40} height={40} /> : <span className={styles.letter}>{state.discord.name.slice(0, 1).toUpperCase()}</span>}
            <div>
                <b>{state.discord.name}</b>
                <small>RL Nexus Support</small>
            </div>
            <LinkButton href={other} size="sm">
                Wechseln
            </LinkButton>
        </div>
    );

    const twitchStep = (
        <>
            <p>Ballcam bekommt keine Rechte an deinem Kanal.</p>
            <div className={styles.go}>
                <Big kind="twitch" href={twitch}>
                    Mit Twitch anmelden
                </Big>
            </div>
        </>
    );

    const locked = (
        <Step tone="locked" number={2} title="Mit Twitch anmelden">
            <p>Geht, sobald Discord bestätigt ist.</p>
        </Step>
    );

    // „Geschlossen“: Wer ohne Discord dazukam, kommt direkt über Twitch zurück.
    const withoutDiscord = state.locked && (
        <p className={styles.alt}>
            Ohne Discord dabei?{" "}
            <a className="u-link" href={twitch}>
                Mit Twitch anmelden
            </a>
        </p>
    );

    const steps = state.demo ? (
        <Demo />
    ) : !state.beta ? (
        <Panel as="section" className={`${styles.step} ${styles.active} ${styles.alone}`}>
            {twitchStep}
        </Panel>
    ) : state.step === "twitch" ? (
        <>
            <Step tone="done" number={1} title="Beta-Zugang bestätigt" tag={state.discord?.role && <Chip tone="green">{state.discord.role}</Chip>}>
                {who}
            </Step>
            <Step tone="active" number={2} title="Mit Twitch anmelden">
                {twitchStep}
            </Step>
        </>
    ) : problem ? (
        <>
            <Step tone="error" number={1} title={HINTS[problem][0]}>
                <p>
                    {problem === "guild"
                        ? "Tritt dem RL Nexus Support Discord bei, dann prüfen wir noch einmal."
                        : problem === "role"
                          ? `Auf dem Support Discord bist du schon. Frag dort nach einem Platz in der Closed Beta, danach geht es hier weiter.${state.account === null ? " Gespeichert haben wir nichts." : ""}`
                          : HINTS[problem][1]}
                </p>
                {who}
                <div className={styles.go}>
                    {invite && (
                        <Big kind="discord" href={invite}>
                            {problem === "guild" ? "Beitreten" : "Zum Support Discord"}
                        </Big>
                    )}
                    <a className={styles.again} href={discord}>
                        Erneut prüfen
                    </a>
                </div>
                {withoutDiscord}
            </Step>
            {locked}
        </>
    ) : (
        <>
            <Step tone="active" number={1} title="Beta-Zugang prüfen">
                <p>Dafür schauen wir nach deinen Rollen auf dem RL Nexus Support Discord.</p>
                <div className={styles.go}>
                    <Big kind="discord" href={discord}>
                        Mit Discord anmelden
                    </Big>
                </div>
                {withoutDiscord}
            </Step>
            {locked}
        </>
    );

    const sub = !state.demo && state.beta && state.step === "twitch" ? "Discord passt. Jetzt noch dein Twitch-Konto." : problem === "guild" || problem === "role" ? "Fast geschafft." : "Melde dich an und bring Rang, Session und Chatbefehle in deinen Stream.";

    return (
        <>
            <Backdrop />
            <div className={styles.page}>
                <ShowCase />
                <main className={styles.panel}>
                    <Brand large />
                    <div>
                        <h1>
                            Dein Rang gehört in den <em>Stream</em>.
                        </h1>
                        <p className={styles.sub}>{sub}</p>
                    </div>
                    {hint && hint !== problem && (
                        <Panel className={`${styles.step} ${styles.error}`}>
                            <div role="alert" className={styles.hint}>
                                <Icon name="warning" size={22} />
                                <div>
                                    <b>{HINTS[hint][0]}</b>
                                    <p>{HINTS[hint][1]}</p>
                                </div>
                            </div>
                        </Panel>
                    )}
                    <div className={styles.steps}>{steps}</div>
                    {state.account !== null && <OwnAccount name={state.account} />}
                    <footer className={styles.foot}>
                        {state.beta && <span>Closed Beta</span>}
                        {invite && (
                            <a href={invite} target="_blank" rel="noreferrer">
                                Support Discord
                            </a>
                        )}
                        <a href={`${SITE}/impressum`} target="_blank" rel="noreferrer">
                            Impressum
                        </a>
                        <a href={`${SITE}/datenschutz`} target="_blank" rel="noreferrer">
                            Datenschutz
                        </a>
                        <span className={styles.note}>Kein Produkt von Psyonix, Epic Games oder Twitch</span>
                    </footer>
                </main>
            </div>
        </>
    );
}

import { useEffect, type JSX } from "react";
import { BrowserRouter } from "react-router-dom";
import type { IAuthState } from "../shared/api";
import { SIGNED_OUT } from "./api/client";
import { useApi } from "./api/useApi";
import { Backdrop } from "./components/Backdrop";
import { Button } from "./components/Button";
import { Panel } from "./components/Panel";
import { ToastProvider } from "./components/Toast";
import { Shell } from "./dashboard/Shell";
import { LoginPage } from "./login/LoginPage";
import styles from "./App.module.scss";

/** Ohne Sitzung die Anmeldung, mit Sitzung das Dashboard. Beides auf jeder Adresse, eine eigene Webseite gibt es nicht. */
export function App(): JSX.Element {
    const auth = useApi<IAuthState>("/api/auth/state");
    const { reload } = auth;

    useEffect(() => {
        window.addEventListener(SIGNED_OUT, reload);

        return () => window.removeEventListener(SIGNED_OUT, reload);
    }, [reload]);

    if (auth.data === null) {
        return (
            <>
                <Backdrop />
                {auth.error && (
                    <div className={styles.center}>
                        <Panel accent="var(--c-red)" cut="lg" className={styles.box}>
                            <h1>Ballcam antwortet nicht</h1>
                            <p>{auth.error.message}</p>
                            <Button variant="primary" onClick={reload}>
                                Noch einmal versuchen
                            </Button>
                        </Panel>
                    </div>
                )}
            </>
        );
    }

    return (
        <BrowserRouter>
            <ToastProvider>{auth.data.step === "in" ? <Shell /> : <LoginPage state={auth.data} />}</ToastProvider>
        </BrowserRouter>
    );
}

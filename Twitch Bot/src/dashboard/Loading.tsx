import type { JSX, ReactNode } from "react";
import type { IApiState } from "../api/useApi";
import { Button } from "../components/Button";
import styles from "./Loading.module.scss";

/** Zeigt die Daten, sobald sie da sind. Ein späterer Fehler lässt den alten Stand stehen. */
export function Loading<T>({ state, children }: { readonly state: IApiState<T>; readonly children: (data: T) => ReactNode }): JSX.Element {
    if (state.data !== null) return <>{children(state.data)}</>;

    return (
        <div className={styles.box} role="status">
            {state.error ? (
                <>
                    <p>{state.error.message}</p>
                    <Button size="sm" onClick={state.reload}>
                        Noch einmal versuchen
                    </Button>
                </>
            ) : (
                <p>Lädt …</p>
            )}
        </div>
    );
}

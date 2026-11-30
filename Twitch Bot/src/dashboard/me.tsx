import { createContext, useContext, type JSX, type ReactNode } from "react";
import type { IMe } from "../../shared/api";

interface IMeContext {
    readonly me: IMe | null;
    readonly reload: () => void;
}

const MeContext = createContext<IMeContext>({ me: null, reload: () => undefined });

/** Das eigene Konto, vom Shell einmal geladen. */
// oxlint-disable-next-line react/only-export-components -- Hook und Anbieter gehören zusammen.
export function useMe(): IMeContext {
    return useContext(MeContext);
}

export function MeProvider({ me, reload, children }: IMeContext & { readonly children: ReactNode }): JSX.Element {
    return <MeContext.Provider value={{ me, reload }}>{children}</MeContext.Provider>;
}

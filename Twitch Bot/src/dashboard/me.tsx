import { createContext, useContext, type JSX, type ReactNode } from "react";
import type { ILimits, IMe } from "../../shared/api";

interface IMeContext {
    readonly me: IMe | null;
    readonly reload: () => void;
}

const USUAL: ILimits = { overlays: 5, cards: 5, images: 10, commands: 50, categories: 15, placeholders: 20, quotes: 200, timers: 10 };

const MeContext = createContext<IMeContext>({ me: null, reload: () => undefined });

/** Das eigene Konto, vom Shell einmal geladen. */
// oxlint-disable-next-line react/only-export-components -- Hook und Anbieter gehören zusammen.
export function useMe(): IMeContext {
    return useContext(MeContext);
}

/** Eine Grenze, wie sie das Admin Dashboard eingestellt hat. Bis das Konto geladen ist, gilt der übliche Wert. */
// oxlint-disable-next-line react/only-export-components -- Hook und Anbieter gehören zusammen.
export function useLimit(key: keyof ILimits): number {
    return useMe().me?.limits[key] ?? USUAL[key];
}

export function MeProvider({ me, reload, children }: IMeContext & { readonly children: ReactNode }): JSX.Element {
    return <MeContext.Provider value={{ me, reload }}>{children}</MeContext.Provider>;
}

import { useCallback, useSyncExternalStore } from "react";

/** Ob eine Medienabfrage gerade zutrifft. */
export function useMedia(query: string): boolean {
    const subscribe = useCallback(
        (changed: () => void) => {
            const list = window.matchMedia(query);

            list.addEventListener("change", changed);

            return () => list.removeEventListener("change", changed);
        },
        [query],
    );

    return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

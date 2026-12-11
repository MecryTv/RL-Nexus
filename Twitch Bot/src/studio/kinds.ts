import { ELEMENTS, type ElementKind } from "../../shared/studio";
import type { IconName } from "../components/Icon";

const ICONS: Readonly<Partial<Record<ElementKind, IconName>>> = { text: "text", shape: "shape", image: "image" };

/** Das Symbol eines Bausteins in Listen. */
export const kindIcon = (kind: ElementKind): IconName => ICONS[kind] ?? (ELEMENTS[kind].group === "stream" ? "stats" : "rank");

/** Die Fläche zum Anfassen auf der Bühne, zum Hinspringen. */
export const hitId = (id: string): string => `baustein-${id}`;

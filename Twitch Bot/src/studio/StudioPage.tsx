import type { JSX } from "react";
import { Navigate, useParams } from "react-router-dom";
import type { ICard, IOverview } from "../../shared/api";
import { useApi } from "../api/useApi";
import { useLive } from "../api/useEvents";
import { Backdrop } from "../components/Backdrop";
import { Loading } from "../dashboard/Loading";
import { useMe } from "../dashboard/me";
import { Studio } from "./Studio";

/** /karten/<id>, ohne Seitenleiste. Die Karte wird einmal geladen, danach gilt, was im Studio steht. */
export function StudioPage(): JSX.Element {
    const { id } = useParams();
    const { me } = useMe();
    const cards = useApi<readonly ICard[]>("/api/cards");
    const overview = useLive<IOverview>("/api/overview", "overview");

    if (cards.data === null || overview.data === null || me === null) {
        return (
            <>
                <Backdrop />
                {cards.error ? <Loading state={cards}>{() => null}</Loading> : <Loading state={{ ...overview, data: null }}>{() => null}</Loading>}
            </>
        );
    }

    const card = cards.data.find((one) => String(one.id) === id);
    if (!card) return <Navigate to="/overlays" replace />;

    return <Studio key={card.id} card={card} overview={overview.data} streamer={me.name} />;
}

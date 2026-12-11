import type { JSX } from "react";
import type { ISetup } from "../../../shared/api";
import { Button } from "../../components/Button";
import { Note } from "../../components/Note";
import { useBot } from "../bot";

/** Sagt, wenn mit dem Bot im Chat etwas fehlt. Kleiner als der Hinweis zu Epic, Ränge und Overlay laufen ja. */
export function BotHint({ setup }: { readonly setup: ISetup }): JSX.Element | null {
    const bot = useBot();

    if (!setup.botOn) {
        return (
            <Note
                action={
                    <Button size="sm" busy={bot.busy} onClick={() => bot.change(true)}>
                        Einschalten
                    </Button>
                }
            >
                Der Bot ist noch nicht in deinem Chat. Befehle und Timer laufen erst, wenn du ihn einschaltest.
            </Note>
        );
    }

    if (!setup.botSignedIn) return <Note tone="warn">Der Bot ist gerade nicht erreichbar. Ränge und Overlay laufen weiter, im Chat bleibt es still.</Note>;
    if (setup.botMod === false) {
        return (
            <Note tone="warn">
                Der Bot ist kein Moderator in deinem Kanal, einige Befehle schweigen. Schreib <b>/mod {setup.botLogin}</b> in deinen Chat.
            </Note>
        );
    }

    return null;
}

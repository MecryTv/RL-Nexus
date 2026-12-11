/**
 * Prüft Team Move ohne Discord und ohne Datenbank: Einstellungen, Zielwahl, wer
 * annehmen darf, die Menüs ab 26 Teams und den ganzen Ablauf mit einem
 * nachgebauten Server.
 *
 *   npm run check:teammove
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { ChannelType, Collection, Guild, PermissionFlagsBits, PermissionsBitField, VoiceState } from "discord.js";
import BotClient from "../client/BotClient";
import { MoveAskMessage, MoveChooseMessage, MoveId, MoveMenus, ReadMoveId } from "../builder/TeamMoveView";
import { DefaultTeamMove, TeamMoveOf } from "../constants/TeamMove";
import { DefaultTeamSettings } from "../constants/Teams";
import TeamService, { NormalizeTeamSettings } from "../services/TeamService";
import TeamMoveService from "../services/TeamMoveService";
import { CheckMove } from "../routes/DashboardApiTeams";
import { MayDecide, MoveBlocker, TargetVoice } from "../services/teams/TeamMove";
import { ITeam, ITeamMoveSettings } from "../interfaces/services/teams/ITeams";

const GUILD = "90071992547409951";
const WAIT = "90071992547409960";
const ALPHA_1 = "90071992547409961";
const ALPHA_2 = "90071992547409962";
const CATEGORY = "90071992547409963";
const TEXT = "90071992547409964";
const MAX = "1001";
const LEA = "1002";
const TOM = "1003";
const FREMD = "1004";

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

const pause = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

interface IFakeMessage {
    channelId: string;
    text: string;
    deleted: boolean;
    edit(payload: unknown): Promise<void>;
    delete(): Promise<void>;
}

function Json(payload: unknown): string {
    return JSON.stringify((payload as { components: { toJSON(): unknown }[] }).components.map((part) => part.toJSON()));
}

/** Ein Server mit Warte-Voice, zwei Team-Voices in einer Kategorie und einem Textkanal. */
function World() {
    const messages: IFakeMessage[] = [];
    const states = new Collection<string, { channelId: string }>();
    const members = new Collection<string, any>();
    const channels = new Collection<string, any>();
    const moves: string[] = [];
    const world = { messages, states, moves, denied: new Set<string>(), mute: new Set<string>(), moveError: null as Error | null };

    const channel = (id: string, type: ChannelType, parentId: string | null, rawPosition: number) => {
        const entry = {
            id,
            type,
            parentId,
            rawPosition,
            userLimit: 0,
            get members() {
                return members.filter((member) => states.get(member.id)?.channelId === id);
            },
            permissionsFor: () => new PermissionsBitField(world.denied.has(id) ? [PermissionFlagsBits.ViewChannel] : [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.MoveMembers]),
            isSendable: () => type !== ChannelType.GuildCategory,
            isVoiceBased: () => type === ChannelType.GuildVoice,
            send: async (payload: unknown) => {
                if (world.mute.has(id)) throw new Error("Missing Permissions");

                const message: IFakeMessage = {
                    channelId: id,
                    text: Json(payload),
                    deleted: false,
                    async edit(next) {
                        if (this.deleted) throw new Error("Unknown Message");
                        this.text = Json(next);
                    },
                    async delete() {
                        this.deleted = true;
                    },
                };

                messages.push(message);

                return message;
            },
        };

        channels.set(id, entry);
    };

    channel(WAIT, ChannelType.GuildVoice, null, 0);
    channel(ALPHA_1, ChannelType.GuildVoice, CATEGORY, 1);
    channel(ALPHA_2, ChannelType.GuildVoice, CATEGORY, 2);
    channel(CATEGORY, ChannelType.GuildCategory, null, 0);
    channel(TEXT, ChannelType.GuildText, CATEGORY, 0);

    const guild = { id: GUILD, channels: { cache: channels }, voiceStates: { cache: states }, members: { cache: members, me: { id: "bot" } } } as unknown as Guild;
    const join = (id: string, channelId: string | null, bot = false) => {
        if (!members.has(id)) {
            members.set(id, {
                id,
                displayName: id === LEA ? "Lea" : id,
                user: { bot },
                voice: {
                    get channelId() {
                        return states.get(id)?.channelId ?? null;
                    },
                    setChannel: async (target: string) => {
                        await pause(1);
                        if (world.moveError) throw world.moveError;
                        moves.push(`${id}>${target}`);
                        states.set(id, { channelId: target });
                    },
                },
            });
        }

        if (channelId) states.set(id, { channelId });
        else states.delete(id);
    };

    return { ...world, state: world, guild, channels, members, join };
}

function Team(id: number, name: string, over: Partial<ITeam> = {}): ITeam {
    return {
        id,
        name,
        channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [ALPHA_1, ALPHA_2] },
        players: [{ discordId: LEA, role: "coach" }, { discordId: TOM, role: "player" }, { discordId: null, role: "player" }],
        ...over,
    } as ITeam;
}

/** Der Dienst mit nachgebautem Bot; Klicks laufen wie echte Interaktionen. */
function Setup(move: Partial<ITeamMoveSettings> = {}, resultMs = 20) {
    const world = World();
    const config = {
        modules: ["teams"],
        move: { ...DefaultTeamMove(), enabled: true, waitChannelId: WAIT, ...move } as ITeamMoveSettings,
        teams: [Team(1, "Team Alpha"), Team(2, "Team Nova", { channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [] } })],
    };
    const client = {
        databaseService: { Ready: true },
        settings: { Of: async () => ({ modules: config.modules }) },
        teamService: { Settings: async () => ({ move: config.move }), Teams: async () => config.teams },
    } as unknown as BotClient;
    const service = new TeamMoveService(client, resultMs);
    const voice = async (id: string, channelId: string | null) => {
        const before = world.states.get(id)?.channelId ?? null;

        world.join(id, channelId);
        await service.Voice({ channelId: before } as VoiceState, { channelId, guild: world.guild, member: world.members.get(id) } as unknown as VoiceState);
    };
    /** Klickt in der Nachricht das Element, dessen Custom-ID mit der Aktion anfängt. */
    const click = async (userId: string, message: IFakeMessage, action: string, value?: number, customId?: string) => {
        const id = customId ?? new RegExp(`"custom_id":"(tmove:${action}:[^"]+)"`).exec(message.text)?.[1];
        const notes: string[] = [];

        if (!id) throw new Error(`Kein ${action} in: ${message.text}`);

        await service.Handle({
            customId: id,
            user: { id: userId },
            guild: world.guild,
            member: world.members.get(userId) ?? { displayName: userId },
            message,
            values: [String(value)],
            isStringSelectMenu: () => value !== undefined,
            reply: async (payload: unknown) => void notes.push(Json(payload)),
            followUp: async (payload: unknown) => void notes.push(Json(payload)),
            deferUpdate: async () => undefined,
        } as never);

        return notes.join();
    };
    const open = () => world.messages.filter((message) => !message.deleted);

    // Lea sitzt im zweiten Team-Voice.
    world.join(LEA, ALPHA_2);

    return { world, config, service, voice, click, open };
}

function checkSettings(): void {
    console.log("\n  — Einstellungen —");

    const base = DefaultTeamMove();

    check("Vorgabe: aus, mit Annahme, 2 Minuten", JSON.stringify(base) === JSON.stringify({ enabled: false, waitChannelId: null, mode: "accept", timeoutSeconds: 120 }));
    check("Alte Daten ohne move bekommen die Vorgabe", JSON.stringify(NormalizeTeamSettings({ channelId: null }).move) === JSON.stringify(base));
    check("Ohne Zeile ebenso", JSON.stringify(NormalizeTeamSettings(null).move) === JSON.stringify(base));

    const stored = { enabled: true, waitChannelId: WAIT, mode: "auto", timeoutSeconds: 600 };

    check("Gespeichertes bleibt", JSON.stringify(NormalizeTeamSettings({ move: stored }).move) === JSON.stringify(stored));

    const broken = NormalizeTeamSettings({ move: { enabled: "ja", waitChannelId: "abc", mode: "x", timeoutSeconds: 90 } }).move;

    check("Unsinn wird zur Vorgabe", JSON.stringify(broken) === JSON.stringify(base), JSON.stringify(broken));
    check("Über der Grenze gilt die längste erlaubte Zeit darunter", TeamMoveOf({ timeoutSeconds: 600 }, base, 400).timeoutSeconds === 300);

    const service = new TeamService({} as BotClient);
    const { guild } = World();
    const clean = (move: unknown, previous = DefaultTeamSettings()) => service.CleanSettings(guild, { move }, previous).move;

    check("Speichern übernimmt einen Sprachkanal", clean({ ...stored }).waitChannelId === WAIT);
    check("Ein Textkanal taugt nicht als Warte-Voice", clean({ waitChannelId: TEXT }).waitChannelId === null);
    check("Ohne move bleibt alles beim alten", clean(undefined, { ...DefaultTeamSettings(), move: { ...base, enabled: true } }).enabled);

    // Wie beim Speichern im Dashboard: prüfen, säubern, als JSON ablegen, wieder lesen.
    CheckMove(guild, stored, null);

    const saved = service.CleanSettings(guild, { move: stored }, DefaultTeamSettings());
    const loaded = NormalizeTeamSettings(JSON.parse(JSON.stringify(saved))).move;

    check("Speichern und Laden über das Dashboard behält move", JSON.stringify(loaded) === JSON.stringify(stored), JSON.stringify(loaded));
}

function checkTarget(): void {
    console.log("\n  — Zielwahl —");

    const world = World();
    const list = Team(1, "A");
    const category = Team(2, "B", { channels: { kind: "category", categoryId: CATEGORY, textIds: [], voiceIds: [] } });
    const target = (team: ITeam) => TargetVoice(world.guild, team, WAIT)?.id ?? null;

    check("Alle leer: kein Ziel", target(list) === null && target(category) === null);

    world.join("bot1", ALPHA_1, true);
    check("Bots zählen nicht", target(list) === null);

    world.join(LEA, ALPHA_1);
    world.join(TOM, ALPHA_2);
    world.join(FREMD, ALPHA_2);
    check("Der Voice mit den meisten Spielern", target(list) === ALPHA_2);
    check("Bei einer Kategorie ihre Sprachkanäle", target(category) === ALPHA_2);
    check("Der Warte-Voice ist nie das Ziel", TargetVoice(world.guild, list, ALPHA_2)?.id === ALPHA_1);
    check("Kategorie ohne ID: kein Ziel", target(Team(3, "C", { channels: { kind: "category", categoryId: null, textIds: [], voiceIds: [ALPHA_2] } })) === null);

    const full = world.channels.get(ALPHA_2);

    full.userLimit = 2;
    check("Voll", MoveBlocker(world.guild, full) === "full");
    world.state.denied.add(ALPHA_2);
    check("Ohne Rechte", MoveBlocker(world.guild, full) === "rights");
}

function checkRightsAndMenus(): void {
    console.log("\n  — Wer annehmen darf, Menüs —");

    const team = Team(1, "A");

    check("Jede Aufgabe im Kader darf", MayDecide(team, LEA) && MayDecide(team, TOM));
    check("Wer nicht im Kader steht, nicht", !MayDecide(team, FREMD));

    const teams = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index + 1, name: `Team ${index + 1}` }));

    check("25 Teams: ein Menü", MoveMenus(teams(25)).length === 1 && MoveMenus(teams(25))[0]!.placeholder === "Team wählen");

    const split = MoveMenus(teams(41));

    check("41 Teams: „Teams 1 – 25“ und „Teams 26 – 41“", split.map((menu) => menu.placeholder).join("|") === "Teams 1 – 25|Teams 26 – 41");
    check("Kein Team geht verloren", split.flatMap((menu) => menu.teams).length === 41);

    const most = Json(MoveChooseMessage({ userId: MAX, token: "t" }, teams(200)));

    check("200 Teams passen in eine Nachricht", (most.match(/"custom_id":"tmove:pick:/g) ?? []).length === 8);
    check("Die Custom-ID liest sich zurück", ReadMoveId(MoveId("pick", { userId: MAX, token: "t" }, 3))?.userId === MAX);
    check("Fremde Custom-IDs nicht", ReadMoveId("teams:menu") === null);
    check("Die Anfrage pingt niemanden", MoveAskMessage({ userId: MAX, token: "t" }, "A", 0).allowedMentions.users.length === 0);
}

async function checkFlow(): Promise<void> {
    console.log("\n  — Ablauf —");

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        check("Wer den Warte-Voice betritt, wird in dessen Chat gefragt", open().length === 1 && prompt.channelId === WAIT && prompt.text.includes("Team Move") && prompt.text.includes("Team Alpha"));
        check("Ein Fremder darf nicht wählen", (await click(FREMD, prompt, "pick", 1)).includes("Das ist die Auswahl von") && open().length === 1);

        const pickId = /"custom_id":"(tmove:pick:[^"]+)"/.exec(prompt.text)![1]!;

        await Promise.all([click(MAX, prompt, "pick", 1), click(MAX, prompt, "pick", 1, pickId)]);

        const ask = world.messages[1]!;

        check("Doppelklick: nur eine Anfrage, im Chat des vollsten Team-Voice", open().length === 2 && ask.channelId === ALPHA_2 && ask.text.includes("Jemand klopft an"));
        check("Der Warteraum zeigt „Warte auf“", prompt.text.includes("Warte auf Team Alpha"));
        check("Ein Nicht-Mitglied darf nicht annehmen", (await click(FREMD, ask, "accept")).includes("Annehmen dürfen nur Teammitglieder") && !world.moves.length);
        check("Auch nicht ablehnen", (await click(FREMD, ask, "deny")).includes("Ablehnen dürfen nur Teammitglieder") && !ask.deleted);

        await Promise.all([click(LEA, ask, "accept"), click(TOM, ask, "accept")]);

        check("Zwei nehmen gleichzeitig an: einmal verschoben", world.moves.join() === `${MAX}>${ALPHA_2}`, world.moves.join());
        check("Beide Nachrichten zeigen das Ergebnis", [prompt, ask].every((message) => message.text.includes("Verschoben") && message.text.includes("Angenommen von")));

        await pause(40);
        check("Das Ergebnis verschwindet wieder", open().length === 0);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;
        const acceptId = /"custom_id":"(tmove:accept:[^"]+)"/.exec(ask.text)![1]!;

        await voice(MAX, null);
        check("Warteraum verlassen: beide Nachrichten weg", open().length === 0);
        check("Annehmen danach verschiebt nicht", (await click(LEA, ask, "accept", undefined, acceptId)).includes("nicht mehr offen") && !world.moves.length);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        // Weg, aber das Ereignis ist noch nicht da.
        world.join(MAX, null);
        await click(LEA, world.messages[1]!, "accept");
        check("Nicht mehr im Warteraum beim Annehmen: abgebrochen", open().length === 0 && !world.moves.length);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        await click(MAX, prompt, "pick", 1);

        const ask = world.messages[1]!;
        const oldAccept = /"custom_id":"(tmove:accept:[^"]+)"/.exec(ask.text)![1]!;

        await click(TOM, ask, "deny");
        check("Abgelehnt: neue Auswahl, Anfrage weg", ask.deleted && prompt.text.includes("Abgelehnt") && prompt.text.includes("Anderes Team wählen"));
        check("Der alte Knopf zählt nicht mehr", (await click(LEA, ask, "accept", undefined, oldAccept)).includes("nicht mehr offen") && !world.moves.length);

        await click(MAX, prompt, "pick", 2);
        check("Leeres Team: „Niemand da“, kein Verschieben", prompt.text.includes("Niemand da") && !world.moves.length && open().length === 1);

        await click(MAX, prompt, "cancel");
        check("Abbrechen löscht die Nachricht", open().length === 0);
    }

    {
        const { world, voice, click, open } = Setup({ mode: "auto" });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Automatisch: sofort verschoben", world.moves.join() === `${MAX}>${ALPHA_2}` && world.messages.length === 1 && world.messages[0]!.text.includes("Verschoben"));

        // Das eigene Verschieben kommt als Ereignis zurück und darf das Ergebnis nicht löschen.
        await voice(MAX, ALPHA_2);
        check("Das Ergebnis bleibt erst stehen", open().length === 1);
    }

    {
        const { world, voice, click } = Setup({ mode: "auto" });

        world.state.denied.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Fehlende Rechte: „Verschieben nicht möglich“", world.messages[0]!.text.includes("Verschieben nicht möglich") && !world.moves.length);
    }

    {
        const { world, voice, click } = Setup({ mode: "auto" });

        world.state.moveError = new Error("kaputt");
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Discord lehnt das Verschieben ab: ebenso", world.messages[0]!.text.includes("Verschieben nicht möglich"));
    }

    {
        const { world, voice, click } = Setup();

        world.state.mute.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Im Team-Chat darf der Bot nicht schreiben: ebenso", world.messages[0]!.text.includes("Verschieben nicht möglich"));
    }

    {
        const { world, voice, open } = Setup();

        world.state.mute.add(WAIT);
        await voice(MAX, WAIT);
        check("Im Warteraum darf der Bot nicht schreiben: still, kein Fehler", open().length === 0);
    }

    {
        // 0,05 Sekunden statt einer Minute.
        const { world, voice, click, open } = Setup({ timeoutSeconds: 0.05 });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await pause(90);
        check("Keine Reaktion: „Keine Antwort“, Anfrage weg", open().length === 1 && world.messages[0]!.text.includes("Keine Antwort") && world.messages[1]!.deleted);
    }

    {
        const { config, voice, open } = Setup();

        config.modules = [];
        await voice(MAX, WAIT);
        config.modules = ["teams"];
        config.move.enabled = false;
        await voice(TOM, WAIT);
        check("Modul oder Team Move aus: keine Nachricht", open().length === 0);
    }
}

async function main(): Promise<void> {
    checkSettings();
    checkTarget();
    checkRightsAndMenus();
    await checkFlow();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();

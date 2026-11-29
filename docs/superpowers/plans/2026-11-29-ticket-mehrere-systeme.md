# Ticket System: mehrere Systeme und Fragen per Modal, Umsetzungsplan (W-0156)

> **Für ausführende Agenten:** Pflicht-Skill: superpowers:subagent-driven-development (empfohlen) oder superpowers:executing-plans, Aufgabe für Aufgabe. Schritte nutzen Checkboxen (`- [ ]`).

**Ziel:** Ein Server kann mehrere Ticket-Systeme haben, und jedes Thema kann vor dem Öffnen bis zu 5 Fragen in einem Discord-Modal stellen, bearbeitbar im Bot-Dashboard und in `/ticket setup`.

**Architektur:** Neue Tabelle `ticket_systems` (eine Zeile je System, Config als JSON) ersetzt das Lesen von `ticket_settings`; `tickets` bekommt `system_id` und `answers`. Der TicketService arbeitet überall mit einem `ITicketSystem` statt der einen Server-Config. Die Fragen-Logik (Prüfen, Modal bauen, Antworten lesen, Antworten formatieren) liegt rein und testbar in einer eigenen Datei; Dashboard und Discord-Assistent bauen darauf auf.

**Technik:** TypeScript, discord.js 14.27 (`LabelBuilder`, `FileUploadBuilder`, `RadioGroupBuilder`, `CheckboxGroupBuilder`, `CheckboxBuilder`, `TextDisplayBuilder`), MariaDB über `Model`, Bot-Dashboard ohne Framework (`src/dashboard/client`), Studio-Hülle `layout/Studio.ts`.

**Spec:** `docs/superpowers/specs/2026-11-29-ticket-mehrere-systeme-design.md` (abgesegnet am 29.11.2026). Entwürfe: `.works/tasks/W-0156-ticket-system-mehrere-systeme-je-server/design/` (Runde 1: B + F2, Runde 2: S1 + D1). Entscheidungen E1 bis E4 in `decisions.md` derselben Aufgabe.

Pfade unten ohne Vorsilbe gelten in `Discord Bot/src/`. Prüfbefehle laufen in `Discord Bot/` (`npm run …`), solche mit „Admin:“ in `Admin Dashboard/`.

## Global Constraints

- Zweig `feature/w-0156-ticket-system-mehrere-systeme`, Commits mit `W-0156` in der Nachricht, unter dem Git-Account des Nutzers, **ohne** `Co-Authored-By`-Zeile.
- Kein Prettier über bestehende Dateien. Neue Dateien höchstens mit `--tab-width 4 --print-width 200`.
- Alle Texte Deutsch, Du-Form, im Ton der bestehenden Ticket-Texte. Keine Gedankenstriche als Stilmittel in neuen Texten.
- Grenzen: höchstens **5** Felder je Thema; Frage **45** Zeichen; Beschreibung **100**; Platzhalter **100**; Kurzname **32**; Modal-Titel **45**; System-Name **40**; Einträge einer Auswahlliste **25**; Einträge bei Einfach-/Mehrfachauswahl so viele, wie die discord.js-Builder zulassen (Konstante `CHOICE_GROUP_MAX`, Wert beim Bauen aus der Builder-Validierung übernehmen).
- Neue Grenze von RL Nexus: `def("maxSystems", "Ticket-Systeme je Server", null, 3, 1, 10, true, true)`, gleichlautend in `constants/ModuleSettings.ts` und `Admin Dashboard/shared/botModuleSettings.ts`.
- customIds: `ticket:open:<systemId>:<optionId>` (Knopf), `ticket:open:<systemId>` (Menü, value = optionId), `ticket:dm:<systemId>`, `ticket:ask:<systemId>:<optionId>` (Modal). Alte Formate `ticket:open:<optionId>`, `ticket:open`, `ticket:dm` landen im ersten System des Servers (kleinste `position`, dann kleinste `id`). `ticket:dmopt:<guildId>` bleibt und meint das ModMail-System des Servers.
- Höchstens ein System je Server mit Kontaktweg ModMail; ein Forum gehört höchstens einem System; das letzte System eines Servers lässt sich nicht löschen.
- Transcripts gelöschter Systeme sehen nur „Server verwalten“ und Moderatoren (E3).
- Fragetexte mit Treffern der Regex `SENSITIVE` (heute `services/ApplyService.ts:109`) werden abgelehnt.
- Tests gegen Discord nur auf dem Dev-Server `1162553851187040326`. DB-Prüfungen im Hauptordner (Worktrees haben keine `.env`).
- Vor dem Merge laufen **alle** `check:*` aus `Discord Bot/package.json` plus `typecheck` und `build`, dazu Admin: `check`, `check:db`, `typecheck`.

## Review Focus

1. **Ein altes Panel in Discord wird nach dem Update geklickt** (`ticket:open:support`): es öffnet im ersten System, statt einen Fehler zu zeigen. Test in Aufgabe 3.
2. **Das Modal wird abgeschickt, nachdem ein Admin die Fragen oder das Thema geändert hat:** Antworten auf nicht mehr vorhandene Fragen fallen weg, ein gelöschtes Thema gibt eine klare Absage, nie einen Absturz. Tests in Aufgabe 4 (`ReadAnswers`) und Aufgabe 6.
3. **Zwischen Modal-Öffnen und Absenden wird der User gesperrt oder erreicht die Grenze:** beim Absenden prüft `Gate` erneut und lehnt ab. Test in Aufgabe 6.
4. **Eine hochgeladene Datei ist größer als die Upload-Grenze des Servers, oder fünf lange Antworten sprengen die Nachricht:** Datei steht als Name mit Hinweis im Ticket, Antworten werden gekürzt, die Eröffnung kommt trotzdem. Tests in Aufgabe 4 (`FilePlan`, `AnswerLines`).
5. **Ein System wird gelöscht, während sein Panel steht und Tickets offen sind:** Panel verschwindet, offene Tickets funktionieren bis zum Schließen, danach verschwindet die Zeile. Test in Aufgabe 5.

---

### Aufgabe 1: Tabelle, Typen und Model der Systeme

**Dateien:**
- Create: `database/migrations/063_ticket_systems.sql`
- Create: `models/TicketSystems.ts`
- Modify: `constants/Database.ts` (`TABLES.ticketSystems = "ticket_systems"`)
- Modify: `services/DatabaseService.ts:152-201` (Verbindungsaufbau aus `Migrate()` in `RunScript` herausziehen)
- Modify: `interfaces/services/tickets/ITicket.ts`, `constants/Tickets.ts`, `models/Tickets.ts`, `client/BotClient.ts:346`
- Modify: `Admin Dashboard/shared/backups.ts:101` (neben `ticket_settings`), `Admin Dashboard/shared/userdata.ts` (Quelle `tickets.answers`; `ticket_systems.config` in `USERDATA_IGNORED`: „Einstellungen eines Ticket-Systems, keine Daten über eine Person“)
- Test: `scripts/CheckTickets.ts` (`checkDatabase`, `cleanup`)

**Interfaces:**
- Produces:
  - `type QuestionKind = "short" | "long" | "select" | "radio" | "checkboxes" | "checkbox" | "file" | "info"`
  - `interface ITicketChoice { label: string; emoji: string | null; description: string }`
  - `interface ITicketQuestion { id: string; kind: QuestionKind; label: string; description: string; placeholder: string; required: boolean; min: number; max: number; multiple: boolean; choices: ITicketChoice[]; short: string }`
  - `interface ITicketAnswer { id: string; label: string; value: string | string[] | boolean; files?: string[] }`
  - `ITicketOption` + `questions: ITicketQuestion[]`, `modalTitle: string | null`
  - `interface ITicketSystem extends ITicketConfig { id: number; guildId: string; name: string; emoji: string | null; position: number; deletedAt: Date | null }`
  - `ITicket` + `systemId: number`, `answers: ITicketAnswer[]`
  - `TicketSystems`: `List(guildId: string): Promise<ITicketSystem[]>` (ohne gelöschte, nach `position, id`), `Get(id: number): Promise<ITicketSystem | null>` (auch gelöschte), `First(guildId: string): Promise<ITicketSystem>` (legt bei leerem Server „Support“/„🎫“ an), `ModMailOf(guildId: string): Promise<ITicketSystem | null>`, `Insert(guildId: string, system: ITicketConfig & { name: string; emoji: string | null }): Promise<ITicketSystem>` (position = höchste + 1), `Save(system: ITicketSystem): Promise<void>`, `MarkDeleted(id: number): Promise<void>`, `Purge(id: number): Promise<void>`, `ModMailGuilds(): Promise<string[]>`
  - `Tickets.Create(guildId, systemId: number, optionId, code, openerId, openerCode, contact, answers: ITicketAnswer[] = [])`, `Tickets.CountsBySystem(guildId: string): Promise<Map<number, { open: number; total: number }>>`
  - `DatabaseService.RunScript(sql: string): Promise<void>`
  - `client.ticketSystems: TicketSystems`

- [ ] **Schritt 1: Prüfungen in `checkDatabase` schreiben**

```ts
// Ein Server von vorher: eine Zeile in ticket_settings, ein Ticket ohne System.
await db.Write("INSERT INTO ticket_settings (guild_id, config) VALUES (?, ?)", [LEGACY, JSON.stringify({ ...DefaultConfig(), contact: "modmail" })]);
const old = await client.tickets.Create(LEGACY, 0, "support", "SUP", USER, null, "direct");
await db.Write("UPDATE tickets SET system_id = NULL WHERE id = ?", [old.id]);
await client.databaseService.RunScript(readFileSync(MIGRATION_063, "utf8"));
const moved = await client.ticketSystems.List(LEGACY);
check("Umzug: aus ticket_settings wird genau ein System „Support“", moved.length === 1 && moved[0].name === "Support" && moved[0].emoji === "🎫" && moved[0].contact === "modmail");
check("Umzug: das alte Ticket zeigt auf das neue System", (await client.tickets.Get(old.id))?.systemId === moved[0].id);
await client.databaseService.RunScript(readFileSync(MIGRATION_063, "utf8"));
check("Umzug darf doppelt laufen", (await client.ticketSystems.List(LEGACY)).length === 1);
check("Ein leerer Server bekommt beim ersten Lesen ein System", (await client.ticketSystems.First(GUILD)).name === "Support" && (await client.ticketSystems.List(GUILD)).length === 1);
const second = await client.ticketSystems.Insert(GUILD, { ...DefaultConfig(), name: "Bewerbungen", emoji: "📝" });
check("Reihenfolge nach position", (await client.ticketSystems.List(GUILD)).map((s) => s.name).join() === "Support,Bewerbungen");
await client.ticketSystems.MarkDeleted(second.id);
check("Gelöschte fehlen in List, Get findet sie", (await client.ticketSystems.List(GUILD)).length === 1 && (await client.ticketSystems.Get(second.id))?.deletedAt instanceof Date);
check("ModMail-Server aus ticket_systems", (await client.ticketSystems.ModMailGuilds()).includes(LEGACY) && (await client.ticketSystems.ModMailOf(LEGACY))?.id === moved[0].id);
const withAnswers = await client.tickets.Create(GUILD, second.id, "support", "SUP", USER, null, "direct", [{ id: "q1", label: "Epic", value: "MecryTv" }]);
check("Ticket speichert System und Antworten", withAnswers.systemId === second.id && withAnswers.answers[0]?.value === "MecryTv");
check("Zählung je System", (await client.tickets.CountsBySystem(GUILD)).get(second.id)?.open === 1);
```

`LEGACY` ist eine weitere erfundene Guild-ID, `MIGRATION_063` der Pfad zur SQL-Datei; `cleanup` löscht `ticket_systems` und `ticket_settings` beider IDs. Die bisherigen `ticketSettings`-Prüfungen in `checkDatabase` (Rückgabe, Kopie, alter ModMail-Text, Transcript-Standards) laufen künftig gegen `ticketSystems.Save`/`Get`.

- [ ] **Schritt 2: `npm run check:tickets` laufen lassen.** Erwartet: FAIL (`ticketSystems` fehlt).

- [ ] **Schritt 3: Migration schreiben.** `CREATE TABLE IF NOT EXISTS ticket_systems` (`id` INT AUTO_INCREMENT PK, `guild_id` VARCHAR(20) NOT NULL, `position` INT NOT NULL DEFAULT 0, `config` JSON NOT NULL, `deleted_at` DATETIME NULL, `created_at`/`updated_at` wie in `011_tickets.sql`, Index `guild_id`); `INSERT … SELECT` aus `ticket_settings` mit `JSON_SET(config, '$.name', 'Support', '$.emoji', '🎫')` nur für Server ohne System (`WHERE NOT EXISTS`); `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS system_id INT NULL, ADD COLUMN IF NOT EXISTS answers JSON NULL`, Index `(guild_id, system_id)` mit `IF NOT EXISTS`; `UPDATE tickets t JOIN ticket_systems s ON …` für `system_id IS NULL` (erstes System des Servers); `UPDATE ticket_transcripts tt JOIN tickets t ON t.id = tt.ticket_id SET tt.meta = JSON_SET(tt.meta, '$.systemId', t.system_id) WHERE JSON_EXTRACT(tt.meta, '$.systemId') IS NULL`. Vorlage für JSON in SQL: `013_moderation.sql:9-17`.

- [ ] **Schritt 4: Typen, `DefaultConfig` (Option bekommt `questions: []`, `modalTitle: null`), `TicketSystems` (Normalisierung wie `TicketSettings.Of`, Moderatoren aus `client.settings`), `Tickets`-Erweiterung, `RunScript`, `client.ticketSystems` umsetzen.** `TicketSettings` bleibt in dieser Aufgabe noch bestehen.

- [ ] **Schritt 5: `npm run check:tickets`, `npm run check:db`, `npm run typecheck`, Admin: `npm run check:db`.** Erwartet: alles grün.

- [ ] **Schritt 6: Commit** `feat(W-0156): Tabelle ticket_systems, Typen für Systeme, Fragen und Antworten`

---

### Aufgabe 2: Alles liest Systeme statt der einen Config

Verhalten für Server mit einem System bleibt gleich. Danach gibt es `ticketSettings` im Code nicht mehr.

**Dateien:**
- Modify: `services/TicketService.ts` (alle Stellen aus der Liste unten), `events/tickets/TicketHandler.ts:193,209`, `events/tickets/TicketSetupHandler.ts:112,289`, `builder/TicketSetupPanel.ts:294`, `routes/DashboardApiTickets.ts:27`, `routes/DashboardApiTranscripts.ts:121`, `services/LiveService.ts:157,328,364`, `routes/DashboardApiLive.ts:32,40`, `routes/DashboardApiLiveTicket.ts:105,129`, `services/TranscriptService.ts:115,318,698`, `services/DashboardService.ts:1403-1406`, `services/settings/SettingsService.ts:201`, `services/settings/registers/Tickets.ts:61`, `utils/guildpanels.ts:60-61,144-146`
- Delete: `models/TicketSettings.ts` (und `client.ticketSettings`)
- Modify (Mocks): `scripts/CheckApply.ts:936`, `scripts/CheckServerBackup.ts:866`, `scripts/CheckStaffGrant.ts:1190,1259`, `scripts/CheckSettings.ts:191,216`
- Test: `scripts/CheckTickets.ts` (`checkBinding`)

**Interfaces:**
- Consumes: `TicketSystems` aus Aufgabe 1.
- Produces:
  - `ITicketContext.config: ITicketSystem` (Feldname bleibt `config`)
  - `TicketService.Save(guild: Guild, systemId: number, input: unknown): Promise<ITicketSystem>`
  - `TicketService.SendPanel(guild: Guild, systemId: number, channelId: string)`, `RemovePanel(guild: Guild, systemId: number): Promise<boolean>`, `PanelStatus(guild: Guild, system: ITicketSystem)`
  - `TicketService.Open(guild: Guild, user: User, systemId: number, optionId: string, answers: ITicketAnswer[] = []): Promise<ITicket>`
  - `TicketService.Check(guild: Guild, user: User, system: ITicketSystem, option: ITicketOption | null): Promise<void>` (öffentlicher Name für das bisherige `Gate`)
  - `ILiveAccess.systems: ITicketSystem[]` statt `config`; `LiveService.SystemOf(access, ticket): ITicketSystem | null`
  - `guildpanels`: `key: "ticket:<systemId>"`; alter Schlüssel `"ticket"` meint das erste System.

- [ ] **Schritt 1: Prüfung in `checkBinding` schreiben:** zwei Systeme A (limit 1) und B (limit 1) mit Fake-`ticketSystems`; der User hat ein offenes Ticket in A. `Check(guild, user, B, optionB)` wirft nicht, `Check(guild, user, A, optionA2)` wirft „Du hast schon 1 offene(s) Ticket(s)“. Dazu: offenes Ticket mit gleichem `optionId` aber anderem `systemId` zählt nicht als „dazu schon offen“.

- [ ] **Schritt 2: `npm run check:tickets`.** Erwartet: FAIL.

- [ ] **Schritt 3: Umstellen.** `Context` lädt `ticketSystems.Get(ticket.systemId) ?? First(guildId)`. `Gate`/`Check` zählt nur Tickets mit `systemId === system.id` für `limit` und „gleiches Thema offen“. `TopicPicker` nimmt `ModMailOf(guild.id)`. Stellen ohne System-Kontext (Absage `blacklisted`, `ResetPanel`, Assistent, Dashboard-GET, `/einstellungen`) nutzen vorerst `First`; die Aufgaben 3, 8, 11 und 12 machen sie systemgenau. `DashboardService` sammelt Support-Rollen aller Systeme.

- [ ] **Schritt 4: `npm run typecheck` und `check:tickets`, `check:settings`, `check:serverbackup`, `check:apply`, `check:staffgrant`, `check:dashboard`.** Erwartet: grün, keine Treffer für `ticketSettings` in `src/` außer der Migration.

- [ ] **Schritt 5: Commit** `refactor(W-0156): Ticket-System liest ticket_systems statt ticket_settings`

---

### Aufgabe 3: customIds und Panels je System

**Dateien:**
- Modify: `constants/Tickets.ts`, `builder/TicketPanel.ts:145-246`, `events/tickets/TicketHandler.ts:65-170,204-216`, `services/TicketService.ts:199,586-679`
- Test: `scripts/CheckTickets.ts` (`checkPanel`, `checkDatabase`)

**Interfaces:**
- Produces:
  - `OpenId(systemId: number, optionId?: string): string`, `DmId(systemId: number): string`, `AskId(systemId: number, optionId: string): string`
  - `ParseTicketId(customId: string): { action: string; systemId: number | null; argument: string | null }` (alte Formate: `systemId: null`, bei `open:<optionId>` steht die Option in `argument`)
  - `PanelView(client, guild, system: ITicketSystem)`; `IsPanelMessage(message: Message, botId: string, systemId: number, legacy: boolean): boolean` (`legacy` = System ist das erste, dann zählen auch Panels ohne System-ID)
  - `TicketService.ResolveSystem(guildId: string, systemId: number | null): Promise<ITicketSystem>` (null → `First`; fremder oder gelöschter Server: `TicketError("Dieses Panel gehört zu keinem Ticket-System mehr.")`)

- [ ] **Schritt 1: Prüfungen schreiben**

```ts
check("Knopf trägt System und Thema", direct.includes(`ticket:open:${system.id}:support`));
check("ModMail-Knopf trägt das System", modmail.includes(`"custom_id":"ticket:dm:${system.id}"`));
check("Panel eines anderen Systems wird nicht weggeräumt", !IsPanelMessage(message(BOT, panelOfB.components), BOT, systemA.id, true));
check("Altes Panel zählt zum ersten System", IsPanelMessage(message(BOT, [LegacyRow("ticket:open:support")]), BOT, systemA.id, true));
check("Altes Panel zählt nicht zu weiteren Systemen", !IsPanelMessage(message(BOT, [LegacyRow("ticket:open:support")]), BOT, systemB.id, false));
check("Parsen neu", JSON.stringify(ParseTicketId("ticket:open:7:support")) === JSON.stringify({ action: "open", systemId: 7, argument: "support" }));
check("Parsen alt", JSON.stringify(ParseTicketId("ticket:open:support")) === JSON.stringify({ action: "open", systemId: null, argument: "support" }));
check("Parsen Aktion bleibt", ParseTicketId("ticket:act:12").argument === "12");
```

`LegacyRow(customId)` ist eine Hilfsfunktion im Prüfskript, die eine `ActionRowBuilder` mit einem Knopf dieser customId baut; `panelOfB` ist `PanelView` eines zweiten Systems. In `checkDatabase`: `ResolveSystem(GUILD, null)` liefert das erste System; `ResolveSystem(GUILD, <ID eines Systems von LEGACY>)` wirft; ein gelöschtes System wirft.

- [ ] **Schritt 2: `npm run check:tickets`.** Erwartet: FAIL.

- [ ] **Schritt 3: Umsetzen.** `Execute` nutzt `ParseTicketId`. Die Sperre `sending` gilt je `system.id`. `PlacePanel` räumt nur `IsPanelMessage(…, system.id, system.id === first.id)` weg. `ResetPanel` zeichnet mit dem System aus der customId.

- [ ] **Schritt 4: `npm run check:tickets`, `check:selfroles` (nutzt `ticket:open` als fremde Reihe).** Erwartet: grün.

- [ ] **Schritt 5: Commit** `feat(W-0156): Panels und customIds kennen ihr System`

---

### Aufgabe 4: Fragen, rein und geprüft

**Dateien:**
- Create: `services/tickets/TicketQuestions.ts`
- Create: `constants/Sensitive.ts` (`export const SENSITIVE`, aus `ApplyService.ts:109` verschoben, dort importiert)
- Modify: `constants/Tickets.ts` (`QUESTION_KINDS`, `QUESTION_LIMITS`, `CHOICE_GROUP_MAX`), `services/TicketService.ts:285-391` (`Clean` ruft `CleanQuestions` je Option, säubert `modalTitle`)
- Test: `scripts/CheckTickets.ts` (neue Funktion `checkQuestions`)

**Interfaces:**
- Produces (alle in `TicketQuestions.ts`):
  - `CleanQuestions(input: unknown): ITicketQuestion[]` (wirft `TicketError` bei `SENSITIVE`)
  - `QuestionModal(customId: string, title: string, questions: ITicketQuestion[]): ModalBuilder` (Felder über `LabelBuilder`, Vorbild `ApplyFlow.ModalField`)
  - `interface IAnswerSource { text(id: string): string | null; values(id: string): string[]; checked(id: string): boolean; files(id: string): IAnswerFile[] }`, `interface IAnswerFile { name: string; url: string; size: number; contentType: string | null }`
  - `AnswerSource(interaction: ModalSubmitInteraction): IAnswerSource`
  - `ReadAnswers(source: IAnswerSource, questions: ITicketQuestion[]): { answers: ITicketAnswer[]; files: IAnswerFile[] }`
  - `AnswerLines(answers: ITicketAnswer[], room: number): string`
  - `FilePlan(files: IAnswerFile[], limitBytes: number): { upload: IAnswerFile[]; tooBig: string[] }`
  - `QuestionDefaults(kind: QuestionKind): ITicketQuestion` (neue ID, sinnvolle `min`/`max`)

- [ ] **Schritt 1: `checkQuestions` schreiben**

```ts
check("Höchstens 5 Felder", CleanQuestions(Array.from({ length: 6 }, (_, i) => ({ label: `Frage ${i}`, kind: "short" }))).length === 5);
check("Frage auf 45 Zeichen gekürzt", CleanQuestions([{ label: "x".repeat(60), kind: "short" }])[0].label.length === 45);
check("Unbekannte Feldart fällt weg", CleanQuestions([{ label: "A", kind: "video" }]).length === 0);
check("Auswahl ohne Einträge fällt weg", CleanQuestions([{ label: "Rang", kind: "select", choices: [] }]).length === 0);
check("IDs eindeutig", new Set(CleanQuestions([{ id: "a", label: "A" }, { id: "a", label: "B" }]).map((q) => q.id)).size === 2);
check("Passwort-Frage abgelehnt", throwsTicketError(() => CleanQuestions([{ label: "Dein Passwort", kind: "short" }])));
const modal = QuestionModal("ticket:ask:1:spieler", "Spieler-Bewerbung", SAMPLE).toJSON();
check("Modal: Titel und 4 Felder", modal.title === "Spieler-Bewerbung" && modal.components.length === 4);
check("Modal: Datei-Feld vorhanden", JSON.stringify(modal).includes(`"type":${ComponentType.FileUpload}`));
const read = ReadAnswers(FakeSource({ epic: "MecryTv", rang: ["Grand Champion"], gone: "x" }), SAMPLE);
check("Antworten in Reihenfolge der Fragen, Kurzname als Beschriftung", read.answers[1].label === "Rang" && read.answers[0].value === "MecryTv");
check("Auswahl liefert Eintrag mit Emoji", read.answers[1].value === "💎 Grand Champion");
check("Antwort auf gelöschte Frage fällt weg", !read.answers.some((a) => a.id === "gone"));
check("Fünf lange Antworten bleiben im Rahmen", AnswerLines(FIVE_LONG, 3000).length <= 3000 && AnswerLines(FIVE_LONG, 3000).includes("…"));
const plan = FilePlan([{ name: "a.png", size: 5e6 }, { name: "b.mp4", size: 30e6 }] as IAnswerFile[], 10e6);
check("Zu große Datei nur als Name", plan.upload.length === 1 && plan.tooBig[0] === "b.mp4");
check("Clean übernimmt Fragen am Thema", client.ticketService.Clean(guild, { options: [{ name: "Spieler", questions: SAMPLE }] }, config).options[0].questions.length === 4);
```

`SAMPLE` sind die vier Fragen aus dem Entwurf mit den IDs `epic` (kurzer Text, Pflicht, 3–32), `rang` (Auswahlliste „Höchster Rang“ mit 💠 Champion, 💎 Grand Champion, 🏆 Supersonic Legend, Kurzname „Rang“), `warum` (langer Text, 30–1000, Kurzname „Warum zu uns?“) und `tracker` (Datei, optional, höchstens 1). `FakeSource(map)` liefert `text`/`values`/`checked`/`files` aus einem Objekt, `throwsTicketError(fn)` ist true, wenn `fn` einen `TicketError` wirft, `FIVE_LONG` sind fünf Antworten mit je 1024 Zeichen. Der Wert eines Eintrags im Modal ist sein Name (höchstens 100 Zeichen), damit eine geänderte Reihenfolge zwischen Öffnen und Absenden nichts vertauscht.

- [ ] **Schritt 2: `npm run check:tickets`.** Erwartet: FAIL.

- [ ] **Schritt 3: Umsetzen.** `AnswerLines` schreibt je Antwort `**<Kurzname oder Frage>**` und darunter den Wert (Listen mit „, “ verbunden, Ja/Nein als „Ja“/„Nein“, Dateien als Namen) und kürzt den längsten Wert zuerst, bis es passt. `CHOICE_GROUP_MAX` aus der Validierung von `RadioGroupBuilder` übernehmen (Test: Builder mit `CHOICE_GROUP_MAX` Einträgen baut ohne Fehler).

- [ ] **Schritt 4: `npm run check:tickets`, `check:apply` (SENSITIVE umgezogen).** Erwartet: grün.

- [ ] **Schritt 5: Commit** `feat(W-0156): Fragen je Thema prüfen, als Modal bauen und Antworten lesen`

---

### Aufgabe 5: Systeme anlegen, kopieren, löschen; Vorlagen und Grenze

**Dateien:**
- Create: `constants/TicketTemplates.ts`
- Modify: `services/TicketService.ts` (neue Methoden, `Clean` mit `others`, `Close` räumt gelöschte Systeme auf), `models/TicketTranscripts.ts` (`MarkSystem`), `constants/ModuleSettings.ts:55-58`, `Admin Dashboard/shared/botModuleSettings.ts:55-58`, `Admin Dashboard/server/checks/modules.check.ts:69-79` (65 Werte; `maxSystems` 3/1/10)
- Test: `scripts/CheckTickets.ts` (`checkClean`, `checkDatabase`), `scripts/CheckDashboard.ts:695-701` (Vergleich läuft schon)

**Interfaces:**
- Consumes: `CleanQuestions` (Aufgabe 4), `TicketSystems` (Aufgabe 1).
- Produces:
  - `type TicketTemplate = "empty" | "support" | "apply" | "report" | "partner"`, `TEMPLATES: Record<TicketTemplate, { name: string; emoji: string; config: Partial<ITicketConfig> }>`
  - `TicketService.CreateSystem(guild: Guild, input: { name: string; emoji: string | null; template: TicketTemplate | null; copyOf: number | null }): Promise<ITicketSystem>`
  - `TicketService.DeleteSystem(guild: Guild, systemId: number): Promise<void>`
  - `TicketService.Clean(guild, input, previous: ITicketSystem, others: ITicketSystem[] = []): ITicketSystem`
  - `TicketTranscripts.MarkSystem(systemId: number, name: string): Promise<void>` (schreibt `meta.systemId`/`meta.systemName` in alle Transcripts mit `ticket_id` aus diesem System)

- [ ] **Schritt 1: Prüfungen schreiben**
  - Grenze: Server mit 3 Systemen und Standardgrenze; `CreateSystem` wirft, Text enthält „3“ und „RL Nexus“ (wie `LimitSentence`).
  - Zweites ModMail: `Clean(guild, { contact: "modmail" }, b, [aModMail])` wirft „Auf diesem Server läuft schon „Support“ per DM.“
  - Zweites gleiches Forum: wirft.
  - Kopie: `copyOf` übernimmt Themen und Fragen, `panel` ist `{ channelId: null, messageId: null }`, `forumId` null, `tags` leer, Kontakt `direct`, wenn die Quelle ModMail war.
  - Vorlage `apply` ergibt das Thema „Spieler“ mit 4 Fragen, die `CleanQuestions` unverändert lässt; Vorlage `partner` ist `direct`, wenn schon ein ModMail-System existiert.
  - Name: leer wird abgelehnt, 50 Zeichen werden 40.
  - DB: `DeleteSystem` des letzten Systems wirft; mit offenem Ticket bleibt die Zeile mit `deletedAt`, `Context` des Tickets funktioniert; nach `Close` ist die Zeile weg (`Get` → null) und `meta.systemName` des Transcripts ist gesetzt.
  - Admin: `check` zählt 65 Werte, `maxSystems.max === 10`.

- [ ] **Schritt 2: `npm run check:tickets`, Admin: `npm run check`.** Erwartet: FAIL.

- [ ] **Schritt 3: Umsetzen.** `DeleteSystem`: `RemovePanel`, `MarkDeleted`, `MarkSystem`, `Purge`, wenn kein offenes Ticket mehr. `Close`: ist das System gelöscht und kein Ticket mehr offen, `Purge`. Vorlagentexte im Ton der bestehenden Standardtexte (`DEFAULT_MESSAGES`).

- [ ] **Schritt 4: `npm run check:tickets`, `check:dashboard`, `check:modulflags`, Admin: `npm run check`.** Erwartet: grün.

- [ ] **Schritt 5: Commit** `feat(W-0156): Systeme anlegen, kopieren und löschen, Grenze maxSystems`

---

### Aufgabe 6: Öffnen mit Modal, Antworten im Ticket

**Dateien:**
- Modify: `events/tickets/TicketHandler.ts` (`Open`, `OpenFromDirect`, neuer Zweig `ask` in `Modal`), `services/TicketService.ts` (`Create` lädt Dateien hoch), `builder/TicketPanel.ts:249-310` (`OpenedView`, `DirectView`)
- Test: `scripts/CheckTickets.ts` (`checkBinding`, `checkPanel`)

**Interfaces:**
- Consumes: `QuestionModal`, `AnswerSource`, `ReadAnswers`, `AnswerLines`, `FilePlan` (Aufgabe 4), `ResolveSystem`, `AskId` (Aufgabe 3), `Check`, `Open` (Aufgabe 2).

- [ ] **Schritt 1: Prüfungen schreiben**
  - Fake-Interaktion (Knopf `ticket:open:<id>:spieler`, Thema mit Fragen) zeichnet Aufrufe auf: `showModal` wird aufgerufen, `deferReply` nicht, und `showModal` kommt als erste Antwort.
  - Dasselbe ohne Fragen: `deferReply` wie heute, kein `showModal`.
  - Gesperrter User + Thema mit Fragen: kein Modal, sondern eine Absage (`reply` mit dem Sperrtext).
  - Modal-Absenden (`ticket:ask:<id>:spieler`), User inzwischen gesperrt: kein Ticket, Absage „Du bist für Tickets auf diesem Server gesperrt.“
  - Modal-Absenden für ein inzwischen gelöschtes Thema: Absage „Diese Option gibt es nicht mehr, das Panel ist wohl veraltet.“
  - `OpenedView` mit zwei Antworten enthält „**Epic-Name**“ und „MecryTv“ zwischen Eröffnung und Statuszeile; ohne Antworten ist das JSON wie vorher.
  - `DirectView` (ModMail) enthält die Antworten.

- [ ] **Schritt 2: `npm run check:tickets`.** Erwartet: FAIL.

- [ ] **Schritt 3: Umsetzen.** Bei Fragen: `Check` vor `showModal` (keine andere Antwort davor); Fehler als ephemere Antwort. Absenden: `deferReply` ephemer, `ReadAnswers`, `Open(…, answers)`. `Create` lädt `FilePlan(...).upload` direkt nach der Eröffnung in den Ticket-Kanal (Upload-Grenze aus `guild.maximumUploadLimit` bzw. dem Standard von discord.js), `tooBig` steht als Satz in derselben Nachricht. ModMail: `dmopt` zeigt bei Fragen das Modal statt `deferUpdate`; nach dem Absenden wie heute `FlushPending`.

- [ ] **Schritt 4: `npm run check:tickets`.** Erwartet: grün.

- [ ] **Schritt 5: Von Hand auf dem Dev-Server:** Panel senden, Thema mit 4 Fragen öffnen, Modal ausfüllen samt Bild, Ticket zeigt Antworten und Datei; ModMail-Weg einmal durchspielen.

- [ ] **Schritt 6: Commit** `feat(W-0156): Fragen vor dem Öffnen, Antworten in der Eröffnung`

---

### Aufgabe 7: Transcripts und Live Tickets kennen Systeme und Antworten

**Dateien:**
- Modify: `interfaces/services/tickets/ITranscript.ts:48-49` (`systemId`, `systemName?`, `answers?`), `services/TranscriptService.ts:160-161,611-620,686-705`, `models/TicketTranscripts.ts:80-110`, `builder/TranscriptHtml.ts` (Antworten oben im Verlauf), `routes/DashboardApiTranscripts.ts:95-121`, `services/LiveService.ts`, `routes/DashboardApiLive.ts`, `routes/DashboardApiLiveTicket.ts`, `dashboard/client/pages/GuildLive.ts` (System-Chip, Filter, Antworten oben), `dashboard/client/pages/GuildTranscripts.ts` (System-Name je Eintrag, Filter)
- Test: `scripts/CheckTickets.ts` (`checkTranscripts`, `checkLive`)

**Interfaces:**
- Produces:
  - `type ITranscriptFilter = { all: true } | { all: false; systems: { systemId: number; include?: string[]; exclude?: string[] }[] }`
  - `TranscriptService.Visible(member: GuildMember, systems: ITicketSystem[]): ITranscriptFilter`
  - `TicketTranscripts.List(guildId, search, before, limit, filter: ITranscriptFilter, systemId: number | null = null)`

- [ ] **Schritt 1: Prüfungen schreiben**
  - `Visible`: Mitglied mit Support-Rolle von System A sieht A, nicht B; „Server verwalten“ und Moderator → `{ all: true }`.
  - `CanRead` für Transcript eines gelöschten Systems: Support-Rolle des früheren Systems → false, „Server verwalten“ → true, Moderator → true.
  - `RenderTranscript` mit `meta.answers` enthält die Antworten vor der ersten Nachricht.
  - `Transfer` auf ein Thema eines anderen Systems wirft (`context.config` kennt es nicht).
  - `Preview` in Live enthält den System-Namen.
  - DB: `List` mit Filter für System B liefert nur Transcripts aus B.

- [ ] **Schritt 2: `npm run check:tickets`.** Erwartet: FAIL.

- [ ] **Schritt 3: Umsetzen.** SQL in `List`: je System eine Klammer `(JSON_EXTRACT(meta,'$.systemId') = ? AND <Themenfilter>)`, mit OR verbunden. Gelöschte Systeme kommen in `Visible` nicht vor.

- [ ] **Schritt 4: `npm run check:tickets`, `check:dashboard`, `npm run build:dashboard`.** Erwartet: grün.

- [ ] **Schritt 5: Commit** `feat(W-0156): Transcripts und Live Tickets nach System, mit Antworten`

---

### Aufgabe 8: Dashboard-API für Systeme

**Dateien:**
- Modify: `routes/DashboardApiTickets.ts`
- Test: `scripts/CheckDashboard.ts:2564-2572` (Ticket-Route)

**Interfaces:**
- Produces:
  - `GET /api/guild/:id/tickets` → `{ systems: ISystemCard[]; limits: { systems: number; open: number }; blacklist; moderators: number; actions }`
  - `ISystemCard = { id: number; name: string; emoji: string | null; contact; surface; panel: { channelId: string; url: string } | null; supportRoleId: string | null; logChannelId: string | null; options: { name: string; emoji: string | null; questions: number }[]; open: number; total: number }`
  - `GET /api/guild/:id/tickets?system=<id>` → bisherige Antwort plus `system: { id, name, emoji }` und `systems: { id, name, emoji, open, panel: boolean }[]` für den Umschalter
  - `POST` mit `action`: `create` `{ name, emoji, template, copyOf }`, `delete` `{ systemId }`, `save` `{ systemId, config }`, `panel` `{ systemId, channelId }`, `unpanel` `{ systemId }`, `logthread`, `unblock` wie bisher

- [ ] **Schritt 1: Prüfungen schreiben:** `save` ohne `systemId` → 400; `systemId` eines anderen Servers → 404; `create` über der Grenze → 400 mit Grenzsatz; Auth/CSRF-Prüfungen bleiben.
- [ ] **Schritt 2: `npm run check:dashboard`.** Erwartet: FAIL.
- [ ] **Schritt 3: Umsetzen.**
- [ ] **Schritt 4: `npm run check:dashboard`.** Erwartet: grün.
- [ ] **Schritt 5: Commit** `feat(W-0156): Dashboard-API für mehrere Ticket-Systeme`

---

### Aufgabe 9: Dashboard, Übersicht und Editor (Variante B)

**Dateien:**
- Create: `dashboard/client/pages/GuildTicketSystems.ts` (Übersicht, Dialog „Neues System“, Leiste „Für alle Systeme“, Sperrliste aus `GuildTickets.ts:1256-1305` hierher verschoben)
- Create: `dashboard/client/pages/TicketHash.ts` (rein)
- Modify: `dashboard/client/pages/GuildTickets.ts` (`renderTickets(guildId, canManage, user, systemId: number, onBack: () => void)`; Reiter `blocked` entfällt; Kopf mit Zurück, Umschalter, Duplizieren; Einrichtung mit Name, Emoji, „System löschen“), `dashboard/client/pages/Guild.ts:226`, `dashboard/client/style.css`
- Test: `scripts/CheckTickets.ts` (`checkHash`)

**Interfaces:**
- Consumes: API aus Aufgabe 8.
- Produces: `parseTicketHash(hash: string): { systemId: number | null; tab: string | null }`, `ticketHash(systemId: number | null, tab?: string): string` (`#system-12/themen`; leer = Übersicht; alte Hashes `#themen` usw. öffnen das erste System)

- [ ] **Schritt 1: `checkHash` schreiben:** `parseTicketHash("#system-12/themen")` → `{ systemId: 12, tab: "topics" }`; `"#themen"` → `{ systemId: null, tab: "topics" }`; `""` → beides null; Hin und zurück mit `ticketHash` ergibt denselben Hash.
- [ ] **Schritt 2: `npm run check:tickets`.** Erwartet: FAIL.
- [ ] **Schritt 3: Umsetzen** nach Entwurf Runde 1, Variante B (Karten, gestrichelte „Neues Ticket-System“-Karte, Dialog mit Vorlagen, Umschalter als Menü, Duplizieren im Kopf, Löschen zweimal klicken). Knöpfe „Neues System“/„Duplizieren“ aus bei erreichter Grenze, mit Begründung im `title` und als Satz darunter.
- [ ] **Schritt 4: `npm run check:tickets`, `npm run build:dashboard`.** Erwartet: grün.
- [ ] **Schritt 5: Sichtprüfung** mit dem Skill `rl-nexus-playwright` (Vorher/Nachher bei 1440 und 390 Breite), Vergleich mit dem Entwurf; Bilder mit `works shot`/`works asset --kind after` an W-0156. Admin-Login macht der Nutzer selbst.
- [ ] **Schritt 6: Commit** `feat(W-0156): Dashboard zeigt alle Ticket-Systeme als Karten`

---

### Aufgabe 10: Dashboard, Fragen-Studio (Variante F2)

**Dateien:**
- Create: `dashboard/client/layout/TicketQuestionsCore.ts` (rein)
- Create: `dashboard/client/pages/GuildTicketQuestions.ts` (`openQuestionStudio(host: HTMLElement, options: IQuestionStudioOptions): void`, nutzt `studio()` aus `layout/Studio.ts` und `History` aus `StudioCore.ts`)
- Modify: `dashboard/client/pages/GuildTickets.ts:819-993` (Themen-Karte: Zeile „Fragen vor dem Öffnen“ mit Kurzliste, Zähler, Knopf „Fragen bearbeiten“), `dashboard/client/style.css`
- Test: `scripts/CheckStudio.ts` (neuer Abschnitt `checkQuestions`)

**Interfaces:**
- Produces (in `TicketQuestionsCore.ts`, ohne DOM): `canAdd(questions: IQuestion[]): boolean`, `addQuestion(questions, kind): IQuestion[]`, `moveQuestion(questions, index, delta): IQuestion[]`, `duplicateQuestion(questions, index): IQuestion[]`, `removeQuestion(questions, index): IQuestion[]`, `switchKind(question, kind): IQuestion`, `sampleAnswers(questions): IAnswer[]` (für „Ausgefüllt“ und „Im Ticket“). `IQuestion`/`IAnswer` spiegeln die Bot-Typen.

- [ ] **Schritt 1: `checkQuestions` in `CheckStudio.ts` schreiben:** `canAdd` bei 5 → false; `duplicateQuestion` vergibt eine neue ID; `moveQuestion` am Rand ändert nichts; `switchKind` von `select` zu `short` behält Frage und Beschreibung und leert `choices`; `History` macht ein `addQuestion` rückgängig.
- [ ] **Schritt 2: `npm run check:studio`.** Erwartet: FAIL.
- [ ] **Schritt 3: Umsetzen** nach Entwurf F2: links Feldarten mit Zähler „x / 5 Felder“, Mitte Modal im Discord-Look mit Ansichten Leer/Ausgefüllt/Im Ticket, Klick wählt Feld mit kleiner Leiste (hoch, runter, duplizieren, löschen), rechts Inspektor (Frage, Einträge, Antwort, Im Ticket), ohne Auswahl der Modal-Titel. Speichern über die bestehende `save`-Aktion mit der ganzen Config.
- [ ] **Schritt 4: `npm run check:studio`, `npm run build:dashboard`.** Erwartet: grün.
- [ ] **Schritt 5: Sichtprüfung** wie in Aufgabe 9, Vergleich mit Entwurf F2.
- [ ] **Schritt 6: Commit** `feat(W-0156): Fragen-Studio im Dashboard`

---

### Aufgabe 11: `/ticket setup` mit Systemen und Fragen (S1 + D1)

**Dateien:**
- Modify: `builder/TicketSetupPanel.ts`, `events/tickets/TicketSetupHandler.ts`
- Create: `builder/TicketSetupQuestions.ts` (Ansicht und Modals der Fragen)
- Test: `scripts/CheckTickets.ts` (`checkSetup`, `checkLimits:914-927` anpassen)

**Interfaces:**
- Consumes: `CreateSystem`, `DeleteSystem` (Aufgabe 5), `QuestionDefaults`, `QuestionModal`, `ReadAnswers`, `AnswerLines`, `CleanQuestions` (Aufgabe 4).
- Produces:
  - `SetupPage` + `"systems"` (Start) und `"questions"`; `ISetupState` + `systemId: number | null`, `questionId: string | null`, `confirmDelete: boolean`
  - customIds `ticketsetup:<action>`: `sys` (Menü), `sysnew` (Knopf → Modal), `sysnewsubmit`, `sysback`, `sysdup`, `sysdel` (zweimal), `q` (Fragen öffnen), `qpick`, `qkind`, `qtext` (→ Modal `ticketsetup:qtextsubmit:<questionId>`), `qreq`, `qmulti`, `qup`, `qdel`, `qadd` (Menü der Feldarten → Modal), `qtest` (→ echtes Modal `ticketsetup:qtestsubmit`), `qtitle`, `qback`
  - `ParseChoices(text: string): ITicketChoice[]` und `FormatChoices(choices: ITicketChoice[]): string` (Zeile: `<Emoji> <Name> | <Beschreibung>`), `ParseLength(text: string): { min: number; max: number } | null` (`"3-32"`)
  - `QuestionTextModal(customId: string, question: ITicketQuestion): ModalBuilder` (höchstens 5 Felder je Feldart wie in der Spec)

- [ ] **Schritt 1: `checkSetup` schreiben**
  - Startseite (`state.page = "systems"`): Menü `ticketsetup:sys` listet alle Systeme, Knopf `ticketsetup:sysnew`; bei erreichter Grenze ist `sysnew` aus.
  - Assistent: Titel „📝 | Bewerbungen einrichten“, Reihe mit `sysback`, `sysdup`, `sysdel`.
  - Öffnungs-Optionen mit gewähltem Thema: Knopf `ticketsetup:q` mit Text „Fragen (4/5)“.
  - Fragen-Ansicht: alle 4 Fragen in der Liste, Menü `qpick`, Menü `qkind`, Knöpfe `qtext`, `qreq`, `qmulti` (nur bei Auswahlliste), `qup`, `qdel`, `qadd`, `qtest`, `qtitle`, `qback`; bei 5 Fragen ist `qadd` aus.
  - Jede Ansicht bleibt unter 40 Komponenten (Zählung über das JSON).
  - `ParseChoices(FormatChoices(x))` ergibt x; `ParseChoices("💎 Grand Champion | GC I bis III")` → `{ label: "Grand Champion", emoji: "💎", description: "GC I bis III" }`; `ParseLength("3-32")` → `{ min: 3, max: 32 }`, `"abc"` → null.
  - `QuestionTextModal` für `select` hat die Felder Frage, Beschreibung, Platzhalter, Einträge, Kurzname; für `short` Frage, Beschreibung, Platzhalter, Länge, Kurzname; für `info` nur den Text.
- [ ] **Schritt 2: `npm run check:tickets`.** Erwartet: FAIL.
- [ ] **Schritt 3: Umsetzen** nach Entwurf Runde 2 (S1 mit E4: Wahl im Menü öffnet sofort den Assistenten; Duplizieren und Löschen im Assistenten neben „⬅ Systeme“). „Testen“ antwortet nur dem Klickenden mit „👁 So stünde es im Ticket“ und `AnswerLines`; nichts wird gespeichert.
- [ ] **Schritt 4: `npm run check:tickets`.** Erwartet: grün.
- [ ] **Schritt 5: Von Hand auf dem Dev-Server:** neues System aus Vorlage „Bewerbung“, Fragen bearbeiten, Feldart wechseln, Einträge ändern, Testen, System duplizieren und löschen.
- [ ] **Schritt 6: Commit** `feat(W-0156): /ticket setup mit Systemen und Fragen`

---

### Aufgabe 12: Befehle, `/einstellungen`, Panel-Liste und Texte

**Dateien:**
- Modify: `commands/admin/Ticket.ts:29-46,102` (`panel` bekommt Option `system` mit Autocomplete; Pflicht, wenn der Server mehr als ein System hat, sonst das einzige), `services/settings/registers/Tickets.ts` (nur Moderatoren plus Satz mit Verweis auf `/ticket setup` und das Dashboard), `builder/SettingsView.ts:194` und `events/settings/SettingsButtons.ts:125` und `services/settings/SettingsService.ts:197-210` (Knopf „Panel senden“ für Tickets entfällt), `constants/HelpCatalog.ts:216`, `Discord Bot/docs/Tickets.md:55-60`
- Test: `scripts/CheckSettings.ts:191,216`, `scripts/CheckHelp.ts`

- [ ] **Schritt 1: Prüfungen anpassen:** `CheckSettings` erwartet für `tickets` nur noch das Moderatoren-Feld und keinen Panel-Knopf; `CheckHelp` findet den Satz „nur eins je Server“ nicht mehr.
- [ ] **Schritt 2: `npm run check:settings`, `npm run check:help`.** Erwartet: FAIL.
- [ ] **Schritt 3: Umsetzen.** `docs/Tickets.md` bekommt die Abschnitte „Mehrere Systeme“ und „Fragen vor dem Öffnen“.
- [ ] **Schritt 4: `npm run check:settings`, `check:help`, `check:serverbackup`.** Erwartet: grün.
- [ ] **Schritt 5: Commit** `feat(W-0156): Befehle, Einstellungen und Hilfe für mehrere Ticket-Systeme`

---

### Aufgabe 13: Gesamtprüfung und Abschluss

- [ ] **Schritt 1:** In `Discord Bot/` alle `check:*` aus `package.json` nacheinander, dazu `npm run typecheck` und `npm run build`. Erwartet: jede Zeile endet mit „Alle Prüfungen bestanden“ bzw. Exit 0.
- [ ] **Schritt 2:** In `Admin Dashboard/`: `npm run check`, `npm run check:db`, `npm run typecheck`. Erwartet: grün.
- [ ] **Schritt 3:** Dev-Server, einmal alles: Server mit altem Panel (vor dem Update gesendet) klicken; zwei Systeme mit Panel im selben Kanal; ModMail-System plus Klassisch; System löschen mit offenem Ticket, Ticket schließen, Transcript als Supporter (nicht sichtbar) und als Verwalter (sichtbar) öffnen.
- [ ] **Schritt 4:** `works done W-0156` ohne `--confirm`, offene Punkte abarbeiten, dann `--confirm`; Merge nach `main` erst nach Freigabe des Nutzers.

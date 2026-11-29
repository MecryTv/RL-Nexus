# Ticket System: mehrere Systeme je Server und Fragen per Modal (W-0156)

Stand: 29.11.2026. Entwürfe: `.works/tasks/W-0156-ticket-system-mehrere-systeme-je-server/design/` (Runde 1: Dashboard, Runde 2: Discord). Entscheidungen: `decisions.md` derselben Aufgabe.

## Worum es geht

Der Nutzer will auf einem Server mehrere Ticket-Systeme anlegen können, etwa „Support“, „Bewerbungen“ und „Partner“, jedes mit eigenem Panel. Außerdem soll jedes Thema (Öffnungs-Option) bei Bedarf Fragen bekommen, die der Bot vor dem Öffnen in einem Discord-Modal stellt. Jede Option und jede Frage soll eigen einstellbar sein. Wortlaut: „Mehrere Ticket System erstellen könne bzw hinzufügen können. Zudem soll auch die Möglichkeit bestehen fragen über ein Modal einzurichten, wenn Bedarf besteht und sowas. Custom einstellbar für jede Option.“

Heute hat jeder Server genau ein System: eine JSON-Zeile in `ticket_settings` (Schlüssel `guild_id`), ein Panel, bis zu 25 Themen. Beim Öffnen gibt es keine Fragen.

## Ziele

- Beliebig viele Ticket-Systeme je Server, begrenzt durch eine neue Grenze von RL Nexus.
- Jedes System hat alles, was heute die eine Config hat: Kontaktweg, Ort (Kanal oder Forum), Panel-Stil, Support-Rolle, Forum, Grenze offener Tickets, Löschfrist, Aktionen, Themen, Nachrichten, Forum-Tags, Panel, Transcripts. Dazu Name und Emoji.
- Je Thema optional bis zu 5 Fragen im Modal (mehr erlaubt Discord in einem Modal nicht). Ohne Fragen öffnet das Thema wie heute sofort.
- Die Antworten stehen in der Eröffnungs-Nachricht, in Live Tickets und im Transcript.
- Bearbeiten im Bot-Dashboard und in Discord (`/ticket setup`), Fragen ausdrücklich auch in Discord.
- Bestehende Server merken nichts: ihr System wird automatisch das erste, alte Panels in Discord funktionieren weiter.

## Nicht-Ziele

- Fragen in mehreren Modals hintereinander (Teil 1 von 2 …), wie es das Bewerbungssystem kann. Ein Thema hat höchstens ein Modal.
- Antworten bearbeiten, nachdem das Ticket offen ist.
- Bedingte Fragen (Frage 3 nur, wenn bei Frage 2 X gewählt wurde).
- Umbau des Admin Dashboards über die Grenze und die Pflichtlisten hinaus.
- Die übrigen Builder des Admin Dashboards bleiben, wie sie sind (Entscheidung vom 11.11.2026).

## Was es nicht werden darf

- Ein bestehendes Panel hört auf zu funktionieren oder ein laufendes Ticket verliert seine Einstellungen.
- Zwei Systeme räumen sich gegenseitig die Panels weg (heute löscht `PlacePanel` jedes Ticket-Panel unter den letzten 50 Bot-Nachrichten im Kanal).
- Fragen, mit denen jemand Passwörter, Tokens oder Zahlungsdaten abfragt (Google stuft solche Seiten als Phishing ein, siehe `SENSITIVE` in `ApplyService.ts:109`).
- Antworten als personenbezogene Daten, die in Datenexport und Löschung fehlen.

## Entscheidungen des Nutzers (29.11.2026)

| Punkt | Entscheidung |
|---|---|
| Dashboard, Systeme | **B**: Übersicht mit Karten, Bearbeiten öffnet den bisherigen Editor für ein System |
| Dashboard, Fragen | **F2**: eigenes Fragen-Studio je Thema |
| Discord, Systeme | **S1**: `/ticket setup` zeigt zuerst alle Systeme |
| Discord, Fragen | **D1**: Fragen als Liste mit Auswahl, Fragen sind in Discord bearbeitbar |
| ModMail | höchstens ein System je Server läuft per ModMail |
| Grenze | neue Grenze „Ticket-Systeme je Server“, Standard 3, höchstens 10 |
| Umzug | das bisherige System wird automatisch das erste, Panel bleibt stehen |

Die drei letzten Punkte standen als Vorschlag auf der Entwurfsseite. Der Nutzer hat ihnen nicht widersprochen.

## Bauwege (Speicherung)

1. **Neue Tabelle `ticket_systems`**, eine Zeile je System (Muster wie `apply_forms`), `tickets.system_id` zeigt darauf. **Gewählt.** Zwei Leute können verschiedene Systeme gleichzeitig speichern, ohne sich zu überschreiben, und das Muster gibt es im Projekt schon.
2. Alle Systeme als Liste in der bisherigen JSON-Zeile. Verworfen: jedes Speichern schreibt alle Systeme, gleichzeitiges Arbeiten verliert Änderungen.
3. `ticket_settings` mit zusammengesetztem Schlüssel. Verworfen: Primärschlüssel einer bestehenden Tabelle umbauen, ohne Vorteil gegenüber 1.

Der Nutzer hat Weg 1 nicht widersprochen. Er ist Claudes Wahl.

## Datenmodell

### Migration `063_ticket_systems.sql`

- `CREATE TABLE IF NOT EXISTS ticket_systems`: `id` INT AUTO_INCREMENT PK, `guild_id` VARCHAR(20), `position` INT (Reihenfolge der Karten), `config` JSON, `deleted_at` DATETIME NULL (siehe Löschen), `created_at`, `updated_at`, Index auf `guild_id`.
- Jede Zeile aus `ticket_settings` wird ein System mit `position = 0`, Name „Support“, Emoji „🎫“ (per `JSON_SET` in die Config). Nur, wenn der Server noch kein System hat (die Migration muss doppelt laufen dürfen, siehe `DatabaseService.Migrate`).
- `tickets`: `ADD COLUMN IF NOT EXISTS system_id INT NULL`, `ADD COLUMN IF NOT EXISTS answers JSON NULL`, Index `(guild_id, system_id)`. Danach `system_id` aller bestehenden Tickets auf das umgezogene System des Servers setzen.
- `ticket_settings` bleibt unverändert stehen, damit ein Zurückrollen des Bots möglich bleibt. Gelesen wird sie nach dem Umzug nicht mehr. Löschen in einer späteren Aufgabe. (Claudes Wahl.)
- `ticket_transcripts` bekommt keine Spalte. System-ID und Antworten kommen in das bestehende JSON `meta` (wie heute `meta.optionId`).

### Typen

- `ITicketConfig` wird zu `ITicketSystem`: `id`, `guildId`, `name` (bis 40 Zeichen), `emoji`, `position` plus alle heutigen Felder außer `moderators`. Die Moderatoren stehen schon heute in `guild_settings` und gelten weiter für den ganzen Server.
- `ITicketOption` bekommt `questions: ITicketQuestion[]` (höchstens 5) und `modalTitle: string | null` (bis 45 Zeichen, leer heißt: Name des Themas).
- `ITicketQuestion`:
  - `id`: stabil, eindeutig im Thema, steht als customId im Modal
  - `kind`: `short` | `long` | `select` | `radio` | `checkboxes` | `checkbox` | `file` | `info`
  - `label`: bis 45 Zeichen (Grenze von Discord für Beschriftungen)
  - `description`: bis 100 Zeichen, optional
  - `placeholder`: bis 100 Zeichen, nur bei `short`, `long`, `select`
  - `required`
  - `min`, `max`: Länge bei Text, Anzahl bei `select` mit Mehrfachwahl, `checkboxes` und `file`
  - `multiple`: nur `select`
  - `choices`: `{ label, emoji, description }[]`, bei `select` bis 25, bei `radio` und `checkboxes` so viele, wie Discord für diese Bausteine erlaubt (beim Bauen in den discord.js-Typen nachsehen)
  - `short`: Kurzname im Ticket, bis 32 Zeichen, optional
  - `info` ist ein reiner Hinweistext (TextDisplay im Modal), zählt aber zu den 5 Feldern.
- `ITicket` bekommt `systemId: number` und `answers: ITicketAnswer[]`. Eine Antwort speichert Beschriftung und Wert zum Zeitpunkt des Öffnens (`{ id, label, value: string | string[] | boolean, files?: string[] }`), damit spätere Änderungen an den Fragen alte Tickets nicht verändern.

### Gemeinsam für den ganzen Server

- Ticket-Nummern laufen über alle Systeme weiter (`UNIQUE (guild_id, number)` bleibt). Kürzel bleiben je Thema (SUP-128, BEW-129).
- Sperrliste (`ticket_blacklist`) und Moderatoren gelten für alle Systeme.
- Die Grenze „Offene Tickets je User“ (`limit`) gilt je System. Die Grenze von RL Nexus (`maxOpenPerUser`) bleibt die Obergrenze für diesen Wert.

## Grenze von RL Nexus

Neuer Eintrag in `Discord Bot/src/constants/ModuleSettings.ts` und gleichlautend in `Admin Dashboard/shared/botModuleSettings.ts` (beide müssen gleich sein, `check:dashboard` vergleicht):
`def("maxSystems", "Ticket-Systeme je Server", null, 3, 1, 10, true, true)`. `Admin Dashboard/server/checks/modules.check.ts` entsprechend anpassen. Ist die Grenze erreicht, sind „Neues System“ und „Duplizieren“ im Dashboard und in Discord aus und sagen warum (`LimitSentence`).

## customIds und Panels

- Panel: `ticket:open:<systemId>:<optionId>` (Knopf), `ticket:open:<systemId>` (Auswahlmenü, value = optionId), `ticket:dm:<systemId>` (ModMail-Start). Das Parsen in `TicketHandler.ts:69-71` muss vier Teile kennen.
- Alte Formate ohne System-ID (`ticket:open:<optionId>`, `ticket:open`, `ticket:dm`) laufen weiter und landen im ersten System des Servers (kleinste `position`, bei Gleichstand kleinste `id`).
- Modal der Fragen: `ticket:ask:<systemId>:<optionId>`.
- Aktionen im Ticket (`ticket:act:<ticketId>` usw.) bleiben, das Ticket kennt sein System.
- `IsPanelMessage` bekommt die System-ID und erkennt nur Panels desselben Systems. Alte Panels ohne System-ID zählen zum ersten System. Damit können zwei Systeme ihr Panel im selben Kanal haben.
- Die Sperre gegen gleichzeitiges Senden (`sending`, `TicketService.ts:199`) gilt je System statt je Server.

## Öffnen mit Fragen

1. Klick im Panel (oder Themenwahl in der ModMail-DM). Wenn das Thema Fragen hat, prüft der Bot zuerst schnell `Gate` (Sperre, Grenze, gleiches Thema schon offen). Schlägt das fehl, kommt wie heute die Absage. Sonst zeigt er das Modal. `showModal` muss die erste Antwort auf die Interaktion sein, also vor jedem `deferReply`/`deferUpdate` (heute `TicketHandler.ts:142` und `:585`). Die Prüfung muss deshalb in wenigen hundert Millisekunden fertig sein (Cache nutzen).
2. Absenden des Modals: `deferReply` (ephemeral), `Gate` noch einmal, Antworten prüfen und aufbereiten, dann `Create` wie heute mit den Antworten.
3. Dateien aus dem Modal lädt der Bot selbst in das Ticket hoch (Discord-Links in Interaktionen laufen ab). Passt eine Datei nicht in die Upload-Grenze des Servers, steht im Ticket ihr Name mit dem Hinweis, dass sie zu groß war.
4. Die Modal-Felder entstehen mit `LabelBuilder` (Muster: `ApplyFlow.ModalField`, `ApplyFlow.ts:201`), dazu `FileUploadBuilder`, `RadioGroupBuilder`, `CheckboxGroupBuilder`, `CheckboxBuilder`, `TextDisplayBuilder` aus discord.js 14.27.
5. ModMail: Nach der Themenwahl in der DM (Auswahlmenü `dmopt`) kommt dasselbe Modal, danach geht es wie heute weiter (`OpenFromDirect`, `FlushPending`).

### Wo die Antworten stehen

- **Eröffnungs-Nachricht** (`OpenedView`): unter dem Text der Eröffnung ein Trenner, dann je Antwort der Kurzname (oder die Frage) fett und darunter der Wert, Dateien als Anhang. Danach wie heute Statuszeile und Aktions-Menü. Weil `OpenedView` beim Ändern des Status neu gezeichnet wird (`TicketService.ts:967`), kommen die Antworten aus `tickets.answers`. Sehr lange Antworten werden gekürzt, sodass die Nachricht unter Discords Grenzen bleibt.
- **Live Tickets**: oben in der Ansicht eines Tickets.
- **Transcript**: in `meta.answers` und sichtbar am Anfang des Verlaufs.
- Bei ModMail sieht der User seine Antworten in der Bestätigung per DM.

### Prüfung der Fragen beim Speichern

Im `Clean` des TicketService: Längen kürzen, unbekannte Feldarten verwerfen, Auswahl ohne Einträge verwerfen, höchstens 5 Felder, IDs eindeutig im Thema. Texte mit `SENSITIVE`-Treffern lehnt der Bot mit derselben Begründung ab wie das Bewerbungssystem (Regex an eine gemeinsame Stelle ziehen).

## Bot-Dashboard (Variante B + F2)

Grundlage sind die Entwürfe Runde 1, Varianten B und F2. Aussehen wie die bestehende Seite Tickets (gleiche Bausteine `tkstat`, `tktab`, `tkcard`, `tktopic`).

- **Übersicht** (neuer Einstieg der Seite Tickets): Kopf „Tickets“ mit „x von y Systemen · n offene Tickets“ und Knopf „Neues System“. Je System eine Karte mit Emoji, Name, Panel-Status (steht in #… / noch nicht gesendet), Weg, Rolle, Log-Kanal, Themen als Chips (mit Hinweis „n Fragen“), offen und gesamt, „Bearbeiten“, bei fehlendem Panel „Panel senden“, Menü „…“ mit Duplizieren und Löschen. Dahinter eine gestrichelte Karte „Neues Ticket-System“. Darunter die Leiste „Für alle Systeme“ mit Sperrliste und Moderatoren und dem Satz zu den Ticket-Nummern.
- **Neues System**: Dialog mit Name, Emoji und Vorlage (Leer, Support, Bewerbung, Meldung, Partner, Kopie von …). Danach direkt in den Editor.
- **Editor**: die heutigen Reiter Einrichtung, Themen, Aktionen, Nachrichten, Panel, nur für das gewählte System. Oben Zurück-Pfeil zur Übersicht und ein Umschalter zu den anderen Systemen. Die Sperrliste wandert aus den Reitern in die Übersicht. In Einrichtung zusätzlich Name, Emoji und „System löschen“.
- **Löschen**: fragt nach (zweimal klicken wie beim Panel entfernen). Offene Tickets des Systems bleiben offen und behalten ihre Einstellungen bis zum Schließen. Das Panel verschwindet. Das letzte System eines Servers lässt sich nicht löschen. Der Bot braucht die Config gelöschter Systeme, solange noch Tickets offen sind: die Zeile bekommt `deleted_at` und wird erst gelöscht, wenn das letzte Ticket des Systems zu ist. (Claudes Wahl.)
- **Transcripts gelöschter Systeme** (Entscheidung des Nutzers): Danach sehen nur noch Leute mit „Server verwalten“ und die Moderatoren diese Transcripts, die Support-Rollen des früheren Systems nicht mehr. Damit der Name am Eintrag bleibt, schreibt der Bot beim Löschen `meta.systemName` (und `meta.systemId`) in alle Transcripts des Systems (zu finden über `ticket_id` → `tickets.system_id`), neue Transcripts bekommen beides schon beim Schließen. `TranscriptService.Visible` und `CanRead` behandeln ein fehlendes oder gelöschtes System wie „nur Verwalter und Moderatoren“.
- **Themen-Karte**: Zeile „Fragen vor dem Öffnen“ mit den Fragen als Kurzliste, Zähler „4 / 5“ und Knopf „Fragen bearbeiten“.
- **Fragen-Studio** (F2): Leiste oben (Zurück zu den Themen, Themen-Umschalter, Rückgängig/Wiederholen Strg+Z/Strg+Y, Ansicht Desktop/Handy, Speichern). Links die Feldarten zum Hinzufügen und der Zähler „x / 5 Felder“. Mitte das Modal im Discord-Look mit den Ansichten Leer, Ausgefüllt, Im Ticket. Klick wählt ein Feld, am gewählten Feld die kleine Leiste (hoch, runter, duplizieren, löschen). Rechts der Inspektor in Gruppen: Frage (Text, Beschreibung, Platzhalter), Einträge, Antwort (Pflicht, mehrere, Länge bzw. Anzahl), Im Ticket (Kurzname). Ohne Auswahl zeigt der Inspektor den Titel des Modals. Aufbau wie die vorhandene Studio-Hülle (`Admin Dashboard/src/studio/` als Vorbild für das Verhalten; das Bot-Dashboard hat eigenen Code).
- **API** (`DashboardApiTickets.ts`): Übersicht mit allen Systemen in Kurzform, volles System einzeln, Aktionen `create` (Vorlage oder Kopie), `delete`, `save`, `panel`, `unpanel`, `logthread`, `unblock` mit System-ID, wo nötig. Route-Form ist Sache des Bauenden.
- Adresse: das gewählte System und der Reiter stehen im Hash, damit sie sich verlinken lassen (heute `#themen` usw.).
- Live Tickets und Transcriptions: Filter nach System, System-Name an jedem Eintrag. „Verschieben“ in Live Tickets bleibt innerhalb des Systems. (Claudes Wahl.)

## Discord (Variante S1 + D1)

Grundlage sind die Entwürfe Runde 2, Varianten S1 und D1.

- **`/ticket setup`** zeigt zuerst „🎫 | Ticket-Systeme“ mit „x von y Systemen · n offene Tickets“, je System eine Zeile (Name, Weg, Panel-Status, Themen, offen), das Menü „System zum Bearbeiten wählen …“ und den Knopf „➕ Neues System“. Die Wahl im Menü öffnet sofort den Assistenten für dieses System. Gibt es nur ein System, startet der Assistent trotzdem auf dieser Seite, damit „Neues System“ erreichbar ist.
- **Neues System**: Modal mit Name, Emoji und „Start mit“ (Auswahl der Vorlagen und „Kopie von …“).
- Nach der Wahl der bekannte Assistent mit Titel „<Emoji> | <Name> einrichten“ und zusätzlich einer Knopfreihe „⬅ Systeme“, „⧉ Duplizieren“, „🗑️ Löschen“ (Löschen mit Nachfrage, wie im Dashboard-Editor; Entscheidung des Nutzers). `ISetupState` bekommt `systemId` und `questionId`.
- **Fragen**: Im Bereich Öffnungs-Optionen beim gewählten Thema ein Knopf „❓ Fragen (n/5)“. Die Fragen-Ansicht zeigt Titel „❓ | Fragen · <Thema>“, darunter „<System> · Modal „<Titel>“ · n von 5 Feldern“, die Liste aller Fragen (Emoji je Feldart, Frage, Feldart, Pflicht/optional), Menü „Frage wählen“, die gewählte Frage mit Beschreibung, Einträgen und Kurzname, Menü „Feldart“, Knöpfe „✏️ Texte“, „Pflicht: an/aus 🔁“, „Mehrere: an/aus 🔁“ (nur bei Auswahlliste), „⬆️“, „🗑️“ und in der letzten Reihe „➕ Frage“, „👁 Testen“, „🏷️ Modal-Titel“, „⬅ Zum Thema“.
- **„✏️ Texte“** öffnet ein Modal, das nur fragt, was zur Feldart passt (höchstens 5 Felder): immer Frage, Beschreibung, Kurzname; dazu bei Text Platzhalter und Länge („3-32“), bei Auswahlliste Platzhalter und Einträge, bei Einfach- und Mehrfachauswahl Einträge, bei Datei die Anzahl, beim Hinweistext nur den Text. Einträge stehen einer pro Zeile: `💎 Grand Champion | GC I bis III`.
- **„➕ Frage“** zeigt zuerst ein Menü der Feldarten, danach gleich das passende Texte-Modal. Bei 5 von 5 ist der Knopf aus.
- **„👁 Testen“** zeigt das echte Modal. Nach dem Absenden antwortet der Bot nur dem Klickenden mit „👁 So stünde es im Ticket“ und den aufbereiteten Antworten. Nichts wird gespeichert, kein Ticket entsteht.
- **`/ticket panel [kanal] [system]`**: neues Feld `system` mit Vorschlägen (Autocomplete). Pflicht, wenn es mehr als ein System gibt.
- **`/einstellungen tickets`** (`registers/Tickets.ts`): zeigt nur noch, was für den ganzen Server gilt (Moderatoren), und einen Satz mit Verweis auf `/ticket setup` und das Dashboard. Ein Menü für mehrere Systeme passt in diese Bauform nicht. (Claudes Wahl.)
- Nachrichten bleiben in Discord die Kurzfassung wie heute.

## Weitere Regeln

- **ModMail**: höchstens ein System je Server hat den Kontaktweg ModMail. Speichern eines zweiten lehnt der Bot mit einem klaren Satz ab. `ModMailGuilds`/`ModMailGuildsFor` lesen künftig aus `ticket_systems`.
- **Forum**: ein Forum gehört höchstens einem System (sonst teilen sich die Systeme über den Namen die Tags, `SyncTags`). Speichern lehnt das sonst ab. (Claudes Wahl.)
- **Vorlagen**: Leer (ein Thema „Support“), Support (Allgemein, Bug melden, Shop), Bewerbung (Spieler, Coach, Staff, Spieler mit Fragen Epic-Name, Rang, Warum, Tracker), Meldung (User melden mit Fragen: Wen meldest du, Was ist passiert, Beweis als Datei), Partner (ModMail, Partnerschaft, Sponsoring). Genaue Texte legt der Bauende fest. Ist auf dem Server schon ein ModMail-System, setzt die Vorlage Partner Klassisch.
- **Server-Backup und Zurückladen** (`utils/guildpanels.ts`): ein Eintrag je System (`key: "ticket:<systemId>"`) statt eines festen `ticket`.
- **Admin Dashboard**: `shared/backups.ts` bekommt `ticket_systems`, `shared/userdata.ts` die Spalte `tickets.answers` (Antworten sind personenbezogen und gehören in Export und Löschung).
- **Texte**: `HelpCatalog.ts:216` („Es gibt nur eins je Server“) und `Discord Bot/docs/Tickets.md` anpassen.

## Prüfungen

- Alle `check:*` aus den package.json laufen vor dem Merge, nicht nur eine Auswahl.
- `CheckTickets.ts` erweitern: Umzug eines alten Servers (ein System, Tickets mit `system_id`), alte customIds landen im ersten System, zwei Panels verschiedener Systeme im selben Kanal bleiben beide stehen, Grenze der Systeme, ModMail nur einmal, Forum nur einmal, `Clean` der Fragen (5 Felder, Längen, `SENSITIVE`), Aufbereitung der Antworten aus einem Modal, Antworten in `OpenedView` und im Transcript, Löschen eines Systems mit offenem Ticket.
- Mocks in `CheckSettings`, `CheckServerBackup`, `CheckApply`, `CheckStaffGrant` anpassen.
- Tests in Discord nur auf dem Dev-Server (`1162553851187040326`), nie auf echten Servern.
- UI-Änderungen im Dashboard mit Vorher-/Nachher-Bildern prüfen.

## Dem Bauenden überlassen

- Form der API-Routen und Aufteilung des Dashboard-Codes (z. B. eigene Datei für das Fragen-Studio).
- Genaue Texte der Vorlagen und Fehlermeldungen, im Ton der bestehenden Texte.
- Wie die Kürzung langer Antworten in der Eröffnung aussieht.
- Ob `ticket_settings` im selben Zug schon nicht mehr geschrieben wird (empfohlen) oder noch parallel.

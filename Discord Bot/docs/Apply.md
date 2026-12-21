# Apply System

Bewerbungen über Formulare, die ein Server sich selbst baut — Name, Beschreibung, Fragen. Beworben wird auf der Webseite, in einem Fenster in Discord oder per DM von RL Nexus. Jede eingegangene Bewerbung landet als Karte im Team-Kanal und im Dashboard.

Das Modul heißt `apply` und wird unter *Module* eingeschaltet (oder `/module an modul:apply`).

---

## Wo man sich bewirbt

Eingestellt unter *Apply System → Einstellungen → Wo man sich bewirbt*. Die Wahl gilt für alle Formulare des Servers.

| Art | Was passiert |
|---|---|
| **Webseite** (Vorgabe) | Das Formular unter dem öffentlichen Link, angemeldet mit Discord. Wie vor Plan 24 |
| **Fenster in Discord** | Klick auf „Bewerben“ öffnet ein Fenster (Modal) mit bis zu 5 Fragen, danach geht es mit „Weiter“ ins nächste |
| **DM von RL Nexus** | Der Bot schreibt dem Bewerber und stellt die Fragen nacheinander, geantwortet wird im Chat |

Kontoalter, Voraussetzung, Pause nach Absage und „nur eine offene Bewerbung“ gelten überall gleich. Am Ende geht jeder Weg durch `ApplyService.Submit`, der alles noch einmal prüft — auch, ob der Weg zur eingestellten Art passt. Eine Webseiten-Bewerbung auf einem Server mit Fenster oder DM bekommt `409` mit „Auf diesem Server bewirbt man sich in Discord.“

Der Schalter **Bewerbungen annehmen** (früher „Öffentlicher Link“) gilt für alle drei Wege. Aus heißt: Panel und Seite sagen, dass gerade niemand gesucht wird.

---

## Panel und /bewerben

**Panel senden** stellt eine Nachricht in einen Kanal: je offenem Formular ein Abschnitt mit Knopf „Bewerben“, ab 6 Formularen ein Auswahlmenü. Bei *Webseite* sind die Knöpfe Links auf `/bewerben/<server>?formular=<id>`, die Seite öffnet dann gleich dieses Formular.

- Nie zwei Panels: Liegt schon eins im Kanal, wird es bearbeitet, beim Umzug verschwindet das alte.
- Nach jeder Änderung an Formularen oder Einstellungen wird ein liegendes Panel nachgezogen. Ist die Nachricht gelöscht, vergisst der Bot sie.
- Beim Zurückladen eines Backups läuft das Panel mit wie Ticket- und Voice-Panel (`utils/guildpanels.ts`, Art `apply`).

**`/bewerben`** macht dasselbe ohne Panel: ein offenes Formular startet sofort, bei mehreren kommt erst ein Menü, bei *Webseite* der Link.

**„Bei uns bewerben“** im [Team-Hub](Teams.md) der RL Team-Übersicht ist derselbe Weg als Knopf (`applyflow:entry`). Befehl und Knopf rufen beide `ApplyFlow.Entry()`, entschieden wird beim Klick: Ist das Apply System inzwischen aus oder nichts offen, sagt der Bot das nur dem, der geklickt hat.

## Fenster in Discord

Die Fragen werden in Teile zu je 5 geschnitten, jedes Fenster heißt „Moderator · Teil 1 von 2“. Discord lässt nach einem Fenster nicht direkt das nächste aufgehen, deshalb kommt dazwischen eine Nachricht mit „Weiter zu Teil 2“.

- Eine Beschriftung darf im Fenster höchstens 45 Zeichen haben. Längere Fragen stehen gekürzt da, der ganze Satz darunter, der Hinweis rückt ins Feld. Das Dashboard sagt, wie viele Fragen das betrifft.
- Auswahlfragen werden zum Menü.
- Was geprüft wird, prüft jeder Teil sofort. Einen schon abgeschickten Teil nimmt der Bot kein zweites Mal an.

## Per DM

Nach dem Klick schreibt RL Nexus die erste Frage. Text wird im Chat beantwortet, Auswahlfragen per Menü, freiwillige lassen sich überspringen, ab Frage 2 geht es zurück. Am Ende stehen alle Antworten mit **Abschicken**, **Neu anfangen** und **Abbrechen** da.

- Eine laufende Bewerbung geht vor **Mod Mail**: `events/tickets/TicketMessages.ts` fragt zuerst `applyService.flow.OnDirectMessage`. Danach gehen DMs wieder an Mod Mail.
- Nach **30 Minuten** ohne Antwort endet sie von selbst, die DM sagt das einmal.
- Kann der Bot keine DM schicken, erklärt er im Kanal, wie man DMs erlaubt.
- Es gibt je Person eine laufende DM-Bewerbung. Wer eine zweite startet, bekommt einen Hinweis.

Halbe Bewerbungen (Fenster und DM) liegen nur im Speicher. Nach einem Neustart des Bots sind sie weg, alte Knöpfe sagen dann „Diese Bewerbung ist abgelaufen“.

---

## Der öffentliche Link

```
https://dashboard.nexus-emb.de/bewerben/<server-id>
```

Die Adresse steht im Dashboard unter *Einstellungen* zum Kopieren. Im Entwicklungsmodus (`--dev`) liegt sie wie alles andere hinter `/dashboard`, also `http://localhost:3000/dashboard/bewerben/<server-id>` — im Betrieb ohne diesen Teil.

Was auf der Seite zu sehen ist:

| Formulare | Die Seite zeigt |
|---|---|
| eines | direkt dessen Fragen |
| mehrere | erst die Auswahl als Karten, dann die Fragen |
| keines offen | „Hier kann man sich gerade nicht bewerben" |
| Art Fenster oder DM | „Bewerbungen laufen bei uns in Discord“: Kanal des Panels mit Direktlink, `/bewerben`, die offenen Stellen. Abschicken geht hier nicht |

**Lesen** darf jeder. **Abschicken** nur, wer mit Discord angemeldet und Mitglied des Servers ist — sonst wüsste niemand, wem die Antwort gehört. Der Anmeldeknopf steht über dem Formular.

Die Seite ist `noindex`: sie taucht nicht bei Google auf, der Link geht herum, wie der Server ihn herumgibt.

---

## Ein Formular

| | |
|---|---|
| **Name** | Steht auf der öffentlichen Seite und in der Karte — „Moderator", „Spieler 3v3", „Cutter" |
| **Beschreibung** | Ein paar Zeilen darüber, wen ihr sucht |
| **Emoji** | Das Zeichen auf der Auswahlkarte |
| **Offen** | Aus: das Formular bleibt erhalten, ist aber nicht mehr erreichbar |
| **Fragen** | Bis zu 20, jede mit Beschriftung, Hinweis, Art und Pflicht-Haken |

Bis zu 15 Formulare je Server.

### Die Arten von Fragen

| Art | Feld | Länge |
|---|---|---|
| **Kurze Antwort** | einzeilig | bis 200 Zeichen |
| **Langer Text** | mehrzeilig | bis 1024 Zeichen |
| **Auswahl** | Liste mit euren Punkten | bis 10 Punkte |

### Was je Formular eingestellt wird

| | |
|---|---|
| **Kanal** | Wohin die Karten gehen. Leer: der Kanal aus den Einstellungen |
| **Rolle bei Annahme** | Bekommt der Bewerber automatisch, sobald ihr zusagt |
| **Erwähnen** | Bis zu 5 Rollen, die bei einer neuen Bewerbung gepingt werden |
| **Nachricht an den Bewerber** | Zu- und Absage kommen als DM von RL Nexus, mit eurer Notiz |
| **Pause nach Absage** | Zum Beispiel 30 Tage, in denen es dasselbe Formular nicht nochmal annimmt. Ausnahme: Developer und Dev Tester auf dem Test-Server, siehe „Live und Schreiben (J-0069)“ |
| **Kontoalter** | Mindestalter des Discord-Kontos in Tagen — gegen frische Wegwerf-Konten |
| **Voraussetzung** | Ohne diese Rolle nimmt das Formular nichts an |
| **Entscheiden im Dashboard** | Schalter `decisions` (ab Werk an). Aus: das Formular ist nur zum Ansehen, Annehmen und Ablehnen gibt es weder im Dashboard noch per Knopf in Discord |

---

## Wer darf Bewerbungen sehen?

Wer den **Server verwaltet**, immer. Dazu kommen **Rollen** und einzelne **Mitglieder**, die unter *Einstellungen* eingetragen werden — bis zu 15 je Liste.

Ein eingetragener Prüfer bekommt in der Leiste den Punkt *Bewerbungen* dazu — mehr nicht. Formulare bauen und Einstellungen ändern bleibt bei denen, die den Server verwalten.

---

## Eine Bewerbung entscheiden

Im Team-Kanal liegt je Bewerbung eine Karte mit den Antworten und zwei Knöpfen: **Annehmen** und **Ablehnen**. Wer klickt, muss Prüfer sein; die Karte wird danach umgeschrieben und zeigt, wer entschieden hat. Der dritte Knopf führt ins Dashboard.

Im Dashboard steht dasselbe, dort aber mit **Notiz** — ein Satz, der in der DM an den Bewerber mitgeht.

Eine Bewerbung ist offen, angenommen oder abgelehnt. Entschieden wird genau einmal.

| Was noch passiert | |
|---|---|
| Annahme | Die Rolle des Formulars kommt dazu |
| Beides | DM an den Bewerber, wenn das Formular sie anhat |
| Beides | Die Karte im Kanal wird nachgezogen |

Solange eine Bewerbung offen ist, nimmt das Formular von derselben Person keine zweite an.

Wer ohne Prüferrecht klickt, bekommt: „Bewerbungen werden nur vom Staff Team gesehen und bearbeitet.“ Nach dem Abschicken steht auf jedem Weg: „Deine Bewerbung ist bei uns eingegangen. Das Staff Team wird sich bei dir melden.“

### Entfernen (Plan 30)

Eine entschiedene Bewerbung lässt sich im Dashboard wieder **entfernen**. Bei einer angenommenen zieht der Bot die „Rolle bei Annahme“ ab, dann verschwinden Karte (oder eigener Kanal) und Eintrag. Danach kann sich die Person neu bewerben; bei einer abgelehnten fällt damit auch die Pause weg. Die Person bekommt dabei keine DM. Klappt in Discord etwas nicht (Rechte, Person nicht mehr auf dem Server), wird trotzdem gelöscht, und das Dashboard sagt, was stehen geblieben ist.

## Wo die Karte landet (Plan 30)

Unter *Einstellungen → Wo die Karte landet*:

| Art | |
|---|---|
| **Sammelkanal** (Vorgabe) | Wie bisher: die Karte im Kanal des Formulars oder im Standard-Kanal. Wer den Kanal sieht, sieht jede Bewerbung |
| **Eigener Kanal** | Wie bei Tickets: je Bewerbung ein Kanal, den nur die Person, die Prüfer (Rollen und Mitglieder) und der Bot sehen. Die Karte liegt dort, die Bestätigung bekommt den Knopf „Zu deinem Kanal“ |

Beim eigenen Kanal stellt man die **Kategorie**, den **Kanalnamen** (ab Werk `bewerbung-{user}`, dazu `{nummer}` und `{formular}`) und ein, was **nach der Entscheidung** passiert: *Für die Person schließen* (Vorgabe, die Prüfer behalten den Kanal), *Löschen* oder *Offen lassen*. Bei einer entschiedenen Karte mit eigenem Kanal gibt es den Knopf **Kanal löschen**.

Mit einem **Transcript-Kanal** (W-0047) hält der Bot den Kanal vor dem Löschen fest, bei *Löschen* nach der Entscheidung genauso wie beim Knopf. In den Transcript-Kanal kommt eine Nachricht in der Farbe der Entscheidung (grün angenommen, rot abgelehnt) mit Bild des Bewerbers, Notiz, Zeiten, Zahl der Nachrichten und Anhänge und der Datei `bewerbung-<nr>.html`. Bilder sind in der Datei eingebettet, bis 6 MB zusammen; größere Anhänge bleiben Discord-Links und laufen ab. Die Nachricht pingt niemanden. Kommt das Transcript nicht an (keine Rechte im Transcript-Kanal, Datei über 10 MB), bleibt der Kanal stehen: nach der Entscheidung nimmt der Bot dann nur die Person heraus wie bei *schließen*, beim Knopf sagt er, warum. Ohne Transcript-Kanal wird wie bisher einfach gelöscht. Beim **Entfernen** einer Bewerbung gibt es kein Transcript.

Kann der Bot keinen Kanal anlegen (fehlt „Kanäle verwalten“, Kategorie voll), bleibt die Bewerbung gespeichert und die Karte geht in den Sammelkanal. Fehlt das Recht schon beim Speichern, sagt das Dashboard es. Die Kanal-ID steht in `apply_submissions.channel_id` (Migration `038`).

---

## Dashboard

Zwei Punkte in der Leiste — wie Level System und Rangliste:

| Punkt | |
|---|---|
| **Bewerbungen** (`/guild/<id>/applications`) | Filter nach Formular und Stand, je Zeile die Antworten zum Aufklappen, Notiz und die beiden Knöpfe. 25 je Seite |
| **Apply System** (`/guild/<id>/apply`) | Zwei Reiter: *Formulare* (anlegen, aufklappen, bearbeiten: Kopf, Fragen, Einstellungen) und *Einstellungen* (Prüfer-Rollen und -Mitglieder, wo man sich bewirbt, Panel, Standard-Kanal, Bewerbungen an oder aus, der öffentliche Link) |

| Route | |
|---|---|
| `GET <base>/api/guild/:id/apply` | Bewerbungen, Formulare, Einstellungen, Grenzen, Rollen und Kanäle |
| `POST <base>/api/guild/:id/apply` | `settings`, `panel`, `create`, `save`, `delete`, `members`, `decide`, `remove` — nur JSON |
| `GET <base>/bewerben/:id` | Die öffentliche Seite |
| `GET <base>/api/public/apply/:id` | JSON: Server, Art, Panel, offene Formulare, wer angemeldet ist. Bei Fenster und DM nur die Zahl der Fragen |
| `POST <base>/api/public/apply/:id` | Eine Bewerbung abschicken — nur angemeldet |

`decide` und `remove` darf jeder Prüfer, alles andere nur, wer den Server verwaltet.

---

## Dahinter

| | |
|---|---|
| Tabellen | `apply_forms` und `apply_submissions` (Migration `021_apply.sql`) |
| Antworten | Als JSON in der Zeile — eine Frage kann später umbenannt werden, ohne alte Bewerbungen zu verbiegen |
| Karte | `builder/ApplyView.ts`, Components V2 |
| Knöpfe | `events/apply/ApplyButtons.ts` → `ApplyService.Handle()` (Entscheiden) bzw. `applyService.flow.Handle()` (Bewerben in Discord) |
| Custom-ID | `apply:ja:<bewerbung>` und `apply:nein:<bewerbung>`; alles andere mit `apply:` wird ignoriert |
| Bewerben in Discord | `services/ApplyFlow.ts`: Entwürfe, Fenster, DM. IDs `applyflow:start:<formular>`, `applyflow:pick`, danach `applyflow:<aktion>:<entwurf>` |
| Befehl | `commands/user/Apply.ts` (`/bewerben`), der Weg selbst in `ApplyFlow.Entry()` |
| Zugang | `utils/applygate.ts` — verwalten **oder** Prüfer, sonst `403` |

Geprüft wird alles im `ApplyService`: die Route weiß nur, wer angemeldet ist. Pflichtfelder, Längen, erlaubte Auswahl-Punkte, Pause, Kontoalter und Voraussetzung hängen am Formular, nicht am Browser — die Seite könnte alles davon umschreiben.

---

## Prüfen

```bash
npm run check:apply   # Formular saeubern, Antworten pruefen, Karte, Panel, Fenster, DM-Schritte, Seite
```

Ob die DM wirklich ankommt, ob Fenster und Knöpfe in Discord so aussehen wie gedacht, sieht nur ein echter Server — wer dem Bot das Schreiben verbietet, bekommt keine.

## Liste, Detail und Rang-Karte (J-0067)

Der Vertrag mit allen Parametern und Antwortformen steht als Typen in `src/interfaces/services/apply/IApplyApi.ts`.

- `GET /dashboard/api/guild/:id/apply` — Liste mit Suche (`q`: Name, Discord-ID, U-Code, `#Nr`, Antworten, Epic-Name), `status` (auch `all`; `denied`/`pending` gelten als `declined`/`open`), `form`, `from`/`to`/`days`, `reviewer`, `hint`, `sort`. Je Zeile `info` (Rang, Teams, offene Mod-Fälle, frühere Ablehnungen) in einem gebündelten Abruf, dazu `counts` und `stats`.
- `GET .../apply/:sub` — eine Bewerbung mit Antworten, Entscheidung, Verlauf, Nutzerprofil und Transcript-Angaben.
- `GET .../apply/:sub/rank` — die Rang-Karte über Prime, getrennt geladen (Zustände `loading`, `ok`, `not_found`, `prime_down`, `denied`, `no_link`). Aus den Antworten wird nur der Epic-Name gelesen (Tracker-Link nur von `rocketleague.tracker.network` und `tracker.gg`); gefragt wird immer Prime unter seiner festen Adresse. Die Bewerbungsseite zeigt davon nur den Block „Rang“ mit den drei Rangkarten (Duel, Doubles, Standard) und nennt Prime nicht.
- `GET .../apply/:sub/transcript[/<datei>]` — das gespeicherte Transcript als HTML (`?embed=1`, `?download=1`, `?format=json`) und seine gesicherten Anhänge.

Das Transcript eines Bewerbungskanals landet beim Löschen in `apply_transcripts` (Migration `068`), die Anhänge unter `transcripts/<server>/apply-<nr>/`. Das Discord-Log bleibt wie bisher. Ist kein Transcript-Kanal eingestellt und das Speichern scheitert, bleibt der Kanal stehen.

**Anhänge nach einer Datenschutz-Löschung:** Das Admin Dashboard ruft `POST /dcapi/admin/apply-files/delete` (Admin-Token) mit höchstens 200 Ordnern je Aufruf. Der Bot fragt für jeden Ordner **direkt die Datenbank** (kein Cache, `ApplySubmissions.Exists`) und löscht nur, wenn die Bewerbung nicht mehr in `apply_submissions` steht. Die Antwort lautet `{ removed, skipped }`; `skipped` sind Ordner, deren Bewerbung noch lebt, deren Zustand die Datenbank nicht verriet oder die sich nicht löschen ließen. Das Admin Dashboard behält genau diese Einträge in `userdata_deletions.apply_files` und versucht es in der nächsten Runde der Uhr wieder; die Spalte wird nur bei vollständigem Erfolg geleert.

**Bekannte Lücke (Not-Archiv):** Hat das Speichern in die Datenbank nicht geklappt, liegt der Verlauf nur als `transcripts/<server>/apply-<nr>/notfall.json.zlib` auf der Platte. Der Bot spielt ihn **nicht** selbst in `apply_transcripts` nach, und die Auskunft (Datenschutz-Kopie) liest nur die Datenbank, enthält ihn also nicht. Ein Admin kann die Datei von Hand einspielen. Ein Nachholen beim Start wäre möglich (Ordner durchsuchen, Bewerbung und Server prüfen, speichern, Datei löschen), braucht aber einen eigenen Ablauf gegen Wettläufe mit einem laufenden Speichern und eigene Prüfungen - dafür steht hier kein sauberer Rahmen. Wer das Not-Archiv in der Praxis sieht (`logger.error` „Not-Archiv wird geschrieben“), sollte es einspielen, bevor eine Auskunft erstellt wird.

### Oberfläche im Dashboard (J-0067 Teil C)

Der Reiter „Bewerbungen“ (`pages/GuildApply.ts` → `GuildApplyInbox.ts`, `GuildApplyDetail.ts`, dazu `core/ApplyView.ts`) hat zwei Ansichten unter `/guild/<id>/applications`:

- **Liste („Posteingang“):** Filterleiste links (Formular, Zeitraum, Prüfer, Hinweise, Sortierung), Textsuche (250 ms entprellt, veraltete Abfragen werden abgebrochen), Statusreiter mit Zählern (Standard „Offen“, bei nichts Offenem „Alle“), Gruppen Dringend / Wartet / Zuletzt entschieden, Seitenwechsel. Der Zustand steht in der Adresse: `?status=offen&q=…&formular=2&zeit=7&pruefer=<ID|none>&hinweis=open_case,new_account&sort=old&seite=2`.
- **Bewerbungsseite:** `?bewerbung=<Nr>` (das ist auch das Ziel der globalen Suche). Die Filter der Liste bleiben in der Adresse, „Zurück“ führt in dieselbe Liste. Rang-Karte (`…/rank`) und Transcript (`…/transcript?format=json`, erst bei Sicht) laden getrennt und dürfen einzeln scheitern. Die Häkchen vor der Entscheidung gelten nur lokal (sessionStorage), der Vertrag speichert sie nicht. Entschieden wird mit der Aktion `decide` und einer Notiz (bei Ablehnung Pflicht), entfernt mit `remove`. Tasten: `J`/`K` nächste/vorherige, `A`/`R` öffnen nur den Bestätigungsdialog, `Esc` zurück.
- Inhalte stehen nur über DOM und `textContent` da, nie als `innerHTML` (`check:dashboard` prüft das an den Quelltexten).

## Live und Schreiben (J-0069)

Teil A (Live-Posteingang, Entscheiden je Formular, Ausnahme bei der Wartezeit) und Teil B (Kanal-Verlauf mit Schreibfeld) auf einen Blick.

### Entscheiden je Formular: Schalter `decisions`

`settings.decisions` je Formular (`IFormSettings`, ab Werk an). Ist er aus, gibt es **keine** Knöpfe zum Annehmen und Ablehnen: Das Dashboard zeigt sie nicht, die Seite sagt „Für dieses Formular ist keine Entscheidung im Dashboard vorgesehen.“, und `ApplyService.Decide` lehnt mit `DECISIONS_OFF` (403) ab - dieselbe Sperre für den Knopf in Discord. Ein fehlender Knopf ist also keine Sperre, der Server prüft immer. Die Detailantwort trägt das Feld `decisions`.

### Wartezeit-Ausnahme für Developer und Dev Tester

Die Pause nach einer Absage (`cooldownDays`) gilt nicht für Developer (`DEV_USER_IDs`) und Dev Tester (Gruppe `devtester` in `dashboard_groups`) - **nur auf dem Server `DEV_GUILD_ID`**. Ohne `DEV_GUILD_ID` gibt es keine Ausnahme, auf allen anderen Servern auch nicht. Alle übrigen Prüfungen (Kontoalter, Voraussetzung, geschlossenes Formular, schon offene Bewerbung) bleiben (`ApplyService.IsDevTester`).

### Live-Leitung: `GET /dashboard/api/guild/:id/apply/live`

Server-Sent Events für Posteingang **und** Detailseite. Wer zuhören darf, entscheidet `ApplyGate` (Verwalter und Prüfer dieses Servers); die Leitung hängt am Server aus der Adresse. Eine Person darf vier Fenster offen haben (`PulseService`, Schlüssel `apply:<Server>`). Das Ereignis heißt `apply`, `data.event` sagt, was los ist, und trägt nur Nummern, nie Namen oder Antworten:

| `event` | Bedeutung |
|---|---|
| `new`, `changed`, `decided`, `removed` | Bewerbung (Nummer `id`) ist neu, geändert, entschieden oder entfernt; `id` 0: ein Formular hat sich geändert |
| `message`, `edit`, `delete` | Nachricht im Kanal der Bewerbung (`id` = Nummer, `messageId` = Nachricht) |

Den Inhalt holt die Seite danach über ihre Route, hinter denselben Rechten. Der Browser meldet selbst, wenn die Leitung steht oder wegbricht (`up`/`down`, nur im Client), und liest nach einer Lücke nach (`resync`).

### Kanal-Verlauf: `GET .../apply/:sub/channel`

Der Block „Kanal“ ist der erste Block links auf der Bewerbungsseite (`pages/ApplyChannel.ts`). Der Server rendert jede Nachricht mit `RenderLive` (`builder/TranscriptHtml.ts`, wie Live Tickets): Bot-Karten mit Embeds und Components V2, Antworten, Erwähnungen, Anhänge. Buttons in Bot-Karten sind nur Anzeige (`aria-disabled`, `title` „Nur Anzeige“). Der Client bereinigt das HTML (`core/SafeHtml.ts`) und setzt es in ein Shadow DOM.

- Ohne Angabe die letzten 50 Nachrichten (mit dem Aussehen `css` bei der ersten Abfrage), `?before=<id>` weiter zurück, `?only=<id>` genau eine Nachricht (neu oder bearbeitet, nach einer Meldung der Leitung).
- **Offen mit eigenem Kanal:** live aus Discord (`ApplyChatService`). Neue, bearbeitete und gelöschte Nachrichten kommen über die Leitung oben. Das Bot-Ereignis wird nur ausgewertet, wenn jemand zuhört; die Bewerbung zum Kanal merkt sich der Dienst kurz (`ApplySubmissions.ByChannel`).
- **Entschieden:** aus dem gespeicherten Transcript (`apply_transcripts`). Es enthält Embeds und Components; nur ein gekürztes Transcript (`PackTranscript`, zu groß für die Datenbank) hat sie nicht mehr, dann steht der Hinweis „Das Transcript ist gekürzt“ da. Gesicherte Anhänge laufen über `.../transcript/<datei>`.
- **Sammelkanal:** kein Verlauf und kein Schreibfeld, nur ein Hinweis mit Knopf „Kanal in Discord“.
- Die Detailantwort trägt `channel` (`kind`: `live`, `stored`, `shared`, `none`; `writable`, Kanalname, `maxLength`, `me`), damit die Seite nichts raten muss.
- **Bedienleiste:** Suche, „Nur Anhänge“, „Nur Staff“, Vollbild, Herunterladen. „Nur Staff“ zählt Bot-Nachrichten **nicht** (Team ohne Bot). Ein Teammitglied, dessen Nachricht das Dashboard schrieb („Name · via Dashboard“), zählt als Team.

### Schreiben: `POST .../apply/:sub/send`

Body `{ "content": "…" }`, nur JSON. Nur bei **offener** Bewerbung mit **eigenem** Kanal, der noch besteht. Der Bot schreibt im Kanal unter dem Namen des Teammitglieds (`TicketService.PostAsStaff`, dieselbe Anzeige wie bei Tickets: Webhook „Name · via Dashboard“, ohne Webhook-Recht der Bot mit dem Namen davor). Nur Text, höchstens 2000 Zeichen (länger wird abgelehnt, nicht gekürzt), Erwähnungen bleiben stumm (`allowedMentions: { parse: [] }`).

Rechte serverseitig: `ApplyGate` und `ApplyService.CanReview` (Verwalter oder Prüfer), die Bewerbung muss zu diesem Server gehören. Rate-Limit 30 pro Minute. Fehler: 403 ohne Recht, 404 für unbekannte oder fremde Bewerbungen, 409 bei entschieden, ohne eigenen Kanal oder Kanal weg. Die Nachricht erscheint im Verlauf über die Leitung, nie über die Antwort.

Die Seite sperrt „Senden“ ohne Verbindung („Warte auf Verbindung …“) und lässt den Entwurf stehen. Wird entschieden, wird das Schreibfeld zum Nur-Lesen-Band, der Entwurf bleibt als Text sichtbar („Entwurf wird nicht gesendet“).

Geprüft wird das in `npm run check:apply` (Abschnitt „J-0069 Teil B“).

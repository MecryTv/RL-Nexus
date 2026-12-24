# Design-Vorgaben J-0067: Bewerbungen und globale Suche (Bot-Dashboard)

Gegenstand: `Discord Bot/src/dashboard/client/` (Vanilla TS, esbuild, `style.css`).
Grundlage: Bild `bild-1.png` (Apply System → Bewerbungen) sowie `style.css`, `core/NavSearch.ts`, `pages/GuildSearch.ts`, `pages/GuildApply.ts`, `pages/GuildTranscripts.ts`.
Dieses Dokument ändert keinen Code. Es beschreibt, wie die neuen Teile aussehen sollen. **Der bestehende Look bleibt**: dunkel, Rot als Hausfarbe, Blau für Fokus, abgeschnittene statt gerundete Ecken, gesperrte Großbuchstaben bei Labels.

Hinweis zur Herkunft: Die Vorgaben stützen sich auf die gelesenen Dateien und die UI/UX-Regeln des Skills (Kontrast, Fokus, Touch-Ziele ≥ 44 px, Reduced Motion, Zustände). Es wurde kein neues Farbsystem aus der Skill-Datenbank übernommen, weil der Chef ausdrücklich den bestehenden Look verlangt.

---

## 1. Grundsätze

1. Bestehende Tokens und Bausteine wiederverwenden (`.tabs`, `.tab`, `.pill`, `.stat`/`.statgrid`, `.btn`, `.empty`, `.skel`, `.navfind`). Neue Klassen nur, wenn nichts passt, mit Präfix `ap` (Bewerbung) bzw. `navfind` (Suche).
2. **Keine rohen Hex-Werte** in neuen Regeln. Farben nur über `var(--…)` und `color-mix(in srgb, var(--x) NN%, transparent)`.
3. **Radien bleiben 0.** Ecken werden nicht gerundet. Ausnahme wie heute: Statuspunkte (`border-radius:50%`) und Avatare (rund, siehe Bild).
4. Zustand wird nie nur durch Farbe gezeigt: immer Text oder Symbol dazu.
5. Dicht, aber lesbar: Dashboard-Dichte (Zeilen 56–72 px), nicht Marketing-Luft.
6. Keine Emojis als Symbole. Symbole kommen aus dem vorhandenen Sprite (`icon("#i-…")`).
7. Alle Texte deutsch, Anrede neutral, Datum `TT.MM.JJJJ, HH:MM` wie im Bild.

## 2. Tokens

Nur bestehende Variablen aus `:root` verwenden.

| Zweck | Token |
|---|---|
| Seitenhintergrund / Panel | `--bg`, `--bg-panel`, `--panel-fill` |
| Linien | `--line` (Standard), `--line-strong` (Rahmen von Feldern, Hover) |
| Flächen leicht abgesetzt | `--glass`, `--glass-2` |
| Text | `--text` (Haupt), `--text-2` (Zweit), `--text-3` (Meta, Labels) |
| Marke / Auswahl / aktive Reiter | `--brand`, `--brand-bright`, `--brand-deep` |
| Fokus, Hinweise, Links | `--blue`, `--blue-soft` |
| Erfolg / angenommen | `--live` (= `--win`) |
| Fehler / abgelehnt | `--loss` |
| Warnung / offen | `--warn` |
| Staff / Sonderrollen | `--purple`, `--purple-soft` |
| Schrift | `--f-display` (Text), `--f-label` (Labels), `--f-accent` (große Zahlen), `--f-mono` (IDs, Codes) |
| Bewegung | `--t-fast` 140 ms, `--t-mid` 260 ms, `--ease` |
| Schnittmaße | `--cut` 14 px (Panels), `--cut-sm` 7 px (Chips, Knöpfe) |

Kontrast: `--text-3` (#8a95a3) auf `--bg` erreicht rund 6:1 und darf für Meta-Text ab 12 px genutzt werden. Kleiner als 11 px und `--text-3` auf `--glass-2` oder auf Statusflächen ist zu vermeiden. Auf Statusflächen (Chip mit 7–12 % Tönung) den Text mit `color-mix(in srgb, var(--live) 35%, #fff)` aufhellen, wie bei `.card[data-state="active"] .status`.

## 3. Typografie

| Rolle | Schrift | Größe / Gewicht |
|---|---|---|
| Seitentitel | Oxanium | wie `.aphead` heute |
| Panelüberschrift („BEWERBUNGEN“) | Rajdhani, Großbuchstaben, `letter-spacing:.12em` | 12 px / 700, `--text-2` |
| Zeilentitel (Name · Formular) | Oxanium | 14–15 px / 600, `--text` |
| Zeilen-Meta (`#10 · 11.11.2026, 19:40 · …`) | Oxanium | 12.5 px / 400, `--text-3` |
| Kennzahlen | Orbitron (`--f-accent`) | 17–20 px / 700, `font-variant-numeric:tabular-nums` |
| Kennzahl-Label | Rajdhani, Großbuchstaben | 11 px / 600, `.14em` |
| Chips, Status | Rajdhani, Großbuchstaben | 11 px / 600, `.1em` (wie `.pill`) |
| IDs, U-Codes, Kanal-IDs | `--f-mono` | 12–13 px |
| Fließtext Antworten | Oxanium | 14 px / Zeilenhöhe 1.55, max. Breite 72ch |

Zahlen immer tabellarisch. Lange Namen mit `text-overflow:ellipsis` kürzen, den vollen Namen im `title` und im Detail zeigen.

## 4. Abstände

Raster 4 px. Vorgabe für neue Teile:

- Abstand zwischen Zeilen: 6 px (`.aplist` heute), Zeileninnenabstand 12 px × 14 px.
- Abstand zwischen Kennzahlen: 8 px (`.statgrid`).
- Abstand Filterleiste ↔ Liste: 12 px. Panelinnenabstand: 16–20 px.
- Abschnitte der Detailansicht: 16 px Lücke, Karten mit 16–20 px Innenabstand.
- Touch-Ziele mindestens 44 × 44 px (`pointer:coarse`, wie bei `.navfind__hit`). Zwischen anklickbaren Zielen mindestens 8 px.

---

## 5. Status-Farben

Eine Tabelle für alle drei Bereiche. Chip-Aufbau wie `.pill`: Rahmen 28–42 %, Fläche 7–12 %, Text aufgehellt, **Text immer dabei**.

| Status | Text im Chip | Farbe | Symbol |
|---|---|---|---|
| Offen | „Offen“ | `--warn` | Umschlag |
| In Prüfung (falls vorhanden) | „In Prüfung“ | `--blue-soft` | Auge |
| Angenommen | „Angenommen“ | `--live` | Haken |
| Abgelehnt | „Abgelehnt“ | `--loss` | Kreuz |
| Zurückgezogen / Abgelaufen | „Zurückgezogen“ | `--text-3` (neutral, `--line-strong`) | Strich |

Warnhinweise an Nutzern (nicht Status der Bewerbung):

| Hinweis | Farbe | Beispieltext |
|---|---|---|
| Offener Mod-Fall | `--loss` | „2 offene Fälle“ |
| Frühere Fälle, erledigt | `--warn` | „3 Fälle“ |
| Neues Konto (< 30 Tage) | `--warn` | „Konto 12 Tage“ |
| Frühere abgelehnte Bewerbung | `--text-3` | „1× abgelehnt“ |
| Staff / Team-Mitglied | `--purple` | „Team: Alpha“ |

Offene Mod-Fälle sind der einzige Hinweis in `--loss`, damit er auffällt. Mehr als drei Hinweise pro Zeile: die ersten zwei zeigen, dazu „+N“ mit allen im `title` und in der Detailansicht.

---

## 6. Bereich 1: Bewerbungsliste

### Aufbau (von oben nach unten)

1. **Kennzahlen** (`.statgrid`, 4 Kacheln wie im Bild): Offen, Heute entschieden, Annahmequote (30 Tage), Prüfer aktiv. Jede Kachel ist ein Knopf, der den passenden Filter setzt (`aria-pressed`). „Offen“ trägt `--warn` als Randfarbe, wie im Bild.
2. **Werkzeugleiste** (eine Zeile, umbrechend):
   - Textsuche (Feld mit Lupe, Platzhalter „Name, ID, #Nummer, Antwort …“), Breite flexibel, mindestens 240 px.
   - Status als Reiter-Gruppe (`.tab`, `aria-pressed`) mit Zähler (`.tab__count`): **Alle · Offen · Angenommen · Abgelehnt**. „Alle“ steht zuerst. Standard beim Öffnen: Offen, wenn welche da sind, sonst Alle.
   - Auswahlfelder: Formular („Alle Formulare“), Zeitraum („Alle Zeit“, Heute, 7 Tage, 30 Tage, Eigener Zeitraum), Prüfer („Alle Prüfer“, „Ohne Prüfer“, dann Namen).
   - Sortierung: „Neueste zuerst“ (Standard), „Älteste zuerst“, „Offene zuerst, dann neueste“, „Name A–Z“, „Wartet am längsten“.
   - „Zurücksetzen“ als Textknopf, nur sichtbar, wenn ein Filter von der Voreinstellung abweicht.
3. **Ergebniszeile** (`.resultline`): „12 von 48 Bewerbungen“ plus aktive Filter als entfernbare Chips (× mit `aria-label="Filter Status entfernen"`).
4. **Liste.** Auf breiten Schirmen eine Tabelle mit Zeilenkarten (Raster), auf schmalen gestapelte Karten.

### Zeile (Desktop ≥ 900 px)

Raster: `Avatar | Name + Meta | Rang | Team | Hinweise | Status | Aktion`

- Avatar 36–40 px rund, bisher Lila mit Symbol im Bild; mit Discord-Avatar ersetzen, Symbol nur als Rückfall.
- Zeile 1: **Name · Formular** (wie heute), Zeile 2: `#Nr · Datum · Prüfer-Info` in `--text-3`. Offene zeigen „wartet seit 3 Tagen“ in `--warn`, ab 7 Tagen in `--loss`.
- Rang: kleiner Chip mit Rang-Kürzel und Division (z. B. „Diamond II“), Farbe neutral. Ohne Rang: „Rang ?“ in `--text-3`.
- Team: Teamname als Chip, leer = Strich „–“.
- Hinweise: Chips aus Abschnitt 5.
- Status: Chip. Aktion: Knopf „Ansehen“ (`.btn--ghost`, Auge), öffnet die Detailansicht. Die ganze Zeile ist ebenfalls klickbar; der Knopf bleibt für Tastatur und Screenreader das primäre Ziel.
- Hover: `border-color: var(--line-strong)`, Hintergrund `--glass-2`. Offene Zeilen haben links einen 3-px-Balken (`inset 3px 0 0`) in `--warn`, entschiedene in `--live`/`--loss`.
- Zeilen mit offenem Mod-Fall: zusätzlich Balken in `--loss` (hat Vorrang vor `--warn`).

### Zeile (< 900 px)

Zweispaltig: oben Avatar, Name, Status; darunter Meta, dann Chips (umbrechend), unten „Ansehen“ über volle Breite (44 px hoch). Rang und Team wandern in die Chipzeile. Kein horizontales Scrollen.

### Zustände

| Zustand | Darstellung |
|---|---|
| Laden (erstes Mal) | 6 Skelettzeilen (`.skel`) in Zeilenhöhe, Kennzahlen als Skelett. `aria-busy="true"` am Panel. Keine Sprünge: Höhe vorhalten (kein Layoutwechsel). |
| Neu laden (Filter ändert sich) | Liste bleibt stehen und wird auf 60 % Deckkraft gesetzt, kleine Anzeige „Aktualisiere …“ in der Ergebniszeile. Kein Leeren. |
| Leer, nichts eingegangen | `.empty` mit Symbol: „Noch keine Bewerbungen.“ Zweitzeile: „Sobald jemand über das Formular bewirbt, erscheint es hier.“ Knopf „Zu den Einstellungen“. |
| Leer, nichts im Filter | „Keine Treffer.“ Zweitzeile nennt die aktiven Filter. Knopf „Filter zurücksetzen“. Bei Textsuche: „Nichts zu ‚xyz‘ gefunden. Suche nach Name, ID oder #Nummer.“ |
| Leer, Status „Offen“ | Positiv: „Alles bearbeitet. Keine offenen Bewerbungen.“ (`--live`-Symbol), Link „Alle anzeigen“. |
| Fehler | `.empty--error` (Rand `--warn`): „Bewerbungen konnten nicht geladen werden.“ plus Knopf „Erneut versuchen“. Die Fehlermeldung als `role="alert"`. |
| Teilfehler | Zeile bleibt, fehlende Nutzerinfo als „Info nicht verfügbar“ in `--text-3`, nie die ganze Liste kippen. |
| Keine Berechtigung | Reiter bleibt sichtbar, Inhalt: „Dafür fehlt dir die Berechtigung.“ |

### Regeln

- Suche entprellt (250 ms), ab 1 Zeichen, Filter und Suche werden in der URL gehalten (`?status=offen&q=…`), damit Zurück und Teilen funktionieren.
- Seitenlänge 25 Zeilen, „Mehr laden“ am Ende mit Zähler („25 von 48“). Bei > 200 Zeilen virtualisieren oder paginieren.
- Auswahl, Sortierung und Filter bleiben beim Zurückkehren aus der Detailansicht erhalten, samt Scrollposition.
- Prüferfilter „Ich“ als Schnellwahl ganz oben in der Liste.
- Entscheiden aus der Liste ist **nicht** vorgesehen. Entscheidung nur in der Detailansicht, damit Antworten und Nutzerprofil vor der Entscheidung sichtbar sind. (Ausnahme nach Absprache: Schnell-Ablehnen mit Pflichtnotiz.)

---

## 7. Bereich 2: Große Bewerbungsansicht

**Eigene Detailseite**, kein Aufklappen. Adresse: `…/apply/bewerbungen/<id>`, deep-linkbar, Zurück führt in die Liste mit erhaltenem Filter. Gründe: viel Inhalt, Transcript, lange Antworten, Link teilbar im Team.

### Kopf (sticky, 56 px)

`← Bewerbungen` | Avatar, **Name**, `#10 · Spieler` | Status-Chip | „Vorherige / Nächste“ (Pfeile, auch `J` / `K`, nur innerhalb der aktuellen Liste) | Knopf „In Discord öffnen“. Der Kopf bleibt beim Scrollen sichtbar und enthält auf schmalen Schirmen nur Zurück, Name, Status.

### Layout

- Breit (≥ 1100 px): zwei Spalten, links Inhalt (minmax 0, 1fr), rechts Nutzerprofil (360 px, sticky unter dem Kopf, eigener Scroll).
- Mittel (700–1099 px): eine Spalte, Profil als Karte oben unter dem Kopf, eingeklappt auf eine Zusammenfassungszeile („Rang · Team · Konto 2 J · 1 offener Fall“) mit Knopf „Profil“.
- Schmal (< 700 px): eine Spalte, Reiter unter dem Kopf: **Antworten · Profil · Verlauf · Transcript**. Entscheidung als untere feste Leiste.

### Reihenfolge in der linken Spalte

1. **Warnband**, nur wenn nötig: offener Mod-Fall, neues Konto, mehrfach abgelehnt. Rahmen `--loss` bzw. `--warn` (Muster `.modbanner`), Text zuerst, Link „Zum Fall“.
2. **Antworten.** Frage als Label (Rajdhani, `--text-3`), Antwort darunter (`--text`, 14 px). Jede Frage in einer Karte, Rahmen `--line`. Lange Antworten ab 8 Zeilen einklappen mit „Mehr anzeigen“ (`aria-expanded`). Leere Antwort: „Nicht beantwortet“ in `--text-3` kursiv. Link in Antworten werden klickbar (`rel="noopener noreferrer"`, `target=_blank`, Symbol „extern“). Keine HTML-Ausgabe: Text immer per `textContent`.
3. **Entscheidung.** Karte mit `--panel-fill`, oberer Rand 3 px: `--warn` solange offen, nach Entscheid in der Statusfarbe.
   - Zwei Knöpfe: **Annehmen** (`.btn--primary` in `--live`-Ton) und **Ablehnen** (`.btn--ghost` mit `--loss`-Rand). Nie nebeneinander mit identischem Aussehen.
   - Notizfeld (`textarea`, Label sichtbar „Notiz für das Team“, optional) und, falls Nutzer informiert wird, „Nachricht an die Person“ als getrenntes Feld. Ablehnen verlangt eine Begründung (Pflichtfeld, Fehlertext direkt am Feld).
   - Vor dem Absenden Bestätigung in einem `dialog` mit Zusammenfassung („Lanix als Spieler annehmen? Rolle X wird vergeben.“). Nach dem Entscheid: Toast, Status aktualisiert, Entscheidung zeigt „Angenommen von … am …“ mit Notiz, Knopf „Entscheidung ändern“ (nur mit Recht).
   - Während des Sendens: Knöpfe gesperrt (`aria-busy`), Text „Sende …“. Fehler: bleibt auf der Seite, Notiz bleibt erhalten, `role="alert"`.
   - Ungespeicherte Notiz: beim Verlassen Hinweis (wie `SaveBar`).
4. **Verlauf.** Senkrechte Zeitleiste: Punkt in Statusfarbe, Ereignis, Person, Datum. Ereignisse: eingegangen, Kanal erstellt, Notiz, angenommen/abgelehnt, Rolle vergeben, Nachricht gesendet. Neueste oben. Zeiten absolut, relativ („vor 3 Std.“) im `title`.
5. **Transcript** (siehe unten).

### Nutzerprofil (rechte Spalte)

Abschnitte als einklappbare Karten (`<details>`, Überschrift als `summary`, 44 px hoch). Die ersten drei sind offen:

1. **Discord**: Avatar 56 px, Anzeigename, `@name`, ID (Mono, Kopierknopf `.copy`), Konto erstellt am + Alter („2 J 4 M“, unter 30 Tagen `--warn`), Beitritt zum Server, Rollen als Chips (max. 6, Rest „+N“).
2. **Rang**: Epic-Name, RL-Rang je Playlist (Chip mit Rang und Division), letzter Abruf-Zeitpunkt, Hinweis „Nicht verknüpft“ bei fehlendem Epic-Konto, `--text-3`.
3. **Moderation**: Zähler offene/alle Fälle. Offene in `--loss`. Liste der letzten 3 mit Typ, Datum, Link. Leer: „Keine Fälle.“ in `--live`-Ton.
4. **Level**: Level, XP, Aktivität (Nachrichten 30 Tage). Eine Zeile reicht.
5. **Teams und Tryouts**: aktuelle Teams (Chip mit Rolle), vergangene Tryouts mit Ergebnis.
6. **Frühere Bewerbungen**: Liste (Nr, Formular, Status-Chip, Datum), Zeile verlinkt zur Detailseite.
7. **Tickets**: Anzahl, die letzten 3 mit Thema und Status, Link zum Transcript.

Jeder Abschnitt lädt einzeln (eigenes Skelett, eigener Fehler „Nicht verfügbar. Erneut versuchen“), damit ein langsamer Dienst nichts blockiert. Der Abschnitt „Rang“ (externe API) darf scheitern, ohne die Seite zu stören.

### Transcript des Bewerbungskanals

- Als Karte „Kanal-Transcript“ am Ende der linken Spalte, **eingebettet** mit festem Höhenmaximum (480 px, eigener Scroll) und Knopf „Vollbild öffnen“ (verlinkt auf die vorhandene Transcript-Seite aus `GuildTranscripts.ts`, öffnet im selben Tab, Zurück kommt wieder hierher).
- Nachrichten im Stil der bestehenden Transcript-Ansicht: Avatar, Name, Zeit, Text. Wer Staff ist, bekommt `.pill--staff`.
- **Anhänge**: Bilder als Vorschau (max. 240 px Höhe, `loading="lazy"`, Breite/Höhe reserviert, `alt` = Dateiname), Klick öffnet Großansicht im `dialog` mit Esc zum Schließen. Andere Dateien als Zeile mit Symbol, Name, Größe, Link „Herunterladen“. Fehlt ein Anhang: „Anhang nicht mehr verfügbar“ in `--text-3`.
- Suchfeld im Transcript („Im Verlauf suchen“) mit `<mark>` für Treffer und Zähler „3 von 7“.
- Leer: „Noch kein Transcript. Der Kanal ist noch offen.“ Mit Link zum Kanal in Discord, falls offen. Laden: 4 Skelettnachrichten.
- Das Transcript wird beim Aufklappen oder Sichtbarwerden geladen (IntersectionObserver), nicht schon beim Öffnen der Seite.

### Regeln

- Reihenfolge Lesen → Prüfen → Entscheiden: die Entscheidung steht unter den Antworten, aber ein Knopf „Zur Entscheidung“ im Kopf springt dorthin.
- Konflikte: Hat jemand anders inzwischen entschieden, zeigt ein Band „Bereits von X entschieden“ und sperrt die Knöpfe.
- Tastatur in der Detailseite: `J`/`K` nächste/vorherige, `A` Annehmen, `R` Ablehnen (öffnet nur den Bestätigungsdialog, entscheidet nie direkt), `Esc` zurück zur Liste. Nicht aktiv, solange der Fokus in einem Feld liegt (wie `busy()` in `GuildSearch.ts`).

---

## 8. Bereich 3: Globale Suche

Bestehendes `.navfind`-Fenster erweitern, nicht neu bauen. Öffnen weiterhin über Strg+K, `/`, rechte Umschalttaste und die Leiste „Suchen …“ (Hinweis dort „⇧ rechts“ um „Strg K“ ergänzen).

### Aufbau

- Eingabe oben (Lupe, Platzhalter „Seiten, Bewerbungen, Nutzer, Tickets … suchen“). Rechts im Feld ein Lade-Kreis, wenn Inhalte geholt werden.
- Darunter bei leerer Eingabe: Abschnitt **Zuletzt** (max. 5 zuletzt geöffnete Treffer) und **Tipps** (Präfixe, siehe unten).
- Treffer, gruppiert, jede Gruppe mit Kopf (`.navfind__group`) und Zähler:

| Reihenfolge | Gruppe | Zeile zeigt | `small` rechts |
|---|---|---|---|
| 1 | Seiten und Module (heute: Seiten, Unterseiten, Module, Rollen-Listen) | Name | Bereich |
| 2 | Bewerbungen | `#10 Lanix · Spieler` + Status-Chip | Datum |
| 3 | Nutzer | Avatar, Name, `@name` | U-Code oder ID |
| 4 | Tickets und Transcripts | `#1234 Thema` | Status, Datum |
| 5 | Teams | Teamname | Mitgliederzahl |
| 6 | Mod-Fälle | `Fall 57 · Verwarnung` + Nutzer | Datum |
| 7 | Aus (ausgeschaltete Module) | wie heute | |

  Die Reihenfolge der Gruppen richtet sich nach der Eingabe: Passt ein Präfix, steht diese Gruppe allein. Ohne Präfix gilt die Tabelle, **aber** hat die Eingabe die Form `#123` oder `U-…`, rückt die passende Gruppe an die erste Stelle.
- Je Gruppe höchstens **5** Zeilen, darunter „Alle N Bewerbungen anzeigen →“ (öffnet die Liste mit gesetztem Suchbegriff). Insgesamt höchstens 25 Zeilen. Seiten und Module werden sofort lokal gefunden (wie heute), Inhalte kommen nach 200 ms Entprellung vom Server. Ergebnisse der Seiten stehen sofort, Inhaltsgruppen füllen sich nach, jede mit eigenem Skelett (2 Zeilen), damit nichts springt.

### Zeilen

Höhe 44 px (Touch: min. 44), Aufbau wie `.navfind__hit`: Symbol (15 px) | Titel | Chip (optional) | `small`. Das Symbol zeigt die Art (Bewerbung, Nutzer, Ticket, Team, Fall), Art und Status stehen zusätzlich als Text (`aria-label` der Zeile: „Bewerbung, Lanix, offen“).

### Hervorhebung

- Treffer in Titel und Zweitzeile mit `<mark>` (Marke ist im Dashboard schon `--brand`, fett, ohne Hintergrund; so beibehalten). Nicht nur Farbe: Fett dazu, so bleibt es ohne Farbsehen erkennbar.
- Mehrere Wörter: jedes Wort einzeln markieren. Vergleich über `fold()` aus `NavSearch.ts` (Umlaute, Akzente, Groß/Klein egal). Markiert wird im Originaltext, also Positionen aus dem gefalteten Text zurückrechnen.
- Trifft nur ein nicht angezeigtes Feld (z. B. Antwort der Bewerbung), erscheint darunter ein Textauszug (1 Zeile, 80 Zeichen, `--text-3`) mit dem markierten Treffer: „… Antwort: **Diamond** seit 2023 …“.
- Nutzereingaben nie als HTML einfügen: `<mark>` per DOM-Knoten bauen, wie `label()` heute.

### Filter-Präfixe

Eingabe `präfix:begriff`, das Präfix wird als Chip vor dem Feld gezeigt (Rajdhani, `--blue-soft`) und lässt sich mit Rücktaste entfernen.

| Eingabe | Wirkung |
|---|---|
| `user:lanix` / `u:` | nur Nutzer (Anzeigename, `@name`, ID) |
| `bew:` / `apply:` | nur Bewerbungen |
| `ticket:` / `t:` | nur Tickets und Transcripts |
| `team:` | nur Teams |
| `fall:` / `mod:` | nur Mod-Fälle |
| `seite:` / `>` | nur Seiten und Module |
| `status:offen`, `status:angenommen` | zusätzlich nach Status (mit Gruppen kombinierbar: `bew: status:offen lanix`) |
| `#123` | Nummer: Bewerbung, Ticket oder Fall mit dieser Nummer, die Gruppen mit genauem Treffer zuerst |
| `U-ABC123` (U-Code) | genau dieser Nutzer, Treffer steht allein und ist vorgewählt, Enter öffnet das Profil |
| `123456789012345678` (Discord-ID, 17–20 Ziffern) | genau dieser Nutzer oder Kanal |

Beim Tippen von `:` oder bei leerer Eingabe erscheint in „Tipps“ die Präfixliste als anklickbare Zeilen (Eintrag einfügen). Unbekanntes Präfix wird als normaler Text behandelt, ohne Fehler.

### Tastatur

| Taste | Wirkung |
|---|---|
| Strg+K (Mac: ⌘K), `/` , rechte Umschalttaste | öffnen (nicht aus Feldern oder über offenen Dialogen, wie `busy()`) |
| ↓ / ↑ | nächster / voriger Treffer, über Gruppen hinweg, am Ende wieder an den Anfang |
| Pos1 / Ende | erster / letzter Treffer |
| Enter | Treffer öffnen. Seiten: wie heute. Inhalte: Detailseite |
| Strg+Enter | in neuem Tab öffnen |
| Tab | zum nächsten Präfix-Vorschlag vervollständigen; sonst ist der Fokus im Dialog gefangen |
| Rücktaste in leerem Feld | Präfix-Chip entfernen |
| Esc | Eingabe leeren, bei leerer Eingabe schließen, Fokus zurück zum Auslöser |

Semantik: Feld mit `role="combobox"`, `aria-activedescendant` auf den gewählten Treffer, `aria-controls`, Liste `role="listbox"`, Gruppen als `role="group"` mit `aria-labelledby` auf den Gruppenkopf, Treffer `role="option"` mit `aria-selected`. Anzahl der Treffer per `aria-live="polite"` ansagen („7 Treffer“, „Keine Treffer“). Der gewählte Eintrag bleibt im Sichtbereich (`scrollIntoView({block:"nearest"})`).

### Zustände

| Zustand | Darstellung |
|---|---|
| Leer (nichts getippt) | „Zuletzt“ (max. 5) und „Tipps“. Ohne Verlauf nur Tipps und häufige Seiten wie heute (`browseNav`). |
| Nur 1 Zeichen | Nur Seiten lokal. Hinweis „Mehr Zeichen für Inhalte“ ab Eingabe unter 2 Zeichen. |
| Laden | Seitentreffer sofort, darunter pro Gruppe 2 Skelettzeilen, Spinner im Feld. |
| Keine Treffer | `navfind__empty`: „Nichts zu ‚xyz‘ gefunden.“ Darunter Vorschläge: „Mit `user:` nur Nutzer durchsuchen“, „Nummer? Probiere `#123`“. Mit aktivem Präfix: „Ohne Filter suchen“ (entfernt den Chip). |
| Teilausfall | Gruppe zeigt „Nutzer konnten nicht geladen werden. Erneut versuchen.“ in `--warn`, die anderen Gruppen bleiben. |
| Keine Berechtigung | Gruppen, die man nicht sehen darf, erscheinen gar nicht (wie heute bei Seiten). Bei Präfix darauf: „Dafür fehlt dir die Berechtigung.“ |
| Fußzeile | wie heute: `↑ ↓ wählen · Enter öffnen · Esc schließen`, ergänzt um `Strg Enter neuer Tab`; auf Touch ausgeblendet. |

### Datenschutz und Sicherheit in der Suche

- Inhalte (Antworten, Transcript-Text) erscheinen nur als Auszug und nur für Personen mit dem Recht auf die jeweilige Seite.
- Suchbegriffe werden nicht in der URL oder im Protokoll abgelegt. „Zuletzt“ nur lokal (`Prefs`), nur Titel und Ziel, nie Auszüge von Antworten.

---

## 9. Barrierefreiheit

- **Kontrast**: Text 4.5:1, große Schrift und Symbole 3:1. Rahmen und Fokus 3:1. Statusfarben immer mit Text. Auf getönten Flächen Text aufhellen (siehe Abschnitt 2).
- **Fokus**: der globale Ring bleibt (`:focus-visible`, 2 px `--blue`, Abstand 3 px). Nicht entfernen, auch nicht in Zeilen und Chips. In Zeilen mit Balken den Ring nach außen legen (`outline-offset:3px`), damit er nicht vom Balken überdeckt wird.
- **Tastatur**: alle Funktionen ohne Maus. Reihenfolge = visuelle Reihenfolge. Eine Zeile ist **ein** Tab-Stopp (der Knopf „Ansehen“), die Zeile selbst nicht zusätzlich, um Tab-Fallen in Listen zu vermeiden. Reiter (`.tab`) als Knopfgruppe mit `aria-pressed`, wie heute.
- **Screenreader**: Liste als `<ul>`/`<ol>` mit `<li>`, Zeilenname im Knopf („Bewerbung #10 von Lanix ansehen“). Statuswechsel und Ladeende per `aria-live="polite"`, Fehler `role="alert"`. Überschriftenebenen ohne Sprung (h1 Seite, h2 Abschnitte).
- **Dialoge** (`dialog`): Fokus hinein, Esc schließt, Fokus zurück zum Auslöser, Hintergrund gesperrt.
- **Bewegung**: Übergänge 140–260 ms über die Tokens, nur `opacity`, `transform`, Farbe. Kein Animieren von Breite/Höhe. Mit `prefers-reduced-motion:reduce` entfallen Skelett-Glanz, Pulsieren und Gleiten.
- **Touch**: Ziele ≥ 44 px (`pointer:coarse`), Hover nie einziger Weg (`@media (hover:none)` alles auch ohne Hover erreichbar).
- **Sprache und Zoom**: `lang="de"`, Zoom 200 % ohne Verlust und ohne Quer-Scrollen, Schrift in `rem`/`px` wie heute, nie unter 11 px (nur Rajdhani-Labels).

## 10. Responsive

Haltepunkte wie in `style.css` verwenden, keine neuen erfinden: **1200**, **900/940**, **860**, **700**, **620**, **430**.

| Breite | Liste | Detail | Suche |
|---|---|---|---|
| ≥ 1200 | Tabellenzeile mit allen Spalten, 4 Kennzahlen in einer Reihe | zwei Spalten (Inhalt + Profil 360 px sticky) | Fenster 640 px, oben zentriert |
| 900–1199 | Tabellenzeile, Rang/Team schmaler | zwei Spalten, Profil 320 px | wie oben |
| 700–899 | Zeilen zweizeilig, Kennzahlen 2 × 2 | eine Spalte, Profil als eingeklappte Karte | Fenster 90 % Breite |
| 620–699 | wie oben | Reiter statt Spalten | Fenster fast vollbreit |
| < 620 | Karten, Filter in einem Zuklapp-Bereich „Filter (2)“, Knopf 44 px | Reiter Antworten/Profil/Verlauf/Transcript, Entscheidung als feste untere Leiste (`position:sticky;bottom:0`, Safe-Area beachten) | Vollbild, Eingabe oben, Fußzeile ausgeblendet |

Allgemein: kein horizontales Scrollen. Lange Namen und IDs mit `overflow-wrap:anywhere`. Tabellenbreite darf nie über das Panel hinausgehen. Bilder und Anhänge `max-width:100%` mit reserviertem Platz gegen Layoutsprünge.

## 11. Konkrete UX-Regeln (Kurzfassung)

1. Offene zuerst, älteste Wartezeit sichtbar, Wartezeit ab 7 Tagen rot.
2. Filter und Suche stehen in der URL und überleben Zurück.
3. Offene Mod-Fälle sind der einzige rote Hinweis in der Zeile.
4. Entscheiden nur in der Detailansicht, mit Bestätigung, Ablehnen mit Pflichtbegründung.
5. Nie leeren beim Neuladen, Skelette in der Zeilenhöhe, kein Layoutsprung.
6. Jede Leere hat eine Handlung (zurücksetzen, erneut versuchen, zu den Einstellungen).
7. Profilabschnitte laden einzeln und dürfen einzeln scheitern.
8. Transcript lädt erst bei Sicht, Anhänge lazy, Großansicht per Dialog.
9. Suche: Seiten sofort lokal, Inhalte nachgeladen, höchstens 5 Zeilen je Gruppe, Präfix-Chips, `#123` und U-Code treffen genau.
10. Hervorhebung nie nur Farbe (fett dazu), nie als HTML einfügen.
11. Tastatur voll bedienbar, Shortcuts nie in Feldern und nie ohne Bestätigung entscheidend.
12. Bestehende Tokens, Radius 0, Rajdhani-Labels, Orbitron-Zahlen. Keine neuen Farben.

## 12. Offene Punkte für die Umsetzung

- Welche Status die Bewerbung wirklich kennt (z. B. „In Prüfung“, „Zurückgezogen“), bitte vor der Umsetzung gegen `GuildApply.ts` und das Schema abgleichen. Die Tabelle in Abschnitt 5 ist darauf ausgelegt, Zeilen zu streichen.
- Serverseitige Suche (Endpunkt, Rechteprüfung, Entprellung, Auszüge) und die Felder für Rang, Team und Fälle pro Zeile gibt es heute nicht. Die Liste braucht sie gebündelt in einem Aufruf, nicht je Zeile einer.
- Der Nutzer-Code („U-Code“) ist in den gelesenen Dateien nicht belegt. Format und Vorkommen vor der Umsetzung klären.
- Nach Änderungen an `src/dashboard/client/` das Bundle neu bauen und einchecken (`npm run build:dashboard`, siehe Projektakte).

## 13. Gewählte Entwürfe (Stand Freigabe K-0273/K-0274)

Verbindlich für die Umsetzung, Dateien unter `design/entwuerfe/`:

- **Liste:** `liste-c-posteingang.html`. Filterleiste links (Formular, Zeitraum, Prüfer, Hinweise mit Zählern), rechts nach Dringlichkeit gruppiert: Dringend (Mod-Fall oder über 7 Tage), Wartet, Zuletzt entschieden. Statusreiter Alle/Offen/Angenommen/Abgelehnt mit Zähler wirken als Schnellfilter. Dieser Entwurf geht Abschnitt 6 (Tabellenzeile) vor, die Zeilen bleiben aber nach Abschnitt 5 gefärbt.
- **Bewerbungsseite:** `detail-seite.html`. Zwei Spalten wie in Abschnitt 7, dazu Kurzprofil-Streifen oben, Prüf-Häkchen vor der Entscheidung, Transcript-Filter (Nur Anhänge, Nur Staff).
- **Rang-Karte:** Ein Tracker-Link (`rocketleague.tracker.network/.../profile/epic/<Name>/...`) oder ein Epic-Name in den Antworten wird erkannt, nur der Epic-Name wird gelesen und bei Prime abgefragt (`PrimeService`). Die Karte zeigt Ränge je Playlist (MMR, Spiele, Serie), weitere Modi, Turnier, Karriere-Werte, Ingame-Club und verknüpfte Konten. Die angegebene Rangangabe wird mit Prime verglichen und bei Abweichung gewarnt. Zustände: lädt, nicht gefunden, Prime nicht erreichbar (gespeicherter Stand mit Datum), Zugang abgelehnt (Details nur für Developer), kein Link (Eingabefeld), Abweichung. Nach Abschnitt 7 darf die Karte scheitern, ohne die Seite zu stören.
- **Suche:** `suche-c-reiter.html`. Ein Fenster mit Typ-Reitern (Alles, Seiten, Bewerbungen, Nutzer, Tickets, Teams, Fälle) mit Zählern, Alt+1 bis 6 (nicht Strg: Chrome und Edge belegen Strg+1 bis 6 selbst) und ←/→ zum Wechseln. Präfixe aus Abschnitt 8 schalten den Reiter um, bleiben also als Abkürzung. Der Rest von Abschnitt 8 gilt.
- Nicht gewählt und entfernt: Board-Liste, Suchseite mit Schnellfenster, Tabelle, Karten, Split-View.

Offen vor der Umsetzung: aus welchen Antwortfeldern Link oder Epic-Name gelesen werden, und ein Dashboard-Aufruf für `PrimeService` (Epic-Name oder 32-stellige Konto-ID).

---

# Teil J-0069: Bewerbungs-Detailansicht mit Live-Verlauf und Schreibfeld, Live-Posteingang

Dieser Teil ergänzt die Vorgaben von J-0067 oben und ersetzt dort nur, was hier ausdrücklich genannt ist. Es wurde kein Code geändert. **Der bestehende Look bleibt**, es gibt kein neues Design-System.

Grundlage, gelesen: `style.css` (Tokens, `.lt*` Live Tickets, `.apx*` Liste, `.apd*` Detailseite), `pages/GuildLive.ts`, `pages/GuildApplyDetail.ts` (`paintTranscript`), `pages/GuildApplyInbox.ts`, `builder/TranscriptHtml.ts` (`RenderLive`, `LIVE_CSS`), Bild `nachtrag-1-1.png`. Die Regeln des Skills ui-ux-pro-max (Kontrast 4.5:1, Fokus, Ziele ab 44 px, Reduced Motion, Zustände nie nur per Farbe) sind eingearbeitet. Farben, Schriften und Stil kommen aus dem Bestand, nicht aus der Skill-Datenbank.

## A. Befund zum Ist-Stand

- Der Block „Kanal-Transcript“ (`paintTranscript`) zeichnet jede Nachricht selbst (`.apd__msg`: Avatar, Name, Zeit, Text, Anhänge, Sticker). **Embeds und Components V2 fehlen.** Eine reine Bot-Karte erscheint deshalb nur als Avatar, Name und Zeit (Bild: „RL Nexus Development · BOT · 21.12.2026, 16:51“ ohne Inhalt, „1 Nachrichten“).
- Live Tickets zeigen den Verlauf anders: Der Server liefert je Nachricht fertiges HTML (`RenderLive`, mit Embeds, Komponenten, Antworten, Erwähnungen). Der Client setzt es in ein **Shadow DOM** (`.ltlog`, Look des Discord-Transcripts, `LIVE_CSS`). Die Verbindung läuft per `EventSource` (`ready`, `message`, `edit`, `remove`). Dazu gehören der Status „Live“ bzw. „Verbindung weg, verbinde neu …“, der Knopf „Neue Nachrichten“ und das Schreibfeld `.ltcompose`.
- **Entscheidung:** Die Detailansicht nutzt dieselbe Darstellung wie Live Tickets, nicht die eigene Nachrichtenzeichnung. Gleicher Renderer, gleiche Bausteine, gleiches Aussehen. Die eigene `.apd__msg`-Darstellung entfällt als Hauptansicht.

## B. Aufbau der Detailseite (ändert Abschnitt 7 nur beim Transcript)

Spalten, Kopf, Antworten, Entscheidung, Verlauf und Profil bleiben wie in Abschnitt 7 und 13. Der Block „Kanal-Transcript“ wird zum Block **„Kanal“** (`.apd__panel`, `data-sec="transcript"` unverändert lassen, der Reiter in der schmalen Ansicht heißt „Kanal“). Er steht in der linken Spalte an derselben Stelle wie heute.

Aufbau von oben nach unten in einer Karte:

1. **Kopfzeile** (`.apd__h`, Symbol `#i-scroll`): Titel „KANAL“ (Rajdhani), rechts `small` mit `#bewerbung-miqorl-10 · 12 Nachrichten · 2 Anhänge`, daneben der Verbindungsstatus (Abschnitt C).
2. **Bedienleiste** (`.apd__tbar`, bleibt, Abschnitt F).
3. **Verlauf** im Shadow DOM wie `.ltlog`, feste Höhe, eigener Scroll.
4. **Schreibzone**, je nach Zustand: Schreibfeld, Nur-Lesen-Band oder Sammelkanal-Hinweis (Abschnitte C bis E).

Höhe des Verlaufs: `clamp(320px, 55vh, 640px)` auf breiten Schirmen. Die Seite scrollt weiter, der Verlauf in sich, wie bei Live Tickets. Im Vollbild füllt die Karte `100vh` abzüglich Kopf. Schmal (unter 700 px) nimmt der Reiter „Kanal“ die Höhe abzüglich Kopf, Reiterleiste und Schreibzone.

Der Verlauf wird wie bisher das Transcript **erst bei Sicht geladen** (IntersectionObserver). Ist die Bewerbung offen und hat einen Kanal, verbindet sich der Live-Strom beim ersten Sichtbarwerden und bleibt verbunden, solange die Seite offen ist.

## C. Zustände des Kanal-Blocks

Jeder Zustand hat Text und Symbol, nie nur Farbe. Die Anzeige sitzt rechts in der Kopfzeile als Chip nach dem Muster `.ltlive` (Punkt 8 px, Rajdhani 12 px / 600, `.1em`, Großbuchstaben).

| Zustand | Chip | Farbe | Verlauf | Schreibzone |
|---|---|---|---|---|
| Live verbunden (offen oder ausstehend, eigener Kanal) | „LIVE“ mit Punkt | `--live` | live, Neues unten | Schreibfeld |
| Verbindung getrennt, verbindet neu | „VERBINDUNG WEG, VERBINDE NEU …“ | `--warn` (`.ltlive.is-off`) | bleibt stehen, nichts leeren | Feld sichtbar, Senden gesperrt (Abschnitt E) |
| Lädt (erste Verbindung) | „VERBINDE …“ | `--text-3` | 4 Skelettnachrichten (`.sb`) | Feld gesperrt, `aria-busy` |
| Kanal geschlossen oder Bewerbung entschieden | „ENTSCHIEDEN“ bzw. „KANAL GESCHLOSSEN“, Symbol `#i-archive` | `--text-3`, Rahmen `--line-strong` | gespeichertes Transcript, nur lesen, kein Strom | Nur-Lesen-Band |
| Sammelkanal ohne eigenen Kanal | „SAMMELKANAL“, Symbol `#i-message` | `--blue-soft` | keiner | Hinweis, kein Feld |
| Kein Transcript gespeichert | „KEIN VERLAUF“ | `--text-3` | `.tkempty--big`: „Für diese Bewerbung wurde kein Transcript gespeichert.“ | Nur-Lesen-Band |
| Fehler beim Laden | „NICHT GELADEN“ | `--warn` | Banner (`banner("warn", …)`) mit „Erneut versuchen“ | gesperrt |
| Keine Berechtigung | Text „Dafür fehlt dir die Berechtigung.“ | `--text-3` | keiner | kein Feld |

Texte:

- **Nur-Lesen-Band** (Muster `.apd__banner`, neutral: Rahmen `--line-strong`, Fläche `--glass`, Text `--text-2`, Symbol `#i-archive`): „Der Kanal ist geschlossen. Die Bewerbung wurde am 21.12.2026, 16:51 von Name angenommen. Der Verlauf ist nur zum Lesen.“ Bei Ablehnung entsprechend „abgelehnt“. `--loss` steht nur am Statuschip, nicht am Band. Ohne Entscheidung, aber mit geschlossenem Kanal: „Der Kanal ist geschlossen. Der Verlauf ist nur zum Lesen.“
- **Sammelkanal-Hinweis** (Ton Blau wie `.apd__trk`: Rahmen `--blue` 34 %, Fläche `--blue` 7 %, Text `--blue-soft` aufgehellt): „Diese Bewerbung hat keinen eigenen Kanal. Die Antworten stehen im Sammelkanal #name. Einen Verlauf und ein Schreibfeld gibt es hier nicht.“ Darunter der Knopf „Kanal in Discord“ (`.btn--quiet`, `target=_blank`, `rel="noopener noreferrer"`), wenn die Kanal-ID bekannt ist.
- Zustände wechseln **ohne Neuladen**, etwa wenn während des Schreibens entschieden wird. Das Schreibfeld wird zum Nur-Lesen-Band, der Entwurf bleibt als Text stehen und trägt den Vermerk „Entwurf wird nicht gesendet“. Nichts geht still verloren.

## D. Verlauf: was angezeigt wird

Alles, was im Kanal steht, erscheint: **Bot-Nachrichten, Embeds, Components V2, Systemmeldungen, Antworten, Erwähnungen, Anhänge, Sticker.** Der Client filtert und kürzt nichts außer über die Bedienleiste.

- Renderer wie Live Tickets: Der Server rendert per `RenderLive`, der Client hängt das HTML in ein Shadow DOM (`attachShadow` mit `mode:"open"`, Stil `LIVE_CSS`). Entschiedene Bewerbungen nutzen aus dem gespeicherten Transcript **dieselbe Hülle**, damit offen und entschieden gleich aussehen. Kein zweiter Nachrichten-Look.
- Das Shadow DOM behält den dunklen Discord-Look (wie `.ltlog` heute, Grundton `#313338`). Es ist die einzige Fläche mit rohen Farben und gewollt: Sie bildet Discord ab und gehört nicht zum Dashboard-Theme. Der Rahmen drumherum nutzt nur Tokens.
- Bot-Nachrichten tragen das vorhandene Etikett „BOT“ (Pill in `--purple`, wie im Bild), Staff das Etikett „STAFF“ (`.pill--staff`). Der Text steht immer dabei.
- Systemmeldungen (Beitritt, Pin, Umbenennung): eigene Zeile mit Symbol, `--text-3`, Zeit daneben, keine Avatar-Zeile.
- Antworten: Zitatzeile über der Nachricht mit Name und Auszug. Ist das Ziel nicht geladen, steht dort „Antwort auf eine ältere Nachricht“ (Text des Renderers).
- Erwähnungen als Chips mit Anzeigename, nie die rohe ID. Unbekannte: „@unbekannt“ bzw. „#unbekannt“.
- Embeds: Farbbalken links, Titel, Beschreibung, Felder, Bild, Fußzeile wie im Renderer. Links mit `rel="noopener noreferrer"`.
- Components V2: Container, Textblöcke, Trenner, Medien und Buttons **nur als Anzeige**. Buttons sind nicht bedienbar (`aria-disabled="true"`, Cursor `default`, `title` „Nur Anzeige“). Entschieden wird nur in der Entscheidungskarte.
- Anhänge: Bilder lazy, höchstens 240 px hoch, Klick öffnet die Großansicht (`dialog`, `.apd__dlg--img`, Esc schließt, Fokus zurück). Andere Dateien als Zeile mit Symbol, Name, Größe. Fehlende: „Anhang nicht mehr verfügbar“.
- Inhalte sind nie ungeprüftes HTML. HTML kommt nur aus dem Renderer, der escaped. Nutzertext im Client nur per `textContent`.
- Gekürzte Transcripts: Hinweis „Das Transcript ist gekürzt: die ältesten Nachrichten fehlen.“ (`hintline is-warn`). Ältere Nachrichten über „Ältere laden“ (Muster `.more` aus `GuildLive`), die Scrollposition bleibt dabei erhalten.

### Live-Verhalten im Verlauf

- Steht der Verlauf unten (innerhalb 80 px), läuft er mit neuen Nachrichten mit. Sonst bleibt die Position, und der Knopf **„N neue Nachrichten“** (`.ltfresh`, Pille unten mittig, `--blue`, Symbol `#i-down`) erscheint. Klick scrollt nach unten. Der Verlauf trägt `role="log"`, `aria-live="polite"`, `aria-label="Verlauf des Kanals"`.
- Bearbeitete und gelöschte Nachrichten ändern sich an Ort und Stelle (`edit`, `remove`). Gelöschte werden zur Zeile „Nachricht gelöscht“ in `--text-3`, damit der Verlauf nachvollziehbar bleibt.
- Neue Nachrichten blenden in 140 ms ein, nur über `opacity`. Mit `prefers-reduced-motion` entfällt das.
- Nach dem Wiederverbinden holt der Client Verpasstes nach (wie `resync()` in `GuildLive`), ohne Doppelte.

## E. Schreibfeld

Gilt **nur für offene oder ausstehende Bewerbungen mit eigenem Kanal.** Aufbau wie `.ltcompose` in Live Tickets, nichts Neues:

- Zeile: Anhang, Galerie und Emoji, Textfeld, Senden. Das Textfeld wächst bis 180 px, die Ziele sind 44 × 44 px, Senden ist `btn btn--primary` mit Symbol `#i-arrow`.
- Platzhalter „Antwort als {Name} …“. Die Hinweiszeile (`.ltcompose__hint`, 11.5 px, `--text-3`) lautet: „Enter sendet, Shift+Enter macht eine neue Zeile. In Discord steht dein Name mit „via Dashboard“.“ Der Zeichenzähler (`.ltcompose__count`, `--warn`) erscheint ab 90 % des Limits.
- Senden: Knopf gesperrt, Text „Sende …“, `aria-busy`. Bei Fehler bleibt der Text im Feld, der Fehler steht direkt darunter (`role="alert"`, `--loss`, 12.5 px) mit Grund und „Erneut senden“. Bei Erfolg wird das Feld geleert, der Fokus bleibt darin, und die Nachricht kommt über den Live-Strom, nie doppelt angelegt.
- Getrennte Verbindung: Das Feld bleibt benutzbar, damit nichts verloren geht. „Senden“ ist gesperrt, die Hinweiszeile sagt „Warte auf Verbindung …“ in `--warn`. Nach dem Verbinden ist es wieder aktiv.
- Kein Ton und kein Toast beim eigenen Senden. Nur Fehler werden gemeldet.
- Leer oder nur Leerzeichen: „Senden“ gesperrt, kein Fehlertext.
- Ungesendeter Text: beim Verlassen der Seite Hinweis nach dem SaveBar-Muster. Der Entwurf liegt pro Bewerbung im Speicher, nicht in `localStorage`.
- Die Nachricht sieht auch die Person, die sich beworben hat. Vor dem ersten Senden steht einmalig über dem Feld: „Diese Nachricht sieht auch die Person, die sich beworben hat.“ (Ton `.ltact__note`, schließbar, gilt für die Sitzung). Internes gehört in „Notiz für das Team“.
- Mobil (unter 620 px): Textfeld volle Breite oben, Senden rechts darunter, Hinweiszeile ausgeblendet, wie `.ltcompose` heute. Die feste untere Entscheidungsleiste (unter 700 px) bleibt im Reiter „Kanal“ ausgeblendet, damit sie das Schreibfeld nicht verdeckt. Die Entscheidung liegt im Reiter „Antworten“.

## F. Bedienleiste (vorhanden, bleibt)

Suche, „Nur Anhänge“, „Nur Staff“, Zähler, „Vollbild öffnen“ und „Herunterladen“ bleiben in dieser Reihenfolge, Aufbau wie `.apd__tbar`. Sie wirken künftig auf den **Verlauf im Shadow DOM**, nicht auf die alte Eigenzeichnung.

- **Suche** („Im Verlauf suchen“, `type=search`, höchstens 100 Zeichen): durchsucht Text, Embed-Titel und -Beschreibungen, Felder, Komponenten-Texte, Dateinamen und Anzeigenamen. Treffer mit `<mark>` (im Shadow DOM mit eigener Regel, getönter Hintergrund **und fett**). Zähler „2 von 7“ bzw. „Keine Treffer“ (`aria-live="polite"`). Enter und Umschalt+Enter springen vor und zurück, Esc leert. Der aktuelle Treffer hat einen Rahmen (`mark.is-cur`).
- **Nur Anhänge** (`aria-pressed`): nur Nachrichten mit Anhang oder Sticker. **Nur Staff**: nur Nachrichten des Teams. Bot-Nachrichten gelten nicht als Staff und fallen heraus, das steht im `title` („Nachrichten des Teams, ohne Bot“). Aktiv heißt `--brand`-Fläche wie bei `.apd__tbar .btn[aria-pressed="true"]`.
- **Filter und Live:** Neue Nachrichten, die einem aktiven Filter nicht entsprechen, bleiben unsichtbar und erscheinen nur im Zähler als „+1 ausgeblendet“ in `--text-3`. „Neue Nachrichten“ zählt nur sichtbare. Beim Filtern springt die Scrollposition nicht.
- **Leer durch Filter:** „Nichts im Verlauf passt zu den Filtern.“ mit Knopf „Filter zurücksetzen“.
- **Vollbild öffnen** führt im selben Tab auf die bestehende Transcript-Seite, Zurück kommt hierher. Gibt es noch kein gespeichertes Transcript, entfällt der Knopf, damit es keinen toten Link gibt. **Herunterladen** gibt es nur mit gespeichertem Transcript (`download`-Attribut). Beide sind `btn btn--quiet` mit Symbol und sichtbarem Text.
- Schmal (unter 620 px): Suche volle Breite in der ersten Zeile, die Knöpfe darunter in einer Zeile. „Vollbild“ und „Herunterladen“ zeigen dann nur das Symbol, `aria-label` und `title` bleiben. Ziele ab 44 px bei `pointer:coarse`.

## G. Annehmen und Ablehnen je Formular (ändert die Entscheidungskarte)

Jedes Formular schaltet **Annehmen** und **Ablehnen** einzeln ein oder aus.

- Ist ein Knopf aus, **gibt es ihn nicht.** Er ist nicht ausgegraut, nicht per CSS versteckt, nicht im Tab-Weg und nicht per Tastenkürzel erreichbar, und es bleibt keine Lücke im Layout. `A` und `R` aus Abschnitt 7 gelten nur für vorhandene Knöpfe.
- Sind **beide** aus, zeigt die Entscheidungskarte keine Knöpfe und keine Begründungsfelder. Stattdessen steht dort: „Für dieses Formular ist keine Entscheidung im Dashboard vorgesehen.“ (`--text-3`, Symbol `#i-info`). Die Notiz für das Team bleibt, soweit erlaubt. Der Kopf-Knopf „Zur Entscheidung“ entfällt, „Zur Notiz“ bleibt nur, wenn eine Notiz möglich ist.
- Gibt es nur **einen** Knopf, steht er allein und linksbündig, 44 px hoch. Die Töne bleiben (`.apd__yes` grün, `.apd__no` rot), es entsteht kein neues Aussehen. Bei nur „Ablehnen“ bleibt die Begründung Pflicht. Bei nur „Annehmen“ entfallen die Felder, die zu Ablehnen gehören.
- Entschiedene Bewerbungen zeigen immer das Ergebnis (Statuschip und „Angenommen von … am …“), unabhängig von der Einstellung.
- Ändert sich die Einstellung bei offener Seite, wirkt das beim nächsten Neuladen der Bewerbungsdaten. Der Server prüft immer zusätzlich, ein fehlender Knopf ist keine Sperre. Antwortet der Server „nicht vorgesehen“, erscheint „Das Formular lässt diese Entscheidung nicht zu.“ (`role="alert"`) und die Karte lädt neu.
- Die Liste ist nicht betroffen: Entschieden wird weiterhin nur in der Detailansicht.

## H. Live-Aktualisierung des Posteingangs (ändert Abschnitt 6 nur beim Verhalten)

Neue und geänderte Bewerbungen erscheinen ohne Neuladen. Das Layout aus Abschnitt 13 bleibt: Filter links, Gruppen Dringend, Wartet, Zuletzt entschieden.

**Verbindung**

- Derselbe Chip wie bei Live Tickets (`.ltlive`: „LIVE“ bzw. „VERBINDUNG WEG, VERBINDE NEU …“) steht in der Ergebniszeile (`.apx__rline`) rechts vor „Aktualisiere …“, auch bei leerer Liste.
- Bei Abbruch bleibt die Liste stehen und der Chip wird `--warn`. Nach dem Wiederverbinden holt der Client die Änderungen mit einer Neuabfrage der aktuellen Seite samt Filtern nach. Es gibt kein Leeren und kein Skelett.

**Neue Bewerbungen** (passend zu Filter und Suche)

- Die Zeile erscheint **an ihrem sortierten Platz** in der passenden Gruppe, nicht pauschal oben. Liegt sie oberhalb des sichtbaren Bereichs, springt nichts: Der Client gleicht die Höhe aus und zeigt oben in der Liste die Pille „N neue Bewerbungen“ (Muster `.ltfresh`, `--blue`, Symbol `#i-up`). Klick scrollt hin.
- **Dezente Markierung** neuer und geänderter Zeilen: ein Punkt vor dem Namen (8 px rund, `--blue`, mit Ring wie `.ltlive::before`) plus Text für Screenreader (`<span class="sr">Neu</span>` bzw. „Geändert“). Dazu ein einmaliger Rahmen, der in 1,6 s ausblendet (Muster `.galtile.is-new::after`, Farbe `--blue` statt `--brand`, damit er nicht mit Warnungen verwechselt wird). Es gibt kein Aufleuchten der ganzen Fläche, keinen Ton, keinen Toast, kein Blinken und keine animierte Verschiebung der anderen Zeilen.
- Der Punkt bleibt, bis die Zeile geöffnet oder die Liste verlassen wird (Sitzungszustand, nicht gespeichert).
- **Geänderte Bewerbungen** (Status, Prüfer, neue Kanalnachricht, Entscheidung): Die Zeile aktualisiert sich an Ort und Stelle, Markierung „Geändert“. Wechselt der Status, wandert sie in ihre neue Gruppe. Damit die Zeile nicht unter dem Cursor wegspringt, **bleibt sie, solange Maus oder Fokus darauf liegen**, und rückt erst nach 1,5 s ohne beides um. Der Fokus wird nie gestohlen.
- Passt eine geänderte Zeile nicht mehr zum Filter, verschwindet sie erst nach derselben Frist. Solange sie sichtbar ist, steht in der Ergebniszeile „1 Bewerbung passt nicht mehr zum Filter“ (`aria-live="polite"`).
- Kennzahlen, Reiter-Zähler und Gruppenköpfe aktualisieren sich leise, ohne Zahlenanimation (`font-variant-numeric:tabular-nums` verhindert Zittern).
- Die Seitenzahl ändert sich nicht unter dem Nutzer. Würde eine neue Zeile die Reihenfolge der aktuellen Seite verschieben, steht in der Ergebniszeile „1 weitere Bewerbung, Liste aktualisieren“.
- Screenreader: `aria-live="polite"` mit „Neue Bewerbung von Name“, höchstens eine Ansage je 5 s und gesammelt („3 neue Bewerbungen“).
- Reduced Motion: Die Rahmen-Ausblendung entfällt, der Punkt bleibt stehen, keine Einblendung.
- Tab-Titel: Wie bei ungelesenen Tickets in `GuildLive` zeigt er „(N) …“, nur wenn der Tab im Hintergrund liegt und N neue offene Bewerbungen da sind.
- Kommt die erste Bewerbung in eine leere Liste, ersetzt sie den Leer-Zustand ohne Layoutsprung.

## I. Tokens, Schriften, Abstände (Kurzfassung)

Alles aus `:root`, nichts Neues.

- **Farben:** Flächen `--panel-fill` und `--bg-panel`, Linien `--line` und `--line-strong`, Text `--text`, `--text-2`, `--text-3`. Live `--live`, getrennt und Warnung `--warn`, neu, Hinweis und Fokus `--blue` und `--blue-soft`, Marke und aktive Filter `--brand`, abgelehnt und Fehler `--loss`, Bot und Staff `--purple`. Einzige Ausnahme mit rohen Werten ist das Shadow DOM des Verlaufs (Discord-Look aus `LIVE_CSS`).
- **Schriften:** Oxanium für Text, Rajdhani in gesperrten Großbuchstaben für Labels, Chips und Zustände, Orbitron für Kennzahlen, `--f-mono` für IDs und Kanalnamen.
- **Ecken:** Radius 0, Schnitt über `--bevel` bzw. `--cut-sm` bei Knöpfen und Chips. Rund bleiben nur Avatare und Statuspunkte.
- **Abstände:** 4-px-Raster. Karten 16 bis 18 px innen (`.apd__panel`), Abschnitte 16 px Lücke, Bedienleiste 8 px Lücke, Schreibzone 10 × 14 px (wie `.ltcompose`), Listenzeilen 6 px Lücke.
- **Größen:** Text nie unter 12 px (die Rajdhani-Labels mit 11 px sind Bestand). Touch-Ziele ab 44 px bei `pointer:coarse`, sonst 36 bis 40 px wie im Bestand.
- **Bewegung:** 140 bis 260 ms über `--t-fast` und `--t-mid`, nur `opacity`, `transform`, Farbe. `prefers-reduced-motion` schaltet alles ab.
- **Symbole** aus dem Sprite (`icon("#i-…")`): `#i-scroll` Kanal, `#i-message` Sammelkanal, `#i-archive` geschlossen, `#i-arrow` Senden, `#i-down` und `#i-up` Neues, `#i-external`, `#i-download`, `#i-warn`, `#i-info`. Keine Emojis als Symbole.

## J. UX-Regeln (verbindlich)

1. Ein Look für Kanalverläufe: der von Live Tickets. Keine zweite Eigenzeichnung für Nachrichten.
2. Nichts im Kanal fehlt: Bot, Embeds, Komponenten, Systemmeldungen, Antworten und Erwähnungen erscheinen. Eine Bot-Karte darf nie leer wirken.
3. Der Zustand ist immer sichtbar (Chip oben rechts im Block) und immer mit Text. Ein Verbindungsverlust ist sichtbar, aber ruhig (`--warn`, kein Alarm).
4. Eingaben gehen nie verloren, auch nicht bei Verbindungsverlust, Fehler oder Zustandswechsel.
5. Schreiben nur, wo es geht. Sonst steht ein Band mit Grund da, nie ein totes Feld.
6. Knöpfe, die ein Formular nicht erlaubt, existieren nicht.
7. Neues erscheint dezent und verschiebt nichts unter dem Cursor: Markierung statt Animation, Scrollposition halten, Fokus nie stehlen.
8. Der Posteingang aktualisiert sich ohne Neuladen und leert sich dabei nie.
9. Filter und Suche gelten auch für neu hereinkommende Nachrichten und Bewerbungen.
10. Alles per Tastatur bedienbar, Fokusring `--blue` bleibt. `role="log"` für den Verlauf, `aria-live="polite"` für Neues, `role="alert"` für Fehler.
11. Inhalte von außen (Antworten, Nachrichten, Embeds) sind nie ungeprüftes HTML.
12. Bestehende Tokens und Bausteine zuerst. Neue Klassen nur mit Präfix `apd` oder `apx`, wenn nichts passt (zum Beispiel `.apd__log`, `.apd__live`, `.apd__ro`, `.apx__new`).

## K. Offene Punkte für die Umsetzung

- Für die Detailseite braucht der Server einen Live-Strom nach dem Muster von `LiveService` (`ready`, `message`, `edit`, `remove`) und für die Liste einen Strom für neue und geänderte Bewerbungen. Beides gibt es heute nur für Tickets.
- Die Detailseite braucht Zustandsfelder: eigener Kanal ja oder nein, Kanal offen oder geschlossen, Entscheidung, Kanalname und ob Annehmen und Ablehnen für das Formular erlaubt sind. Sie gehören in `IApplyApi`, damit der Client nichts raten muss.
- Das Schreiben in den Bewerbungskanal braucht einen eigenen Endpunkt mit Rechteprüfung und Limit (Muster `GuildLive`: Anhänge, Länge, „via Dashboard“).
- Gespeicherte Transcripts enthalten Embeds und Components womöglich nicht als Daten. Prüfen, ob `RenderLive` aus dem gespeicherten Transcript dieselbe Qualität liefert (die Bot-Nachricht im Bild zeigt keinen Inhalt).
- Die Definition von „Nur Staff“ in Bezug auf Bots klären (Vorschlag oben: Bot zählt nicht als Staff).
- Nach Änderungen an `src/dashboard/client/` das Bundle neu bauen und einchecken (`npm run build:dashboard`).

---

# Teil J-0072: Discord-Nachrichten & Karten

## Discord-Nachrichten & Karten

Gegenstand: Peak-Rang-Abfrage per DM, wenn ein Mitglied eine Team-Rolle bekommt. Dieser Teil ändert keinen Code. Er gilt für Components-V2-Karten (`ComponentV2Builder`) und Canvas-Bildkarten (`CardKit.ts`, `TeamCard.ts`, `RankCard.ts`).

Herkunft: Die Werte stammen aus `EpicNameView.ts`, `ApplyView.ts` (`TONE`, `ApplyNotice`), `ApplyFlow.ts` (`DM_CLOSED`), `TeamCard.ts` und `CardKit.ts`. Neu ist nur, was dort fehlt. Das Dashboard-Farbsystem weiter oben gilt nicht für Discord-Karten. `RankCard.ts` wurde nur für die Schriftfamilien herangezogen; Maße und Farben stammen aus `TeamCard.ts`.

### K1. Ablauf

1. Das Mitglied bekommt eine Team-Rolle. Der Bot trägt es als „Spieler“ in den Kader ein.
2. Der Bot schickt **eine** Abfrage-DM (K3). Das Mitglied drückt den Knopf, ein Modal öffnet sich (K4).
3. Gültige Werte: Bestätigung (K5). Ungültige Werte: Fehler (K6), der Knopf bleibt.
4. Kommt keine Antwort: höchstens eine Erinnerung (K7).
5. Ist alles eingetragen und der Server hat die Bildkarte eingeschaltet: Willkommenskarte (K9).
6. Geht keine DM durch: K10.

Gefragt wird nur, was die Rechnungsart des Servers braucht (`MMRMode`):

| Rechnungsart | Modi im Modal |
|---|---|
| `wtsi` | 2v2, 3v3 |
| `formula` | nur die Modi, die in der Formel vorkommen (1v1, 2v2, 3v3) |

Reihenfolge im Modal immer 1v1, 2v2, 3v3. Die Modi kommen aus der Servereinstellung und werden nie fest eingebaut. Wertebereich je Feld: ganze Zahl von **1 bis 3000** (MMR), als eine gemeinsame Konstante für Modal, Prüfung und Fehlertext.

### K2. Gemeinsame Regeln für alle Karten

**Aufbau.** Jede Nachricht ist eine `ComponentV2Builder`-Karte mit `accentColor` und `allowedMentions: { parse: [] }` (wie `Message()` in `EpicNameView.ts`). Reihenfolge: `title` mit Servername als Untertitel, `text`, optional `list`, `subtext` als Hinweis, `buttons`. Höchstens ein Knopf pro Karte. Keine Embeds.

**Akzentfarben** (bestehende Werte, keine neuen):

| Zweck | Farbe | Quelle |
|---|---|---|
| Abfrage, Info, Erinnerung | `0x5865f2` (Blau) | `EpicNameView` `BLUE` |
| Bestätigung, schon erledigt | `0x57f287` (Grün) | `EpicNameView` `GREEN` |
| Fehler, Hinweis zum Korrigieren | `0xfee75c` (Gelb) | `EpicNameView` `YELLOW` |

Fehler sind gelb, nicht rot, wie bei den Epic-Name-Fehlern. Rot (`0xed4245`, `ApplyView` `TONE.declined`) steht für Ablehnung und kommt hier nicht vor.

**Zustand nie nur durch Farbe.** Jede Karte hat ein Wort oder Symbol in der Überschrift (✅ bei Erfolg, bei Fehlern der Grund im Text). Emojis stehen nur am Anfang der Überschrift, nie mitten im Satz und nie statt Text.

**Knöpfe.** Beschriftung ein Verb, höchstens 3 Wörter: „Peaks eintragen“, „Noch einmal“. Stil `primary` für die Hauptaktion, nie `danger`. `customId` nach dem Muster `peak:<aktion>:<id>` (wie `epic:ask:<id>`), ohne Namen oder Werte.

**Texte.** Deutsch, du-Form, knapp:
- Ein bis drei Sätze pro Karte. Erst was los ist, dann was zu tun ist.
- Kein „Leider“, keine Ausrufezeichen, keine Fachwörter („Validierung“, „Payload“). Ton wie „Schon erledigt, danke.“ und „Probier es gleich noch einmal.“
- Fett nur für Teamname, Modus und Werte. Zahlen mit Tausenderpunkt (`Intl.NumberFormat("de-DE")`), Datum `TT.MM.`.
- Team- und Servernamen mit `escapeMarkdown`, Teamnamen auf 40 Zeichen mit „…“ kürzen.
- Die Rechnungsart („WTSI“, „Formel“) steht nie in der DM.

**Sichtbarkeit.** Abfrage und Erinnerung gehen per DM. Antworten auf Knopf und Modal in einem Server sind `ephemeral`. In der DM wird die Karte bearbeitet (K5).

### K3. Begrüßungs- und Abfrage-DM

Zweck: Das Mitglied weiß, warum der Bot schreibt, und kommt mit einem Tipp zum Modal.

| Teil | Text |
|---|---|
| Überschrift | `🎮 Willkommen im Team <Team>` |
| Untertitel | Servername |
| Text | „Du bist jetzt als Spieler im Kader. Trag deine Peak Ranks ein, damit der Kader stimmt:“ |
| Liste | die gefragten Modi, z. B. „2v2“, „3v3“ |
| Hinweis (`subtext`) | „Peak = deine höchste MMR im Modus, von 1 bis 3000.“ |
| Knopf | „Peaks eintragen“ (`primary`, `peak:ask:<id>`) |

Regeln:
- Akzent Blau, auch wenn das Team eine Farbe hat. Die Teamfarbe zeigt nur die Willkommenskarte (K9).
- Wer in mehreren Teams desselben Servers ist, bekommt **eine** Karte, die alle Teams nennt („im Kader von **A** und **B**“, Muster `Places()`). Peaks gehören zur Person, nicht zum Team.
- Hat die Person schon Peaks, fragt der Bot nicht neu, sondern antwortet nach K8.
- Wo die Person ihre MMR findet, steht nur drin, wenn die Quelle geklärt ist (K14, Punkt 3).

### K4. Modal „Deine Peak Ranks“

Aufbau wie `EpicModal`: `ModalBuilder` mit `TextDisplay`, `Label` und `TextInput` (Short).

| Teil | Vorgabe |
|---|---|
| Titel | „Deine Peak Ranks“ (Discord erlaubt höchstens 45 Zeichen) |
| Kopftext | „**<Team>** · trag je Modus deine höchste MMR ein.“ |
| Felder | je Modus ein Label „Peak 2v2“ usw., Beschreibung „Zahl von 1 bis 3000“, Platzhalter „z. B. 1450“ |
| Eingabe | `Short`, Pflicht, `maxLength` 5 (Platz für „1.450“) |
| Fußtext | „Du kannst die Werte später ändern.“ nur, wenn es dafür einen Weg gibt (K14, Punkt 1) |

Regeln:
- Das Label nennt den Modus, die Beschreibung den Wertebereich. Der Platzhalter ersetzt kein Label.
- Höchstens 3 Felder (Discord erlaubt 5).
- Schon gespeicherte Werte werden vorbelegt (`setValue`). Nach einem Fehler werden die zuletzt eingegebenen Werte vorbelegt.

### K5. Bestätigung

Die Abfrage-Karte wird **bearbeitet**: Knopf weg, Akzent Grün. So bleibt der Verlauf sauber.

| Teil | Text |
|---|---|
| Überschrift | „✅ Peaks gespeichert“ (Untertitel Server) |
| Text | „**2v2** 1.450 · **3v3** 1.612“ |
| Hinweis | „Der Kader ist aktualisiert.“ |

- Jeder Wert steht mit Modus da, damit Vertippen auffällt.
- Scheitert das Speichern: keine grüne Karte, sondern „Das hat nicht geklappt. Probier es gleich noch einmal.“ (gelb, Knopf bleibt).
- Die Karte verspricht nichts, was erst später berechnet wird (Team-MMR, Rang-Rolle).

### K6. Fehler (ungültiger Wert)

Eine Karte, Akzent Gelb, Knopf „Noch einmal“ (`peak:ask:<id>`). Der Text nennt Feld und Grund:

| Fall | Text |
|---|---|
| Keine Zahl | „**3v3**: „abc“ ist keine Zahl. Trag nur Ziffern ein, z. B. 1450.“ |
| Außerhalb | „**2v2**: 3500 liegt nicht zwischen 1 und 3000.“ |
| Dezimalzahl | „**2v2**: Trag eine ganze Zahl ein.“ |
| Mehrere Fehler | eine Zeile je Feld |
| Alles leer | „Du hast nichts eingetragen.“ |

Regeln:
- Ein Punkt als Tausendertrenner („1.450“) wird als 1450 gelesen. Leerzeichen am Rand werden ignoriert.
- Eingegebener Text wird auf 20 Zeichen gekürzt, in Anführungszeichen gesetzt und mit `escapeMarkdown` entschärft.
- Der Satz endet mit dem, was zu tun ist. Keine Schuldzuweisung.
- Ein Fehler in einem Feld heißt: nichts wird gespeichert. Richtige Felder bleiben beim erneuten Öffnen vorbelegt.
- Nach 5 ungültigen Versuchen in 10 Minuten: „Das waren viele Versuche hintereinander. Probier es in ein paar Minuten noch einmal.“ (Wortlaut `TooManyReply`), ohne Knopf.

### K7. Erinnerung

- **Eine** Erinnerung, 3 Tage nach der ersten DM (Vorschlag, K14 Punkt 5), nur wenn noch nichts eingetragen ist und die Person noch im Team ist. Danach schweigt der Bot.
- Kurze zweite Nachricht nach dem Muster `TypedHint`, Akzent Blau:

| Teil | Text |
|---|---|
| Text | „Für deinen Platz im Team **<Team>** fehlen noch deine Peak Ranks.“ |
| Knopf | „Peaks eintragen“ (`peak:ask:<id>`) |

- Keine Wörter wie „Dringend“ oder „Letzte Erinnerung“.
- Der Knopf der alten Karte wird entfernt, damit nur ein Knopf offen ist.
- Ist die Person nicht mehr im Team oder hat DMs geschlossen, entfällt die Erinnerung. Für „keine Antwort“ gibt es keine Nachricht an den Captain.

### K8. „Bereits eingetragen“

Drückt jemand den Knopf einer alten Abfrage, obwohl alles steht (alte DM, doppelter Klick): `ephemeral`-Antwort, Akzent Grün, ohne Knopf.

| Fall | Text |
|---|---|
| Alle gefragten Modi vorhanden | „Schon erledigt, danke. Eingetragen: **2v2** 1.450 · **3v3** 1.612.“ |
| Es fehlen Modi (Rechnungsart geändert) | kein „Schon erledigt“, sondern das Modal nur mit den fehlenden Modi |
| Person nicht mehr im Team | „Du bist nicht mehr im Team **<Team>**. Dazu musst du nichts mehr eintragen.“ (gelb) |

„Schon erledigt, danke.“ ist der Wortlaut von `DoneReply` und bleibt so.

### K9. Optionale Willkommens-Bildkarte

Nur wenn der Server sie in den Teameinstellungen einschaltet. Voreinstellung: aus. Sie ersetzt die Bestätigung nicht, sondern ergänzt sie. Ob in DM oder Teamkanal, ist offen (K14, Punkt 2). Sie pingt nie.

**Maße.** 1000 × 360 px Grundmaß (Breite wie `BASE_WIDTH` in `TeamCard`), mit Faktor 2 gerendert (`TEAM_CARD_SCALE`), Ausgabe WebP Qualität 90 (`canvas.encode("webp", 90)`).

**Aufbau von hinten nach vorn**, wie in `TeamCard.ts`:

1. Grund `#070b10`.
2. Hintergrundbild des Teams (`Cover()`), abgedunkelt mit `rgba(5,8,12,dim)`. Ohne eigenes Bild der Standard (`RL Card background.webp`), und wenn der Server keinen Hintergrund will, nur der Grund.
3. Schein in der Teamfarbe oben rechts (Radialverlauf bei 92 % / −8 %, Deckkraft 0,3 auf 0), ein Hauch Rot `rgba(255,30,45,0.10)` unten links, feine Zeilen `rgba(255,255,255,0.025)` alle 4 px.
4. Rand 1 px in `Alpha(teamfarbe, 0.45)` und links ein 7 px breiter Balken in der Teamfarbe.
5. Inhalt.

**Inhalt.**

| Element | Vorgabe |
|---|---|
| Teamlogo | links, 140 × 140 px, geladen mit `Logo()`. Fehlt es: Anfangsbuchstaben des Teams in `700 34px Orbitron` auf `#121a24` |
| Kopfzeile | „WILLKOMMEN IM TEAM“ mit `Caps()`, `700 15px Rajdhani`, Spreizung 3 px, `#c9d1dc` |
| Teamname | `800 44px Oxanium`, `#f2f4f7`, mit `Fit()` gekürzt |
| Spielername | `600 28px Oxanium`, `#f2f4f7`, mit `Fit()` gekürzt. Anzeigename, nie die ID |
| Rolle | Chip „SPIELER“, `700 13px Rajdhani`, Fläche `Alpha(teamfarbe, 0.14)`, Text `#c9d1dc` |
| Peaks | je gefragtem Modus eine Kachel: Modus `700 15px Rajdhani` in `#a8b0bc`, Wert `700 34px Orbitron` in `#f2f4f7` |
| Fuß | Servername `600 16px Rajdhani` in `#a8b0bc`, rechts das Datum `TT.MM.JJJJ` |

**Teamfarbe** ist nur Fläche und Linie (Balken, Rand, Chip, Schein), nie Textfarbe, außer eine Zahl ab 34 px erreicht 3:1 (K12). Fehlt die Farbe, gilt `#00afff` (`COLORS.blue` in `TeamCard`).

**Hintergrundbild** wird immer abgedunkelt, mindestens mit Deckkraft 0,55, damit Weiß auch auf hellem Bild lesbar bleibt.

**Nachricht dazu.** Über dem Bild steht immer ein Text („Willkommen im Team **<Team>**, <Name>.“). Das Bild hat Alt-Text (K12).

**Rendern.**
- Dauert das Rendern über 3 Sekunden oder schlägt es fehl, geht die Bestätigung ohne Bild raus. Die DM wartet nie auf das Bild.
- Das Bild wird bei Bedarf erzeugt und nicht gespeichert. Logo und Hintergrund kommen aus dem Bot, nie aus dem Netz.
- Dateiname ohne Personenbezug: `willkommen.webp`.

### K10. Geschlossene DMs

Discord meldet sie mit 50007 und 50278 (Menge `DM_CLOSED` in `ApplyFlow.ts`). Dieselbe Menge verwenden, nicht neu schreiben.

1. Kein Fehler im Log, kein Stacktrace. Es ist ein erwarteter Fall.
2. Kein öffentlicher Ersatz mit Namen („Name hat DMs zu“).
3. Der Kadereintrag bleibt. Er hängt nicht an der DM.
4. Der Captain bekommt **einmal** eine DM im Aufbau von `CaptainDm`, Akzent Gelb, Knopf „Im Dashboard“:
   - Überschrift „🎮 Peak Ranks fehlen“, Untertitel Server.
   - Text: „**<Name>** ist neu bei **<Team>** und hat keine DMs offen. Du kannst die Peaks im Dashboard beim Spieler eintragen.“
5. Nachholen: Nutzt die Person später einen Befehl des Bots, darf der Bot eine `ephemeral`-Karte anbieten: „Dir fehlen noch Peak Ranks.“ mit Knopf „Peaks eintragen“.
6. Kein zweiter Zustellversuch, keine Erinnerung.

### K11. Grenzen und Sonderfälle

- Einmal pro Person und Server. Rolle weg und wieder da: keine neue Abfrage, wenn Peaks stehen.
- Mehrere Rollen kurz hintereinander: höchstens eine DM pro Person in 10 Minuten.
- Bots sowie Coach und Manager (spielen nicht): keine Abfrage. Nur wer als „Spieler“ eingetragen wird, wird gefragt. Trial wird gefragt, zählt aber nicht in der Team-MMR.
- Wechselt die Rechnungsart später, bleiben gespeicherte Werte. Fehlende Modi werden nicht automatisch nachgefragt, das Dashboard weist darauf hin.
- Keine Pings in irgendeiner Karte.
- Peaks sind personenbezogen: Die DM zeigt nur die Werte der angesprochenen Person. Captain-DM und Kanalnachrichten nennen keine Werte, außer die Willkommenskarte ist eingeschaltet.

### K12. Barrierefreiheit

**Kontrast** (WCAG AA, gerechnet gegen den Kartengrund `#070b10`):
- Text unter 24 px: mindestens **4,5:1**. Große Zahlen ab 34 px, Rand und Balken: mindestens **3:1**.
- Die Textfarben der Karte sind ausreichend: `#f2f4f7` (rund 17:1), `#c9d1dc` (rund 12:1), `#a8b0bc` (rund 9:1). Dunklere Grautöne als `#a8b0bc` sind auf der Karte nicht erlaubt.
- Auf Hintergrundbildern muss der Kontrast hinter dem Text gelten. Im Zweifel stärker abdunkeln oder eine Fläche `rgba(5,8,12,0.65)` unter den Textblock legen.
- Teamfarbe als Schrift nur, wenn sie die Werte oben erreicht, sonst `#f2f4f7`. Vor dem Zeichnen rechnen, nicht schätzen.
- Kleinste Schrift 13 px (Grundmaß). Kleiner Text ist nie die einzige Quelle einer Aussage.

**Alt-Text.**
- Jedes Bild trägt eine Beschreibung (`MediaGalleryItemBuilder.setDescription`, bis 1024 Zeichen).
- Vorlage: „Willkommenskarte: <Name> ist jetzt Spieler im Team <Team> auf <Server>. Peaks: 2v2 1.450, 3v3 1.612.“
- Der Alt-Text nennt alle Werte der Karte. Dekor (Schein, Zeilen, Hintergrund) kommt nicht hinein.
- Die Werte stehen zusätzlich als Text in der Nachricht (K5), das Bild ist nie die einzige Quelle.

**Bedienung.**
- Knöpfe tragen ein Wort, kein reines Symbol. Das Modal hat sichtbare Labels und ist per Tastatur bedienbar.
- Nichts steht nur in Farbe oder nur im Bild.
- Die Bildkarte ist statisch, ohne Animation.
- Zeitangaben mit Datum, keine „heute“/„gestern“-Texte, die später falsch sind.

### K13. Prüfliste vor Abnahme

- [ ] Texte deutsch, du-Form, ohne Ausrufezeichen, höchstens drei Sätze je Karte.
- [ ] Nur Modi fragen, die die Rechnungsart braucht, Reihenfolge 1v1, 2v2, 3v3.
- [ ] Wertebereich 1–3000 überall aus einer Konstante.
- [ ] Akzentfarben nur aus K2, dazu Wort oder Symbol.
- [ ] `allowedMentions: { parse: [] }` an jeder Nachricht, `escapeMarkdown` an Namen.
- [ ] Geschlossene DMs (50007, 50278) laufen ohne Log-Fehler durch, der Captain bekommt eine DM.
- [ ] Bildkarte: Kontrast nachgerechnet (heller Hintergrund, helle Teamfarbe), Alt-Text gesetzt, Renderfehler bricht die DM nicht ab.
- [ ] Geprüft: Teamname mit 40 Zeichen, mit Sonderzeichen, Team ohne Logo, ohne Farbe, Spieler mit langem Namen.
- [ ] Erinnerung kommt höchstens einmal und nie bei schon Eingetragenen.

### K14. Offene Punkte (vor dem Bauen klären)

1. Gibt es einen Befehl oder eine Dashboard-Seite, mit der Spieler ihre Peaks später selbst ändern? Davon hängen der Fußtext in K4 und die Erwähnung in K5 ab.
2. Geht die Willkommenskarte in die DM, in den Teamkanal oder in beides? Vorschlag: nur Teamkanal, weil die DM schon die Bestätigung enthält. Das entscheidet der Chef.
3. Welche Quelle für die Peak-MMR darf in der DM stehen? Ohne Klärung gar keine nennen.
4. Der Wertebereich 1–3000 ist vorgegeben. Spieler mit Peak über 3000 können sich nicht eintragen. Prüfen, ob das gewollt ist.
5. Die Erinnerung nach 3 Tagen ist ein Vorschlag, angelehnt an „seit 3 Tagen nicht reagiert“ in `CaptainDm`.
6. Das Fehlerlimit (5 Versuche in 10 Minuten) und die Bündelung (eine DM je 10 Minuten) sind Vorschläge ohne Vorbild im Code.

---
---

# Design-Vorgaben J-0075: Discord-Interaktionen und „Ins Team eintragen“

Gegenstand: `Discord Bot/src/builder/` und das neue User-Kontextmenü „Ins Team eintragen“.
Dieses Dokument ändert keinen Code. Es hängt hinter den Vorgaben der früheren Aufträge; die Teile oben (Dashboard, Peak-DM K1–K14) bleiben gültig.

Herkunft: gelesen wurden `ComponentV2Builder.ts`, `TeamMoveView.ts`, `PeakAskView.ts`, `NoAccessCard.ts`, `commands/moderation/SaveEvidence.ts` (einziges Kontextmenü-Vorbild), `constants/Teams.ts`, `constants/PeakAsk.ts`, `TeamService.ts` (`JoinByRole`). `constants/Colors.ts` enthält nur ANSI-Konsolenfarben und ist für Discord-Nachrichten nicht gemeint. Die Skill-Datenbank von ui-ux-pro-max zielt auf Web und Apps; übernommen wurden nur die allgemeinen Regeln (Kontrast, Zustand nie nur per Farbe, Rückmeldung bei Aktionen, vorhersehbares „Zurück“, Fehler mit Ausweg). Kein neuer Stil.

## A. Grundsätze für Discord-Nachrichten im Bot

1. **Components V2 ist der Standard.** Der Bot baut Nachrichten mit `ComponentV2Builder` (ein `ContainerBuilder` mit Farbstreifen). Neue Abläufe nutzen ihn; klassische Embeds nur, wo es sie schon gibt. Bei V2 gilt: kein `content`, kein `embeds`, Flag `IsComponentsV2`. Grenzen des Builders: 40 Komponenten, 4000 Zeichen Text, 25 Optionen je Menü, 5 Knöpfe je Zeile.
2. **Aufbau einer Karte** (von oben nach unten): Überschrift (`heading(…, 3)` bei Abläufen, `title` bei DMs) → Text → optional `separator()` → Menüs → Knopfzeile → `subtext` (Fußzeile, `-# …`). Pro Karte höchstens eine Knopfzeile mit Hauptaktionen.
3. **Ephemer** sind alle Antworten, die nur der Auslösende sehen soll: Abläufe für Staff, Fehler, Hinweise. Erste Antwort `deferReply({ flags: Ephemeral })`, weil die Datenbankabfrage länger als 3 Sekunden dauern kann (wie `SaveEvidence`). Bearbeiten (`editReply`, `interaction.update`) übernimmt die Ephemeral-Eigenschaft; das Flag nicht noch einmal mitgeben (`TryoutService` entfernt es mit `& ~Ephemeral`).
4. **Erwähnungen:** immer `allowedMentions: { parse: [] }`. Personen werden in der Karte erwähnt (`<@id>`), aber nie gepingt. Fremder Text (Team- und Anzeigenamen) läuft durch `Name()` aus `TeamMoveView` bzw. `SafeText`.
5. **Texte:** deutsch, Du-Form, kurz, Satz endet mit Punkt, keine Ausrufezeichen. Zeitangaben als Discord-Zeitstempel (`<t:…:R>`).
6. **Knopfnamen sind Verben:** „Eintragen“, „Zurück“, „Abbrechen“. Keine Emojis in Knöpfen und Menü-Einträgen dieses Ablaufs; Emojis nur als eine Marke vorn in der Überschrift (siehe C).
7. **Zustand nie nur durch Farbe:** jede Farbe hat ein Wort in der Überschrift (Tabelle C).
8. **Alte Nachrichten dürfen nichts anrichten:** jede `customId` trägt die Anfrage mit (Nutzer-ID und Zielperson, Muster `MoveId` in `TeamMoveView`). Nur der Auslösende darf bedienen; jeder andere bekommt einen kurzen ephemeren Hinweis „Das ist nicht deine Auswahl.“ in Grau.

## B. Bausteine

### B1. Knöpfe

| Zweck | Stil (`tone`) | Beschriftung |
|---|---|---|
| Weiter / Hauptaktion | `primary` (Blau), bei endgültiger Aktion `success` (Grün) | „Eintragen“ |
| Zurück | `secondary` | „Zurück“ |
| Abbrechen | `secondary` (nicht `danger`, es geht nichts kaputt) | „Abbrechen“ |
| Zerstörend | `danger` | nur für Löschen, in diesem Ablauf nicht vorhanden |

- Reihenfolge links → rechts: **Zurück, Abbrechen, Hauptaktion**. Die Hauptaktion steht ganz rechts. Zurück und Abbrechen sind in jedem Schritt erreichbar, außer „Zurück“ in Schritt 1.
- Beschriftung höchstens 80 Zeichen, besser unter 20. Nicht verfügbare Knöpfe `disabled`, mit Grund im Text darüber.
- Nach einem Klick wird die Karte per `interaction.update` ersetzt (Rückmeldung sofort). Nach dem Abschluss tragen Karten **keine** Knöpfe mehr.

### B2. Auswahlmenüs

- Platzhalter nennt die Aufgabe („Team wählen“). Bei mehreren Menüs nennt er die Spanne, wie `MoveMenus`: „Teams 1 – 25“, „Teams 26 – 40“.
- Mehr als 25 Einträge: auf mehrere Menüs verteilen, nach Reihenfolge der Übersicht (`MAX_MENU_TEAMS` = 25, `MAX_TEAMS` = 40, also höchstens zwei Menüs). Menü ist je eine Zeile; zwei Menüs, eine Knopfzeile: 2 × 2 + 1 + Text bleibt weit unter 40 Komponenten.
- Eintrag: `label` = Teamname (auf 100 Zeichen gekürzt, leer → „Team <id>“), `value` = Team-ID als Text, `description` = „Kürzel · x/max Spieler“ (kurz, 100 Zeichen). Das zeigt voll belegte Kader schon in der Auswahl.
- `minValues`/`maxValues` je 1. Ein ausgewählter Eintrag wird beim erneuten Zeigen mit `default: true` markiert (nötig bei „Zurück“).
- Kein Pflicht-Emoji im Eintrag.

### B3. Embeds

Neue Abläufe bekommen keine Embeds. Wo Embeds vorkommen (Moderation, Dashboard-Vorschau), gilt: Farbleiste nach Tabelle C, Titel ≤ 256, Beschreibung ≤ 4096, keine Felder für Fließtext.

### B4. Farben (Streifen der Karte)

Der Bot nutzt keine einheitliche Tabelle, sondern lokale Konstanten je View. Für neue Abläufe gilt dieser Satz (Werte stammen aus `TeamMoveView` und `PeakAskView`; `constants/Colors.ts` ist ANSI und tabu):

| Bedeutung | Hex | Vorbild |
|---|---|---|
| Ablauf läuft / Auswahl (Hausfarbe) | `#ff1e2d` | `RED` in `TeamMoveView` (Frage, Menü) |
| Info / Zusammenfassung | `#00afff` | `BLUE` in `TeamMoveView`, Standard-Akzent der Übersicht |
| Erfolg | `#23a55a` | `GREEN` in `TeamMoveView` |
| Warnung, Hinweis, „ausstehend“ | `#f0b232` | `YELLOW` in `TeamMoveView` |
| Fehler, Verweigerung | `#ff1e2d` mit Überschrift „✖“ | `RED` |
| Erledigt, abgelaufen, Neutral | `#80848e` | `GREY` |

Hinweis: `PeakAskView` nutzt andere Töne (`0x5865f2`, `0x57f287`, `0xfee75c`). Das ist ein bestehender Bruch zwischen DM-Stil und Team-Move-Stil. **Für „Ins Team eintragen“ gilt die Team-Move-Palette**, weil der Ablauf wie Team Move am Server und für Staff läuft. Angleichen der DMs ist nicht Teil dieses Auftrags.

## C. Überschriften und Marken

Ein Zeichen vorn, dann ein Wort. Gleiche Marken wie `TeamMoveView`:

| Zustand | Überschrift | Farbe |
|---|---|---|
| Schritt 1 | „Ins Team eintragen“ | Rot |
| Schritt 2 | „Rolle wählen“ | Rot |
| Bestätigung | „Eintragen bestätigen“ | Blau |
| Erfolg sofort | „✅ Eingetragen“ | Grün |
| Erfolg, wartet auf Peaks | „⏳ Eingetragen, Peaks fehlen“ | Gelb |
| Fehler / nicht möglich | „⚠ Eintragen nicht möglich“ | Rot |
| Abgebrochen / abgelaufen | „⌛ Abgelaufen“ bzw. „Abgebrochen“ | Grau |

## D. Ablauf „Ins Team eintragen“

Befehl: User-Kontextmenü (`ApplicationCommandType.User`, `ContextMenuCommandBuilder`, Kontext nur Server), Rechtsklick auf ein Mitglied → Apps → „Ins Team eintragen“. Aufbau wie `SaveEvidence`: erst `deferReply({ flags: Ephemeral })`, dann Server prüfen, dann Rechte, dann Daten holen. Alle Antworten sind ephemer; der Auslösende ist der einzige Betrachter. Zusätzlich beim Anlegen des Befehls den Menüeintrag für Nicht-Staff unsichtbar halten (`setDefaultMemberPermissions`); die Prüfung im Ablauf bleibt trotzdem Pflicht, weil Server die Sichtbarkeit ändern können. Welches Recht Staff bedeutet, ist offen (siehe H).

Sitzung: eine Auswahl-Karte lebt 5 Minuten ohne Klick (`idle`). Zeitstempel in der Fußzeile: „Läuft ab <t:…:R>“. Pro Staff-Mitglied und Zielperson höchstens eine offene Sitzung; eine neue ersetzt die alte.

### D1. Schritt 1: Team wählen

```
┃ (rot)
┃ ## Ins Team eintragen
┃ Person: <@Ziel> · Anzeigename
┃ Wähl das Team, in das die Person soll.
┃ [Menü: Team wählen]            ← bei ≤ 25 Teams
┃ [Menü: Teams 1 – 25]           ← bei > 25 Teams
┃ [Menü: Teams 26 – 40]
┃ [Abbrechen]
┃ -# Läuft ab <t:…:R>
```

- Die Zielperson steht **in der ersten Zeile unter der Überschrift** und bleibt in allen Schritten sichtbar. Wenn die Person Avatar-Daten hat, optional `section` mit `thumbnail` (Avatar) statt reinem Text; das spart eine Zeile, kostet 3 Komponenten.
- Sortierung der Teams: wie in der Übersicht (Gruppen, dann Reihenfolge). Teams ohne Team-Rolle oder ohne freien Platz bleiben in der Liste, damit Staff sieht, warum sie fehlen. Voll belegte Teams zeigen in `description` „Kader voll (12/12)“ und führen beim Wählen zum Fehler F2.
- Kein Zurück (erster Schritt), nur „Abbrechen“.

### D2. Schritt 2: Rolle wählen

Sieben Rollen in der Reihenfolge des Dashboards (`ROLE_ORDER` ist die Anzeigereihenfolge im Kader; hier die gewünschte Auswahl-Reihenfolge nach Häufigkeit):

| Eintrag (`label`) | `value` | Hinweis (`description`) |
|---|---|---|
| Stamm | `player` | Spielt fest mit, zählt in die Team-MMR. |
| Ersatz | `sub` | Springt ein, zählt in die Team-MMR. |
| Trial | `trial` | Spielt auf Probe mit, zählt noch nicht in die Team-MMR. |
| Captain | `captain` | Führt das Team, zählt in die Team-MMR. |
| Co-Captain | `cocaptain` | Vertritt den Captain, zählt in die Team-MMR. |
| Coach | `coach` | Betreut das Team, spielt nicht mit. |
| Manager | `manager` | Organisiert das Team, spielt nicht mit. |

Quelle der Wahrheit: `ROLE_LABELS`, `COUNTING_ROLES` (Trial zählt nicht), `PLAYING_ROLES` (Coach, Manager spielen nicht). Die Hinweise folgen diesen Konstanten; ändert sich dort etwas, ändern sich die Hinweise mit. Texte kommen aus **einer** Tabelle im Code, nicht doppelt.

```
┃ (rot)
┃ ## Rolle wählen
┃ Person: <@Ziel> → Team **<Teamname>**
┃ [Menü: Rolle wählen]  (Hinweis je Eintrag in der Beschreibung)
┃ [Zurück] [Abbrechen]
┃ -# Läuft ab <t:…:R>
```

- „Zurück“ zeigt Schritt 1 mit der bisherigen Teamwahl markiert (`default`).
- Gewählte Rolle führt sofort zur Bestätigung (kein eigener Weiter-Knopf; ein Klick weniger, die Bestätigung fängt Fehlklicks ab).
- Rollen, die im Team schon doppelt wären (z. B. zweiter Captain): in der Beschreibung „Im Team gibt es schon einen Captain.“ ergänzen; Wahl bleibt erlaubt, weil Staff es überschreiben darf. Offen, ob das gewollt ist (siehe H).

### D3. Bestätigung

```
┃ (blau)
┃ ## Eintragen bestätigen
┃ **Person**   <@Ziel>
┃ **Team**     <Teamname>
┃ **Rolle**    <Rolle>
┃ **Kader**    <x>/<max> Spieler → danach <x+1>/<max>
┃ ───────────────
┃ <Hinweis, siehe unten>
┃ [Zurück] [Abbrechen] [Eintragen]
┃ -# Läuft ab <t:…:R>
```

- „Kader x/max“ zählt Mitglieder mit **spielender** Rolle? Offen (H). Vorgabe: dieselbe Zahl, die auch `JoinByRole` prüft (`team.players.length >= max`, `max = ModuleValue("teams","maxPlayers",guildId)`), also alle Einträge inklusive Coach und Manager. Eine Zeile „davon spielend“ nur, wenn der Chef es verlangt.
- „Zurück“ führt zu Schritt 2 mit der Rolle markiert.
- Zwei Hinweisvarianten, abhängig davon, was der Person noch fehlt (Epic-Name, Peaks für die gebrauchten Modi, siehe `AskDm`):

  - **Es fehlt etwas** (Farbe Blau, Zeile in Gelb-Ton nicht nötig): „Die Person bekommt eine DM für Peaks und Epic-Namen. Die Team-Rolle folgt nach dem Eintragen.“
  - **Es fehlt nichts**: „Die Person ist sofort offiziell im Team.“

  Der Hinweis nennt nur, was zutrifft; steht nur der Epic-Name aus, heißt es „…eine DM für den Epic-Namen…“, steht nur ein Peak aus „…für Peaks…“. Nie eine DM versprechen, die der Bot nicht schickt (Spieler mit gesperrten DMs: siehe F7).
- „Eintragen“ ist grün (`success`) und deaktiviert, solange eine Prüfung (Kader voll, schon im Team) fehlschlägt.

### D4. Ergebnis

- **Sofort offiziell:** Grün, „✅ Eingetragen“, Text „<@Ziel> ist jetzt **<Rolle>** im Team **<Team>**.“, Fußzeile Server. Keine Knöpfe.
- **Ausstehend:** Gelb, „⏳ Eingetragen, Peaks fehlen“, Text „<@Ziel> steht als **<Rolle>** im Kader von **<Team>**. Die Peaks fehlen noch. Die Person hat eine DM bekommen; die Team-Rolle folgt nach dem Eintragen.“ Wenn die DM nicht ankam (gesperrt): zusätzliche Zeile „Die DM ging nicht raus. Die Peaks lassen sich im Dashboard beim Spieler eintragen.“ (Wortlaut wie `ClosedNote`.)
- Erfolgsmeldungen enthalten **kein** neues Menü. Wer weitere Personen eintragen will, startet das Kontextmenü neu.

## E. Status „ausstehend“ (Dashboard und Übersicht)

Ein Eintrag im Kader hat drei Zustände. Die Kennung hängt am Spieler, nicht am Team.

| Status | Bedeutung | Chip-Text | Farbe |
|---|---|---|---|
| Offiziell | Eingetragen, alles vollständig, Team-Rolle da | „Offiziell“ | Grün (`--live`) |
| Ausstehend | Eingetragen, wartet auf Peaks und/oder Epic-Namen; Team-Rolle folgt | „Ausstehend“ | Gelb (`--warn`) |
| Unbekannt | Rolle ohne Eintrag (Rolle manuell vergeben, Kader voll) | „Nicht eingetragen“ | Grau |

- Chip-Aufbau wie `.pill` im Dashboard (Text immer dabei, Rahmen 28–42 %, Fläche 7–12 %), Symbol Sanduhr/Uhr aus dem Sprite, kein Emoji im Dashboard.
- Wo er steht: in der Spielerzeile der Teamkarte im Dashboard, im Kader-Dialog und als Zähler in der Teamzeile („3 ausstehend“). In der Discord-Übersicht (Hub/Karte) nur dann, wenn die Spielerzeile das schon zeigt: dahinter „⏳“, Text „ausstehend“ in der Legende. Ausstehende Personen zählen **nicht** in die Team-MMR, solange Peaks fehlen (Rechenregeln wie bei Trial; Entscheidung beim Chef, siehe H).
- Beschriftung `Ausstehend` nur für diesen Zustand; „Trial“ ist eine Rolle und nie ein Status.
- Technisch: gebraucht wird ein Merker am Eintrag (z. B. ein weiterer Wert neben `via: "role"`). Das ist ein Vorschlag, nicht geprüft; die Schnittstelle zwischen Bot und Admin-Dashboard muss beidseitig angepasst werden.

## F. Fehler- und Grenzzustände

Alle Fälle sind ephemer. Eine Karte, ein Satz Ursache, ein Satz Ausweg, wo es einen gibt. Farbe und Überschrift nach Tabelle C.

| # | Fall | Karte | Text | Knöpfe |
|---|---|---|---|---|
| F1 | **Keine Rechte** (Auslösender ist kein Staff) | Rot, „⚠ Eintragen nicht möglich“ | „Das darf nur das Server-Team.“ (J-0076) | keine |
| F2 | **Kader voll** | Rot | „Das Team **<Team>** ist voll (<max>/<max>). Wähl ein anderes Team oder erhöhe die Grenze in den Einstellungen.“ | „Anderes Team wählen“ (zurück zu Schritt 1) |
| F3 | **Schon im Team** | Gelb, „⚠ Schon im Team“ | „<@Ziel> ist schon **<Rolle>** bei **<Team>**.“ | „Rolle ändern“ nur, wenn es das gibt; sonst „Anderes Team wählen“ |
| F4 | **Keine Teams** | Grau | „Es gibt noch keine Teams. Lege zuerst im Dashboard ein Team an.“ | keine |
| F5 | **Bot darf die Rolle nicht vergeben** | Rot | „Mir fehlen Rechte für die Rolle **<Rolle>**. Sag bitte einem Admin Bescheid. Die Person ist trotzdem im Kader eingetragen.“ bzw. „… nicht eingetragen“ (je nach Ablauf, siehe H) | „Zurück“ |
| F6 | **Zeit abgelaufen** (5 Minuten ohne Klick) | Grau, „⌛ Abgelaufen“ | „Die Auswahl ist abgelaufen. Starte „Ins Team eintragen“ noch einmal.“ | keine (Komponenten entfernen, wie `MoveExpiredMessage`) |
| F7 | **DM nicht möglich** | Gelb (nach Erfolg) | siehe D4 | keine |
| F8 | **Ziel ist ein Bot oder der Auslösende selbst** | Rot | „Bots lassen sich nicht in ein Team eintragen.“ bzw. nur falls der Chef es verbietet | keine |
| F9 | **Ziel nicht mehr auf dem Server** | Rot | „Die Person ist nicht mehr auf dem Server.“ | keine |
| F10 | **Allgemeiner Fehler** | Rot | „Da ging etwas schief. Versuch es gleich nochmal.“ (Wortlaut wie `SaveEvidence`) | keine |
| F11 | **Fremde Bedienung** | Grau, ephemer | „Das ist nicht deine Auswahl.“ | keine |

Regeln:
- Prüfungen laufen **vor** der Bestätigung (F2, F3, F8, F9), damit „Eintragen“ nichts Unerwartetes tut. Bei der letzten Bestätigung noch einmal prüfen (jemand anderes war schneller): schlägt es jetzt fehl, die Fehlerkarte zeigen, nicht abstürzen.
- Fehlermeldungen nennen nie IDs, Stacktraces oder Rohtext der Discord-API.
- Datenbank-Grenzen (`LimitError`) laufen über `ReplyLimit` wie in `SaveEvidence`.

## G. Barrierefreiheit und Mobilgeräte

- Alle Menüs und Knöpfe haben Text (kein Icon-only). Bilder (z. B. Avatar) sind nicht nötig für das Verständnis; sonst `description` setzen.
- Auf dem Handy zeigt Discord Menü-Beschreibungen klein: wichtigstes zuerst, höchstens 60 Zeichen, Rest weglassen.
- Kontrast: Discord setzt Textfarbe selbst; wichtig sind die Wörter (siehe C), nicht die Farbe.
- Keine Doppel-Interaktion: ein Klick wird sofort mit `update` beantwortet; ein zweiter Klick auf dieselbe alte Karte trifft F11 oder den neuen Stand.

## H. Entscheidungen des Chefs (vorher „Offene Fragen“)

Vom Chef entschieden und so umgesetzt (Teil A Service, Teil B Oberfläche):

1. **H1 – Wer darf eintragen?** Server-Staff (Besitzer, „Server verwalten“ oder eine Rolle aus den Staff-Rollen der Einstellungen `tryout.staffRoles`) darf in **alle Teams** und mit **allen Rollen** eintragen. Dabei gilt die Rollenhierarchie wie bei `CheckActor` und `NewRoleProblem`: Staff vergibt nur Team-Rollen, die er selbst vergeben dürfte. **Nachtrag J-0076:** Captain, Co-Captain und Manager dürfen über das Kontextmenü **nicht mehr** eintragen (vorher: nur ins eigene Team als Stamm, Ersatz, Trial oder Coach). Nur das Server-Team darf; alle anderen haben keine Rechte und bekommen die ephemere Meldung F1, beim Start und bei jedem Klick.
2. **H3 – Reihenfolge:** Der Eintrag steht sofort im Kader (Status „ausstehend“). Die Team-Rolle und die Willkommenskarte folgen erst, wenn Peaks und Epic-Name da sind. Fehlt nichts, ist die Person sofort offiziell (Rolle und Karte gleich, keine DM). F5: Kann der Bot die Team-Rolle nicht vergeben, wird vor dem Eintragen geprüft und nichts gespeichert („Die Person ist nicht eingetragen.“). Scheitert die Rolle erst nach dem Eintragen, bleibt der Eintrag („…trotzdem im Kader eingetragen.“).
3. **H5 – „Ausstehend“ im Kader:** Der Platz ist belegt (zählt in „Kader x/max“ und gegen die Obergrenze), die Person zählt aber **nicht** in die Team-MMR und nicht als offiziell. Das Admin Dashboard toleriert ausstehende Einträge (Hinweis zu `teams.*` in `shared/userdata.ts`).
4. **Selbsteintrag erlaubt:** Staff darf sich selbst eintragen.
5. **Menü-Reihenfolge der Rollen:** Stamm, Ersatz, Trial, Captain, Co-Captain, Coach, Manager.

Ohne ausdrückliche Festlegung so umgesetzt (bitte bei Bedarf ändern):

- **Kader x/max** zählt alle Einträge inklusive Ausstehende.
- **Zweiter Captain, Co-Captain oder Manager:** erlaubt, das Rollenmenü weist darauf hin („Im Team gibt es schon einen Captain.“).
- **Teams ohne Team-Rolle** stehen in der Liste („Keine Team-Rolle“); die Wahl führt zu einer Fehlerkarte, nichts wird gespeichert.
- **Farben:** Team-Move-Palette, Zusammenführung mit `PeakAskView` bleibt ein eigener Auftrag.
- **Befehlsname** „Ins Team eintragen“ (17 Zeichen, Grenze 32).
- **Befehl ohne `setDefaultMemberPermissions`**; die Rechte prüft der Service (ab J-0076 nur Server-Team).

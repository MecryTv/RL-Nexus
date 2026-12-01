# Befehle: fünf Standard, Rest über Vorlagen

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Standard sind nur noch `!watchtime`, `!followage`, `!accountage`, `!uptime`, `!commands`. Alles andere richtet der Streamer selbst ein, für User oder nur für Mods, geordnet nach Kategorien.

**Architecture:** Die übrigen Standard-Befehle werden zu Vorlagen in `shared/commands.ts`. Ein eingerichteter Befehl ist ein eigener Befehl mit `template`; daran (nicht mehr am Namen) hängen Sonderfunktionen, Voraussetzungen und Hinweise. Kategorien liegen je Kanal in einer eigenen Tabelle.

**Spec:** `docs/superpowers/specs/2026-11-30-ballcam-design.md`, Entwurf `docs/entwurf/befehle-2.html`, Entscheidung E6 (Nutzer 30.11.2026: „Ja, so bauen“).

## Global Constraints

- Stufen nur `all` („User“) und `mod` („Nur Mods“, Moderatoren und der Streamer). `cmd` und `counter` sind immer nur für Mods.
- Eigene Befehle höchstens 50 (Vorlagen zählen mit), Kategorien höchstens 15, Name 1 bis 30 Zeichen. Jede Vorlage höchstens einmal.
- Kategorien ab Werk: Rocket League, Zuschauer, Stream, Moderation, Chat. Umbenennen, anlegen, löschen. Löschen lässt die Befehle stehen („Ohne Kategorie“). Gelöschte kommen nicht von allein zurück.
- `!vergissmich` hat keine Zeile mehr. Der Name ist vergeben. Es geht, solange gezählt wird oder etwas gespeichert ist.
- Migration `003`: alte Standard-Zeilen außer den fünf löschen, Stufen umschreiben, Kategorien anlegen.

## Review Focus

1. Ein Streamer benennt `!so` in `!shout` um: der Shoutout geht weiter.
2. Kategorie mit Befehlen löschen: kein Befehl geht verloren.
3. `!cmd` auf „User“ stellen geht nicht, auch nicht über die API.
4. Eine Vorlage, deren Name schon vergeben ist: verständlicher Fehler, Eingabe bleibt stehen.
5. Zuschauer können sich löschen, auch wenn `!watchtime` wieder aus ist.

### Task 1: Vorlagen, Stufen, Kategorien im Server

- [x] Prüfungen in `commands.check.ts`, `viewers.check.ts`, `search.check.ts`, `db/commands.check.ts` umstellen und ergänzen (alle Punkte oben), scheitern sehen.
- [x] `shared/commands.ts` (`LEVELS`, `STANDARD` 5, `TEMPLATES` 19, `findTemplate`, `ICategory`), `server/limits.ts`, Migration 003, `server/commands/{store,run,parse,viewers}.ts`, `server/routes/{commands,search}.ts`. Grün.

### Task 2: Seiten

- [x] Reiter Standard, Eigene (Filter Alle, User, Nur Mods; Kategorien umbenennen, anlegen, löschen), Vorlagen (Suche, Einrichten oder Eingerichtet), Platzhalter. Seitenblatt mit „Für wen“ und „Kategorie“. Suche: `entries.ts` um die Seite Vorlagen.
- [x] `.playwright/ballcam-befehle.mjs` anpassen, Sichtprüfung 1440, 1024, 390 und Tastatur.

### Task 3: Abschluss

- [x] Spezifikation und README nachziehen, alle Prüfungen, Commit, works, zeigen.

## Befunde nach dem Review (01.12.2026, Commit 779f05d, am selben Tag behoben)

Kritisches fand der Prüfer nicht. Reihenfolge und gewählte Lösung:

### Task 4: Vor dem nächsten Serverstart

- [x] **Migration 003 wiederholbar** (Befund 3): `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, Fremdschlüssel `IF NOT EXISTS`, das INSERT der Kategorien nur für Streamer ohne Kategorien. Auf einer leeren Datenbank in `ballcam-check-db` mit 001, 002 und alten Zeilen zweimal laufen lassen. In `check:db` nicht nachspielen, das träfe echte Zeilen. `categories` in „Mit dem Streamer gehen alle seine Zeilen“ aufnehmen (Befund 4).

### Task 5: Wichtig

- [x] **Vergebener Name am richtigen Feld** (Befund 1): `commandErrors(draft, taken)` in `shared/commands.ts` prüft Name und weitere Namen gegen die anderen Befehle und `vergissmich`. Beim Einrichten fallen vergebene weitere Namen der Vorlage gleich weg. Der Server nennt den Namen in der Meldung, ein 409 erscheint sonst nur als Hinweis unten statt am Namensfeld.
- [x] **Kategorien auch ohne eigenen Befehl** (Befund 2): unter dem Leer-Hinweis in `OwnCommands.tsx` zeigen.
- [x] **Gelöschte Kategorie im offenen Blatt** (Befund 6): unbekannte ID gilt als „Ohne Kategorie“, in Auswahl und Anfrage.
- [x] **Verspätetes Schließen** (Befund 7): `onClose` nach dem Speichern nur, solange das Blatt noch offen ist.

### Task 6: Klein

- [x] Kategorie unter der Sperre prüfen, `removeCategory` sperrt mit. Gibt es sie nicht mehr, landet der Befehl ohne Kategorie (Befund 5).
- [x] `TemplatesTab`: ein `Button` für „Einrichten“ und „Eingerichtet“, damit der Fokus bleibt. Nach dem Löschen einer Kategorie geht er auf „Neue Kategorie“ (Befund 8).
- [x] `used` mit `INSERT … SELECT`, damit `!cmd del cmd` keinen Fehler ins Log schreibt (Befund 9).
- [x] Hinweise nennen den umbenannten Befehl: `info` in `toCommand`, `Quotes`, Zähler in `OwnPlaceholders` (Befund 10).
- [x] `shared/entries.ts`: „Zuschauzeit zählen“ führt zu `/befehle` (Befund 11).

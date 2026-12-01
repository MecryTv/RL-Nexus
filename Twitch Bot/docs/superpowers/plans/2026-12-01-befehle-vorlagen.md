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

- [ ] Prüfungen in `commands.check.ts`, `viewers.check.ts`, `search.check.ts`, `db/commands.check.ts` umstellen und ergänzen (alle Punkte oben), scheitern sehen.
- [ ] `shared/commands.ts` (`LEVELS`, `STANDARD` 5, `TEMPLATES` 19, `findTemplate`, `ICategory`), `server/limits.ts`, Migration 003, `server/commands/{store,run,parse,viewers}.ts`, `server/routes/{commands,search}.ts`. Grün.

### Task 2: Seiten

- [ ] Reiter Standard, Eigene (Filter Alle, User, Nur Mods; Kategorien umbenennen, anlegen, löschen), Vorlagen (Suche, Einrichten oder Eingerichtet), Platzhalter. Seitenblatt mit „Für wen“ und „Kategorie“. Suche: `entries.ts` um die Seite Vorlagen.
- [ ] `.playwright/ballcam-befehle.mjs` anpassen, Sichtprüfung 1440, 1024, 390 und Tastatur.

### Task 3: Abschluss

- [ ] Spezifikation und README nachziehen, alle Prüfungen, Commit, works, zeigen.

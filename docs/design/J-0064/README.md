# J-0064: Designentwürfe Bot-Dashboard

Nur Entwürfe, kein Produktivcode geändert. Die HTML-Dateien sind eigenständig (kein Build, keine CDNs, Systemschriften) und per Doppelklick im Browser zu öffnen. Beispielseiten: Übersicht plus Tryouts-Einstellungen. Die Daten sind erfunden.

## Befund: heutiges Dashboard (aus Quellen gelesen, nicht im Browser geprüft)

Stand: `client/pages/GuildNav.ts`, `constants/Modules.ts`, `style.css` (6039 Zeilen), 24 Module in 6 Bereichen, rund 50 Seiten-Dateien.

1. **Navigation ist dreistufig.** Bereichsleiste (Kürzel wie „Mod“, „RL“), dann Modulspalte, dann Reiter auf der Seite. Wer ein Modul sucht, muss erst den Bereich kennen. „Immer dabei“ enthält Level, Galerie und Backups, also Fachliches in einer Sammelkategorie.
2. **Auffindbarkeit.** Es gibt eine Suche der Leiste (`NavSearch.ts`, Fenster in `GuildSearch.ts`, W-0055), erreichbar mit Strg+K, `/` und der rechten Umschalttaste. Sie findet Seiten, Module und deren Teile; Einstellungen und Aktionen findet sie nicht. Die frühere Aussage „keine Palette“ war falsch. Es gibt keine Favoriten und kein „Zuletzt genutzt“. Die Modulübersicht ist flach und zeigt kaum Status (Setup fehlt, Warnung).
3. **Informationsdichte.** Große Karten mit Eckenschnitt und Glas-Effekt (`--cut`, `--bevel`, `--rim`) brauchen viel Platz pro Einstellung. Viel Dekoration, wenig Inhalt je Bildschirm.
4. **Konsistenz.** Einstellungsseiten sind einzeln gebaut (`GuildX.ts`, dazu Studios wie Level, Message, Settings). Es gibt keine einheitliche Vorlage für Kopf, Abschnitte, Speichern. Kleine Werte (`--bevel` je Komponente: 6, 7, 8, 9, 10, 12 px) deuten auf gewachsene Abweichungen.
5. **Kontrast und Schrift.** `--text-3:#6b7683` auf `#050608` liegt unter 4,5:1 (rund 4:1). Drei Schriftfamilien (Oxanium, Rajdhani, Orbitron) für ein Arbeitswerkzeug.
6. **Speichern.** Kein einheitlicher Hinweis auf ungespeicherte Änderungen oder Diff.

## Die drei Richtungen

| | A „Kommandozentrale“ | B „Modul-Hub“ | C „Konsole“ |
|---|---|---|---|
| Kernidee | Klassische Seitenleiste, aber mit Favoriten, Zuletzt, einklappbaren Gruppen und Strg+K | Übersicht als Kachelhub, Bereiche oben, Modulseite mit Inhaltsverzeichnis | Schmale Bereichsschiene, Kontextpanel, Tabelle, dichte Einstellungszeilen |
| Navigation | Linke Leiste 268 px: Übersicht, Favoriten, Zuletzt, Gruppen mit Status-Punkt | Oben Bereichs-Pills mit Zähler, Suche filtert Kacheln; auf der Seite „Auf dieser Seite“-Liste | Schiene 64 px (Bereiche) + Panel 236 px (Module des Bereichs), Statusleiste unten |
| Farbe | Neutral-Blau-Schwarz `#0b0d12`, Akzent Rot `#ff3b4a` (bleibt Marke) | Graublau `#0a0c10`, Akzent Blau `#4da3ff`, Hell-Modus als Zugabe | Fast Schwarz `#07090c`, Akzent Türkis `#2dd4bf` |
| Typo | Systemschrift, 14 px, Mono für Zahlen | Systemschrift, 15 px, großzügig | Systemschrift 13,5 px, Mono für Kennzahlen |
| Einstellungsseite | Karten je Abschnitt, Label links/Feld rechts, Sticky-Speicherleiste | Abschnittskarten mit Überschrift, rechts Vorschau + Status, Fix-Leiste unten | Gruppen mit Zeilen, geänderte Zeile markiert, Diff-Leiste vor Speichern |
| Stärke | Nah am heutigen Aufbau, schnell lernbar, Palette löst Auffindbarkeit | Beste Übersicht und Onboarding, sehr einsteigerfreundlich, mobil gut | Höchste Dichte, skaliert am besten auf 40+ Module, Diff schafft Vertrauen |
| Schwäche | Leiste wird bei 40+ Modulen lang (Gruppen helfen nur begrenzt) | Viel Scrollen, wenig Dichte, Hub braucht Klick je Wechsel | Lernkurve höher, Rechtsklick-ähnliche Dichte wirkt „technisch“; Handy braucht eigene Lösung |
| Umbauaufwand | **Mittel.** Neue Shell + Tokens + Settings-Vorlage; Seitenlogik bleibt. Etwa 2 bis 3 Aufträge | **Mittel bis hoch.** Hub, Topbar und Seitenlayout neu; viele Seiten müssen in Abschnitte gegliedert werden | **Hoch.** Neue Shell, Tabelle, Zeilen-Komponente, Diff-Logik (Formularstand vergleichen), alle Seiten umstellen |

## Gemeinsame Regeln (alle Richtungen)
- Dark Mode ist Standard. Textkontrast mindestens 4,5:1 (`--text-3` angehoben).
- Eine Vorlage für Einstellungsseiten: Kopf (Name, Status, Hauptschalter) → Reiter → Abschnitte → Speicherleiste.
- Status je Modul einheitlich: Aktiv, Setup nötig, Aus. Farbe nie allein, immer Text dazu.
- Fokusring sichtbar, Ziele mindestens 34 bis 44 px, `prefers-reduced-motion` beachtet.
- Strg+K Palette (A, C) bzw. Filter (B). Favoriten und Zuletzt im Browser gespeichert (`localStorage`, wie `Prefs.ts`).

## Empfehlung
**Richtung A als Basis, mit der Diff-Speicherleiste aus C.** A löst die vier Hauptprobleme (Auffindbarkeit, Übersicht, Einheitlichkeit, Status) mit dem geringsten Risiko, weil Seitenleiste und Seitenlogik bestehen bleiben. Die Palette macht 40+ Module erreichbar, ohne dass die Leiste das einzige Mittel ist. Die Modulkacheln aus B lassen sich später als Übersichtsseite übernehmen. C ist die Ausbaustufe, falls der Nutzer sehr viele Module erwartet.

Hinweis: Die Entwürfe sind statisch. Echte Berechtigungen, Mobil-Menü und Barrierefreiheit der Palette (Fokusfalle) wären in der Umsetzung nachzuziehen.

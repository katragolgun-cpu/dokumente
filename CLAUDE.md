# Dokumente-App

Installierbare Web-App (PWA) für Android. Eingehende Briefe mit dem Drive-Scanner erfassen, von Google Drive lesen lassen, regelbasiert auswerten und als PDF in Google Drive ablegen.

- Live: https://katragolgun-cpu.github.io/dokumente/ (GitHub Pages, Branch `main`)
- Nutzer: nur Olgun, Android-Handy, Chrome
- Konzept und Funktionsliste: Claude-Projekt „Dokumentenmanagement“, Datei `claude/konzept-dokumente-app.md`

## Rahmen (nicht verletzen)
- Budget 0 €. Kein eigener Server, kein Build-Schritt, kein npm.
- Keine Briefdaten an Dritte, keine externe KI. Auswertung läuft auf dem Handy. Texterkennung: Scans aus dem Drive-Eingang liest Google Drive selbst (`driveOcr`: Kopie als Google-Dokument mit `ocrLanguage=de`, Text exportieren, Kopie in den Papierkorb; seit v34). PDFs und Fotos vom Handy lädt `driveOcrFile` dafür kurz als Google-Dokument hoch; PDFs mit eigenem Text liest `pdfText` direkt. Seit v55 keine Texterkennung auf dem Handy mehr; liefert Google nichts, füllt Olgun die Felder selbst aus. Der Text (`d.text`) ist nirgends sichtbar, dient nur Auswertung und Suche.
- Externe Bibliotheken nur über `cdn.jsdelivr.net` (pdfjs-dist, pdf-lib); der Service Worker cacht sie.
- Löschen nur in den Drive-Papierkorb, nie endgültig.

## Dateien
- `index.html` – Gerüst (HTML), lädt `css/app.css` und die Skripte unten in fester Reihenfolge.
- `css/app.css` – Aussehen nach Material 3 Expressive, nur hell, kein Dunkelmodus, Grundton Blau. Farben als Material-3-Rollen in `:root` (`--primary`, `--surface-…`, `--tertiary-container` usw.); ältere Namen (`--accent`, `--ink` …) zeigen darauf. Bewegung über Federn als CSS `linear()`: `--spring` (räumlich, leichtes Überschwingen), `--spring-fast` (kleine Teile), `--effects` (Farbe, ohne Überschwingen). Formwechsel über `border-radius`-Übergänge (Knöpfe beim Drücken, Button Groups, Vorschaubild bei Auswahl). Neutraler Grund `--page`, Blau nur für Aktives. Briefseiten als Vorschau: `pageImg()`/`.pg`, geladen über `loadThumbs()`. Keine Großbuchstaben-Überschriften, keine Monospace-Schrift für Zahlen. Eingangsordner heißt `0 Eingang` (steht in Drive oben).
- `js/*.js` – die App als klassische Skripte (keine Module, gemeinsame globale Namen), Reihenfolge: `basis.js` (Speicher, Zustand, Suche, Liste, Gruppierung, Filter), `bausteine.js` (Sheets, Großansicht), `erfassen.js` (Formular, Ansicht, Löschen, Mehrfachauswahl, Teilen), `einstellungen.js`, `scanner.js` (Ränder bei Fotos, Text holen, PDF), `drive.js` (Google Drive, Kategorien, Eingang, Kalender, Abgleich), `import.js` (Teilen-Menü, Fortschrittszeile, Umsortieren), `start.js`. Beim Laden nur Funktionen aus früheren Dateien direkt aufrufen.
- `tests/test_app.py` – Browser-Tests mit nachgebildeter Drive-API (nur ausgedachte Daten).
- `parser.js` – `Letter.parseLetter(text, ctx)`: Absender, Betreff, Datum, Aktenzeichen, Betrag, Frist, Kategorie, Schlagwörter, Kurzinfo. Nur Regeln. Stellt auch `Letter.fold` bereit.
- `sw.js` – Service Worker für Offline-Betrieb.
- `manifest.webmanifest`, Icons.

## Daten
- Auf dem Gerät: IndexedDB mit den Stores `docs`, `files`, `meta`. Kleinkram in `localStorage` (`gtok`, `gscope`, `glog` usw.).
- In Google Drive: `Dokumente/<Kategorie>/<Jahr>/<Datum>_<Absender>_<Betreff>.pdf`, Angaben je Brief als versteckte App-Felder an der Datei (Wahrheit), Index-Datei nur noch Sicherung (OCR-Text, sofort bei neuem Text, sonst täglich), tägliche Sicherungen unter `_App-Daten/Sicherungen`. Abgleich über die Drive-Änderungsliste.
- Google-Anmeldung per OAuth-Token-Flow im Browser (`GOOGLE_CLIENT_ID` in `index.html`, Cloud-Projekt 592336920931). Voller Drive-Zugriff (`drive`, seit v14 für Eingang und Kategorie-Ordner). Der einmalige Import aus Drive und Gmail ist seit v28 entfernt. Bewusst kein Anmeldefenster (Google Identity Services): der stille Neu-Login im Hintergrund braucht die Weiterleitung. Umsortieren per Liste `dokumente-umsortieren.json` (siehe Konzept Punkt 14).

- Seit v50 kein Status, kein „Bald fällig“, kein Kalender mehr (Entscheidung Olgun). Felder `status`, `cal` bleiben unberührt an den Dateien; die Frist ist nur noch eine Angabe im Brief.
- Seit v54 kein Betrag mehr in der App (Entscheidung Olgun; `parser.js` erkennt ihn noch, wird ignoriert). Notizen sind ein Verlauf `d.notes=[{d,t}]`, neueste oben, in Drive als JSON auf die App-Felder `n0`…`n8` verteilt (höchstens 30 Felder je App und Datei, 124 Bytes je Feld; `notesFit` prüft vor dem Speichern). Alte Angaben räumt `cleanDoc()` auf. Vorgänge werden nur im Formular geändert, die Ansicht zeigt sie nur.

## Regeln für Änderungen
- Bei jeder Änderung an App-Dateien `VERSION` in `sw.js` und `APP_VERSION` in `js/basis.js` gleich um eins erhöhen (z. B. `v12` -> `v13`). Sonst bekommt das Handy das Update nicht. `APP_VERSION` steht unten in den Einstellungen; ein Test prüft, dass beide gleich sind.
- Stil im bestehenden Code beibehalten: kompaktes Vanilla-JS, Hilfsfunktionen `$`, `esc`, `fold`, `dfmt`, Zustand in `S`, Anzeige über `render()`.
- Benutzer-Texte auf Deutsch, kurz und klar.
- Bausteine: Leiste unten `#nav` (Start, Favoriten über `data-qs`; Eingang `#btnAdd` mit Zahl), „In Drive scannen“ und „PDF vom Handy“ im Eingang (`INBOX_ADD`), schwebende Werkzeugleiste `#viewBar` in der Ansicht (Öffnen, Favorit, Teilen, Bearbeiten), gewellte Fortschrittsanzeige in `setStatus()` bei Texten mit „…“ oder „%“.
- Startseite (seit v49): `homeHtml()` zeigt die drei neuesten Briefe als Seiten (`.pcard`) und das Archiv mit einer Zeile je Jahr (`.tile`), `yearHtml()` das geöffnete Jahr (`S.year`, `openYear`/`closeYear`, Zurück-Taste über `history`). Andere Gruppierungen: Karten `.gbox`/`.grp`. Verbundene Briefkarten: `.cseg` (nicht `.seg`, das ist die Button Group).
- Bedienung in der Liste: Antippen öffnet, langes Drücken startet die Auswahl, Wischen nach rechts oder Stern setzt/entfernt Favorit (`toggleFav`, App-Feld `fav`) (Snackbar mit „Rückgängig“, `toast(msg,{label,fn})`).
- Vor dem Commit Syntax prüfen:
  ```
  for f in parser.js js/*.js sw.js; do node --check $f || echo FEHLER $f; done
  ```
- Neue Skriptdatei: in `index.html` einbinden und in `FILES` in `sw.js` eintragen.
- Vor jedem Hochladen `python3 tests/test_app.py` laufen lassen (Tests laufen gleichzeitig, einzelner Test: Name anhängen); neue Funktionen bekommen dort einen Test.
- Zusätzlich Oberfläche prüfen: `python3 -m http.server`, dann mit Playwright (Chromium, Viewport 390×844, `has_touch`) Testdaten in `S.docs` setzen, `S.loaded=true`, `render()` aufrufen und Screenshot prüfen. Google-Zugriffe mit nachgestellten Antworten testen.
- Nach dem Hochladen sagen, was nur mit Testdaten geprüft ist und was Olgun auf dem Handy testen soll.

## Arbeitsweise mit Olgun
- Antworten auf Deutsch, kurze Sätze, keine Emojis, keine Floskeln.
- Erst Rückfragen stellen (als Auswahlfragen), dann umsetzen. Immer nur einen Schritt pro Antwort.
- Neue Funktionen erst im Konzept beschreiben und nach seinem OK in die Konzeptdatei schreiben und umsetzen.
- Keine Fakten erfinden. Kritisch sein, wenn eine Idee unklug ist.

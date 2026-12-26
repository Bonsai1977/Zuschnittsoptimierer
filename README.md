# Zuschnitt-Optimierer

Eine kleine Web-App, die ausrechnet, wie man Holz am geschicktesten zersägt – mit möglichst wenig Abfall.
Sie läuft komplett im Browser, braucht keine Installation und kein Internet.

## Starten

**Im Internet:** https://bonsai1977.github.io/Zuschnittsoptimierer/

**Auf dem Handy installieren:** den Link in Chrome öffnen und im Menü „App installieren“ bzw. „Zum Startbildschirm
hinzufügen“ → „Installieren“ wählen. Auf dem iPhone in Safari „Teilen“ → „Zum Home-Bildschirm“. Danach läuft die App
auch ohne Empfang.

**Ohne Internet am PC:** Einfach `index.html` doppelklicken. Die App öffnet sich im Browser (Chrome, Edge, Firefox …).

Alternativ (für die Entwicklung) mit Node.js einen kleinen lokalen Server starten:

```powershell
node tools/serve.js
```

Danach im Browser `http://localhost:5173` öffnen.

## So geht's (Platten)

1. **Materialliste ausfüllen:** Bezeichnung (freiwillig), Anzahl, Länge, Breite und Richtung. Mit Enter springt man ins
   nächste Feld, neue Zeilen kommen von selbst.
2. **Platte & Säge prüfen:** Plattengröße und Schnittbreite. Wird gemerkt und muss nur einmal eingestellt werden.
3. **Zuschnitt berechnen** und das A4-Blatt drucken oder als PDF speichern.

Richtung: **längs ↔** = Länge des Teils läuft entlang der Plattenlänge (mit der Maserung), **quer ↕** = quer dazu,
**egal** = die App darf drehen und spart so oft Material.

## Was die App kann

- **A4-Blatt je Platte** mit maßstäblicher Zeichnung, Teileliste, Schnittfolge und Resten zum Aufheben.
  Gleiche Platten teilen sich ein Blatt („2× genau gleich zuschneiden“). Die Schriftgröße passt sich an; nur bei
  extrem vielen Schnitten gibt es ein Folgeblatt.
- **Schnittfolge wie in der Werkstatt:** Ein Streifen wird erst fertig zersägt, dann kommt der nächste. Gleiche Schnitte
  werden zusammengefasst („22× je 120 mm“).
- Rechnet die **Schnittbreite** des Sägeblatts mit ein und plant nur **durchgehende Schnitte**.
- Kann einen beschädigten **Rand** bzw. die **Enden** von der Planung ausnehmen.
- Zweiter Bereich **Leisten & Balken**, bei dem nur die Länge zählt.
- Eingaben werden automatisch im Browser gemerkt; Projekte lassen sich als Datei speichern und wieder öffnen.

## Wichtige Begriffe in einem Satz

- **Rohmaterial**: was du kaufst (ganze Platte, lange Leiste).
- **Teile**: was am Ende herauskommen soll – immer mit dem *fertigen* Maß eintragen.
- **Schnittbreite**: Dicke des Sägeblatts, meist 2–4 mm. Im Zweifel 3–4 mm eintragen.
- **Maserung**: die Holzlinien. Nur wichtig bei Echtholz, Leimholz, Multiplex, Furnier – dafür gibt es die „Richtung“.
- **Verschnitt**: alles, was übrig bleibt und kein Teil wird.

Ein ausführlicheres Glossar steht direkt in der App ganz unten.

## Aufbau des Projekts

```
index.html          Seite mit Formular, Ergebnisbereich und Glossar
css/style.css       Aussehen (inkl. Druckansicht)
js/packer2d.js      Rechenkern Plattenzuschnitt
js/packer1d.js      Rechenkern Längenzuschnitt
js/app.js           Bedienung: Eingaben, Prüfen, Zeichnen der Ergebnisse
test/test.js        Selbsttests der Rechenkerne  (node test/test.js)
manifest.webmanifest  Name, Symbol und Startverhalten der installierten App
sw.js               Offline-Funktion; VERSION bei jeder Änderung anpassen (der Selbsttest nennt den Wert)
icons/              App-Symbole (Vorlage: icon.svg)
tools/serve.js      Mini-Webserver für die Entwicklung
```

### Wie wird optimiert?

**Platten:** Die Teile werden nacheinander in freie Flächen gesetzt. Nach jedem Teil wird die Restfläche durch
zwei gerade Schnitte geteilt (sogenannte *Guillotine-Schnitte*). Die App probiert viele Kombinationen aus
Reihenfolge, Platzierungsregel und Schnittregel aus (typisch einige tausend Varianten pro Sekunde) und behält die
beste: zuerst möglichst wenige/kleine Platten, dann möglichst große zusammenhängende Reststücke, dann möglichst
wenige Schnitte.

**Leisten:** Stange für Stange wird exakt die Kombination von Stücken gesucht, die die Stange am vollsten
macht („Rucksack-Problem“). Das ist in der Praxis sehr nah am bestmöglichen Ergebnis.

## Bekannte Grenzen / Ideen für später

- Die Plattenoptimierung ist eine sehr gute Näherung, aber keine Garantie für das mathematische Optimum.
- Preise pro Platte (um nach Kosten statt Fläche zu optimieren) gibt es noch nicht.
- Kantenumleimer / Dickenzugabe werden nicht berücksichtigt.
- Vorhandene Reststücke aus früheren Projekten kann man schon jetzt als zusätzliches „Material“ eintragen.

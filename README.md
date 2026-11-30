# Dokumentenscanner (PWA, offline)

Kostenloser, datenschutzfreundlicher Dokumentenscanner fürs iPhone. Fotografieren, automatische Kantenerkennung, manuelle Eckenkorrektur, Perspektivkorrektur, Filter, mehrseitige PDFs – alles lokal im Browser, ohne Konto, Cloud, Tracking oder Werbung.

## Architektur

Die App kommt bewusst **ohne Abhängigkeiten und ohne Build-Schritt** aus (natives JavaScript als ES-Module). Gründe:

- **Vollständig offline und prüfbar:** Es gibt nichts nachzuladen, keine `node_modules`, keine Lieferkette. Die Content-Security-Policy in `index.html` verbietet zusätzlich jede Verbindung zu fremden Servern.
- **Klein und schnell:** OpenCV.js allein wäre ~8 MB. Die hier selbst implementierten Algorithmen umfassen wenige KB und laufen auf dem iPhone flüssig.
- **Direkt bereitstellbar:** Der entpackte Ordner kann 1:1 auf jeden HTTPS-Webspace kopiert werden.

React/Vite/TypeScript/OpenCV.js/pdf-lib wurden deshalb durch gleichwertige eigene Module ersetzt (die Vorgabe erlaubt Alternativen).

| Datei | Aufgabe |
|---|---|
| `index.html` | Oberfläche (alle Ansichten), CSP, iOS-Meta-Tags |
| `app.css` | Gestaltung inkl. Dark Mode, Touch-Größen, Safe Areas |
| `app.js` | Ablauf: Kamera, Import, Ecken-Editor mit Lupe, Seitenverwaltung, IndexedDB, PDF-Export, Teilen |
| `vision.js` | Bildverarbeitung: Sobel-Kanten, Otsu-Schwellwert, Flächen-Segmentierung, Eckenbestimmung, Homographie, bilineare Entzerrung, Filter |
| `pdf.js` | PDF-Writer (JPEG-Einbettung, A4, automatisches Hoch-/Querformat) |
| `sw.js` | Service Worker: cached alle Dateien, Offline-Start, meldet Offline-Status |
| `manifest.json`, `icon-*.png`, `apple-touch-icon.png` | Installierbarkeit |
| `server.mjs` | Optionaler lokaler Testserver (nur Node, keine Pakete) |

**Kantenerkennung:** Das Bild wird auf ~360 px verkleinert, geglättet, per Sobel-Operator in Kanten zerlegt und mit Otsu binarisiert. Vom Bildrand aus wird geflutet; die nicht erreichbare, von Kanten umschlossene Fläche ist das Dokument. Als zweiter Kandidat dient die größte helle Fläche (Papier). Der Kandidat mit der besten Größe/Rechteckigkeit gewinnt; die Ecken sind die Extrempunkte von x+y und x−y. In der Kamera läuft das ~3× pro Sekunde als Live-Markierung.

**Filter:** Original, Kontrast (Perzentil-Streckung), Graustufen, Schwarz-Weiß (adaptiver Bradley-Schwellwert, robust gegen Schatten).

**PDF-Qualität:** „Hoch“ = max. 2480 px Kantenlänge (≈300 dpi auf A4), JPEG 90 %. „Kompakt“ = 1654 px (≈200 dpi), JPEG 72 %.

## Lokal starten und testen

Voraussetzung: Node.js ≥ 18 **oder** Python 3. Es muss nichts installiert werden.

```bash
npm start              # http://localhost:8080
# oder
python3 -m http.server 8080
```

Im Desktop-Browser `http://localhost:8080` öffnen. `localhost` gilt als sicherer Kontext, daher funktionieren Kamera und Service Worker dort. Syntaxprüfung: `npm run check`.

Offline testen: Seite einmal laden, bis oben „Offline bereit“ steht, Server stoppen, neu laden.

## Bereitstellung über HTTPS

Kamera und Service Worker funktionieren auf dem iPhone nur über **HTTPS**. Den Ordnerinhalt einfach als statische Website hochladen, z. B.:

- **GitHub Pages:** Repository anlegen, alle Dateien ins Hauptverzeichnis, unter Settings › Pages den Branch wählen.
- **Netlify Drop:** Ordner auf app.netlify.com/drop ziehen.
- **Eigener Server (nginx/Apache/Caddy):** Dateien in das Web-Root kopieren, TLS aktivieren (z. B. Let's Encrypt).

Alle Dateien liegen bewusst auf einer Ebene, ohne Unterordner. Die App funktioniert auch in einem Unterverzeichnis (alle Pfade sind relativ). Hinweis: Das Hosting sieht nur die einmaligen Abrufe der App-Dateien – niemals Dokumente.

Im lokalen WLAN ohne Hosting: z. B. mit `mkcert` ein Zertifikat erstellen und dessen Root-Zertifikat auf dem iPhone als vertrauenswürdig installieren; einfacher ist meist GitHub Pages.

**Updates:** Der Service Worker lädt online immer die aktuelle Version und nutzt den Speicher nur offline. Nach größeren Änderungen trotzdem die Konstante `CACHE` in `sw.js` erhöhen.

## Installation auf dem iPhone

1. Die HTTPS-Adresse in **Safari** öffnen.
2. Warten, bis oben „Offline bereit“ erscheint.
3. Teilen-Symbol › **Zum Home-Bildschirm** › Hinzufügen.
4. App vom Home-Bildschirm starten und beim ersten Scan den Kamerazugriff erlauben.

## Testliste für ein echtes iPhone

- [ ] Installation über Safari, Start vom Home-Bildschirm
- [ ] Flugmodus an → App startet, „Offline bereit“
- [ ] Kamera: Live-Markierung, Aufnahme, Ecken-Editor mit Lupe
- [ ] „Automatisch“ / „Ganzes Bild“ / manuelles Verschieben der Ecken
- [ ] Mehrere Seiten, verschieben, drehen, löschen, Filter, neu zuschneiden
- [ ] Bilder importieren (JPEG, PNG, HEIC)
- [ ] PDF erstellen → „Teilen oder in ‚Dateien‘ sichern“ → In Dateien sichern
- [ ] App schließen und erneut öffnen → Scan in „Gespeicherte Scans“

## Einschränkungen durch iOS und PWAs

- **Nur Safari kann installieren** (bzw. ab iOS 16.4 auch andere Browser über „Zum Home-Bildschirm“, intern immer WebKit).
- **Kameraberechtigung:** In installierten Web-Apps fragt iOS teilweise bei jedem Start erneut nach. Falls `getUserMedia` versagt, bietet die App „Systemkamera“ (native Kamera-App über Dateiauswahl) und „Fotos“ an.
- **Kameraauflösung:** Der Videostream liefert meist bis 4K, aber nicht die volle Sensorauflösung der Foto-App. Für maximale Schärfe „Systemkamera“ nutzen.
- **Kein Autofokus-/Blitzsteuerung:** Taschenlampe und Fokus lassen sich in Safari nicht zuverlässig steuern.
- **Speicher:** iOS kann Website-Daten (IndexedDB) löschen, wenn die App mehrere Wochen nicht genutzt wird oder der Speicher knapp ist. Wichtige PDFs daher in „Dateien“ sichern.
- **Dateiexport:** PWAs können nicht direkt in einen Ordner schreiben. Der Weg führt über das native Teilen-Menü („In Dateien sichern“). Wo `navigator.share` mit Dateien fehlt, öffnet „PDF öffnen“ das PDF in Safaris Vorschau, von dort ebenfalls teilen.
- **HEIC:** Safari dekodiert HEIC nativ; die Fotoauswahl wandelt meist ohnehin in JPEG um. Andere Browser (z. B. Chrome am PC) können HEIC nicht öffnen.
- **Arbeitsspeicher:** Sehr große Bilder werden auf 3000 px begrenzt, um Safaris Canvas-Limits einzuhalten.
- **Erkennungsgrenzen:** Bei sehr geringem Kontrast (weißes Blatt auf weißem Tisch) oder stark gedrehtem Dokument (≈45°) kann die Automatik danebenliegen – dafür gibt es die manuelle Korrektur.

## Datenschutz

Keine Registrierung, keine Server-Kommunikation während der Verarbeitung, keine Telemetrie. Alle Bilder und PDFs werden ausschließlich im Browser verarbeitet und in der lokalen IndexedDB des Geräts gespeichert. Löschen über das ✕ in der Liste oder durch Entfernen der App.

Lizenz: MIT.

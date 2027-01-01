# Galerist — Digitaler Bilderrahmen

Ersatz für proprietäre digitale Bilderrahmen wie den Netgear Meural Canvas II auf einem Linux-Gerät mit Wayland. Zeigt eine kuratierte Bildersammlung im Vollbild, blendet Metadaten als Museums-Schild ein, lässt sich optional per Bluetooth-HID-Eingabegerät steuern. Liest die Anzeige-Metadaten direkt aus IPTC/XMP der JPEG-Dateien — **autark zur Laufzeit**, keine Datenbank, keine Netzwerk-Abhängigkeit.

Optimiert für RAM-arme Single-Board-Computer (Single-Process-Chromium für Systeme ab ~1 GB RAM).

## Architektur

```
galerist/
├── deploy.sh                 Rollout von Code (und optional Bildern) auf die Rahmen
├── admin/                    Werkzeuge des Archiv-Rechners, laufen nie auf einem Rahmen
│   ├── remove.php            Löschmarker, den die Web-App eines Rahmens aufruft
│   └── galerie_aufraeumen.sh nächtlicher Aufräumlauf (Cron), löscht die markierten Bilder
├── quiz/                     Art-Quiz: Web-Spiel auf dem Archiv-Rechner (siehe „Art-Quiz")
│   ├── index.html, quiz.css, quiz.js   Oberfläche (eine Seite, Hoch- und Querformat)
│   ├── api.php               Konto, Raten, Auswertung, Topf, Einstellungen (JSON)
│   ├── lang/                 Texte und Sprüche je Sprache (de, en, it)
│   ├── img/                  Logo, Maskottchen, App-Symbole
│   └── manifest.json         Web-App-Manifest (Startbildschirm)
└── app/
    ├── galerist.py            Haupt-Entry, WebSocket, Bildwechsel-Scheduler
    ├── config.py              Loader für config.json
    ├── metadata_cache.py      IPTC/XMP-Cache: lesen und erzeugen
    ├── baue_cache.py          erzeugt den Cache auf dem Archiv-Rechner (nicht auf dem Rahmen)
    ├── ambient_light.py       MQTT-Mini-Client für die Raumhelligkeit (optional)
    ├── input_handler.py       Optionale BT-Fernbedienung via libevdev
    ├── bt_watcher.py          D-Bus-Watcher, stellt HID-Profil nach Wake/Reboot her
    ├── display_control.py     Display an/aus — Backend wählbar (wlr-randr / HDMI-CEC / xrandr)
    ├── static/                Frontend (Kiosk-Anzeige + Web-App)
    ├── systemd/               System-Service-Vorlage
    └── tools/decode_remote.py Diagnose-Werkzeug für Input-Devices
```

Ein Rahmen ist **autark**: er braucht zur Laufzeit weder Netz noch Datenbank.
Die Pflege der Sammlung (Beschaffung, Zuschnitt, Metadaten) passiert auf einem
getrennten Archiv-Rechner und wird per `deploy.sh` ausgeliefert. Dieser Teil der
Werkzeugkette ist standortspezifisch und nicht Teil des Repos; der Ablauf ist
unten unter „Woher die Bilder kommen" beschrieben.

## Voraussetzungen

- Linux mit Display-Server (Wayland **oder** X11) — das Anzeige-Backend wird per Config gewählt (`display_backend`, siehe unten)
- Python 3.11+, Flask, flask-sock, libevdev (System + Python-Binding), pyudev, Pillow
- PyGObject (`gi`, GLib-Binding) — der D-Bus-Watcher für das HID-Profil importiert es beim Start; ohne das Paket startet die App nicht, auch ohne Fernbedienung
- Chromium
- `wlr-randr` (Wayland) bzw. `xrandr` (X11) — für das Monitor-Backend (Bildsignal an/aus)
- `cec-utils`/`v4l-utils` (`cec-ctl`) — nur für das Fernseher-Backend (HDMI-CEC), User in Gruppe `video`
- `bluez` — nur falls eine BT-Fernbedienung genutzt werden soll
- Optional für die Diagnose: `evtest`

## Konfiguration

`app/config.json.example` als Vorlage nach `app/config.json` kopieren und anpassen. `config.json` selbst ist per `.gitignore` ausgeschlossen.

| Feld | Bedeutung |
|---|---|
| `image_directory` | absoluter Pfad zur JPEG-Sammlung |
| `metadata_cache_file` | Pfad für den persistierten XMP/IPTC-Cache |
| `display_interval_seconds` | Wartezeit zwischen Bildwechseln |
| `overlay_duration_seconds` | wie lange das Metadaten-Overlay sichtbar ist; `0` = kein automatisches Ausblenden (bleibt offen) |
| `display_backend` | `wlr-randr` (Monitor), `cec` (Fernseher via HDMI-CEC) oder `xrandr` (X11-Legacy) |
| `display_output` | Ausgang, z. B. `HDMI-A-1` |
| `display_brightness` | Software-Dimmer 20–100 (Overlay-Deckkraft, kein Hardware-Backlight); bei aktiver Automatik nur noch der Startwert |
| `ambient_brightness_enabled` | Helligkeits-Automatik nach Raumlicht an/aus (Default an) |
| `ambient_dim_dark`, `ambient_light_t`, `ambient_dim_lit`, `ambient_light_hi`, `ambient_dim_max` | die fünf Anker der Helligkeits-Kennlinie (siehe „Helligkeit nach Raumlicht") |
| `operating_hours` | Display-Zeiten `on_time`/`off_time` (HH:MM, leer = immer an) |
| `flask_host`, `flask_port` | Bind-Adresse + Port der Web-App |
| `input_device` | `null` = Auto-Erkennung; expliziter `/dev/input/eventN` als Override |
| `frames` | Liste ansteuerbarer Rahmen für die Mehr-Rahmen-Steuerung (je Eintrag `id`, `name`, `host`); zugleich Quelle der erlaubten CORS-Origins |
| `log_level` | `INFO`, `DEBUG`, `WARNING`, ... |

Nur für das Fernseher-Backend (`display_backend: cec`) relevant: `tv_keepshallow_minutes` / `tv_keepshallow_seconds` / `tv_keepshallow_lead_minutes` (kurzer CEC-Puls im Intervall, damit der TV nicht in nicht-weckbares Deep-Standby fällt; die Pulse sind rückwärts vom Einschaltpunkt getaktet, der letzte liegt `tv_keepshallow_lead_minutes` — Default 60 — vor dem Wecken). Für eine BT-Fernbedienung mit Akku-Meldung optional: `fb_battery_mac`.

Reservierte Schlüssel, die im Schema geführt, aber **von keinem Code gelesen** werden: `fb_battery_startup_delay_seconds`, `fb_battery_check_hours` und `fb_battery_warn_percent` — Überreste des früheren Akku-Watchdogs, den die Anzeige im Infofenster ersetzt hat — sowie `db_host` / `db_name` / `db_user` / `db_password` (die App ist zur Laufzeit autark und nutzt die Datenbank nicht). Sie bleiben Teil des Schemas, damit Master- und Produktiv-Config denselben Schlüsselsatz führen.

## Anzeige (Backend, Betriebszeiten, Helligkeit)

Das Anzeige-Backend ist **bewusst config-gesteuert** (`display_backend`), keine Auto-Erkennung — ein zickiger CEC-Poll könnte den Modus sonst für den Tag verstellen:

- **`wlr-randr` (Monitor):** schaltet das Bildsignal an/aus (`--on`/`--off`).
- **`cec` (Fernseher):** schaltet den TV per HDMI-CEC in Standby bzw. weckt ihn (`cec-ctl`). Der Pi-HDMI-Ausgang bleibt dabei **immer an** — CEC wirkt nur bei aktivem Ausgang; würde er abgeschaltet, risse die CEC-Leitung ab. Manche Fernseher fallen aus stundenlangem Standby in ein nicht mehr per CEC weckbares Deep-Standby; dagegen hält ein kurzer Keep-shallow-Puls (`tv_keepshallow_*`) den TV flach. Die Pulse liegen fest an den Betriebszeiten (Einschaltpunkt − Vorlauf − k·Intervall, nur in der Off-Zeit), sodass kein Puls mit dem Einschalten kollidiert; vor dem Standby prüft der Puls erneut, ob die Betriebszeit inzwischen begonnen hat.
- **`xrandr`:** X11-Fallback (Legacy).

Ein Wechsel des Backends in der Web-App wirkt **erst nach Service-Neustart** (das Backend wird beim App-Start gelesen).

Die **Betriebszeiten** (`operating_hours`) steuert ein event-getriebener Scheduler, der bis zum nächsten Umschaltpunkt schläft (kein Polling) — genau zwei Schaltvorgänge pro Tag.

Die **Helligkeit** ist ein Software-Dimmer: ein schwarzes Overlay legt sich gamma-korrigiert über das Bild (`opacity = 1 − (v/100)^1.4`, `v` = `display_brightness`, Bereich 20–100). Der Slider in der Web-App wirkt live per WebSocket. Hinweis: bei `display_brightness = 20` ist das Bild ~90 % abgedunkelt und **wirkt wie ausgeschaltet**, obwohl die Anzeige läuft.

### Helligkeit nach Raumlicht (optional)

Ein gemalter Himmel bei Zimmerlicht ist zu hell, derselbe Himmel bei Tageslicht
zu dunkel. Deshalb kann die Bildhelligkeit dem Raumlicht folgen. Quelle ist ein
Helligkeitswert, den ein Sensor als retained JSON auf einen MQTT-Broker legt;
`ambient_light.py` holt ihn mit einem Mini-Client aus der Standardbibliothek —
kein `paho`, kein `mosquitto_sub`, ein Connect je Zyklus. Broker, Topic und
Feldname sind **Code-Konstanten**, keine Config: sie ändern sich nicht, und ein
halb konfigurierter Sensor ist schlimmer als keiner.

- **Takt** 60 s. Ist die Automatik aus, fühlt die Schleife alle 10 s — damit der
  Live-Punkt im Kurveneditor zügig folgt.
- **Glättung:** gleitender Median über fünf Messwerte (gegen Wolken), dazu ein
  Totband von 3 Punkten (gegen Zappeln). Nachgesetzt wird erst darüber.
- **Kennlinie:** drei Anker, rein lichtgesteuert, keine Uhrzeit.
  `0 → ambient_dim_dark` (stockdunkel), `ambient_light_t → ambient_dim_lit`
  (Zimmerlicht), `ambient_light_hi → ambient_dim_max` (voller Tag). Dazwischen
  linear interpoliert, geklemmt auf das Minimum und Maximum der drei Dimmwerte.
- **Angewendet** wird nur, wenn die Automatik an ist **und** das Display nicht
  ausgeschaltet ist. Die Schleife selbst läuft immer, weil sie den Messwert auch
  an den Kurveneditor schickt.
- **Gelesen werden die fünf Anker einmal** — beim Start und beim Wieder-Einschalten
  der Automatik. Eine geänderte Kennlinie greift also nach dem Umschalten des
  Toggles oder nach einem Dienst-Neustart, nicht sofort.
- **Fail-safe:** Ist der Broker nicht erreichbar oder fehlt das Feld, bleibt die
  Helligkeit unverändert. Die Anzeige bleibt damit autark — das Netz ist Komfort,
  keine Laufzeit-Abhängigkeit.

Bei aktiver Automatik ruht der manuelle Slider; er wird sonst binnen eines Taktes
überschrieben. Zum Kalibrieren schaltet man die Automatik aus — dann steuert der
Editor den Schirm direkt, und niemand hält dagegen.

## Web-App (Steuerung)

Unter `/galerist` liefert die App eine Web-Oberfläche zur Steuerung — Bildnavigation, Einstellungen, Suche und Service-Bedienung.

### Mehr-Rahmen-Steuerung

Mehrere autarke Rahmen lassen sich aus **einer** Web-App bedienen: ein Rahmen-Wähler oben schaltet, welchen Rahmen die App ansteuert — **kein Synchronbetrieb**, es wird immer genau ein Rahmen gesteuert. Die Rahmen-Liste und die erlaubten CORS-Origins kommen aus `config.json` (Schlüssel `frames`, je Eintrag `id`/`name`/`host`) und werden dem Frontend über `/api/frames` bereitgestellt; die Adressen liegen damit device-local und nicht im Code. Da jeder Rahmen dieselbe App ausliefert, funktioniert die Steuerung von jedem Rahmen aus.

### Suche

Ein Suchpanel filtert die Sammlung nach **Künstler** (Autocomplete über `/api/artists`) und/oder freiem **Suchwort**. Die Treffermenge wird angezeigt, bevor in die Ergebnisse gesprungen wird.

### Bild aus der Galerie entfernen

Ein Knopf unter der Bildnavigation markiert das gezeigte Bild zum Löschen (Rückfrage mit Titel und Künstler). Markiert wird nur — ein Aufräumlauf auf dem Archiv-Rechner entfernt die Dateien später aus dem Zentralarchiv und von allen Rahmen und setzt das Bild dauerhaft auf „verworfen", so dass künftige Crawls es nicht erneut einspielen. Der Anzeige-Dienst auf den Rahmen ist daran nicht beteiligt (Autarkie). Die Adresse des Endpunkts steht in `static/js/local_config.js` (device-local, nicht im Repo); fehlt die Datei, bleibt der Knopf verborgen.

### Einstellungen

Ein ausklappbares Panel ändert zur Laufzeit: Anzeigedauer je Bild, Dauer des
Infofensters (`0` = bleibt offen), Helligkeit, Ein- und Ausschaltzeit sowie das
Anzeige-Backend (Monitor/Fernseher). Dazu die Automatik für die Raumlicht-Regelung
samt Kurveneditor für die fünf Anker — Ziehen an den Punkten, der weiße Punkt
zeigt die aktuelle Raumhelligkeit. Gespeichert wird per `POST /api/settings`;
Backend-Wechsel und Kennlinien-Anker greifen erst nach Dienst-Neustart
beziehungsweise nach dem Umschalten des Toggles.

### Service-Steuerung

Der Anzeige-Dienst lässt sich aus der Web-App bedienen:

- **Neu starten** / **Stoppen** des Dienstes auf dem gewählten Rahmen (`/api/restart`, `/api/stop`).
- **Fernstart** eines gestoppten Rahmens über einen anderen, laufenden Rahmen (`/api/start_frame`): der laufende Rahmen startet den Dienst des Ziel-Rahmens per SSH. Nützlich, wenn ein Rahmen gestoppt wurde und seine eigene Web-App darum nicht mehr erreichbar ist.

## Service

`app/systemd/galerist.service` als Vorlage — vor dem Aktivieren `WorkingDirectory`, `ExecStart`, `User`, `Environment` an die eigene Umgebung anpassen.

Wenn der Service als System-Service (nicht als User-Service) läuft, muss die Anbindung an die laufende Display-Session über `Environment=` gesetzt werden — sonst startet Chromium ohne sichtbares Fenster. Welche Variablen nötig sind, hängt vom Display-Server ab:

- **Wayland:** `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/<UID>/bus` (und i.d.R. `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`)
- **X11:** `DISPLAY=:0` und `XAUTHORITY=/home/<user>/.Xauthority`

## Deployment

`deploy.sh` verteilt den Code (und auf Wunsch die Bildersammlung) per rsync auf die Rahmen und startet den Dienst neu. `config.json` wird dabei **nie** angefasst (device-local, pro Rahmen verschieden).

```bash
./deploy.sh                      # Code auf alle Rahmen, Dienst-Neustart
./deploy.sh --images             # zusätzlich Bilder (gespiegelt) und Metadaten-Cache
./deploy.sh <rahmen>             # nur einen bestimmten Rahmen
./deploy.sh --images --trocken   # zeigt nur, was übertragen und gelöscht würde
```

Die Rahmen werden über SSH-Aliase angesprochen; die Zielliste steht oben im Script.

### Der Metadaten-Cache wird zentral gebaut

Früher löschte das Deployment den Cache auf dem Rahmen und ließ ihn dort beim
Start neu aufbauen — also auf dem schwächsten Rechner der Kette, bei 4.200
Bildern rund 33 Sekunden. Das war Verschwendung, und zwar beweisbar: zwei
Rahmen, die ihren Cache unabhängig voneinander erzeugt hatten, hatten
**bitgleiche** Dateien (identische SHA-256). Das muss so sein — der Cache hängt
ausschließlich an den XMP-Daten der JPEGs, und die Zufallsreihenfolge der
Anzeige entsteht erst im Arbeitsspeicher des Rahmens. Beide Rahmen zeigen
also weiterhin Verschiedenes.

`app/baue_cache.py` erzeugt die Datei deshalb **einmal** auf dem Archiv-Rechner
(unter einer Sekunde), und `deploy.sh` liefert sie als `metadata_cache.json`
mit. Der Rahmen lädt sie in 0,4 s statt sie zu bauen. Schlägt der Cache-Bau
fehl, bricht das Deployment ab — ohne Cache kein Bild-Deploy.

`baue_cache.py` benutzt dafür unverändert `metadata_cache.py` über eine
Zwei-Feld-Ersatzkonfiguration (`image_directory`, `metadata_cache_file`). Damit
ist das Ergebnis per Konstruktion dasselbe, was ein Rahmen selbst gebaut hätte;
nachgewiesen über die Prüfsumme. `app/config.json` wird dabei bewusst **nicht**
gelesen — sie ist gerätespezifisch. Das Script wird vom Deployment
ausgeschlossen: es ist ein Werkzeug des Archiv-Rechners.

```bash
python3 app/baue_cache.py --bilder galerie --ziel galerie_cache.json
python3 app/baue_cache.py --pruefe <SHA-256>   # bricht ab, wenn es nicht stimmt
```

### Die Bilder werden gespiegelt

`images/` auf dem Rahmen ist ein **Abbild** des Galerie-Masters:
`rsync -a --delete --delete-excluded`. Ohne `--delete` blieben entfernte Bilder
und Altlasten auf dem Rahmen liegen. `--delete-excluded` ist dabei nicht
optional: `--delete` allein **schützt** ausgeschlossene Dateien auf der
Gegenseite, statt sie zu entfernen.

Weil ein spiegelndes rsync löscht, gibt es `--trocken`. Vor dem ersten Lauf
gegen einen Rahmen, der länger nicht gespiegelt wurde, gehört er benutzt.

Schlägt das Bild-Deploy fehl, startet der Dienst **nicht** neu — ein Rahmen soll
nicht auf halb kopierten Bildern weiterlaufen.

### Fehlende Bilddateien

Die Wiedergabeliste entsteht aus den Cache-Schlüsseln; das Bildverzeichnis wird
nie durchsucht. Damit eine Lücke zwischen Cache und Verzeichnis keine
Standbild-Pause erzeugt, prüft die App beim Weiterschalten, ob die Datei
existiert. Fehlt sie, nimmt sie das Bild aus der Wiedergabeliste, protokolliert
das einmal und zeigt das nächste vorhandene. Eine Konsistenzprüfung beim Start
braucht es dadurch nicht — ein Loch heilt sich im Betrieb.

## Bluetooth-Fernbedienung (optional)

Galerist erkennt Bluetooth-HID-Eingabegeräte, die Multimedia-Keys senden — Mini-Remotes, kleine Tastaturen, FBs in beliebiger Form-Faktor.

### Tasten-Mapping

Zwei-Tasten-Seitenwender (BLE-HID) senden nur `KEY_VOLUMEUP`/`KEY_VOLUMEDOWN` und
kennen **kein** Auto-Repeat beim Halten. Für sie unterscheidet der Handler
**kurz und lang** anhand der Druckdauer; entschieden wird beim **Loslassen**,
ohne Timer und ohne Polling. Schwelle 0,5 s — gemessen liegt ein kurzer Druck bei
≤ 0,3 s, ein langer bei ≥ 1,6 s, die Schwelle sitzt also im Leerraum dazwischen.

| Taste | kurz (< 0,5 s) | lang (≥ 0,5 s) |
|---|---|---|
| `KEY_VOLUMEUP` | Infofenster einblenden | vorheriges Bild |
| `KEY_VOLUMEDOWN` | Infofenster ausblenden | nächstes Bild |

Nebenwirkung der Geste: Diese beiden Tasten lösen beim Loslassen aus, nicht beim
Drücken. Alle übrigen Tasten feuern unverändert sofort:

| Keycode | App-Aktion |
|---|---|
| `KEY_NEXTSONG` | nächstes Bild |
| `KEY_PREVIOUSSONG` | vorheriges Bild |
| `KEY_PLAYPAUSE` | Bildwechsel pausieren |

Am Kiosk-Fenster selbst wirken zusätzlich Pfeiltasten (links/rechts blättern,
oben/unten Infofenster) und die Leertaste (pausieren) — praktisch bei
angeschlossener Tastatur und während der Entwicklung.

### Pairing

Standard-`bluetoothctl`-Sequenz: `power on`, `pairable on`, `scan on`, FB in Pairing-Modus bringen, dann `pair`/`trust`/`connect` mit der MAC.

### Multi-Profile-Konflikt unter BlueZ ≥ 5.82

Viele günstige BT-HID-Geräte advertisen neben HID auch A2DP/AVRCP/HFP. Wireplumber/PipeWire versucht beim Connect zuerst A2DP-Audio → Gerät lehnt ab (`Connection refused (111)`) → das HID-Profil kommt nicht hoch → kein `/dev/input/eventN`.

**Workaround:** `bluetoothd` ohne Audio-Plugins starten. Drop-in-Datei `/etc/systemd/system/bluetooth.service.d/override.conf`:

```ini
[Service]
ExecStart=
ExecStart=/usr/libexec/bluetooth/bluetoothd -P audio,a2dp,avrcp
```

Aktivieren mit `systemctl daemon-reload && systemctl restart bluetooth`. Nicht anwendbar auf Systemen, die BT-Audio brauchen.

`DisablePlugins=` in `/etc/bluetooth/main.conf` funktioniert **nicht** — BlueZ 5.82 ignoriert es als „Unknown key", die Plugin-Disable-Option ist nur als Kommandozeilenparameter gültig.

### Erkennung (`input_handler.py`, udev-getrieben)

`InputHandler` nutzt `pyudev.Monitor` auf das `input`-Subsystem. Sobald ein neues `/dev/input/eventN` erscheint, wird `find_remote_device()` aufgerufen, das **ohne hardcodierten Namen** filtert:

1. **Bus-Filter:** Bus = `0x05` (BT) oder `0x03` (USB). Schließt virtuelle Devices und I2C-Touch-Controller aus, die zufällig Multimedia-Keys mit-advertisen.
2. **Capability-Schwelle:** Device unterstützt mindestens 2 von `KEY_PLAYPAUSE`, `KEY_NEXTSONG`, `KEY_PREVIOUSSONG`, `KEY_VOLUMEUP`, `KEY_VOLUMEDOWN`.

Beliebige BT-HID-Geräte funktionieren ohne Code-Änderung. Manueller Override über `config.input_device` möglich. Kein Polling — der Handler reagiert event-getrieben.

### HID-Profil-Trigger (`bt_watcher.py`, D-Bus-getrieben)

BlueZ stellt nach Reboot/Wake zwar die BT-Schicht zu paired+trusted Devices her (`Connected: yes`), baut das **HID-Profil aber nicht zuverlässig auf** — `/dev/input/eventN` fehlt. `BTHidWatcher` lauscht parallel auf BlueZ-D-Bus-Signale (`org.bluez.ObjectManager.InterfacesAdded` und `Properties.PropertiesChanged` auf `Device1`). Sobald ein Device, das die HID-Service-UUID (`00001124-…`) advertised, ein Wake-Signal sendet (`RSSI`-Update / `ManufacturerData` / `ServicesResolved`), ruft der Watcher gezielt `Device1.ConnectProfile(HID-UUID)` auf. BlueZ baut daraufhin das HID-Profil auf, der Kernel exportiert `eventN`, der `InputHandler` greift.

`bt_watcher` und `input_handler` arbeiten unabhängig — ein D-Bus-Subscriber, ein udev-Subscriber, kein Sync-Event zwischen ihnen.

### Akkustand im Infofenster (optional)

Ist in der Config eine `fb_battery_mac` hinterlegt, liest die App den Akkustand der
Fernbedienung aus dem BlueZ Battery Service (`bluetoothctl info`) — **bei jedem Öffnen
des Infofensters**, und zeigt ihn dort als farbige Blase in der unteren rechten Ecke:
grün ab 60 %, orange ab 20 %, darunter rot.

Das ist bewusst keine Warnung mit Schwelle, Push und Quittung mehr. Die Abfrage kostet
gemessen 37 ms auf einem Pi 4B und 98 ms auf einem Pi 3B+ und fällt neben der
Gestenschwelle der Fernbedienung nicht auf. Damit braucht es keinen Prüfzeitpunkt: Wer
das Fenster öffnet, hält die Fernbedienung in der Hand, sie ist also verbunden — und
`bluetoothctl` liefert den Wert ohnehin **nur bei bestehender Verbindung**. Fehlt der
Wert, fehlt die Blase; eine erfundene Null wäre schlechter als keine Angabe.

Der Wert ist ganzzahlig. Das GATT-Merkmal *Battery Level* ist ein Byte mit 0–100 Prozent
— eine Stelle hinter dem Komma gibt es dort nicht.

### Diagnose-Tool: `decode_remote.py`

```bash
python3 app/tools/decode_remote.py --list                  # alle Input-Devices mit Bus + Capability-Score
python3 app/tools/decode_remote.py /dev/input/eventN       # Live-Events EVIOCGRAB-geschützt mitlesen
```

Schreibt parallel in ein Logfile. Hilft bei FB-Tausch oder Auto-Detect-Problemen.

## Bildersammlung

JPEGs mit IPTC/XMP-Metadaten. Gelesene Felder: `dc:Creator`, `dc:Title`, `photoshop:DateCreated`, `dc:Description`, `photoshop:Source`, `photoshop:City`, `dc:Identifier`.

Der Titel steht **zweisprachig** in `dc:Title`: `x-default` trägt den deutschen
Titel, `lang="en"` den Originaltitel des Werks. Die Anzeige nimmt den deutschen,
die Suche findet beide.

Gelesen werden die Metadaten nicht aus den JPEGs, sondern aus
`metadata_cache.json`, die das Deployment mitliefert (siehe „Deployment").
Fehlt die Datei, liest die App ersatzweise alle JPEGs selbst und schreibt den
Cache danach — auf schwacher Hardware kostet das rund 8 ms je Bild.

Das Feld `dc:Identifier` trägt eine **stabile Katalognummer** je Bild. Sie wird im Infofenster als linke Zahl des Zählers angezeigt (`Katalognummer / Bestand`) und bleibt über Neustarts hinweg konstant an dasselbe Bild gebunden — im Gegensatz zur früheren Anzeige, die die zufällige Position im gemischten Durchlauf zeigte und bei jedem Start wieder bei 1 begann. Die rechte Zahl (`Bestand`) ist die Länge der Wiedergabeliste, also die Zahl der Einträge im Metadaten-Cache; im Suchmodus entsprechend die Treffermenge. Das Bildverzeichnis wird dafür **nicht** gezählt.

## Woher die Bilder kommen

Die Beschaffung ist nicht Teil dieses Repos — sie ist standortspezifisch und
hängt an einer Datenbank. Der Ablauf, nach dem die hier gezeigte Sammlung
entstanden ist, in der Reihenfolge der Arbeitsschritte:

1. **Aufzählen.** Wikidata per SPARQL nach Gemälden fragen, die Maße (P2048 /
   P2049) mitgeliefert bekommen und nur nach **Format** sieben: 16:9 im
   Querformat. Kein inhaltlicher Filter — ein früherer Lauf hatte das Genre
   (P136) zur Pflicht gemacht und sah damit nur 7 % des Bestands.
2. **Abgleichen** gegen die vorhandene Sammlung, damit nichts doppelt kommt.
3. **Vorschaubilder holen** und zu Kontaktbögen à 50 Bildern montieren.
4. **Sichten.** Eine Bildbewertung vergibt je Bild einen Rang — sie ist
   ausdrücklich **Vorsortierung, kein Filter**.
5. **Kuratieren.** Die Entscheidung „rein" oder „raus" trifft ein Mensch, Bogen
   für Bogen. Die Ablehnungen bleiben in der Datenbank stehen, damit ein
   späterer Lauf sie nicht erneut vorlegt.
6. **Metadaten holen.** Künstler, Entstehungsjahr, Material, Maße, Sammlung und
   Standort aus Wikidata (P170, P571, P186, P2048/P2049, P195, P276).
7. **Bilder in Anzeigequalität laden.**
8. **Bilderrahmen im Bild erkennen.** Viele Museumsfotografien zeigen den
   Rahmen mit. Erkannt wird er über den **Helligkeitssprung** an allen vier
   Kanten (mindestens das Achtfache des Kantenrauschens). Der Rahmen kommt
   immer weg; wird das Bild dadurch kleiner als 1920×1080, wird hochgerechnet.
9. **Zuschneiden** auf genau 1920×1080: auf Deckung skalieren
   (`max(1920/b, 1080/h)`), dann aus der Mitte beschneiden. Dazu ein
   Vorschaubild 120×68 für den Filmstreifen.
10. **Metadaten brennen.** `exiftool` schreibt IPTC/XMP in die JPEGs —
    unbedingt mit `-overwrite_original`, sonst legt es neben jeder Datei eine
    `.jpg_original` ab.
11. **Ausliefern** mit `deploy.sh --images`.

### Umgang mit Wikimedia Commons

Zwei Dinge, die Arbeit kosten, wenn man sie nicht weiß:

- Commons liefert Vorschaubilder nur in **festen Breiten** (20, 40, 60, 120,
  250, 330, 500, 960, 1280, 1920, 3840 px). Jede andere Breite beantwortet der
  Server mit HTTP 400; über `Special:FilePath` wird auf die nächstgrößere
  aufgerundet.
- Ein Bild in 3840 px dauert 4–5 Sekunden, davon bis zu 4,5 Sekunden
  **Rechenzeit des Bildskalierers auf Commons-Seite** — jede Anfrage ist ein
  Cache-Miss. Das ist keine Frage der eigenen Leitung und lässt sich von außen
  nicht beschleunigen. Mehr Parallelität wäre nur ein Verstoß gegen die
  Bot-Etikette (serielle Zugriffe, 1–2 Verbindungen, etwa ein Cache-Miss pro
  Sekunde, User-Agent mit Kontaktadresse).

Beim Prüfen heruntergeladener Bilder genügt `Image.verify()` von Pillow
**nicht** — es lässt abgeschnittene Dateien durch. Nur `Image.load()` liest die
Bilddaten wirklich und fällt dabei auf die Nase.

## Art-Quiz

Ein Web-Spiel zur Sammlung: Es zeigt ein Bild, man rät das Entstehungsjahr,
den Künstler oder beides. Gedacht fürs Handy, läuft aber in jedem Browser.
Dreisprachig (Deutsch, Englisch, Italienisch), hell und dunkel wie die
Steuer-App. Anders als die Rahmen braucht das Quiz eine Datenbank und läuft
deshalb auf dem Archiv-Rechner, nicht auf einem Rahmen; `deploy.sh` liefert
`quiz/` nicht aus.

### Spielregeln

- **Spielarten:** *Jahr*, *Künstler* oder *Jahr und Künstler*. Den Künstler
  rät man wahlweise aus vier Namen oder frei eingetippt.
- **Der Topf:** Jedes Bild trägt je Spieler zwei Merker, „Jahr sitzt" und
  „Künstler sitzt". Eine Spielart legt nur Bilder vor, bei denen ihr Merker
  fehlt; erkannte Bilder fliegen aus dem Topf und kommen nicht wieder. Bei
  *Jahr und Künstler* zählt ein Bild nur, wenn beides stimmt. Ziel ist der
  leere Topf. In den Einstellungen lässt er sich je Spielart wieder auffüllen.
- **Richtig** heißt beim Jahr: höchstens so viele Jahre daneben, wie der
  Schieberegler in den Einstellungen sagt (±10 bis ±100, neue Spieler ±25).
  Die Rateseite zeigt die Toleranz und was ein Treffer bringt. Beim Künstler mit Auswahl zählt nur der angebotene richtige
  Name; frei eingetippt genügt der Nachname — Vornamen und Zusätze wie
  „der Jüngere" allein zählen nicht.
- **Tipps** (Jahrhundert, Künstler, Titel) kosten nichts. Wer mit Tipp richtig
  liegt, wird gefragt, ob das Bild trotzdem als erkannt gelten soll.
- **Punkte:** Ein erkanntes Jahr bringt 100 ÷ Toleranz Punkte (±10 = 10,
  ±25 = 4, ±100 = 1) — wer großzügig einstellt, erkennt mehr, bekommt aber
  weniger je Bild. Ein erkannter Künstler bringt 4 Punkte, mit Tipp gibt es
  die Hälfte. Die Punkte werden je Runde festgeschrieben; eine spätere
  Änderung der Toleranz wirkt nicht rückwirkend.
- **Bestenliste:** eigener Reiter mit allen Spielern, umschaltbar zwischen
  laufender Woche (ab Montag) und gesamt; die ersten drei mit Medaille, dazu
  der eigene Platz mit Abstand zum Vordermann.
- **Sprüche:** Ein Wolf kommentiert jede Auflösung, je nach Abstand, und auf
  der Bestenliste die eigene Lage. Je
  Situation liegt ein gemischter Stapel; ein Spruch kommt erst wieder, wenn
  alle anderen dran waren.
- **Im Quiz** sind nur Bilder mit vierstelligem Entstehungsjahr. Für
  Künstler-Fragen zählen nur benannte Künstler — nicht „unbekannt",
  „… school", „follower of …" oder eine bloße Wikidata-Kennung.
- Einstellungen und Spielstand liegen am Spieler in der Datenbank und kommen
  beim Gerätewechsel mit. Registrieren und „Passwort vergessen" (neues
  Passwort direkt setzen) stehen auf der Anmeldeseite.

### Voraussetzungen

- PHP 8 mit PDO/pgsql; ohne `mbstring` lauffähig (Stringarbeit über `iconv`
  und PCRE).
- Die PostgreSQL-Datenbank der Sammlung mit der Tabelle `bilder` (gelesen:
  `id`, `dateiname`, `jahr`, `kuenstler`, `titel`, `titel_de`, `sammlung`,
  `verworfen`, `to_be_deleted`).
- Der DB-Zugang steht in `admin/db_connect.php` (Konstanten `GAL_DB_DSN`,
  `GAL_DB_USER`, `GAL_DB_PASS`) und ist per `.gitignore` ausgeschlossen.
- Ein eigener Webserver-vHost mit `quiz/` als Wurzel und HTTPS (die Cookies
  sind `Secure`). Die Bilder liefert der Webserver per Alias `/galerie/` →
  Bildverzeichnis direkt aus. Für HTML, JS, CSS und JSON empfiehlt sich
  `Cache-Control: no-cache`, damit Handys Änderungen sofort holen.

### Tabellen

| Tabelle | Inhalt |
|---|---|
| `quiz_spieler` | Name (eindeutig ohne Groß-/Kleinschreibung), Passwort-Hash, Einstellungen: Sprache, „Richtig"-Grenze, Epoche, Zeitdruck, Theme, zuletzt gewählte Spielart, mit/ohne Auswahl |
| `quiz_token` | Merk-Token je Gerät (SHA-256), damit man angemeldet bleibt; Abmelden löscht nur das eigene |
| `quiz_erkannt` | der Topf: je Spieler, Bild und Art (`jahr`/`kuenstler`) ein Eintrag, sobald erkannt |
| `quiz_versuch` | jede abgegebene Runde (Überspringen zählt nicht) mit ihren Punkten, für Statistik, Abzeichen und Bestenliste |

Alle Quiz-Tabellen hängen per Fremdschlüssel mit `ON DELETE CASCADE` an
`quiz_spieler` bzw. `bilder`; ein gelöschtes Bild nimmt seine Quiz-Einträge mit.

### Texte und Sprachen

Alle Texte der Oberfläche und alle Sprüche stehen in `quiz/lang/<sprache>.json`,
der Code enthält keine. Eine weitere Sprache braucht eine weitere Datei, eine
Fahne in `index.html` und den Sprachcode in den Listen `SPRACHEN` (`api.php`)
und beim Start von `quiz.js`. Sprüche dürfen `{k}` (Künstler) und `{a}` (Jahre
daneben) enthalten; Sprüche mit `{k}` werden bei Bildern ohne benannten
Künstler übersprungen. Die Sprüche der Bestenliste (`leadFirst`, `leadClose`,
`leadBehind`, `leadNone`) dürfen `{p}` (Punkte bis zum Vordermann) und `{n}`
(dessen Platz) enthalten.

## Lizenz

Keine Lizenz hinterlegt. Code als Referenz/Inspiration für eigene Bilderrahmen-Projekte gedacht.

// (c) Dr. Ralf Korell
// Galerist — Kiosk-Display: WebSocket-Client, Bildwechsel, Overlay
// Modified: 2026-04-13, 19:55 - Erstellt
// Modified: 2026-08-02 - Dimm-Overlay: set_brightness setzt #dimmer-Opacity live
// Modified: 2026-08-02 - Slider perzeptuell (CIE-L*/Weber-Fechner): Leuchtdichte = (v/100)^3
// Modified: 2026-08-02 - Exponent gamma-korrigiert auf 1.4 (Overlay mischt in sRGB, ^2.2 steckt schon drin)
// Modified: 2026-08-02 - battery_warning: Warnbanner bei schwachem FB-Akku
// Modified: 2026-08-02 - blackout: Voll-Schwarz-Overlay fuer den TV-Keep-shallow-Puls
// Modified: 2026-08-02 - Akku-Warnung als roter Header in der Infobox (gepinnt bis Quittung/Zuklappen)
// Modified: 2026-08-20 - Zaehler zeigt stabile Katalognummer (meta.katalog_nr) statt Shuffle-Position
// Modified: 2026-08-20 - Originaltitel (meta.titel_original) klein unter dem deutschen Titel
// Modified: 2026-10-11 - Kommentar berichtigt: total ist die Laenge der Wiedergabeliste, nicht die Anzahl JPEGs im Verzeichnis
// Modified: 2026-10-14 - Akku-Warnung raus; Akkustand kommt mit show_overlay und wird als farbige Blase in der Infobox gezeigt (gruen/orange/rot)

class GaleristDisplay {
    constructor() {
        this.imageEl = document.getElementById('current-image');
        this.overlayEl = document.getElementById('overlay');
        this.dimmerEl = document.getElementById('dimmer');
        this.akkuEl = document.getElementById('overlay-akku');
        this._lastBrightness = 100;
        this.ws = null;
        this.reconnectDelay = 2000;
        this.connect();
        this._initKeyboard();
    }

    connect() {
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        this.ws = new WebSocket(`${protocol}//${location.host}/ws`);

        this.ws.onopen = () => {
            console.log('WebSocket verbunden');
        };

        this.ws.onmessage = (event) => {
            const msg = JSON.parse(event.data);
            this._handleMessage(msg);
        };

        this.ws.onclose = () => {
            console.log('WebSocket getrennt, Reconnect in', this.reconnectDelay, 'ms');
            setTimeout(() => this.connect(), this.reconnectDelay);
        };

        this.ws.onerror = () => {
            // onclose wird danach automatisch aufgerufen
        };
    }

    sendAction(action) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ action: action }));
        }
    }

    _handleMessage(msg) {
        switch (msg.type) {
            case 'show_image':
                this._showImage(msg.src, msg.metadata, msg.index, msg.total);
                break;
            case 'show_overlay':
                this._setAkku(msg.akku);
                this.overlayEl.classList.remove('hidden');
                break;
            case 'hide_overlay':
                this.overlayEl.classList.add('hidden');
                break;
            case 'preload':
                // Bild im Browser-Cache vorhalten
                new Image().src = msg.src;
                break;
            case 'set_brightness':
                this._setBrightness(msg.value);
                break;
            case 'blackout':
                this._setBlackout(msg.on);
                break;
        }
    }

    _setBlackout(on) {
        if (on) {
            this.dimmerEl.style.opacity = '1';           // voll schwarz
        } else {
            this._setBrightness(this._lastBrightness);   // zurueck auf zuletzt gesetzte Helligkeit
        }
    }

    _setAkku(prozent) {
        // Akkustand der Fernbedienung als Blase. Kein Wert (FB nicht verbunden oder
        // keine MAC konfiguriert) → keine Blase, statt eine Null zu erfinden.
        if (prozent === null || prozent === undefined) {
            this.akkuEl.className = 'hidden';
            this.akkuEl.textContent = '';
            return;
        }
        const p = Math.max(0, Math.min(100, parseInt(prozent, 10)));
        const klasse = p >= 60 ? 'akku-gruen' : (p >= 20 ? 'akku-orange' : 'akku-rot');
        // Zahl ohne Prozentzeichen: zweistellig, 100 kommt bei dieser FB nicht vor,
        // und im kleinen Kreis zählt jedes Zeichen.
        this.akkuEl.textContent = String(p);
        this.akkuEl.className = klasse;
    }

    _setBrightness(value) {
        // Slider = empfundene Helligkeit. Wahrnehmung ~ Kubikwurzel der Leuchtdichte
        // (CIE-L*/Weber-Fechner); das Overlay mischt aber in sRGB, wodurch die Opacity
        // bereits mit ~2.2 wirkt. Netto ergibt Exponent 3/2.2 ≈ 1.4 eine perzeptuell
        // lineare Skala — jeder Prozent fühlt sich gleich stark an.
        const v = Math.max(20, Math.min(100, parseInt(value, 10) || 100));
        this._lastBrightness = v;
        this.dimmerEl.style.opacity = (1 - Math.pow(v / 100, 1.4)).toFixed(3);
    }

    _showImage(src, metadata, index, total) {
        // Bild vorladen, dann sofort anzeigen (kein Übergang)
        const preload = new Image();
        preload.onload = () => {
            this.imageEl.src = src;
        };
        preload.onerror = () => {
            console.warn('Bild nicht ladbar:', src);
            this.sendAction('next');
        };
        preload.src = src;

        // Overlay-Inhalt aktualisieren (auch wenn versteckt)
        this._updateOverlay(metadata, index, total);
    }

    _updateOverlay(meta, index, total) {
        // Hilfsfunktion: Wikidata-URIs und Q-IDs filtern
        const clean = (s) => {
            if (!s) return '';
            if (s.startsWith('http')) return '';
            if (/^Q\d+$/.test(s)) return '';
            return s;
        };

        document.getElementById('overlay-artist').textContent =
            clean(meta.kuenstler);

        // Titel mit Jahr
        const titel = clean(meta.titel);
        const jahr = clean(meta.jahr);
        const titelParts = [];
        if (titel) titelParts.push(titel);
        if (jahr) titelParts.push(jahr);
        document.getElementById('overlay-title').textContent =
            titelParts.join(', ');

        // Originaltitel klein darunter (nur wenn vorhanden und vom deutschen Titel abweichend)
        const orig = clean(meta.titel_original);
        const origEl = document.getElementById('overlay-title-orig');
        if (orig && orig.toLowerCase() !== titel.toLowerCase()) {
            origEl.textContent = '(' + orig + ')';
            origEl.style.display = '';
        } else {
            origEl.textContent = '';
            origEl.style.display = 'none';
        }

        // Mehrzeilige Details
        const lines = [];
        const material = clean(meta.material);
        const masse = meta.masse || '';
        const sammlung = clean(meta.sammlung);
        const standort = clean(meta.standort);
        const genre = clean(meta.genre);
        if (material) lines.push(material);
        if (masse) lines.push(masse);
        if (sammlung) lines.push(sammlung);
        if (standort && standort !== sammlung) lines.push(standort);
        // Genre bewusst weggelassen (immer "Landschaftsmalerei")
        document.getElementById('overlay-details').innerHTML =
            lines.join('<br>');

        // Linke Zahl: stabile, ins XMP gebrannte Katalognummer (nicht die Shuffle-Position).
        // Rechte Zahl: aktueller Bestand — total ist die Laenge der Wiedergabeliste, die
        // aus den Schluesseln des Metadaten-Caches entsteht. Das Bildverzeichnis wird
        // dafuer NICHT gezaehlt (im Suchmodus ist es entsprechend die Treffermenge).
        const katalogNr = meta.katalog_nr || '';
        document.getElementById('overlay-counter').textContent =
            (katalogNr && total) ? katalogNr + ' / ' + total : '';
    }

    // Tastatur-Steuerung (Entwicklung + ggf. USB-Keyboard)
    _initKeyboard() {
        document.addEventListener('keydown', (e) => {
            const keyMap = {
                'ArrowLeft':  'prev',
                'ArrowRight': 'next',
                'ArrowUp':    'info_on',
                'ArrowDown':  'info_off',
                ' ':          'playpause',
            };
            const action = keyMap[e.key];
            if (action) {
                e.preventDefault();
                this.sendAction(action);
            }
        });
    }
}

// Start
document.addEventListener('DOMContentLoaded', () => {
    new GaleristDisplay();
});

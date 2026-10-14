#!/usr/bin/env bash
# (c) Dr. Ralf Korell
# Galerist — Deploy-Script: Code (und optional Bilder) auf die Rahmen-Pis
# Modified: 2026-08-24 - Erstellt (Code+optional Bilder auf galerist/theframe, Cache-Rebuild, Restart)
# Modified: 2026-10-09 - Cache wird zentral gebaut und mitgeliefert statt auf jedem Rahmen neu;
#                        Bilder werden gespiegelt (--delete); --trocken ergaenzt;
#                        kein Restart mehr nach fehlgeschlagenem Bild-Deploy
#
# Laeuft auf dem WebServer (Code-Master). Nutzt die passwortlosen SSH-Aliase
# der Rahmen. Faellt NIE config.json an (device-local, pro Rahmen verschieden).
#
# Zum Cache: Er haengt ausschliesslich an den XMP-Daten der JPEGs und ist
# deshalb auf beiden Rahmen bitgleich (nachgemessen, SHA-256 identisch). Ihn
# auf jedem Rahmen einzeln zu bauen kostete dort je rund 33 Sekunden bei 4.200
# Bildern - auf den schwaechsten Rechnern der Flotte. Er wird deshalb hier
# einmal gebaut (0,4 s) und als Datei mitgeliefert; der Rahmen laedt ihn in
# 0,4 s. Die Zufallsreihenfolge der Anzeige entsteht erst im Arbeitsspeicher
# des Rahmens, beide zeigen also weiterhin Verschiedenes.
#
# Zur Spiegelung: images/ auf dem Rahmen ist ein Abbild von galerie/. Ohne
# --delete blieben dort geloeschte Bilder und Altlasten liegen; --delete
# allein schuetzt aber die per --exclude ausgenommenen Dateien auf der
# Gegenseite, deshalb zusaetzlich --delete-excluded.
#
# Aufruf:
#   ./deploy.sh                  Code auf beide Rahmen, Restart
#   ./deploy.sh --images         Code + Bilder + Cache auf beide, Restart
#   ./deploy.sh theframe         nur Code, nur TheFrame
#   ./deploy.sh --images galerist
#   ./deploy.sh --images --trocken   zeigt nur, was geschehen wuerde
set -uo pipefail

cd "$(dirname "$(readlink -f "$0")")"

APP=app
DEST=/home/pi/galerist
CACHE=galerie_cache.json         # hier erzeugt, auf dem Rahmen metadata_cache.json
ALL_FRAMES=(galerist theframe)   # SSH-Aliase; weitere Rahmen hier ergaenzen

usage() {
    echo "Usage: $0 [--images|-i] [--trocken|-n] [${ALL_FRAMES[*]}]"
    echo "  ohne Ziel: beide Rahmen."
    echo "  --images:  zusaetzlich Bilder (gespiegelt) und Metadaten-Cache."
    echo "  --trocken: nichts veraendern, nur zeigen was geschaehe."
    exit 1
}

WITH_IMAGES=0
TROCKEN=0
FRAMES=()
for arg in "$@"; do
    case "$arg" in
        --images|-i)  WITH_IMAGES=1 ;;
        --trocken|-n) TROCKEN=1 ;;
        -h|--help)    usage ;;
        *)
            found=0
            for f in "${ALL_FRAMES[@]}"; do [ "$arg" = "$f" ] && found=1; done
            [ "$found" = 1 ] && FRAMES+=("$arg") || { echo "Unbekanntes Argument: $arg"; usage; }
            ;;
    esac
done
[ ${#FRAMES[@]} -eq 0 ] && FRAMES=("${ALL_FRAMES[@]}")

# Im Trockenlauf zeigt rsync nur an; ssh wird gar nicht erst aufgerufen.
RS=(rsync -a)
[ "$TROCKEN" = 1 ] && RS=(rsync -ani)

fail=0

# ── Metadaten-Cache einmal zentral bauen ──────────────────────────────────
if [ "$WITH_IMAGES" = 1 ]; then
    echo "=== Metadaten-Cache ==="
    if [ "$TROCKEN" = 1 ]; then
        echo "  (Trockenlauf: wuerde $APP/baue_cache.py aufrufen)"
        [ -f "$CACHE" ] || echo "  HINWEIS: $CACHE existiert noch nicht"
    elif python3 "$APP/baue_cache.py" --ziel "$CACHE" --leise; then
        echo "  gebaut: $CACHE"
    else
        echo "  FEHLER beim Cache-Bau — ohne Cache kein Bild-Deploy. Abbruch."
        exit 1
    fi
fi

for F in "${FRAMES[@]}"; do
    echo "=== $F ==="
    # Code (config.json wird NICHT angefasst — es liegt nicht unter *.py/static)
    # baue_cache.py bleibt hier: Es ist ein Werkzeug des WebServers und hat
    # auf dem Rahmen nichts zu suchen.
    if "${RS[@]}" --exclude='__pycache__' --exclude='baue_cache.py' \
                  "$APP"/*.py "$F:$DEST/" \
       && "${RS[@]}" --exclude='__pycache__' "$APP"/static "$F:$DEST/"; then
        echo "  Code deployt"
    else
        echo "  FEHLER beim Code-Deploy auf $F — uebersprungen"; fail=1; continue
    fi

    if [ "$WITH_IMAGES" = 1 ]; then
        if "${RS[@]}" --delete --delete-excluded \
                --exclude='*.jpg_original' --exclude='*.md' \
                galerie/ "$F:$DEST/images/" \
           && "${RS[@]}" "$CACHE" "$F:$DEST/metadata_cache.json"; then
            echo "  Bilder gespiegelt + Cache mitgeliefert"
        else
            echo "  FEHLER beim Bild-Deploy auf $F — kein Restart"; fail=1; continue
        fi
    fi

    if [ "$TROCKEN" = 1 ]; then
        echo "  (Trockenlauf: wuerde galerist.service neu starten)"
    elif ssh "$F" 'sudo systemctl restart galerist.service'; then
        echo "  Service neu gestartet"
    else
        echo "  FEHLER beim Restart auf $F"; fail=1
    fi
done

if [ "$TROCKEN" = 1 ]; then
    echo "Trockenlauf beendet — nichts veraendert."
elif [ "$fail" = 0 ]; then
    echo "Fertig — alle Ziele ok."
else
    echo "Mit Fehlern beendet."
fi
exit "$fail"

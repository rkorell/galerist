#!/usr/bin/env python3
# Modified: 2026-10-09 - Neu: Metadaten-Cache zentral auf dem WebServer bauen
"""Den Metadaten-Cache der Galerie auf dem WebServer erzeugen.

Warum zentral: Der Cache haengt ausschliesslich an den XMP-Daten der JPEGs.
Beide Rahmen haben ihn bisher getrennt gebaut - und das Ergebnis war bitgleich
(SHA-256 beidseitig 1962e618e21393f2...). Jeder Rahmen hat dafuer rund 33
Sekunden gerechnet, auf den beiden schwaechsten Rechnern der Flotte. Einmal
hier bauen und mitliefern kostet auf dem Pi 5 Sekundenbruchteile, und der
Rahmen laedt die fertige Datei in 0,4 s.

Die Zufallsreihenfolge der Anzeige entsteht erst im Arbeitsspeicher des
Rahmens (galerist.py: random.shuffle beim Start) - sie haengt NICHT an dieser
Datei. Ein gemeinsamer Cache fuehrt also nicht dazu, dass beide Rahmen
dasselbe Bild zeigen.

Benutzt wird dieselbe Klasse wie auf dem Rahmen (metadata_cache.py), damit das
Ergebnis per Konstruktion identisch ist. Sie braucht genau zwei Angaben aus
der Konfiguration - Bildverzeichnis und Zieldatei -, die hier als kleine
Ersatzkonfiguration gestellt werden. Die echte app/config.json wird bewusst
NICHT gelesen: Sie beschreibt einen Rahmen, nicht den WebServer, und enthaelt
Zugangsdaten.

Aufruf:
  baue_cache.py                      galerie/ -> galerie_cache.json
  baue_cache.py --bilder DIR --ziel DATEI
  baue_cache.py --pruefe PRUEFSUMME  Ergebnis gegen eine erwartete SHA-256 halten
"""

import argparse
import hashlib
import logging
import os
import sys

from metadata_cache import MetadataCache

BASE = os.path.dirname(os.path.abspath(__file__))
STANDARD_BILDER = os.path.normpath(os.path.join(BASE, "..", "galerie"))
STANDARD_ZIEL = os.path.normpath(os.path.join(BASE, "..", "galerie_cache.json"))


class Ersatzkonfiguration:
    """Die beiden einzigen Felder, die MetadataCache tatsaechlich liest."""

    def __init__(self, bilder, ziel):
        self.image_directory = bilder
        self.metadata_cache_file = ziel


def main():
    p = argparse.ArgumentParser(
        description="Metadaten-Cache der Galerie auf dem WebServer erzeugen.")
    p.add_argument("--bilder", default=STANDARD_BILDER,
                   help="Verzeichnis mit den JPEGs (Vorgabe: %(default)s)")
    p.add_argument("--ziel", default=STANDARD_ZIEL,
                   help="Zieldatei (Vorgabe: %(default)s)")
    p.add_argument("--pruefe", metavar="SHA256",
                   help="Erwartete Pruefsumme; weicht sie ab, Rueckgabewert 2")
    p.add_argument("--leise", action="store_true", help="keine Fortschrittsmeldungen")
    a = p.parse_args()

    logging.basicConfig(level=logging.WARNING if a.leise else logging.INFO,
                        format="%(message)s")

    if not os.path.isdir(a.bilder):
        print("Bildverzeichnis fehlt: %s" % a.bilder, file=sys.stderr)
        return 1

    anzahl = MetadataCache(Ersatzkonfiguration(a.bilder, a.ziel)).refresh_from_files()
    if anzahl == 0:
        print("Keine Bilder gefunden in %s" % a.bilder, file=sys.stderr)
        return 1

    with open(a.ziel, "rb") as f:
        summe = hashlib.sha256(f.read()).hexdigest()
    print("%d Bilder, %d Bytes, SHA-256 %s"
          % (anzahl, os.path.getsize(a.ziel), summe))

    if a.pruefe and not summe.startswith(a.pruefe.lower().rstrip(".… ")):
        print("PRUEFSUMME WEICHT AB - erwartet war %s" % a.pruefe, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())

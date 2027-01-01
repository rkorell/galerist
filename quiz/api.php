<?php
// (c) Dr. Ralf Korell, 2026
// Galerist-Quiz — API: Konto, Raten, Auswertung, Topf, Einstellungen
// Modified: 2026-12-24 12:00 - Erstellt
// Modified: 2026-12-24 14:05 - Statistik ohne Serien
// Modified: 2026-12-24 14:40 - Modus "beides": erkannt nur, wenn Jahr und Kuenstler stimmen
// Modified: 2026-12-24 15:00 - Theme, zuletzt gewaehlte Spielart und "mit Auswahl" am Spieler (DB) statt im Geraet
// Modified: 2026-12-24 15:40 - QS: Token je Geraet (quiz_token); Auswahl exakt; falsche Namen ohne Varianten und
//                              gleiche Nachnamen; Freitext nur ueber Nachnamen; unbekannte Kuenstler ausgeschlossen;
//                              Serverfehler als JSON
// Modified: 2026-12-24 16:30 - QS 2: Kuenstler in der Aufloesung nur, wenn benannt; Titel de+original; Theme beim
//                              Registrieren; abgelaufene Tokens werden beim Anmelden geloescht
// Modified: 2026-12-24 16:50 - "Passwort vergessen": Aktion passwort_neu setzt das Passwort direkt neu
// Modified: 2027-01-01 13:29 - Toleranz frei 10..100 in 5er-Schritten (Schieberegler); warm/lauwarm relativ zur Toleranz
// Modified: 2027-01-01 13:38 - Punkte je gewerteter Runde (Jahr 100/Toleranz, Kuenstler 4, mit Tipp halb), Bestenliste Top 5
// Modified: 2027-01-01 13:50 - Statistik: eigener Platz mit Abstand zum Vordermann bzw. Vorsprung
// Modified: 2027-01-01 14:15 - Statistik: Bestenliste mit allen Spielern, zusaetzlich fuer die laufende Woche (ab Montag)
//
// Aufruf: POST api.php mit JSON {"aktion": "...", ...}; Antwort JSON.
// Die Loesung (Jahr, Kuenstler, Titel) verlaesst den Server erst mit "antwort";
// das aktuelle Bild steht bis dahin nur in der Session.
// Hinweis: PHP auf diesem Host hat kein mbstring - Stringarbeit mit iconv_* und PCRE /u.

require_once __DIR__ . '/../admin/db_connect.php';   // GAL_DB_DSN, GAL_DB_USER, GAL_DB_PASS

const TOKEN_COOKIE = 'aq_token';
const TOKEN_TAGE   = 365;
const TOL_MIN      = 10;
const TOL_MAX      = 100;
const TOL_SCHRITT  = 5;
const PUNKTE_KUENSTLER = 4;   // Jahr: 100 / Toleranz, damit eine grosse Toleranz nicht mehr Punkte bringt
const EPOCHEN      = ['alle', 'vor1800', 'ab1800'];
const SPRACHEN     = ['de', 'en', 'it'];
const MODI         = ['jahr', 'kuenstler', 'beides'];

// Unerwartete Fehler (z. B. DB nicht erreichbar) als JSON, damit die Oberflaeche sie anzeigen kann
set_exception_handler(function (Throwable $e) {
    error_log('Galerist-Quiz: ' . $e->getMessage());
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['fehler' => 'server']);
});

session_name('ARTQUIZ');
session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
session_start();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function antwort(array $daten, int $status = 200): void {
    http_response_code($status);
    echo json_encode($daten, JSON_UNESCAPED_UNICODE);
    exit;
}
function fehler(string $code, int $status = 400): void { antwort(['fehler' => $code], $status); }

function db(): PDO {
    static $pdo = null;
    if (!$pdo) {
        $pdo = new PDO(GAL_DB_DSN, GAL_DB_USER, GAL_DB_PASS, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                        PDO::ATTR_EMULATE_PREPARES => true]);   // erlaubt denselben Platzhalter (:sid) mehrfach
    }
    return $pdo;
}
function q(string $sql, array $p = []): PDOStatement { $s = db()->prepare($sql); $s->execute($p); return $s; }

// ── Anmeldung ────────────────────────────────────────────────────────────
// Session fuer den laufenden Besuch, dazu ein Merk-Token (Cookie, ein Jahr),
// damit man am Handy angemeldet bleibt.
// Ein Token je Geraet (Tabelle quiz_token): eine Anmeldung am PC meldet das Handy nicht ab.
function token_setzen(int $id): void {
    q("DELETE FROM quiz_token WHERE angelegt < now() - interval '" . TOKEN_TAGE . " days'");   // abgelaufene Cookies
    $t = bin2hex(random_bytes(32));
    q('INSERT INTO quiz_token (token_hash, spieler_id) VALUES (:h, :id)', ['h' => hash('sha256', $t), 'id' => $id]);
    setcookie(TOKEN_COOKIE, $t, ['expires' => time() + TOKEN_TAGE * 86400, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
}
function spieler(): ?array {
    if (empty($_SESSION['sid']) && !empty($_COOKIE[TOKEN_COOKIE])) {
        $r = q('SELECT spieler_id FROM quiz_token WHERE token_hash = :h', ['h' => hash('sha256', $_COOKIE[TOKEN_COOKIE])])->fetch();
        if ($r) { session_regenerate_id(true); $_SESSION['sid'] = $r['spieler_id']; }
    }
    if (empty($_SESSION['sid'])) return null;
    $s = q('SELECT id, name, sprache, toleranz, epoche, timer, theme, modus, auswahl FROM quiz_spieler WHERE id = :id', ['id' => $_SESSION['sid']])->fetch();
    if (!$s) return null;
    $s['auswahl'] = (bool)$s['auswahl'];
    return $s;
}
function muss_angemeldet(): array { $s = spieler(); if (!$s) fehler('nicht_angemeldet', 401); return $s; }

// ── Bildbestand ──────────────────────────────────────────────────────────
// Im Quiz ist jedes Bild mit vierstelligem Jahr, Datei und ohne Verwerfungs-/Loeschmarker.
const BESTAND = "b.jahr ~ '^[0-9]{4}$' AND b.dateiname IS NOT NULL AND NOT b.verworfen AND NOT b.to_be_deleted";
// Fuer Kuenstler-Fragen nur Bilder mit benanntem Kuenstler (nicht "Unbekannt", "british school", "follower" ...,
// und keine blosse Wikidata-Nummer wie "Q22086705", wo der Name nie aufgeloest wurde).
// Dasselbe Muster gilt in SQL (KUENSTLER_OK) und in PHP (kuenstler_benannt).
const UNBENANNT = 'anonym|unknown|unbekannt|school|schule|possibly|attributed|zugeschrieben|circle of|workshop|werkstatt|follower|nachfolger|century|jahrhundert| and | und ';
const KUENSTLER_OK = "b.kuenstler IS NOT NULL AND b.kuenstler !~ '^Q[0-9]+$' AND b.kuenstler !~* '(" . UNBENANNT . ")'";
function kuenstler_benannt(?string $k): bool {
    return $k !== null && $k !== '' && !preg_match('/^Q[0-9]+$/', $k) && !preg_match('/(' . UNBENANNT . ')/i', $k);
}

function epoche_sql(string $e): string {
    return $e === 'vor1800' ? " AND b.jahr::int < 1800" : ($e === 'ab1800' ? " AND b.jahr::int >= 1800" : '');
}
// Bedingung "noch im Topf" je Spielart
function topf_sql(string $modus): string {
    $j = "NOT EXISTS (SELECT 1 FROM quiz_erkannt e WHERE e.spieler_id = :sid AND e.bild_id = b.id AND e.art = 'jahr')";
    $k = "NOT EXISTS (SELECT 1 FROM quiz_erkannt e WHERE e.spieler_id = :sid AND e.bild_id = b.id AND e.art = 'kuenstler')";
    if ($modus === 'jahr') return $j;
    if ($modus === 'kuenstler') return KUENSTLER_OK . " AND $k";
    return KUENSTLER_OK . " AND ($j OR $k)";
}
function topf_stand(array $s): array {
    $r = q("SELECT count(*) AS gesamt,
                   count(*) FILTER (WHERE " . topf_sql('jahr') . ") AS jahr,
                   count(*) FILTER (WHERE " . KUENSTLER_OK . ") AS gesamt_k,
                   count(*) FILTER (WHERE " . topf_sql('kuenstler') . ") AS kuenstler
            FROM bilder b WHERE " . BESTAND . epoche_sql($s['epoche']), ['sid' => $s['id']])->fetch();
    return array_map('intval', $r);
}

// ── Kuenstlervergleich fuer freie Eingabe ────────────────────────────────
function norm(string $s): string {
    $s = strtr($s, ['ä'=>'a','ö'=>'o','ü'=>'u','Ä'=>'a','Ö'=>'o','Ü'=>'u','ß'=>'ss','é'=>'e','è'=>'e','ê'=>'e','ë'=>'e','É'=>'e',
                    'á'=>'a','à'=>'a','â'=>'a','å'=>'a','ã'=>'a','í'=>'i','ì'=>'i','î'=>'i','ï'=>'i','ó'=>'o','ò'=>'o','ô'=>'o','ø'=>'o','õ'=>'o',
                    'ú'=>'u','ù'=>'u','û'=>'u','ç'=>'c','ñ'=>'n','ý'=>'y','č'=>'c','š'=>'s','ž'=>'z','ł'=>'l','ő'=>'o','ű'=>'u','ř'=>'r']);
    return trim(preg_replace('/[^a-z0-9]+/', ' ', strtolower($s)));
}
// Woerter, die keinen Kuenstler kennzeichnen (Partikel, Generationszusaetze)
const NAMENSZUSAETZE = ['der', 'die', 'das', 'den', 'de', 'van', 'von', 'vom', 'da', 'di', 'del', 'della', 'du', 'des', 'le', 'la', 'les',
                        'ten', 'ter', 'y', 'e', 'd', 'a', 'the', 'il', 'ii', 'iii', 'jungere', 'altere', 'younger', 'elder', 'sr', 'jr'];
// Alle Vornamen des Bestands (erstes Wort jedes Kuenstlernamens): "Claude" allein trifft nicht Monet.
function vornamen(): array {
    static $v = null;
    if ($v === null) {
        $v = [];
        foreach (q('SELECT DISTINCT kuenstler FROM bilder WHERE kuenstler IS NOT NULL')->fetchAll(PDO::FETCH_COLUMN) as $k) {
            $v[explode(' ', norm($k))[0]] = true;
        }
    }
    return $v;
}
// Kennzeichnende Namensteile: alles nach dem ersten Wort, ohne Zusaetze und ohne Vornamen.
// Einteilige Namen ("Rembrandt") zaehlen ganz; bleibt nichts uebrig, das letzte Wort.
function kennteile(string $name): array {
    $w = explode(' ', norm($name));
    if (count($w) === 1) return $w;
    $rest = array_values(array_filter(array_slice($w, 1), fn($x) => !in_array($x, NAMENSZUSAETZE, true)));
    $vn = vornamen();
    $teile = array_values(array_filter($rest, fn($x) => strlen($x) >= 3 && !isset($vn[$x])));
    return $teile ?: [$rest ? end($rest) : end($w)];
}
function nachname(string $name): string { $t = kennteile($name); return end($t); }
// Freitext: richtig, wenn der ganze Name passt oder ein kennzeichnender Namensteil (Nachname) getroffen ist.
function kuenstler_passt(string $tipp, string $name): bool {
    $t = norm($tipp);
    if ($t === '') return false;
    if ($t === norm($name)) return true;
    return (bool)array_intersect(explode(' ', $t), kennteile($name));
}

// Situation fuer Ueberschrift und Spruch
function situation_jahr(int $d, int $tol): string {
    $a = abs($d);
    if ($a === 0) return 'exact';
    if ($a <= 3) return 'close';
    if ($a <= $tol) return 'ok';
    if ($a <= $tol + 15) return 'warm';
    if ($a <= $tol + 50) return 'tepid';
    return $d < 0 ? 'coldEarly' : 'coldLate';
}

function titel(array $b, string $sprache): string {
    if ($sprache === 'de' && $b['titel_de']) return $b['titel_de'];
    return trim($b['titel'] ?: ($b['titel_de'] ?? ''));
}

// ── Aktionen ─────────────────────────────────────────────────────────────
$in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
$aktion = $in['aktion'] ?? '';

switch ($aktion) {

case 'registrieren':
case 'anmelden':
    $name = trim((string)($in['name'] ?? ''));
    $pass = (string)($in['passwort'] ?? '');
    if (!preg_match('/^[\p{L}\p{N} ._-]{2,30}$/u', $name)) fehler('name_ungueltig');
    if (iconv_strlen($pass, 'UTF-8') < 4) fehler('passwort_kurz');
    if ($aktion === 'registrieren') {
        try {
            // Sprache und Theme, die auf der Anmeldeseite gewaehlt waren, uebernehmen
            $id = (int)q('INSERT INTO quiz_spieler (name, pw_hash, sprache, theme) VALUES (:n, :h, :s, :t) RETURNING id',
                         ['n' => $name, 'h' => password_hash($pass, PASSWORD_DEFAULT),
                          's' => in_array($in['sprache'] ?? '', SPRACHEN, true) ? $in['sprache'] : 'de',
                          't' => in_array($in['theme'] ?? '', ['dark', 'light'], true) ? $in['theme'] : 'dark'])->fetchColumn();
        } catch (PDOException $e) {
            if ($e->getCode() === '23505') fehler('name_vergeben');
            throw $e;
        }
    } else {
        $r = q('SELECT id, pw_hash FROM quiz_spieler WHERE lower(name) = lower(:n)', ['n' => $name])->fetch();
        if (!$r || !password_verify($pass, $r['pw_hash'])) fehler('falsch', 401);
        $id = (int)$r['id'];
    }
    session_regenerate_id(true);
    $_SESSION = ['sid' => $id];
    token_setzen($id);
    $s = spieler();
    antwort(['spieler' => $s, 'topf' => topf_stand($s)]);

case 'passwort_neu':
    // "Passwort vergessen": neues Passwort direkt setzen, ohne Nachweis (Familienspiel, so gewollt).
    // Alle bisherigen Geraete des Spielers werden abgemeldet, dieses Geraet ist danach angemeldet.
    $name = trim((string)($in['name'] ?? ''));
    $pass = (string)($in['passwort'] ?? '');
    if (iconv_strlen($pass, 'UTF-8') < 4) fehler('passwort_kurz');
    $r = q('SELECT id FROM quiz_spieler WHERE lower(name) = lower(:n)', ['n' => $name])->fetch();
    if (!$r) fehler('name_unbekannt');
    $id = (int)$r['id'];
    q('UPDATE quiz_spieler SET pw_hash = :h WHERE id = :id', ['h' => password_hash($pass, PASSWORD_DEFAULT), 'id' => $id]);
    q('DELETE FROM quiz_token WHERE spieler_id = :id', ['id' => $id]);
    session_regenerate_id(true);
    $_SESSION = ['sid' => $id];
    token_setzen($id);
    $s = spieler();
    antwort(['spieler' => $s, 'topf' => topf_stand($s)]);

case 'abmelden':
    if (!empty($_COOKIE[TOKEN_COOKIE])) q('DELETE FROM quiz_token WHERE token_hash = :h', ['h' => hash('sha256', $_COOKIE[TOKEN_COOKIE])]);
    setcookie(TOKEN_COOKIE, '', ['expires' => 1, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
    $_SESSION = [];
    session_destroy();
    antwort(['ok' => true]);

case 'ich':
    $s = spieler();
    antwort($s ? ['spieler' => $s, 'topf' => topf_stand($s)] : ['spieler' => null]);

case 'einstellungen':
    $s = muss_angemeldet();
    $tol = (int)($in['toleranz'] ?? 0);
    $neu = [
        'sprache'  => in_array($in['sprache'] ?? '', SPRACHEN, true) ? $in['sprache'] : $s['sprache'],
        'toleranz' => $tol >= TOL_MIN && $tol <= TOL_MAX && $tol % TOL_SCHRITT === 0 ? $tol : $s['toleranz'],
        'epoche'   => in_array($in['epoche'] ?? '', EPOCHEN, true) ? $in['epoche'] : $s['epoche'],
        'timer'    => in_array((int)($in['timer'] ?? -1), [0, 30], true) ? (int)$in['timer'] : $s['timer'],
        'theme'    => in_array($in['theme'] ?? '', ['dark', 'light'], true) ? $in['theme'] : $s['theme'],
        'modus'    => in_array($in['modus'] ?? '', MODI, true) ? $in['modus'] : $s['modus'],
        'auswahl'  => (array_key_exists('auswahl', $in) ? (bool)$in['auswahl'] : $s['auswahl']) ? 'true' : 'false',
    ];
    q('UPDATE quiz_spieler SET sprache = :sprache, toleranz = :toleranz, epoche = :epoche, timer = :timer,
                               theme = :theme, modus = :modus, auswahl = :auswahl WHERE id = :id', $neu + ['id' => $s['id']]);
    $s = spieler();
    antwort(['spieler' => $s, 'topf' => topf_stand($s)]);

case 'naechstes':
    $s = muss_angemeldet();
    $modus = in_array($in['modus'] ?? '', MODI, true) ? $in['modus'] : $s['modus'];
    $auswahl = !empty($in['auswahl']);
    $b = q("SELECT b.id, b.dateiname, b.jahr::int AS jahr, b.kuenstler FROM bilder b
            WHERE " . BESTAND . epoche_sql($s['epoche']) . " AND " . topf_sql($modus) . "
            ORDER BY random() LIMIT 1", ['sid' => $s['id']])->fetch();
    if (!$b) antwort(['leer' => true, 'topf' => topf_stand($s)]);
    $_SESSION['bild'] = ['id' => (int)$b['id'], 'modus' => $modus, 'tipps' => [], 'auswahl' => null];
    unset($_SESSION['offen']);
    $out = ['bild' => ['id' => (int)$b['id'], 'datei' => 'galerie/' . rawurlencode($b['dateiname'])], 'topf' => topf_stand($s)];
    if ($modus !== 'jahr' && $auswahl) {
        // Drei falsche Namen aus derselben Zeit: aus den 12 naechsten Kuenstlern (mittleres Jahr)
        // zufaellig drei, damit die Epoche die Antwort nicht verraet. Ausgeschlossen sind
        // Schreibvarianten und gleiche Nachnamen (Familien wie Maris, Brueghel), auch untereinander.
        $kand = q("SELECT b.kuenstler FROM bilder b
                   WHERE " . BESTAND . " AND " . KUENSTLER_OK . " AND b.kuenstler <> :k
                   GROUP BY b.kuenstler ORDER BY abs(avg(b.jahr::int) - :j) LIMIT 40", ['k' => $b['kuenstler'], 'j' => $b['jahr']])->fetchAll(PDO::FETCH_COLUMN);
        $belegt = ['n:' . norm($b['kuenstler']) => true, 's:' . nachname($b['kuenstler']) => true];
        $passend = [];
        foreach ($kand as $c) {
            $kn = 'n:' . norm($c); $ks = 's:' . nachname($c);
            if (isset($belegt[$kn]) || isset($belegt[$ks])) continue;
            $belegt[$kn] = $belegt[$ks] = true;
            $passend[] = $c;
            if (count($passend) === 12) break;
        }
        shuffle($passend);
        $namen = array_merge(array_slice($passend, 0, 3), [$b['kuenstler']]);
        shuffle($namen);
        $_SESSION['bild']['auswahl'] = $namen;
        $out['auswahl'] = $namen;
    }
    antwort($out);

case 'tipp':
    $s = muss_angemeldet();
    $akt = $_SESSION['bild'] ?? fehler('kein_bild');
    $art = $in['art'] ?? '';
    $b = q('SELECT jahr::int AS jahr, kuenstler, titel, titel_de FROM bilder WHERE id = :id', ['id' => $akt['id']])->fetch();
    if ($art === 'jahrhundert') $wert = intdiv($b['jahr'] - 1, 100) + 1;
    elseif ($art === 'kuenstler' && $akt['modus'] === 'jahr') $wert = kuenstler_benannt($b['kuenstler']) ? $b['kuenstler'] : '?';
    elseif ($art === 'titel') $wert = titel($b, $s['sprache']);
    else fehler('tipp_ungueltig');
    $_SESSION['bild']['tipps'][$art] = true;
    antwort(['art' => $art, 'wert' => $wert]);

case 'antwort':
    $s = muss_angemeldet();
    $akt = $_SESSION['bild'] ?? fehler('kein_bild');
    unset($_SESSION['bild']);
    $b = q('SELECT id, jahr::int AS jahr, kuenstler, titel, titel_de, sammlung FROM bilder WHERE id = :id', ['id' => $akt['id']])->fetch();
    $modus = $akt['modus'];
    $mitJahr = $modus !== 'kuenstler'; $mitK = $modus !== 'jahr';
    $jahrTipp = $mitJahr ? (int)($in['jahr'] ?? 0) : null;
    $abstand = $mitJahr ? $jahrTipp - $b['jahr'] : null;
    $jahrOk = $mitJahr && abs($abstand) <= $s['toleranz'];
    $kTipp = $mitK ? trim((string)($in['kuenstler'] ?? '')) : null;
    // Mit Auswahl zaehlt nur genau der angebotene richtige Name, sonst der Freitextvergleich
    $kOk = $mitK && $b['kuenstler'] && (!empty($akt['auswahl']) ? $kTipp === $b['kuenstler'] : kuenstler_passt($kTipp, $b['kuenstler']));
    $mitTipp = !empty($akt['tipps']);
    $treffer = array_values(array_filter([$jahrOk ? 'jahr' : null, $kOk ? 'kuenstler' : null]));
    // "beides" zaehlt nur, wenn Jahr UND Kuenstler stimmen
    if ($modus === 'beides' && !($jahrOk && $kOk)) $treffer = [];
    // Mit Tipp entscheidet die Rueckfrage, ob gewertet wird; bis dahin bleibt der Versuch offen.
    $gewertet = $treffer && !$mitTipp;
    // Punkte: mit Tipp halb; sie zaehlen erst, wenn gewertet
    $punkte = $treffer ? round((($jahrOk ? 100 / $s['toleranz'] : 0) + ($kOk ? PUNKTE_KUENSTLER : 0)) * ($mitTipp ? 0.5 : 1), 2) : 0;
    $vid = (int)q('INSERT INTO quiz_versuch (spieler_id, bild_id, modus, jahr_tipp, jahr_abstand, kuenstler_tipp, kuenstler_ok, mit_tipp, gewertet, punkte)
                   VALUES (:s, :b, :m, :jt, :ja, :kt, :ko, :mt, :g, :p) RETURNING id',
                  ['s' => $s['id'], 'b' => $b['id'], 'm' => $modus, 'jt' => $jahrTipp, 'ja' => $abstand, 'kt' => $kTipp,
                   'ko' => $mitK ? ($kOk ? 'true' : 'false') : null, 'mt' => $mitTipp ? 'true' : 'false', 'g' => $gewertet ? 'true' : 'false',
                   'p' => $gewertet ? $punkte : 0])->fetchColumn();
    $erkennen = function (array $arten) use ($s, $b) {
        foreach ($arten as $a) q('INSERT INTO quiz_erkannt (spieler_id, bild_id, art) VALUES (:s, :b, :a) ON CONFLICT DO NOTHING', ['s' => $s['id'], 'b' => $b['id'], 'a' => $a]);
    };
    if ($gewertet) $erkennen($treffer);
    $rueckfrage = $treffer && $mitTipp;
    if ($rueckfrage) $_SESSION['offen'] = ['versuch' => $vid, 'bild' => $b['id'], 'arten' => $treffer, 'punkte' => $punkte];
    $situation = $mitJahr ? situation_jahr($abstand, $s['toleranz']) : ($kOk ? 'artistOk' : 'artistNo');
    // Kuenstler nur, wenn benannt (sonst zeigt die Oberflaeche nur das Jahr); Titel deutsch und original,
    // damit ein Sprachwechsel auf der Aufloesungsseite ohne neue Anfrage den passenden zeigt
    antwort([
        'jahr' => $b['jahr'], 'kuenstler' => kuenstler_benannt($b['kuenstler']) ? $b['kuenstler'] : null,
        'titel' => ['de' => titel($b, 'de'), 'en' => titel($b, 'en')], 'sammlung' => $b['sammlung'],
        'modus' => $modus, 'jahr_tipp' => $jahrTipp, 'abstand' => $abstand, 'jahr_ok' => $jahrOk,
        'kuenstler_tipp' => $kTipp, 'kuenstler_ok' => $kOk, 'situation' => $situation,
        'rueckfrage' => $rueckfrage, 'gewertet' => $gewertet, 'treffer' => $treffer, 'topf' => topf_stand($s),
        'punkte' => $gewertet ? $punkte : 0,
    ]);

case 'rueckfrage':
    $s = muss_angemeldet();
    $o = $_SESSION['offen'] ?? fehler('nichts_offen');
    unset($_SESSION['offen']);
    if (!empty($in['zaehlen'])) {
        foreach ($o['arten'] as $a) q('INSERT INTO quiz_erkannt (spieler_id, bild_id, art) VALUES (:s, :b, :a) ON CONFLICT DO NOTHING', ['s' => $s['id'], 'b' => $o['bild'], 'a' => $a]);
        q('UPDATE quiz_versuch SET gewertet = true, punkte = :p WHERE id = :v AND spieler_id = :s', ['p' => $o['punkte'], 'v' => $o['versuch'], 's' => $s['id']]);
    }
    antwort(['gewertet' => !empty($in['zaehlen']), 'punkte' => !empty($in['zaehlen']) ? $o['punkte'] : 0, 'topf' => topf_stand($s)]);

case 'auffuellen':
    $s = muss_angemeldet();
    $art = $in['art'] ?? '';
    if ($art === 'alle') q('DELETE FROM quiz_erkannt WHERE spieler_id = :s', ['s' => $s['id']]);
    elseif (in_array($art, ['jahr', 'kuenstler'], true)) q('DELETE FROM quiz_erkannt WHERE spieler_id = :s AND art = :a', ['s' => $s['id'], 'a' => $art]);
    else fehler('art_ungueltig');
    antwort(['topf' => topf_stand($s)]);

case 'statistik':
    $s = muss_angemeldet();
    $st = q("SELECT count(*) AS gespielt, round(avg(abs(jahr_abstand)))::int AS schnitt FROM quiz_versuch WHERE spieler_id = :s", ['s' => $s['id']])->fetch();
    $volltreffer = (int)q('SELECT count(*) FROM quiz_versuch WHERE spieler_id = :s AND jahr_abstand = 0', ['s' => $s['id']])->fetchColumn();
    $ohneTipp = (int)q('SELECT count(*) FROM quiz_versuch WHERE spieler_id = :s AND gewertet AND NOT mit_tipp', ['s' => $s['id']])->fetchColumn();
    $punkte = (int)round((float)q('SELECT coalesce(sum(punkte), 0) FROM quiz_versuch WHERE spieler_id = :s', ['s' => $s['id']])->fetchColumn());
    // Alle Spieler mit Punkten, dazu der eigene Platz; Abstand zum Vordermann bzw. Vorsprung auf Platz 2 (aufgerundet, mind. 1)
    $rangliste = function (string $filter) use ($s): array {
        $alle = q("SELECT p.id, p.name, sum(v.punkte)::float AS summe, p.id = :s AS ich FROM quiz_versuch v JOIN quiz_spieler p ON p.id = v.spieler_id
                   $filter GROUP BY p.id, p.name HAVING sum(v.punkte) > 0 ORDER BY sum(v.punkte) DESC, p.name", ['s' => $s['id']])->fetchAll();
        $diff = fn($a, $b) => max(1, (int)ceil($a - $b));
        $rang = null;
        foreach ($alle as $i => $e) {
            if (!$e['ich']) continue;
            $rang = ['platz' => $i + 1, 'von' => count($alle),
                     'abstand'   => $i > 0 ? $diff($alle[$i - 1]['summe'], $e['summe']) : null,
                     'vorsprung' => $i === 0 && count($alle) > 1 ? $diff($e['summe'], $alle[1]['summe']) : null];
        }
        $liste = array_map(fn($e) => ['id' => (int)$e['id'], 'name' => $e['name'], 'punkte' => (int)round($e['summe']), 'ich' => (bool)$e['ich']], $alle);
        return ['bestenliste' => $liste, 'rang' => $rang];
    };
    antwort(['gespielt' => (int)$st['gespielt'], 'schnitt' => $st['schnitt'],
             'volltreffer' => $volltreffer, 'ohne_tipp' => $ohneTipp, 'topf' => topf_stand($s),
             'punkte' => $punkte, 'woche' => $rangliste("WHERE v.am >= date_trunc('week', now())")] + $rangliste(''));

default:
    fehler('aktion_unbekannt');
}

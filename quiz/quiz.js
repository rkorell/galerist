// (c) Dr. Ralf Korell, 2026
// Galerist-Quiz — Oberflaeche: Anmeldung, Spielart, Raten, Aufloesung, Topf, Einstellungen
// Modified: 2026-12-24 12:50 - Erstellt
// Modified: 2026-12-24 13:30 - Querformat: Tipp auf das Bild oeffnet es bildschirmfuellend
// Modified: 2026-12-24 13:45 - Kopfzeile zeigt den angemeldeten Spieler, Tipp darauf meldet ab
// Modified: 2026-12-24 13:55 - Serien-Anzeige (Flamme) in der Statuszeile entfernt
// Modified: 2026-12-24 14:05 - "Hallo <Name>", "beste Serie" und Serien-Abzeichen entfernt
// Modified: 2026-12-24 15:00 - Theme, Spielart und "mit Auswahl" am Spieler (DB), damit sie beim Geraetewechsel mitkommen
// Modified: 2026-12-24 15:50 - QS: Wechsel von Spielart/Auswahl verwirft das Bild; abgelaufene Sitzung laedt neues Bild;
//                              Kombi-Anzeige korrigiert; Serverfehler als Hinweis; Countdown nach Rueckkehr
// Modified: 2026-12-24 16:35 - QS 2: Sperre gegen Doppeltippen; ohne benannten Kuenstler keine {k}-Sprueche und
//                              keine "null" in der Werkangabe; Titel nach Sprache; Abmelden setzt Spielzustand zurueck;
//                              Theme der Anmeldeseite geht in die Registrierung
// Modified: 2026-12-24 16:50 - "Passwort vergessen?": Formular setzt das Passwort direkt neu (Aktion passwort_neu)
// Modified: 2026-12-24 17:00 - Anfuehrungszeichen und Tooltip des Theme-Knopfs aus der Sprachdatei
// Modified: 2026-12-24 17:10 - Sprueche wie ein Kartenstapel je Situation (keine Wiederholung, bis alle dran waren)
// Modified: 2027-01-01 13:29 - Toleranz per Schieberegler; gespeichert beim Loslassen
// Modified: 2027-01-01 13:38 - Punkte in der Aufloesung, Punkte und Bestenliste auf der Topf-Seite
// Modified: 2027-01-01 13:43 - Bestenliste als eigener Reiter; Toleranz und Treffer-Punkte in der Statuszeile
// Modified: 2027-01-01 13:50 - Bestenliste mit Podest, eigenem Platz und Wolf-Spruch; Statuszeile antippbar mit Erklaerung
// Modified: 2027-01-01 14:15 - Bestenliste neu: Avatare, Medaillen mit Band, Woche/Gesamt, eigene Zeile mit Abstand
//
// Texte und Sprueche kommen aus lang/<sprache>.json, alle Daten aus api.php.
// Alle Einstellungen liegen am Spieler in der DB. Das Geraet merkt sich (localStorage) nur
// Theme und Sprache fuer die Anmeldeseite und den Spruchstapel je Situation.

'use strict';

const $ = id => document.getElementById(id);
const store = {
    get(k, d) { try { const v = localStorage.getItem('artquiz-' + k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('artquiz-' + k, v); } catch (e) { /* privat/gesperrt: egal */ } },
};

const state = {
    lang: store.get('lang', 'de'),
    L: null,                 // geladene Sprachdatei
    spieler: null,
    topf: null,
    modus: 'jahr',           // nach der Anmeldung aus der DB
    auswahl: true,
    bild: null,              // aktuelles Bild {id, datei}
    guess: 1800,
    artistPick: null,
    hints: {},
    ergebnis: null,          // letzte Auswertung
    timerId: null,
    busy: false,             // Anfrage fuer Bild/Abgabe laeuft
};

// ── Server ──────────────────────────────────────────────────────────────
async function api(aktion, daten = {}) {
    let r;
    try {
        r = await fetch('api.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aktion, ...daten }) });
    } catch (e) { return { fehler: 'netz' }; }
    const j = await r.json().catch(() => ({ fehler: 'netz' }));
    if (j.fehler === 'nicht_angemeldet') { state.spieler = null; show('login'); }
    if (j.fehler === 'netz' || j.fehler === 'server') toast(t('err_' + j.fehler));
    return j;
}
// Kurzer Hinweis unten (Serverfehler, keine Verbindung)
function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toast.tid);
    toast.tid = setTimeout(() => { el.hidden = true; }, 4000);
}

// ── Sprache ─────────────────────────────────────────────────────────────
const t = (k, v = {}) => String(state.L.ui[k] ?? k).replace(/\{(\w)\}/g, (_, x) => v[x] ?? '');

async function loadLang(lang) {
    const r = await fetch('lang/' + lang + '.json', { cache: 'no-cache' });
    state.L = await r.json();
    state.lang = lang;
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
    document.querySelectorAll('.flag').forEach(f => f.classList.toggle('active', f.dataset.lang === lang));
    $('theme-toggle').title = t('theme_title');
    authTab(authMode);
    setYear(state.guess);
    if (state.ergebnis && $('s-result').classList.contains('active')) renderResult();
    if (state.spieler) tolPill();
    if (state.leader && $('s-leader').classList.contains('active')) renderLeader();
}

async function switchLang(lang) {
    store.set('lang', lang);
    await loadLang(lang);
    if (state.spieler) await api('einstellungen', { sprache: lang });
}

// ── Navigation ──────────────────────────────────────────────────────────
function show(name) {
    document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 's-' + name));
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.s === name));
    const loggedIn = !!state.spieler && name !== 'login';
    $('nav').hidden = !loggedIn;
    document.body.classList.toggle('with-nav', loggedIn);
    document.body.classList.toggle('logged-in', loggedIn);
    $('user-chip').hidden = !loggedIn;
    if (loggedIn) $('user-name').textContent = state.spieler.name;
    $('main').classList.toggle('wide', name === 'play' || name === 'result');
    if (name !== 'play') stopTimer();
    window.scrollTo(0, 0);
}

// ── Anmelden / Registrieren ─────────────────────────────────────────────
let authMode = 'login';
// Drei Formen des Anmeldeformulars: anmelden, registrieren, "Passwort vergessen" (neues Passwort setzen)
function authTab(m) {
    authMode = m;
    document.querySelectorAll('#auth-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === m));
    $('auth-pass2').hidden = m === 'login';
    $('auth-pass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    $('auth-pass').placeholder = t(m === 'reset' ? 'pass_new' : 'pass');
    $('auth-btn').textContent = t({ login: 'login_btn', register: 'register_btn', reset: 'reset_btn' }[m]);
    $('forgot-btn').textContent = t(m === 'reset' ? 'back_login' : 'forgot_link');
    $('forgot-btn').hidden = m === 'register';
    $('auth-error').textContent = '';
}

async function submitAuth(ev) {
    ev.preventDefault();
    const name = $('auth-name').value.trim(), passwort = $('auth-pass').value;
    if (authMode !== 'login' && passwort !== $('auth-pass2').value) { $('auth-error').textContent = t('err_pass_ungleich'); return; }
    const aktion = { login: 'anmelden', register: 'registrieren', reset: 'passwort_neu' }[authMode];
    const r = await api(aktion, { name, passwort, sprache: state.lang, theme: store.get('theme', 'dark') });
    if (r.fehler) { $('auth-error').textContent = t('err_' + r.fehler); return; }
    await angemeldet(r);
}

async function angemeldet(r) {
    state.spieler = r.spieler;
    state.topf = r.topf;
    if (r.spieler.sprache !== state.lang) { store.set('lang', r.spieler.sprache); await loadLang(r.spieler.sprache); }
    setTheme(r.spieler.theme);
    state.modus = r.spieler.modus;
    state.auswahl = r.spieler.auswahl;
    applySettings();
    pickMode(state.modus, false);
    show('mode');
}

// ── Spielart ────────────────────────────────────────────────────────────
function pickMode(m, speichern = true) {
    if (speichern && state.spieler && m !== state.spieler.modus) { state.spieler.modus = m; api('einstellungen', { modus: m }); }
    if (m !== state.modus) state.bild = null;    // altes Bild passt nicht zur neuen Spielart
    state.modus = m;
    document.querySelectorAll('.mode-card').forEach(c => c.classList.toggle('on', c.dataset.mode === m));
    $('choice-opt').hidden = m === 'jahr';
    document.querySelectorAll('#choice-seg button').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === state.auswahl));
}

// ── Raten ───────────────────────────────────────────────────────────────
function setYear(y) {
    state.guess = Math.max(1500, Math.min(2000, y));
    $('year').textContent = state.guess;
    $('slider').value = state.guess;
    if (state.L) $('epoch').textContent = state.L.ui.epochs.find(e => state.guess < e[0])[1];
}

function potCount() {
    const p = state.topf;
    if (!p) return '';
    if (state.modus === 'jahr') return p.jahr.toLocaleString(state.lang);
    if (state.modus === 'kuenstler') return p.kuenstler.toLocaleString(state.lang);
    return '📅' + p.jahr.toLocaleString(state.lang) + ' 🎨' + p.kuenstler.toLocaleString(state.lang);
}

// Sperre gegen Doppeltippen: solange eine Anfrage fuer Bild/Abgabe laeuft, keine zweite
async function nextImage() {
    if (state.busy) return;
    state.busy = true;
    let r;
    try { r = await api('naechstes', { modus: state.modus, auswahl: state.auswahl }); }
    finally { state.busy = false; }
    if (r.fehler) return;
    state.topf = r.topf;
    if (r.leer) { show('empty'); return; }
    state.bild = r.bild;
    state.bild.mitAuswahl = state.modus !== 'jahr' && state.auswahl;
    state.hints = {};
    state.artistPick = null;
    state.ergebnis = null;
    $('play-img').src = r.bild.datei;
    $('res-img').src = r.bild.datei;
    $('pot-count').textContent = potCount();
    tolPill();
    $('hint-out').textContent = '';
    document.querySelectorAll('.hint-btn').forEach(b => { b.classList.remove('used'); b.disabled = false; });
    // Kuenstler-Tipp nur, wenn der Kuenstler nicht selbst gefragt ist
    document.querySelector('.hint-btn[data-hint="kuenstler"]').hidden = state.modus !== 'jahr';
    $('year-box').hidden = state.modus === 'kuenstler';
    $('artist-box').hidden = state.modus === 'jahr';
    const mitAuswahl = state.bild.mitAuswahl;
    $('artist-choices').hidden = !mitAuswahl;
    $('artist-input').hidden = mitAuswahl;
    $('artist-input').value = '';
    $('artist-choices').replaceChildren(...(r.auswahl || []).map(n => {
        const b = document.createElement('button');
        b.textContent = n;
        b.addEventListener('click', () => {
            state.artistPick = n;
            $('artist-choices').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        });
        return b;
    }));
    setYear(1800);
    show('play');
    startTimer();
}

async function useHint(btn) {
    const art = btn.dataset.hint;
    if (state.hints[art]) return;
    const r = await api('tipp', { art });
    if (r.fehler === 'kein_bild') { nextImage(); return; }   // Sitzung abgelaufen
    if (r.fehler) return;
    state.hints[art] = art === 'jahrhundert'
        ? (state.L.ui.centuries ? state.L.ui.centuries[r.wert] : t('century', { c: r.wert }))
        : art === 'titel' ? t('q_open') + r.wert + t('q_close') : r.wert;
    btn.classList.add('used');
    $('hint-out').textContent = Object.values(state.hints).join(' · ');
}

// Zeitdruck: Countdown, bei 0 wird abgegeben
function startTimer() {
    stopTimer();
    const sek = state.spieler && state.spieler.timer;
    $('timer-pill').hidden = !sek;
    if (!sek) return;
    let rest = sek;
    $('timer').textContent = rest;
    state.timerId = setInterval(() => {
        rest--;
        $('timer').textContent = rest;
        if (rest <= 0) { stopTimer(); submit(); }
    }, 1000);
}
function stopTimer() { if (state.timerId) { clearInterval(state.timerId); state.timerId = null; } }

async function submit() {
    stopTimer();
    if (!state.bild || state.busy) return;
    state.busy = true;
    $('submit-btn').disabled = true;
    const kuenstler = state.bild.mitAuswahl ? state.artistPick : $('artist-input').value.trim();
    let r;
    try { r = await api('antwort', { jahr: state.guess, kuenstler: kuenstler || '' }); }
    finally { state.busy = false; $('submit-btn').disabled = false; }
    if (r.fehler === 'kein_bild') { nextImage(); return; }   // Sitzung abgelaufen: Bild ist serverseitig weg
    if (r.fehler) return;
    state.bild = null;
    state.ergebnis = r;
    state.topf = r.topf;
    renderResult(true);
    show('result');
}

// ── Aufloesung ──────────────────────────────────────────────────────────
// Spruchwahl wie ein Kartenstapel je Situation: jeder Spruch kommt einmal dran, dann wird neu
// gemischt; der erste des neuen Stapels ist nie der zuletzt gezeigte. Der Stapel liegt im Geraet
// (localStorage); aendert sich die Zahl der Sprueche, wird er neu angelegt.
// Ohne benannten Kuenstler werden Sprueche mit Kuenstlernamen ({k}) uebersprungen (bleiben im Stapel).
function pickSay(sk, ohneKuenstler = false) {
    const arr = state.L.say[sk];
    const key = 'bag-' + state.lang + '-' + sk;
    let bag;
    try { bag = JSON.parse(store.get(key, 'null')); } catch (e) { bag = null; }
    if (!bag || bag.n !== arr.length || !Array.isArray(bag.rest)) bag = { n: arr.length, rest: [], last: -1 };
    const passt = i => !ohneKuenstler || !arr[i].includes('{k}');
    if (!bag.rest.some(passt)) {
        // neu mischen (Fisher-Yates), zuletzt gezeigten nicht an den Anfang
        const neu = arr.map((_, i) => i);
        for (let j = neu.length - 1; j > 0; j--) { const r = Math.floor(Math.random() * (j + 1)); [neu[j], neu[r]] = [neu[r], neu[j]]; }
        if (neu.length > 1 && neu[0] === bag.last) neu.push(neu.shift());
        bag.rest = neu;
    }
    let pos = bag.rest.findIndex(passt);
    if (pos < 0) pos = 0;                      // alle Sprueche brauchen {k}: dann eben einer davon
    const i = bag.rest.splice(pos, 1)[0];
    bag.last = i;
    store.set(key, JSON.stringify(bag));
    return i;
}

function renderResult(neu = false) {
    const r = state.ergebnis, mitJahr = r.modus !== 'kuenstler', mitK = r.modus !== 'jahr';
    // Ueberschrift und Spruch: Situation des Jahres; bei "beides" mit falschem Kuenstler die Kuenstler-Situation,
    // damit kein "VOLLTREFFER!" ueber einem Bild steht, das im Topf bleibt
    const sk = r.modus === 'beides' && !r.kuenstler_ok ? 'artistNo' : r.situation;
    const [emo, titel] = state.L.titel[sk];
    $('v-emoji').textContent = emo;
    $('v-title').textContent = titel;
    const a = Math.abs(r.abstand || 0);
    $('v-text').textContent = mitJahr ? (a === 0 ? t('years_off_0') : a === 1 ? t('years_off_1') : t('years_off_n', { a })) : '';

    // Zeitstrahl 1500–2000
    $('timeline').hidden = !mitJahr;
    if (mitJahr) {
        const pos = y => ((Math.max(1500, Math.min(2000, y)) - 1500) / 5).toFixed(1) + '%';
        const lo = Math.min(r.jahr_tipp, r.jahr), hi = Math.max(r.jahr_tipp, r.jahr);
        $('timeline').innerHTML = `<div class="line"></div>
            <div class="gap" style="left:${pos(lo)};width:calc(${pos(hi)} - ${pos(lo)})"></div>
            <div class="mark you" style="left:${pos(r.jahr_tipp)}"><span>${t('you')}: ${r.jahr_tipp}</span><i></i></div>
            <div class="mark real" style="left:${pos(r.jahr)}"><i></i><span>${t('real')}: ${r.jahr}</span></div>`;
    }

    // Kuenstler
    $('v-artist').hidden = !mitK;
    if (mitK) {
        $('v-artist').replaceChildren();
        const b = document.createElement('b'); b.textContent = r.kuenstler;
        $('v-artist').append((r.kuenstler_ok ? '✅ ' : '❌ ') + t('artist_was') + ' ', b);
        if (!r.kuenstler_ok && r.kuenstler_tipp) {
            const s = document.createElement('span'); s.className = 'muted';
            s.textContent = ' (' + t('your_guess') + ': ' + r.kuenstler_tipp + ')';
            $('v-artist').append(s);
        }
    }

    // Topf-Status bzw. Rueckfrage nach Tipp
    $('tip-ask').hidden = !r.rueckfrage;
    if (r.rueckfrage) $('v-status').textContent = '';
    else {
        $('v-status').textContent = r.gewertet ? '🧺 ' + t('out_of_pot') : '🔁 ' + t('stays_in_pot');
        if (r.gewertet && r.punkte > 0) {
            const d = document.createElement('div'); d.className = 'muted';
            d.textContent = '+' + pts(+r.punkte);
            $('v-status').append(d);
        }
        if (r.modus === 'beides') {
            const d = document.createElement('div'); d.className = 'muted';
            d.textContent = t('part_year') + (r.jahr_ok ? ' ✔' : ' ✘') + ' · ' + t('part_artist') + (r.kuenstler_ok ? ' ✔' : ' ✘');
            $('v-status').append(d);
        }
    }

    // Werkangaben
    $('work').replaceChildren();
    // Titel: deutsch bei DE, sonst der Originaltitel; Kuenstler nur, wenn der Server einen benannten liefert
    const tt = document.createElement('div'); tt.className = 't';
    tt.textContent = (state.lang === 'de' ? r.titel.de : r.titel.en) || r.titel.de || r.titel.en;
    const aa = document.createElement('div'); aa.className = 'a';
    aa.textContent = (r.kuenstler ? r.kuenstler + ', ' : '') + r.jahr + (r.sammlung ? ' · ' + r.sammlung : '');
    $('work').append(tt, aa);

    if (neu || r.sayIdx === undefined || r.sayKey !== sk) { r.sayKey = sk; r.sayIdx = pickSay(sk, !r.kuenstler); }
    $('wolf-bubble').textContent = t('q_open') + state.L.say[sk][r.sayIdx].replace(/\{k\}/g, r.kuenstler || '').replace(/\{a\}/g, a) + t('q_close');

    if (neu) ['v-emoji', 'v-status'].forEach(id => { const e = $(id); e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); });
}

async function tipAnswer(zaehlen) {
    const r = await api('rueckfrage', { zaehlen });
    if (r.fehler === 'nichts_offen') { state.ergebnis.rueckfrage = false; renderResult(); return; }
    if (r.fehler) return;
    state.topf = r.topf;
    state.ergebnis.rueckfrage = false;
    state.ergebnis.gewertet = r.gewertet;
    state.ergebnis.punkte = r.punkte;
    renderResult();
}

// ── Topf ────────────────────────────────────────────────────────────────
async function showPot() {
    show('pot');
    const s = await api('statistik');
    if (s.fehler) return;
    state.topf = s.topf;
    const p = s.topf, fmt = n => n.toLocaleString(state.lang);
    const doneJ = p.gesamt - p.jahr, doneK = p.gesamt_k - p.kuenstler;
    $('pot-year').textContent = fmt(p.jahr); $('done-year').textContent = fmt(doneJ);
    $('pot-artist').textContent = fmt(p.kuenstler); $('done-artist').textContent = fmt(doneK);
    $('bar-year').style.width = (p.gesamt ? doneJ / p.gesamt * 100 : 0).toFixed(1) + '%';
    $('bar-artist').style.width = (p.gesamt_k ? doneK / p.gesamt_k * 100 : 0).toFixed(1) + '%';
    $('st-played').textContent = fmt(s.gespielt);
    $('st-avg').textContent = s.schnitt === null ? '–' : '±' + s.schnitt;
    $('st-points').textContent = fmt(s.punkte);
    const badges = [
        ['🎯', 'badge_bull', s.volltreffer >= 1],
        ['🦉', 'badge_nohint', s.ohne_tipp >= 10], ['🏛️', 'badge_50', doneJ + doneK >= 50], ['👑', 'badge_100', doneJ + doneK >= 100],
    ];
    $('badges').replaceChildren(...badges.map(([ico, k, ok]) => {
        const b = document.createElement('span');
        b.className = 'badge' + (ok ? '' : ' locked');
        b.textContent = ico + ' ' + t(k);
        return b;
    }));
}

// ── Bestenliste ─────────────────────────────────────────────────────────
async function showLeader() {
    show('leader');
    const s = await api('statistik');
    if (s.fehler) return;
    state.leader = s;
    renderLeader(true);
}

const LB_FARBEN = [['#ff8a5c', '#e0365f'], ['#4fc3f7', '#2962d9'], ['#54d6a0', '#0b8a6f'], ['#b18cff', '#6a3de0'],
                   ['#ffb547', '#d9660a'], ['#f48fc6', '#b52a86'], ['#5fd4d6', '#0e7490'], ['#a3c65c', '#4d7c0f']];
// Medaillen Gold, Silber, Bronze: Glanz, Flaeche, Rand, Ziffer
const LB_MEDAILLEN = [['#fff3bf', '#ffc53d', '#b87503', '#5a3600'], ['#ffffff', '#c3cad4', '#7b8694', '#2f3742'], ['#ffd9b5', '#d98a4e', '#8a4a1d', '#47210a']];
let lbWoche = false;             // angezeigter Zeitraum: laufende Woche oder gesamt

// Medaille mit Band und Zahl (nur feste Werte, keine Nutzerdaten)
function medaille(i) {
    const [glanz, flaeche, rand, ziffer] = LB_MEDAILLEN[i], id = 'lb-med' + i, e = document.createElement('span');
    e.className = 'lb-medal';
    e.innerHTML = `<svg viewBox="0 0 48 64" role="img" aria-label="${i + 1}">
        <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${glanz}"/><stop offset=".5" stop-color="${flaeche}"/><stop offset="1" stop-color="${rand}"/></linearGradient></defs>
        <path d="M7 0h13l10 27-11 4z" fill="#2f6fe4"/><path d="M11.5 0h4l10.5 28-3.7 1.4z" fill="#fff"/>
        <path d="M41 0H28L18 27l11 4z" fill="#1d4fb4"/><path d="M36.5 0h-4L22 28l3.7 1.4z" fill="#e8eefb"/>
        <circle cx="24" cy="43" r="20" fill="url(#${id})" stroke="${rand}"/>
        <circle cx="24" cy="43" r="15" fill="${flaeche}" stroke="${rand}" stroke-opacity=".55" stroke-width="1.5"/>
        <path d="M11 38a14 14 0 0 1 12-9" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="2" stroke-linecap="round"/>
        <text x="24" y="50.5" text-anchor="middle" font-family="system-ui,Segoe UI,sans-serif" font-weight="800" font-size="21" fill="${ziffer}">${i + 1}</text></svg>`;
    return e;
}

// auftritt: Einblenden und Hochzaehlen beim Oeffnen des Reiters
function renderLeader(auftritt = false) {
    const s = state.leader, sicht = lbWoche ? s.woche : s, liste = sicht.bestenliste, r = sicht.rang;
    const fmt = n => n.toLocaleString(state.lang);
    const el = (tag, cls, ...inhalt) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...inhalt); return e; };
    // Farbe je Spieler nach Konto-Reihenfolge, damit sie in Woche und Gesamt gleich bleibt
    const ids = s.bestenliste.map(e => e.id).sort((a, b) => a - b);
    const farbe = e => LB_FARBEN[ids.indexOf(e.id) % LB_FARBEN.length];
    const avatar = e => {
        const a = el('div', 'lb-av', e.name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase());
        a.setAttribute('aria-hidden', 'true');
        a.style.setProperty('--a', farbe(e)[0]); a.style.setProperty('--b', farbe(e)[1]);
        return a;
    };
    const name = e => el('div', 'lb-nm', el('span', '', e.name), ...(e.ich ? [el('i', '', t('you'))] : []));
    const punkte = e => { const p = el('div', 'lb-pt', fmt(e.punkte)); p.dataset.n = e.punkte; return p; };
    const platz = (node, e, i) => { node.style.setProperty('--i', i); node.style.viewTransitionName = 'lb-' + e.id; return node; };

    // Kopf mit Umschalter
    const seg = el('div', 'lb-seg' + (lbWoche ? '' : ' r'));
    [[true, 'lb_week'], [false, 'lb_total']].forEach(([w, k]) => {
        const b = el('button', '', t(k));
        b.setAttribute('aria-pressed', w === lbWoche);
        b.addEventListener('click', () => {
            if (w === lbWoche) return;
            lbWoche = w;
            const neu = () => { renderLeader(); document.querySelector('.lb-seg [aria-pressed=true]').focus({ preventScroll: true }); };
            if (document.startViewTransition) document.startViewTransition(neu); else neu();
        });
        seg.append(b);
    });
    const teile = [el('div', 'lb-top', el('h2', '', t('leader_title')), seg)];

    // Plaetze 1 bis 3: 2 links, 1 in der Mitte, 3 rechts; bei zwei Spielern 1 links
    if (liste.length) {
        const stage = el('div', 'lb-stage');
        stage.style.setProperty('--h1', farbe(liste[0])[0]);
        (liste.length > 2 ? [1, 0, 2] : [0, 1]).filter(i => liste[i]).forEach(i => {
            const e = liste[i];
            stage.append(platz(el('div', 'lb-p' + (i ? '' : ' first'), el('div', 'lb-ring', avatar(e), medaille(i)), name(e), punkte(e)), e, i));
        });
        teile.push(stage);
    }
    // Eigene Lage und passender Wolf-Spruch; ab Platz 4 steht der Abstand in der eigenen Zeile
    let text, sk;
    if (!r) { text = t(lbWoche && !liste.length ? 'lb_week_empty' : 'me_none'); sk = 'leadNone'; }
    else if (r.platz === 1) { text = r.vorsprung ? t('me_first_lead', { p: pts(r.vorsprung) }) : t('me_first'); sk = 'leadFirst'; }
    else { text = t('me_rank', { n: r.platz, m: r.von, p: pts(r.abstand), v: r.platz - 1 }); sk = r.abstand <= 10 ? 'leadClose' : 'leadBehind'; }
    if (!r || r.platz < 4) teile.push(el('p', 'lb-me', text));
    if (liste.length > 3) {
        teile.push(el('ol', 'lb-list', ...liste.slice(3).map((e, j) => {
            const i = j + 3, mitte = el('div', 'lb-mid', name(e));
            if (e.ich) mitte.append(el('small', '', t('lb_gap', { p: pts(r.abstand), v: i })));
            const li = platz(el('li', 'lb-row' + (e.ich ? ' me' : ''), el('span', 'lb-nr', String(i + 1)), avatar(e), mitte, punkte(e)), e, i);
            if (e.ich) li.setAttribute('aria-current', 'true');
            return li;
        })));
    }
    if (sicht.sayKey !== sk) { sicht.sayKey = sk; sicht.sayIdx = pickSay(sk); }
    const p = r && r.abstand ? pts(r.abstand) : '', n = r ? r.platz - 1 : '';
    const wolf = el('img', ''); wolf.src = 'img/wolf.png'; wolf.alt = '';
    teile.push(el('div', 'lb-wolf', wolf, el('p', '', state.L.say[sk][sicht.sayIdx].replace(/\{p\}/g, p).replace(/\{n\}/g, n))));
    teile.push(el('details', 'lb-rules', el('summary', '', t('rules_title')), ...['rule_year', 'rule_artist', 'rule_hint'].map(k => el('div', '', t(k)))));

    const sc = $('s-leader');
    sc.replaceChildren(...teile);
    sc.classList.toggle('lb-in', auftritt);
    if (auftritt && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const zahlen = [...sc.querySelectorAll('.lb-pt')], t0 = performance.now(), dauer = 900;
        const schritt = jetzt => {
            const k = Math.min(1, Math.max(0, (jetzt - t0) / dauer)), q = 1 - (1 - k) ** 4;
            zahlen.forEach(z => { z.textContent = fmt(Math.round(z.dataset.n * q)); });
            if (k < 1) requestAnimationFrame(schritt);
        };
        requestAnimationFrame(schritt);
    }
}

// "1 Punkt" / "4 Punkte" / "6,7 Punkte"
function pts(n) {
    return n === 1 ? t('pts_one') : t('pts_many', { p: (+n).toLocaleString(state.lang, { maximumFractionDigits: 1 }) });
}

// Statuszeile: Toleranz und was ein Treffer bringt (Regel wie in api.php: Jahr 100/Toleranz, Kuenstler 4); antippen erklaert
function tolPill() {
    const tol = state.spieler.toleranz, m = state.modus, pj = pts(100 / tol), pk = pts(4);
    $('tol-pill').textContent = '🎯 ' + (m === 'jahr' ? t('pill_year', { t: tol, p: pj })
        : m === 'beides' ? t('pill_both', { t: tol, p: pj, q: pk }) : t('pill_artist', { p: pk }));
    $('tol-info').textContent = m === 'kuenstler' ? t('tol_info_artist', { p: pk }) : t('tol_info', { t: tol, p: pj });
}

// ── Einstellungen ───────────────────────────────────────────────────────
function applySettings() {
    const s = state.spieler;
    document.querySelectorAll('[data-set]').forEach(seg => {
        seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === String(s[seg.dataset.set])));
    });
    $('tol-range').value = s.toleranz;
    $('tol-out').textContent = '±' + s.toleranz;
}

async function changeSetting(key, value) {
    const r = await api('einstellungen', { [key]: key === 'epoche' ? value : parseInt(value, 10) });
    if (r.fehler) return;
    state.spieler = r.spieler;
    state.topf = r.topf;
    applySettings();
}

async function refill(art) {
    if (!confirm(t('refill_confirm'))) return;
    const r = await api('auffuellen', { art });
    if (!r.fehler) state.topf = r.topf;
}

async function logout() {
    if (!confirm(t('logout_confirm', { n: state.spieler ? state.spieler.name : '' }))) return;
    await api('abmelden');
    state.spieler = null;
    // nichts vom bisherigen Spieler stehen lassen (naechster Spieler am selben Geraet)
    state.bild = null;
    state.ergebnis = null;
    state.hints = {};
    $('auth-pass').value = '';
    show('login');
}

// ── Theme (wie Galerist: dunkel als Standard) ───────────────────────────
function updThemeBtn() { $('theme-toggle').textContent = document.documentElement.getAttribute('data-theme') === 'light' ? '\u{1F319}' : '\u{2600}\u{FE0F}'; }
function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : '');
    store.set('theme', theme);           // fuer die Anmeldeseite auf diesem Geraet
    updThemeBtn();
}
function initTheme() {
    setTheme(store.get('theme', 'dark'));
    $('theme-toggle').addEventListener('click', () => {
        const neu = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        setTheme(neu);
        if (state.spieler) { state.spieler.theme = neu; api('einstellungen', { theme: neu }); }
    });
}

// ── Start ───────────────────────────────────────────────────────────────
function bind() {
    document.querySelectorAll('.flag').forEach(f => f.addEventListener('click', () => switchLang(f.dataset.lang)));
    document.querySelectorAll('#auth-tabs button').forEach(b => b.addEventListener('click', () => authTab(b.dataset.tab)));
    $('auth-form').addEventListener('submit', submitAuth);
    $('forgot-btn').addEventListener('click', () => authTab(authMode === 'reset' ? 'login' : 'reset'));
    document.querySelectorAll('.mode-card').forEach(c => c.addEventListener('click', () => pickMode(c.dataset.mode)));
    document.querySelectorAll('#choice-seg button').forEach(b => b.addEventListener('click', () => {
        if (state.auswahl !== (b.dataset.v === '1')) state.bild = null;   // altes Bild hat die andere Darstellung
        state.auswahl = b.dataset.v === '1';
        if (state.spieler) { state.spieler.auswahl = state.auswahl; api('einstellungen', { auswahl: state.auswahl }); }
        pickMode(state.modus, false);
    }));
    $('start-btn').addEventListener('click', nextImage);
    $('slider').addEventListener('input', e => setYear(+e.target.value));
    document.querySelectorAll('.nudge button').forEach(b => b.addEventListener('click', () => setYear(state.guess + +b.dataset.d)));
    document.querySelectorAll('.hint-btn').forEach(b => b.addEventListener('click', () => useHint(b)));
    $('skip-btn').addEventListener('click', nextImage);
    $('submit-btn').addEventListener('click', submit);
    $('artist-input').addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    document.querySelectorAll('#tip-ask button').forEach(b => b.addEventListener('click', () => tipAnswer(b.dataset.zaehlen === '1')));
    $('next-btn').addEventListener('click', nextImage);
    document.querySelectorAll('[data-set] button').forEach(b => b.addEventListener('click', () => changeSetting(b.parentElement.dataset.set, b.dataset.v)));
    $('tol-range').addEventListener('input', e => { $('tol-out').textContent = '±' + e.target.value; });
    $('tol-pill').addEventListener('click', () => { $('tol-info').hidden = !$('tol-info').hidden; });
    $('tol-range').addEventListener('change', e => changeSetting('toleranz', e.target.value));
    document.querySelectorAll('[data-refill]').forEach(b => b.addEventListener('click', () => refill(b.dataset.refill)));
    $('logout-btn').addEventListener('click', logout);
    $('user-chip').addEventListener('click', logout);
    // Querformat: Bild gross; Tipp, Zurueck-Taste oder Drehen ins Hochformat schliesst
    const quer = matchMedia('(orientation: landscape)');
    document.querySelectorAll('.screen.split .painting').forEach(img => img.addEventListener('click', () => {
        if (!quer.matches || !img.src) return;
        $('zoom-img').src = img.src;
        $('zoom').hidden = false;
    }));
    $('zoom').addEventListener('click', () => { $('zoom').hidden = true; });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') $('zoom').hidden = true; });
    quer.addEventListener('change', () => { if (!quer.matches) $('zoom').hidden = true; });
    document.querySelectorAll('#nav button').forEach(b => b.addEventListener('click', () => {
        const s = b.dataset.s;
        if (s === 'pot') showPot();
        else if (s === 'leader') showLeader();
        else if (s === 'play') { if (state.bild) { tolPill(); show('play'); startTimer(); } else nextImage(); }
        else { if (s === 'mode') pickMode(state.modus); show(s); }
    }));
}

(async function init() {
    initTheme();
    bind();
    await loadLang(['de', 'en', 'it'].includes(state.lang) ? state.lang : 'de');
    const r = await api('ich');
    if (r.spieler) await angemeldet(r);
    else show('login');
})();

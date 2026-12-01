# Misure prima e dopo le ottimizzazioni (1 dicembre 2026)

Il **prima** è il commit `8dc09af`, servito con gzip. Il **dopo** è la build `dist/`
(versione `114bb15927`), servita da `scripts/preview.py` con gzip, redirect e header come
su Cloudflare. Ogni scenario parte da un browser nuovo.

**Misurato** con `render/measure.mjs`, Google Chrome headless: byte effettivamente
trasferiti (header compresi), richieste, tempi. **Stima** tutto ciò che è indicato come
tale.

## Risultati

| | Prima | Dopo |
|---|---|---|
| **Primo accesso** (desktop 1440×900, pagina ferma in cima) | 14,06 MB, 52 richieste | **5,05 MB**, 47 richieste |
| di cui dal nostro dominio | 13,65 MB | **4,65 MB** |
| di cui esterni (font Google, d3 da jsDelivr) | 0,41 MB | 0,41 MB |
| **Visita completa** (scroll fino in fondo, 18 foto aperte in lightbox) | 16,92 MB | **11,60 MB** |
| **Visita di ritorno** (stesso browser) | 10,31 MB | **0,67 MB**, 6 richieste in rete |
| **Telefono, Slow 4G** (1,6 Mbit/s, 150 ms): primo accesso | 10,57 MB | **3,65 MB** |
| Slow 4G: facciata scaricata | 55,4 s | **16,2 s** |
| Slow 4G: evento `load` | 11,9 s | 11,2 s |
| **Telefono, Fast 4G** (9 Mbit/s, 60 ms): facciata scaricata | 10,0 s | **3,0 s** |
| `dist/` | — | 72 file, 20,27 MB (19,33 MiB) |
| File più grande pubblicato | 15,0 MB (SVG della facciata) | 4,6 MB (`audio/…mp3`, mai scaricato dall'articolo) |

**Primo accesso, per tipo (dopo):**

| Tipo | Peso | Contenuto |
|---|---|---|
| Immagini | 2,32 MB | foto della piazza 0,69, foto della facciata 0,80, miniature della striscia |
| SVG | 1,56 MB | la facciata 1,54 |
| Video | 0,66 MB | |
| Font | 0,33 MB | |
| JavaScript | 0,15 MB | |
| CSS, HTML, dati | < 0,05 MB | |

**File più pesanti al primo accesso (dopo):**

| File | Peso |
|---|---|
| `svg/facade/facade.svg` | 1,54 MB |
| `img/piazza_plate.jpg` | 0,69 MB |
| `video/piazza_timelapse.mp4` | 0,64 MB, finché suona |
| Benetton | 0,31 MB |
| Copertura del 1990 | 0,25 MB |
| Foto nascosta della piazza nell'SVG | 0,21 MB (vedi sotto) |

**Lettura.**
- **Obiettivo:** il primo accesso è sceso a circa 5 MB in totale e 4,65 MB dal nostro
  dominio, dentro l'obiettivo indicativo di 4–6 MB.
- **Visita completa:** pesa ancora 11,6 MB perché la lightbox apre le 18 foto originali
  (5,2 MB). È voluto: la qualità resta intatta.
- **Visite di ritorno:** quasi a zero, grazie al versionamento.
- **Telefono lento:** la facciata arriva 3,4 volte prima.
- **Tempi su desktop:** in locale sono di pochi centesimi di secondo e non dicono molto
  sulla rete reale. I profili 4G simulati sono più indicativi.

## Facciata: differenze visive

Confronto di screenshot (`render/compare-facade.mjs` e `scripts/diff-screenshots.py`):
originale contro ottimizzata, a parità di anno, finestra e densità di pixel (desktop 2×,
telefono 3×), con le animazioni CSS sospese. Le differenze sono in livelli 0–255.

| Caso | Pixel diversi (> 2 livelli) | Note |
|---|---|---|
| 1950, 1958 | 0 | identici |
| Facciata spenta 1973, facciata spenta 1999 | 0 | identiche |
| 1948, Radimi (rasoio ridotto) | 0,04%, max 24 | solo sul rasoio, invisibile a 3× di ingrandimento; ora il rasoio è WebP senza perdita |
| 1989, Benetton (foto) | media 0,74, 99% entro 3, max 10 | impercettibile |
| 1989, bordo laterale Benetton | max 16 | ora WebP senza perdita |
| 1990, copertura | media 0,56, 99% entro 2, max 8 | impercettibile |
| 1975, 1987, 1999, catalogo | 0,2–7% | dovute al video della folla e a insegne animate in fasi diverse (Ariston, Brill, Technics, Coca-Cola), tutte vettoriali e senza foto; le stesse differenze compaiono confrontando l'originale con sé stesso |

**Conclusione:** nessuna differenza percepibile. I tracciati vettoriali sono invariati.
L'originale resta in `svg/CARMINATI_REAL_forSVG copy_210213.svg`.

**Non ripetuto:** il confronto completo con i file definitivi, dopo il passaggio di rasoio
e bordi laterali a WebP senza perdita, con il video nascosto invece che fermato. Il passaggio
a WebP senza perdita può solo ridurre le differenze già misurate.

## Verifiche funzionali su `dist/` (modalità pubblica)

Pagina aperta da un indirizzo non locale, con Chrome headless:

- **Modalità pubblica:** analytics spenti; sondaggio e contributi «aprirà a breve»;
  nessuna etichetta di prototipo.
- **Contenuti:** 134 insegne in treemap e cronologia; le 6 foto della facciata versionate
  e caricate.
- **Link della barra:** tutti e 8 atterrano sulla sezione, già al primo salto.
- **Lightbox:** apre l'originale.
- **Media:** video e audio rispondono alle richieste parziali (206).
- **Informative:** raggiungibili; il link di ritorno porta a `/le-luci-in-duomo/`.
- **Redirect:**
  - `/` porta al progetto (302);
  - `/le-luci-in-duomo` porta a `/le-luci-in-duomo/` (308);
  - `articolo.html`, `index.html` e `*.html` portano agli indirizzi puliti;
  - gli indirizzi sconosciuti o privati (`/docs/…`) danno 404 con `404.html`.
- **Unico errore:** la favicon assente (404), che il browser chiede da solo.

## Correzione all'audit

L'incoerenza segnalata tra `.gitignore` e `img/piazza_plate.jpg` **non esiste**: avevo letto
come parte di `.gitignore` l'output di un altro comando. Entrambe le immagini sono tracciate
normalmente.

## Restano aperti

- **Font e librerie JavaScript in locale:** valutati in
  [docs/pubblicazione.md](pubblicazione.md). Serve il permesso di scaricare i file.
- **Foto nascosta della piazza nell'SVG** (0,21 MB): `duomoLights.js` la nasconde, ma il
  browser la scarica comunque. Toglierla dalla copia ottimizzata farebbe risparmiare quel
  peso. Va deciso se serve ancora come riferimento.
- **Favicon:** manca.
- **Comportamenti di Cloudflare da verificare al primo deployment di test:** barra
  finale, indirizzi senza `.html`, `_headers`, compressione brotli.

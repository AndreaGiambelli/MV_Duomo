# Pubblicazione — build, struttura, ottimizzazioni

Come si prepara la versione pubblica di *Le luci in Duomo* per Cloudflare Pages, sul
dominio `milanovisibile.com`, sotto `milanovisibile.com/le-luci-in-duomo/`. Nessun
servizio è ancora configurato.

## In breve

```bash
python3 scripts/optimize-facade.py   # solo se è cambiato l'SVG originale della facciata
python3 scripts/make-thumbs.py       # solo se sono cambiate le foto dell'archivio
python3 scripts/build.py             # genera dist/
python3 scripts/preview.py dist      # anteprima su http://localhost:8790
```

`dist/` non va nel repository (è in `.gitignore`). Su Cloudflare Pages il comando di build
sarà `python3 scripts/build.py` e la cartella di output `dist`. Lo sviluppo locale resta
com'era: `python3 serve.py` dalla radice del repository, con `articolo.html`.

## Struttura di `dist/`

```
dist/
  index.html          radice del dominio: per ora rimanda al progetto
  404.html            pagina «non trovata»
  _redirects          regole di redirect di Cloudflare Pages
  _headers            header HTTP (cache, sicurezza)
  le-luci-in-duomo/
    index.html        = articolo.html
    css/ js/ logos.csv
    js/vendor/        d3 7.9.0 e d3-simple-slider 2.0.0, con le licenze
    fonts/            fonts.css, i woff2 e le licenze OFL
    svg/facade/       facciata ottimizzata e sue foto
    svg/title_card.svg
    img/piazza_plate.jpg  img/articolo/  img/gallery/  img/gallery/thumbs/
    video/piazza_timelapse.mp4  audio/milan-me-bel-bele.mp3
    informative/      privacy, materiali, informative.css
```

Altri progetti di Milano Visibile potranno avere la loro cartella accanto a
`le-luci-in-duomo/`. La radice potrà diventare una pagina vera: oggi la regola è un 302,
cioè temporanea.

**Che cosa entra.** Solo i file elencati in `PUBLIC` dentro `scripts/build.py`: è una
allowlist, quindi un file nuovo resta fuori finché non viene aggiunto lì. Restano fuori, per
esempio:

- `docs/`, `fonti/`, `render/`, `scripts/`, `.claude/`;
- le versioni precedenti (`articolo-v1.html`, `js/article-v1.js`);
- gli strumenti interni (`gestione-loghi.html`, `karaoke-timer.html`, `test_overlay.html`);
- la vecchia pagina del video (`index.html`), l'SVG originale della facciata, `svg/OLD`;
- i PNG di lavoro in `svg/`, `img/mm_title.png`, `img/articolo/carminati-spento.jpg`.

**Che cosa cambia nella copia.** I file vengono solo copiati, senza minificazione né
ricompressione, salvo queste trasformazioni:

- `articolo.html` diventa `le-luci-in-duomo/index.html`.
- La pagina riceve `<html data-asset-version="…">`, e ai suoi CSS, JS, immagini e media
  locali si aggiunge `?v=<versione>`. La versione è un hash del contenuto di tutti i file
  pubblicati: cambia solo quando cambia qualcosa, ed è riproducibile.
- Le foto a cui punta `svg/facade/facade.svg` ricevono lo stesso `?v=`.
- Nelle informative il link «torna all'articolo» (`../articolo.html`) diventa `../`.

**Controlli alla fine della build.** Se uno fallisce, la build si ferma con un errore:

- ogni indirizzo locale usato dalla pagina, dalle informative, dagli script (anche le foto
  dell'archivio e le miniature) e dall'SVG della facciata esiste in `dist/`;
- ogni `url()` dei CSS esiste (i font);
- nessuna pagina pubblicata carica da sola risorse da altri domini (`script`, `img`,
  `source`, `audio`, `video`, `iframe`, `link` di stile o preconnessione, `url()` nei CSS);
  i link da cliccare verso altri siti restano;
- nessun file è oltre i 25 MiB, il limite di Cloudflare Pages;
- nessun percorso è privato (punto iniziale, `docs/`, `fonti/`, `render/`, `scripts/`,
  `.md`, `.py`, versioni precedenti);
- nessun testo somiglia a una credenziale (chiavi private, chiavi AWS, `api_key=`,
  `password=`).

### Redirect (`_redirects`)

| Da | A | Codice | Perché |
|---|---|---|---|
| `/` | `/le-luci-in-duomo/` | 302 | la radice, per ora |
| `/le-luci-in-duomo/articolo.html` | `/le-luci-in-duomo/` | 301 | l'indirizzo usato durante lo sviluppo |
| `/le-luci-in-duomo/articolo` | `/le-luci-in-duomo/` | 301 | idem, senza `.html` |
| `/articolo.html` | `/le-luci-in-duomo/` | 301 | idem, alla radice |

Il resto lo fa Cloudflare Pages da sé, come da sua documentazione, **da verificare al primo
deployment di test**:

- `/le-luci-in-duomo` porta a `/le-luci-in-duomo/` (308);
- `…/index.html` porta alla cartella;
- `…/pagina.html` porta a `…/pagina`, servita da `pagina.html`.

### Header (`_headers`)

- **Tutte le pagine:** `X-Content-Type-Options: nosniff` e
  `Referrer-Policy: strict-origin-when-cross-origin`.
- **CSS, JS, SVG, immagini, video, audio, `logos.csv` del progetto:**
  `Cache-Control: public, max-age=86400`. Il browser li tiene un giorno, poi li ricontrolla.
  Poiché CSS, JS, SVG e dati portano `?v=`, un nuovo deployment arriva subito.
- **HTML:** il default di Cloudflare, cioè ricontrollato a ogni visita.

### Anteprima locale (`scripts/preview.py`)

Serve `dist/` imitando Cloudflare Pages:

- i redirect di `_redirects`, la barra finale e gli indirizzi senza `.html`;
- gli header di `_headers`;
- `404.html`, e nessun elenco dei file delle cartelle;
- la compressione gzip dei file di testo (Cloudflare usa brotli o gzip);
- le richieste parziali per audio e video.

**Modalità pubblica e interruttori di sviluppo.** Gli interruttori di sviluppo funzionano
solo in locale (`js/environment.js`): `?demo`, `?scenario`, `?analytics=dev`,
`?analytics-debug`, `?render`. Le pagine pubblicate, anteprime di Cloudflare comprese, li
ignorano.

Per locale si intende `localhost`, `127.0.0.1`, `file://` e anche gli indirizzi di rete
privata come l'IP del Mac. Per vedere `dist/` come online, con analytics spenti e
sondaggio e contributi «aprirà a breve», serve quindi un nome di dominio vero.
`render/check-modes.mjs` lo fa da solo: fa risolvere `milanovisibile.com` e un nome di
anteprima a questa macchina, prova ogni combinazione di parametri e controlla che online
non si accenda nulla e che in locale tutto funzioni ancora.

```bash
python3 scripts/build.py
python3 scripts/preview.py dist 8790
node render/check-modes.mjs 8790
```

## Ottimizzazioni fatte

Le misure sono in [docs/misure-pubblicazione.md](misure-pubblicazione.md).

1. **Dimensioni dichiarate delle foto.** Collage e archivio hanno `width` e `height`, quindi
   la pagina riserva il loro spazio prima che arrivino. Prima, il primo salto con un link
   interno poteva fermarsi troppo in alto.
2. **Lazy loading vero per l'archivio.** Le 18 foto (5,2 MB) venivano scaricate
   all'apertura, perché ricevevano l'indirizzo prima di essere nella pagina.
3. **Miniature dell'archivio** (`img/gallery/thumbs/`, `scripts/make-thumbs.py`): 720 px,
   JPEG 82, profili colore mantenuti, 1,6 MB in tutto invece di 5,2. Gli originali restano
   e si aprono nella lightbox.
4. **Versioni invece del timestamp.** In locale l'SVG della facciata e `logos.csv` si
   ricaricano sempre (`?t=<ora>`), perché cambiano su disco. Nella build l'indirizzo ha
   `?v=<versione>`: chi torna non riscarica la facciata.
5. **Una sola richiesta per `logos.csv`** (`LOGOS_CSV`, condivisa da `duomoLights.js` e
   `article.js`).
6. **I file della sequenza video** (`credits.svg`, `title_neons.svg`, `karaoke.srt`, il
   test di Range sull'mp3) si caricano solo dove c'è la sequenza (`index.html`, render), e
   **scrollama** non si carica più nell'articolo, che non lo usa.
7. **Facciata.** `svg/facade/facade.svg` (4,7 MB invece di 15,0) più 5 immagini esterne
   (0,6 MB). Dettagli nella sezione seguente.
8. **Font e librerie dal sito stesso.** Nessuna richiesta automatica a Google Fonts o a
   jsDelivr. Dettagli nella sezione «Font e librerie».

### La facciata (`scripts/optimize-facade.py`)

L'originale `svg/CARMINATI_REAL_forSVG copy_210213.svg` **resta nel repository** ed è la
fonte da modificare. Lo script ne ricava `svg/facade/facade.svg`.

- **Tracciati vettoriali:** identici. Lo script tocca solo gli attributi `href` delle
  `<image>`.
- **Le 6 immagini sopra i 4 KB** (dei 15 MB, 10,3 erano PNG in base64) diventano file
  esterni:
  - opache: JPEG qualità 92, senza sottocampionamento del colore;
  - con trasparenza: WebP qualità 92, alfa senza perdita.

  Le 3 minuscole (89–2345 byte) restano incorporate.
- **Cosa resta invariato:** ogni `<image>` mantiene `id`, `width`, `height`,
  `preserveAspectRatio` e posizione in `<defs>`. Pattern, trasformazioni dei `<use>`,
  clip, maschere, filtri e ordine dei livelli non cambiano. La geometria è quindi la stessa
  anche quando il file raster è più piccolo.
- **Ridimensionamento:** un'immagine più grande di quanto possa mai apparire viene
  ridotta a **5 pixel per unità SVG** del rettangolo che riempie. Una facciata larga quanto
  uno schermo 5K è di circa 4,5 px per unità. Interessa Benetton (1493 → 1275 px), la
  copertura del 1990 (1530 → 1275) e il rasoio Radimi (1401 → 274: è disegnato largo 55
  unità). Mai ingrandita.
- **La foto della piazza nell'SVG** (1376×768, «Generated Image…») **non è nella copia
  pubblicata.**
  - **Perché:** era il riferimento usato per allineare le insegne prima del video.
    `duomoLights.js` la nasconde su ogni pagina, ma il browser la scaricava comunque.
  - **Come:** lo script toglie il suo `<rect>`, il `<pattern>` e l'`<image>`
    (`DROP_RECTS`), solo dopo aver verificato che nient'altro li usi.
  - **Effetti:** nessuno sulla resa. Il `viewBox` è fisso e le misure dei bounding box
    riguardano le singole insegne.
  - **Resta nell'originale.**
  - **Non è un duplicato di `img/piazza_plate.jpg`:** stessa scena e stesse dimensioni, ma
    ritoccata. La differenza media è di 2–5 livelli su 255, la massima di 46.
- **Gli indirizzi delle immagini** sono relativi alla pagina, perché `duomoLights.js`
  inserisce l'SVG dentro l'HTML. Funzionano sia in locale sia sotto `/le-luci-in-duomo/`.

**Confronto visivo.** `render/compare-facade.mjs` fotografa lo stesso stato con la facciata
originale e con quella ottimizzata, a parità di anno, finestra e densità di pixel, con il
video fermo e le animazioni CSS sospese. `scripts/diff-screenshots.py` misura le differenze
e prepara le immagini affiancate. Un terzo scatto dell'originale («controllo») misura quanto
differiscono comunque due pagine identiche: le sequenze luminose guidate da JavaScript si
muovono. Risultati in [docs/misure-pubblicazione.md](misure-pubblicazione.md).

## Font e librerie

Il sito non fa più richieste automatiche ad altri domini: verificato con il log di rete di
Chrome su una visita completa, informative comprese.

### Librerie (`js/vendor/`)

| Libreria | Versione | Licenza | File |
|---|---|---|---|
| d3 | 7.9.0 | ISC | `js/vendor/d3@7.9.0/d3.min.js`, `LICENSE` |
| d3-simple-slider | 2.0.0 | BSD-3-Clause | `js/vendor/d3-simple-slider@2.0.0/d3-simple-slider.min.js`, `LICENSE` |

- **Provenienza:** gli stessi file che la pagina caricava da jsDelivr, scaricati
  dagli stessi indirizzi.
- **Integrità:** gli hash SRI già scritti in `articolo.html` (attributo `integrity`)
  coincidono, e restano: il browser rifiuta un file diverso da quella versione.
- **Licenze:** entrambe permettono la ridistribuzione con il loro testo, che sta accanto
  al file.
- **Pagina del video:** la vecchia `index.html` non è pubblicata e usa ancora i CDN.

### Font (`fonts/`)

Instrument Serif, Inter Tight, Newsreader, JetBrains Mono.

- **Licenza:** SIL Open Font License 1.1, nessuna con «Reserved Font Name». Testi in
  `fonts/licenses/<famiglia>/OFL.txt`, dal repository `google/fonts`.
- **Quali file:** `fonts/fonts.css` è il CSS che Google Fonts inviava a Chrome per
  l'indirizzo usato dalla pagina, con gli indirizzi dei file resi locali. Sono 53
  `@font-face` e 30 file woff2 (0,8 MB in tutto), con gli stessi `unicode-range`: il
  browser scarica solo i sottoinsiemi che servono, come prima.
- **Cosa non cambia:** stessi file, pesi, stili, asse ottico di Newsreader e
  `font-display: swap`.
- **Informative:** usano lo stesso CSS (`../fonts/fonts.css`). Le loro famiglie e i loro
  pesi sono un sottoinsieme di quelli dell'articolo.
- **Per aggiornare un font:** scaricare di nuovo il CSS da Google Fonts con lo stesso
  indirizzo e i file a cui punta, e sostituire `fonts/`.

## Favicon

Non c'è ancora: il browser la chiede da solo e riceve un 404. Verrà fornita dall'autore.

## Strumenti di misura

- **`render/measure.mjs <url>`** (Playwright con il Google Chrome installato, headless):
  - apertura, visita completa (scroll fino in fondo e tutte le foto in lightbox) e visita
    di ritorno, su desktop;
  - apertura su telefono con rete Slow 4G (1,6 Mbit/s, 150 ms) e Fast 4G (9 Mbit/s,
    60 ms).

  Byte trasferiti, richieste e tempi. `npm install` in `render/` la prima volta.
- **`render/compare-facade.mjs`** e **`scripts/diff-screenshots.py`:** il confronto visivo
  della facciata.
- **`render/compare-article.mjs <url> <before|after> <cartella>`:** screenshot delle parti
  luminose dell'articolo (desktop e telefono) e tempi di fotogramma (scroll, cambi d'anno
  rapidi, spegnimenti del 1973 interrotti), per confrontare due build con
  `scripts/diff-screenshots.py`. Perché bagliori e spegnimenti sono filtri SVG:
  [rendering-svg-webkit.md](rendering-svg-webkit.md).

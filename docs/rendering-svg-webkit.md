# Bagliori e spegnimenti su Safari e iPhone — filtri SVG

Perché i bagliori, le insegne dipinte e lo spegnimento del 1973 e del 1999 sono filtri SVG
e non filtri CSS, come sono fatti, e che cosa non va cambiato. Dicembre 2026, branch
`fix/svg-rendering-compatibility`, unito in `duomo-2026`.

**Decisione definitiva (3 dicembre 2026).** I filtri SVG calcolati dal vivo, con il raggio
pieno (come i CSS originali), sono l'implementazione dell'articolo standard: lo stesso
codice su desktop e su mobile, senza riconoscimento del dispositivo. Validata su iPhone
reale (sezione «Validazione su iPhone»). Il bagliore precalcolato in immagini resta un
esperimento del laboratorio e non entra nell'articolo.

## Il problema

WebKit — Safari e **tutti** i browser su iPhone, Chrome compreso — non disegna le funzioni
filtro CSS (`drop-shadow()`, `brightness()`, `grayscale()`, `saturate()`, `blur()`)
applicate agli **elementi interni** di un SVG. Le disegna sugli elementi HTML e sull'elemento
`<svg>` nel suo insieme. Accetta invece, anche sugli elementi interni, un filtro SVG
richiamato con `filter: url(#id)`.

Su iPhone quindi l'articolo non mostrava:

- il bagliore delle insegne (facciata, catalogo, figure tra i capitoli);
- la luminosità ridotta delle insegne dipinte;
- lo spegnimento del 1973 e del 1999: le insegne si fermavano ma restavano colorate;
- il bagliore di contorni, celle e nomi della treemap e degli archi della cronologia.

## Audit dei filtri

| Dove | Elemento | Prima | Ora |
|---|---|---|---|
| `css/style.css` `#Logos .glow-unit` | interno SVG | drop-shadow ×4 | filtro SVG per unità |
| `css/style.css` `#Logos .unlit` | interno SVG | brightness + saturate | filtro SVG condiviso |
| `css/style.css` `#logo-wall-grid .glow-unit` | interno SVG | drop-shadow ×2 | filtro SVG per unità |
| `css/style.css` `.timeBand`, `.timeBand__overlay` | interno SVG | drop-shadow ×2 | un filtro per livello di archi |
| `css/article.css` `body.facade-off #Logos` + transizione 0,9 s | interno SVG | grayscale + brightness | filtro SVG animato (`js/article.js`) |
| `css/article.css` `.logo-figure .glow-unit` | interno SVG | drop-shadow ×3 | filtro SVG per unità |
| `css/article.css` `.tm-tube`, `.tm-leaf`, `.tm-name` | interno SVG | drop-shadow | filtri SVG (per contorno, condiviso, per colore) |
| `css/article.css` `.backdrop` (sfocatura sotto i testi) | HTML | blur + brightness | invariato: funziona |
| `css/article.css` `.gallery__item img` | HTML | grayscale + brightness | invariato: funziona |
| `css/article.css` `.music__frame img` | HTML | drop-shadow | invariato: funziona |
| `css/article-v1.css` | — | — | versione precedente, non pubblicata: non toccata |

Nessun altro filtro è impostato da JavaScript. Nessun'altra incompatibilità WebKit trovata
nei file pubblicati (`backdrop-filter` ha già il prefisso `-webkit-`).

## Come è fatto

Tutto passa da un aiutante in `js/duomoLights.js` («Glow and dimming as SVG filters»):

- `svgFilter(id, build, region)` crea una definizione **una volta sola**, in un `<svg>`
  nascosto in fondo alla pagina; con una nuova regione aggiorna solo la regione.
- `setSvgFilter(el, value)` scrive la proprietà `filter` **solo se cambia**.
- `GLOW_LAYERS`: i livelli come erano nei CSS, `[raggio, opacità]` — facciata 4,
  catalogo e cronologia 2, figure 3.
- Un `drop-shadow(0 0 R colore)` CSS equivale a `feDropShadow stdDeviation="R"`: verificato
  pixel per pixel in Chrome. I livelli sono concatenati come in CSS, ognuno sul risultato del
  precedente.

Per area:

- **Facciata.** Ogni unità luminosa ha il suo filtro, colore `--glow-color`, con la regione
  adattata al suo riquadro più la portata del bagliore: nessun buffer più grande del
  necessario, nessun alone tagliato su un tubo sottile. Assegnato dopo le sequenze luminose,
  che ridefiniscono alcune unità (sarti).
- **Insegne dipinte.** Un filtro condiviso: luminosità 0,55, poi saturazione 0,85.
- **Catalogo e figure.** I cloni perdono i filtri della facciata **prima** di `uniquifyIds`,
  che altrimenti copierebbe ogni definizione in ogni tessera; poi ricevono i propri filtri,
  con le regioni misurate sulle unità della facciata (stessa geometria: le definizioni si
  riusano).
- **Spegnimento 1973 e 1999.** `setFacadeDim` in `js/article.js`: saturazione da 1 a 0 e
  luminosità da 1 a 0,22, con la curva `ease` di CSS in 900 ms, aggiornando due attributi
  del filtro a ogni frame solo durante la dissolvenza. Interrotta, torna indietro da dove è,
  nel tempo che serve, come una transizione CSS. A riposo, sul lato acceso, `#Logos` non ha
  filtri. Al caricamento la facciata compare già nello stato della sezione, senza
  dissolvenza, come prima. Le regole `facade-off` spengono i filtri inline con `!important`.
- **Cronologia circolare.** Archi e sovrapposizioni stanno in due livelli creati una volta,
  ciascuno con **un solo** filtro che fa brillare ogni arco nel suo colore (gli archi sono
  disegnati nel loro colore di bagliore). Ai cambi d'anno si ridisegnano gli archi, non i
  filtri.
- **Treemap.** Un filtro per contorno (regione adattata), uno per tutte le celle (stessa
  misura), uno per colore per i nomi; le regioni si aggiornano quando la treemap si
  ridispone, le definizioni non si ricreano.

## Lezioni dai test

1. **Non riscrivere mai un filtro che non cambia.** Un primo test, che riapplicava i filtri a
   ogni modifica del DOM (anno automatico, cronologia ridisegnata), andava a 4–13 fps su
   iPhone. Con i filtri scritti una volta: circa 30 fps, come senza bagliore.
2. **Il raggio CSS è la deviazione standard.** Il test «SVG pieno» del laboratorio usava
   R/2: alone largo la metà dell'originale. L'articolo usa R, per la parità col desktop, e
   con R è stato validato su iPhone: fluido, anche dopo alcuni minuti di uso.
3. Il bagliore precalcolato in immagini (branch `lab-facciata`, `render/bake-halos.mjs`)
   resta un esperimento documentato lì; non entra nell'articolo.

## Verifiche fatte (Chrome headless, `render/compare-article.mjs`)

Screenshot prima/dopo a 1440×900 (DPR 2) e 390×844 (DPR 3), con movimento ridotto e video
fermo; differenze con `scripts/diff-screenshots.py`:

- facciata, catalogo, figure, treemap, spegnimenti: sotto lo 0,6% dei pixel (treemap fino
  all'1,9%), quasi tutti sotto 8/255; spegnimenti 1973 e 1999 identici;
- cronologia: 4–5% dei pixel, mai oltre 28/255 — il bagliore ora è calcolato sull'insieme
  degli archi invece che arco per arco.

Tempi di fotogramma (desktop, A/B sulla stessa macchina):

| | prima | dopo |
|---|---|---|
| scroll di tutta la pagina, frame oltre 50 ms | 1 | 0 |
| 3 giri di anni 1945–1999 ogni 30 ms, frame oltre 50 ms | 0 | 0 |
| 12 ingressi e uscite dal 1973, metà interrotti, frame oltre 50 ms | 9 | 1 |
| filtri nella pagina, prima e dopo l'uso | 9 → 9 | 391 → 392 (la definizione dello spegnimento, creata al primo uso) |

Nessun errore in console; anche `index.html` (la pagina del video, usata per i render)
funziona con il nuovo codice.

## Validazione su iPhone (3 dicembre 2026)

Anteprima protetta del branch, aperta su iPhone reale. Tutto superato:

- bagliore della facciata, delle figure nel testo, del catalogo, della treemap e della
  cronologia circolare;
- fluidità della copertina e dello scorrimento, reattività dello slider degli anni,
  fluidità dopo alcuni minuti di uso;
- accensioni graduali delle insegne animate e sfarfallio;
- luminosità ridotta delle insegne dipinte;
- spegnimento del 1973 e del 1999;
- confronto visivo con il desktop.

Per le modifiche future a bagliori e filtri: aiutante di `js/duomoLights.js`, un filtro
scritto una volta per elemento, confronto con `render/compare-article.mjs` e verifica su un
iPhone reale (le misure headless valgono solo per confrontare due build).

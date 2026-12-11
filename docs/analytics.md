# Analytics — livello indipendente dal provider

Un'interfaccia unica per misurare come viene letto *Le luci in Duomo*, senza alcun servizio
esterno. Ci sono due adapter:
- l'**adapter di sviluppo**, con console e pannello di debug;
- l'adapter **`server`** di Research Analytics V1, che invia gli eventi della visita al
  nostro backend. Lì diventano contatori giornalieri:
  [research-analytics.md](research-analytics.md).

Questo documento descrive la tassonomia, che vale per entrambi.

## File

| File | Che cosa fa |
|---|---|
| `js/analytics-config.js` | La modalità (`auto`, `dev`, `off`) e il pannello di debug. |
| `js/analytics.js` | Il nucleo: la tassonomia (`EVENTS`), la validazione, `track()`, l'adapter di sviluppo, page view ed errori. Caricato nell'`<head>`, prima di tutto il resto. |
| `js/analytics-bindings.js` | Che cosa misura `articolo.html`: sezioni, tempo attivo, anni, insegne, foto, video, navigazione. Ascolta la pagina dall'esterno. |
| `js/participation.js` | Riporta da sé le tappe del sondaggio e dei contributi (poche righe, `track(...)`). |

Le visualizzazioni non chiamano mai l'analytics. Le uniche modifiche fatte per misurare
sono due attributi di dati: `data-analytics-section` sulle sezioni di `articolo.html` e
`data-sign` sulle insegne del catalogo (`js/duomoLights.js`).

## Modalità

`window.ANALYTICS_CONFIG.mode` in `js/analytics-config.js`:

- `"auto"` (predefinita): `dev` in locale, `off` su ogni pagina pubblicata. Una pagina
  pubblicata non misura niente, a meno che il build non abbia scritto `server`.
- `"dev"`: **solo in locale**. Eventi validati, scritti in console
  (`console.debug("[analytics]", …)`) e tenuti in memoria in `window.LuciAnalytics.log`
  (ultimi 500). Su una pagina pubblicata viene ignorato e diventa `off`.
- `"off"`: nessun ascolto, nessuna registrazione.
- `"server"`: Research Analytics V1. La pagina invia gli eventi della visita a
  `/api/analytics/events` con `sendBeacon`, al massimo due volte, quando viene nascosta
  o lasciata. La scrive in `js/analytics-config.js` solo il build
  (`MV_ANALYTICS_MODE=server`); nessun indirizzo la accende.
  [research-analytics.md](research-analytics.md).

**Locale o pubblicato** (`js/environment.js`). Sono locali una pagina `file://`,
`localhost` e `*.localhost`, `127.0.0.1`, `[::1]` e gli indirizzi di rete privata
(`10.x`, `172.16–31.x`, `192.168.x`: lo stesso Mac visto da un telefono di casa). Tutto il
resto è pubblicato, comprese le anteprime di Cloudflare Pages (`*.pages.dev`) e
`milanovisibile.com`. 

**Interruttori nell'indirizzo, solo in locale:**
- `?analytics=dev` e `?analytics=off` forzano la modalità;
- `?analytics-debug` apre il **pannello di debug** in basso a destra (anche con
  `debugPanel: true`). Il pannello elenca gli ultimi eventi; il pulsante **flush** invia
  subito i tempi per sezione, come quando si lascia la pagina.

Una pagina pubblicata ignora questi parametri: nessun indirizzo può accendere la modalità
di sviluppo online. Verificato da `render/check-modes.mjs`. Le etichette di campagna
`utm_*` invece sono dati e vengono lette ovunque.

## L'interfaccia

```js
LuciAnalytics.track(name, props)  // un evento, controllato contro EVENTS
LuciAnalytics.once(key, fn)       // fn solo la prima volta che si vede key (per visita)
LuciAnalytics.enabled             // false in modalità "off"
LuciAnalytics.mode                // "dev" | "off"
LuciAnalytics.log                 // gli eventi di questa visita, solo in "dev"
LuciAnalytics.EVENTS              // la tassonomia
LuciAnalytics.version             // la versione della tassonomia ("1.0")
LuciAnalytics.watchVideo(video)   // misura un <video data-analytics-video> aggiunto dopo
```

Ogni evento che arriva all'adapter ha la forma `{ name, props, v }`, dove `v` è la versione
della tassonomia.

Ogni evento deve stare in `EVENTS` con le sue proprietà, tutte obbligatorie salvo
`page_view.referrer_host` e i parametri `utm_*`.

- **Proprietà sconosciuta:** viene tolta.
- **Evento con un valore obbligatorio mancante o non valido:** non viene inviato affatto.
  Meglio niente che un dato sbagliato.
- **Proprietà facoltativa non valida** (`page_view.referrer_host` e i `utm_*`): viene
  tolta, e l'evento è inviato senza. Per esempio una visita con un referrer anomalo resta
  una visita, con `referrer=none`. Il server applica la stessa regola (B16: implementata in
  locale l'11 dicembre 2026, in vigore dal rilascio effettivo); prima si perdeva l'intera
  `page_view`.
- **Evento sconosciuto:** viene scartato.

In modalità `dev` ogni scarto è segnalato con un `console.warn`.

I valori ammessi sono solo questi:

- **Liste chiuse.**
- **Anni** tra 1945 e 1999.
- **Secondi.**
- **Identificativi brevi** `[a-z0-9_-]`, usati per cose pubbliche: una sezione, un'insegna,
  una foto, un file.
- **Codici d'errore predefiniti.**
- **Etichette di campagna** (`utm_*`) ripulite.

Nessun testo libero arriva all'adapter, nemmeno il messaggio di un errore.

## Versioni

`TAXONOMY_VERSION` in `js/analytics.js` (e nel suo specchio lato server,
`backend/modules/research-analytics/taxonomy.js`), oggi **1.1**. Va aumentata quando un evento o una
proprietà viene aggiunto, tolto o cambia significato:

- **Versione minore** (1.1): aggiunte compatibili, come un evento nuovo o un valore nuovo
  in una lista.
- **Versione maggiore** (2.0): un cambio di significato, o un evento o una proprietà
  rinominati o tolti.

Ogni evento porta la versione in `v`. Così, nel provider, i dati di versioni diverse si
possono separare. Le modifiche vanno annotate qui sotto.

| Versione | Data | Modifiche |
|---|---|---|
| 1.0 | 30 novembre 2026 | Prima versione. |
| 1.1 | 7 dicembre 2026 | Prima versione destinata alla pubblicazione, 23 eventi. `contrib_submit.files` passa a `0`, `1`, `2`, `3` (il limite è di 3 allegati); nuovo evento `contrib_file`. La 1.0 non è mai stata pubblicata: il server accetta solo la 1.1. |

## Tassonomia degli eventi

Nomi in `snake_case`, oggetto prima e azione dopo (`section_view`, `photo_open`). «Una
volta» vuol dire una volta per visita, cioè per caricamento della pagina. Nulla viene
salvato tra una visita e l'altra.

### Traffico

| Evento | Quando | Proprietà |
|---|---|---|
| `page_view` | Una volta, al caricamento. | `path` (senza query né hash), `referrer_host` (solo il dominio di provenienza, se esterno), `device` (`phone` < 720px, `tablet` < 1100px, `desktop`), `reduced_motion` (bool), `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` (solo se presenti) |

**Campagne (UTM).** Dall'indirizzo vengono letti **solo** i cinque parametri `utm_*`.
Nessun altro parametro viene letto (`ref`, `email`, `id` e qualunque altro).

Ogni valore viene:
- portato in minuscolo;
- con gli spazi sostituiti da trattini;
- tagliato a 40 caratteri.

Il valore viene **scartato** se contiene `@`, un indirizzo web o caratteri fuori da
`[a-z0-9_.+-]`. Così un'email finita per errore in `utm_content` non viene registrata.

### Lettura

| Evento | Quando | Proprietà |
|---|---|---|
| `section_view` | Una volta per sezione: la sezione resta sotto la metà della finestra per almeno **1 secondo**. Chi salta con il menu non «raggiunge» ciò che attraversa. | `section` |
| `section_time` | Quando la pagina viene nascosta o lasciata (o con *flush*): un evento per sezione, con i secondi accumulati da allora (minimo 2 secondi di visibilità). | `section`, `active_s`, `visible_s`, `bucket` (di `active_s`: `0-10s`, `10-30s`, `30-60s`, `1-3m`, `3-10m`, `10m+`) |

Le sezioni (`data-analytics-section`), nell'ordine della pagina:

1. `copertina`
2. `introduzione`
3. `foto-iniziali`
4. `poesia`
5. `facciata`
6. `collage`
7. `capitolo-1`
8. `categorie`
9. `capitoli-2-3`
10. `buio-1973`
11. `capitoli-4-5`
12. `spegnimento-1999`
13. `cronologia`
14. `capitolo-6`
15. `sondaggio`
16. `catalogo`
17. `archivio`
18. `contributi`
19. `video`
20. `crediti`

**Tempo di visibilità e tempo attivo.** Per ogni sezione ci sono due misure. Entrambe
contano solo la sezione sotto la metà della finestra, ed entrambe si fermano quando la
pagina è nascosta (`visibilitychange`, cioè un'altra scheda o lo schermo spento).

- **`visible_s`:** la sezione è sullo schermo, qualunque cosa faccia il lettore.
- **`active_s`:** in più, si ferma dopo **60 secondi** senza scroll, puntatore, tasti o
  tocchi, e riparte al primo gesto. Dei secondi d'attesa conta solo il tratto fino al
  limite.
  - Il limite sale a **180 secondi** mentre una foto è aperta nella lightbox o mentre
    suona un video avviato dal lettore. In quei momenti guardare senza muoversi è
    normale.

Perché 60 secondi bastano per i capitoli lunghi (stima):

- **Velocità di lettura:** una schermata di testo è di 150–250 parole, cioè circa 40–75
  secondi a 200–250 parole al minuto. Chi legge scorre quindi almeno una volta al minuto.
- **Citazioni lunghe:** la più lunga, Raboni, ha circa 90 parole.
- **Scarto residuo:** se c'è, lo mostra il confronto con `visible_s`. Un divario grande e
  frequente in una sezione dice che lì si legge o si guarda senza muoversi, e che il
  limite va rivisto.

Lo scroll non viene misurato a ogni fotogramma. Un `IntersectionObserver` dice quando
cambia la sezione, e i gesti aggiornano soltanto un orario. Una visita interrotta, per
esempio passando a un'altra scheda e poi tornando, invia più `section_time` per la stessa
sezione: **vanno sommati**.

### Esplorazione intenzionale

Contano solo i gesti del lettore. Restano esclusi gli anni impostati dalla passeggiata a
scorrimento, dall'autoplay della copertina e dagli spegnimenti del 1973 e del 1999, come
il passaggio casuale del mouse.

| Evento | Quando | Proprietà |
|---|---|---|
| `year_select` | Il lettore **rilascia** un controllo dell'anno: la barra d3 nel dock (`dock`), la barra nativa su telefono (`dock_range`), la barra della cronologia (`timeline`). Una volta per anno: misura gli *anni esplorati*, non ogni passo del trascinamento. | `year`, `control` |
| `sign_inspect` | Il puntatore resta su un'insegna per **600 ms**, oppure un tocco: archi della cronologia (`timeline`), catalogo (`catalog`), celle della treemap (`treemap`). Una volta per insegna e vista. | `sign` (il nome in `logos.csv`), `view` |
| `photo_open` | La lightbox mostra una foto: aperta dalla striscia iniziale (`strip`), dall'archivio (`archive`) o raggiunta con le frecce (`browse`). Una volta per foto. | `photo` (nome del file), `from` |
| `video_play` | Riproduzione di un `<video data-analytics-video="id">`, una volta per `trigger`. | `video`, `trigger` (`user`, `autoplay`) |
| `video_progress` | Al 25, 50 e 75%, una volta ciascuno per `trigger`. | `video`, `percent`, `trigger` |
| `video_complete` | Fine del video, una volta per `trigger`. | `video`, `trigger` |

**Avvio volontario o automatico.** Una riproduzione è `user` solo se il lettore ha premuto,
toccato o usato un tasto **sul video stesso** nei 1,5 secondi prima. Tutto il resto è
`autoplay`: l'attributo `autoplay`, uno script che lo avvia allo scorrimento, una ripresa
automatica.

`navigator.userActivation` non viene usato, perché direbbe «sì» anche dopo un clic
altrove nella pagina. Avanzamento e fine portano il `trigger` dell'ultima riproduzione.
Così il completamento dei video scelti dal lettore si separa da quello dei video partiti
da soli.

Il video degli MM non è ancora nella pagina. Quando ci sarà, basta l'attributo
`data-analytics-video="milan-me-bel-belee"` sul `<video>`. Per un video aggiunto dopo il
caricamento si usa `LuciAnalytics.watchVideo(elemento)`. Se arriva come embed (YouTube,
Vimeo) servirà un piccolo collegamento alla loro API che chiami gli stessi eventi con lo
stesso `trigger`. Il video di sfondo della facciata è automatico e resta escluso.

### Navigazione

| Evento | Quando | Proprietà |
|---|---|---|
| `nav_click` | Clic su un link interno (`#…`) della barra in alto (`topbar`), del menu a tendina su telefono (`sections_menu`), del menu Partecipa (`partecipa_menu`), del titolo nella barra (`brand`), dell'invito «Scorri» (`scroll_cue`). | `target` (l'ancora), `menu` |
| `outbound_click` | Clic su un link verso un altro sito. | `host` (solo il dominio) |
| `notice_open` | Clic su un link a un'informativa. | `doc` (`privacy`, `materiali`) |

### Sondaggio

La risposta scelta non viene mai registrata.

| Evento | Quando | Proprietà |
|---|---|---|
| `poll_answer_select` | Prima scelta di una risposta, una volta. Quale risposta non viene registrato. | — |
| `poll_submit` | Invio del voto. | — |
| `poll_result` | Esito dell'invio. | `outcome` (`ok`, `network`, `unavailable`, `disabled`, `rejected`) |

### Contributi

Né i testi, né i nomi, né le email, né i file entrano negli eventi. Di un allegato si
registra solo l'esito: mai il nome, la dimensione, il contenuto, l'identificativo o il
messaggio d'errore.

| Evento | Quando | Proprietà |
|---|---|---|
| `contrib_open` | Apertura di un modulo, una volta per modulo. | `path` (`materiale`, `ricordo`) |
| `contrib_close` | Chiusura con «Chiudi» senza inviare. | `path` |
| `contrib_invalid` | Un campo ferma l'invio: solo il **nome del campo**, una volta per campo. | `path`, `field` (`files`, `text`, `rights`, `email`, `consent`) |
| `contrib_submit` | Invio. | `path`, `mode` (`caricamento`, `segnalazione`, `testo` per i ricordi), `files` (`0`, `1`, `2`, `3`) |
| `contrib_result` | Esito dell'invio. | `path`, `outcome` |
| `contrib_file` | Ogni tentativo di aggiungere un allegato: rifiutato già nella pagina, oppure caricato (riuscito o no). Anche i «Riprova». | `outcome`: `ok`; `unsupported` (formato non accettato, dalla pagina o dal server); `too_large` (oltre 10 MB, dalla pagina o 413 dal server); `network`; `other` (servizio spento, limiti, altri rifiuti) |

### Condivisioni ed errori

| Evento | Quando | Proprietà |
|---|---|---|
| `share` | «Condividi la pagina» dopo il voto, riuscito. Un annullamento del foglio di condivisione non conta. | `context` (`poll`), `method` (`native`, `clipboard`, `manual` se resta solo il link da copiare) |
| `error` | Errore JavaScript, promessa rifiutata, immagine/video/script/foglio di stile che non si carica. Al massimo **5 per visita**, ciascuna combinazione una volta. | `kind` (`js`, `promise`, `resource`), `code`, `origin` |

**Errori: solo codici.** Il messaggio del browser e l'indirizzo del file vengono letti
nella pagina per scegliere una categoria, e **mai inviati**: potrebbero contenere
indirizzi, nomi o altro.

- **`code` per JavaScript e promesse:**
  - `type_error`, `reference_error`, `syntax_error`, `range_error`;
  - `network_error` (una richiesta fallita);
  - `abort_error`, `security_error`;
  - `other_error`.
- **`code` per le risorse:** `image`, `video`, `audio`, `script`, `stylesheet`,
  `other_resource`.
- **`origin`:**
  - `app` per i file del progetto (`js/`, `css/`, `svg/`, `img/`, `video/`, `audio/`, i
    dati);
  - `vendor` per le librerie e i font di terze parti ospitati sul sito (`js/vendor/`,
    `fonts/`);
  - `other` per tutto il resto, come le estensioni del browser o gli script iniettati.

  Le promesse sono `app` solo se lo stack mostra un nostro file.

## Deduplicazione

«Una volta» vale per la visita, cioè fino alla chiusura o al ricaricamento della pagina,
e solo in memoria. Ecco che cosa viene deduplicato e su quale chiave:

| Evento | Inviato | Chiave di deduplicazione |
|---|---|---|
| `page_view` | una volta | — (al caricamento) |
| `section_view` | una volta per sezione | `section` |
| `section_time` | **non deduplicato**: un evento per sezione a ogni uscita o pagina nascosta, con i secondi da allora | — (i pezzi si sommano) |
| `year_select` | una volta per anno | `year` (qualunque `control`: conta il primo) |
| `sign_inspect` | una volta per insegna e vista | `view` + `sign` |
| `photo_open` | una volta per foto | `photo` (qualunque `from`: conta il primo) |
| `video_play`, `video_complete` | una volta per video e trigger | `video` + `trigger` |
| `video_progress` | una volta per quarto, video e trigger | `video` + `percent` + `trigger` |
| `nav_click`, `outbound_click`, `notice_open` | **non deduplicati**: ogni clic | — |
| `poll_answer_select` | una volta | — |
| `poll_submit`, `poll_result` | ogni tentativo (un errore e poi un successo sono due tentativi) | — |
| `contrib_open` | una volta per modulo | `path` |
| `contrib_close` | ogni chiusura senza invio | — |
| `contrib_invalid` | una volta per campo e modulo | `path` + `field` |
| `contrib_submit`, `contrib_result` | ogni invio (si può inviare più di un contributo) | — |
| `contrib_file` | **non deduplicato**: ogni tentativo | — |
| `share` | ogni condivisione riuscita | — |
| `error` | una volta per combinazione, massimo 5 per visita | `kind` + `code` + `origin` |

## Che cosa non viene raccolto

- **Dati personali:** nessun nome, email, testo dei moduli, file o loro nomi.
- **Sondaggio:** nessuna risposta individuale e nessun identificativo di chi vota.
- **Tracciamento tra visite:** nessun identificativo di visitatore o sessione, nessun
  cookie e nessun `localStorage`. Le deduplicazioni valgono solo per la visita in corso.
- **Indirizzi:** nessun URL completo, né di provenienza né negli errori. Solo il dominio
  di provenienza, il percorso della pagina e i cinque `utm_*` ripuliti. Nessun altro
  parametro dell'indirizzo.
- **Messaggi d'errore:** nessuno. Solo codici predefiniti.
- **Movimenti:** né la posizione esatta dello scroll né i movimenti del mouse.

Le statistiche del provider (IP, user agent, paese) dipendono dal servizio scelto e vanno
descritte nell'informativa privacy, sezione «Statistiche di visita».

## Metriche che se ne ricavano

**Lettura**
- **Raggiungimento per sezione:** visite con `section_view` di una sezione / page view.
  Si può leggere come curva di abbandono lungo le 20 sezioni.
- **Sezione più lontana raggiunta:** l'ultima `section_view` in ordine di pagina.
- **Tempo attivo e di visibilità per sezione:** somma di `active_s` e di `visible_s` per
  sezione / visite che l'hanno raggiunta. Con Plausible, che non somma i numeri, si usa la
  distribuzione dei `bucket`.
- **Lettura o osservazione senza gesti:** il rapporto `active_s` / `visible_s` per
  sezione. Indica dove si guarda a lungo senza muoversi, e se il limite di 60 secondi va
  rivisto.
- **Tempo attivo totale:** somma di `active_s` di tutti i `section_time` della visita.
- **Campagne:** page view e raggiungimento delle sezioni per `utm_source`, `utm_medium`,
  `utm_campaign`.

**Esplorazione**
- **Uso dei controlli dell'anno:** quota di visite con almeno un `year_select`, e il
  `control` più usato.
- **Anni esplorati:** distribuzione di `year_select.year`, e numero medio di anni per
  visita che esplora.
- **Insegne consultate:** classifica di `sign_inspect.sign` per vista. Il confronto tra
  catalogo, cronologia e treemap dice quale vista invita di più a esplorare.
- **Fotografie:** classifica di `photo_open.photo`, quota di visite che aprono l'archivio,
  quota di foto viste con le frecce (`browse`).
- **Video:** play volontari (`trigger: user`) / visite che raggiungono la sezione
  `video`; completamento = `video_complete` / `video_play` con lo stesso `trigger`;
  abbandono ai quarti. Le partenze automatiche si contano a parte.

**Navigazione**
- **Uso dei menu:** quota di visite che usano la navigazione, per `menu`, e destinazioni
  più cercate (`target`).
- **Uscite e informative:** uscite verso LinkedIn e Instagram (`outbound_click.host`),
  aperture delle informative.

**Partecipazione**
- **Funnel del sondaggio:** raggiunge `sondaggio` → `poll_answer_select` → `poll_submit`
  → `poll_result: ok`. Gli errori si leggono per `outcome`.
- **Funnel dei contributi:** raggiunge `contributi` → `contrib_open` (per percorso) →
  `contrib_submit` → `contrib_result: ok`.
  - **Attriti:** `contrib_invalid` per campo, `contrib_close` come abbandono.
  - **Quanto si usa la sola segnalazione:** `contrib_submit.mode`.
  - **Caricamenti:** `contrib_file` per `outcome`. È la quota di tentativi falliti e il
    motivo. Il quarto file, che la pagina rifiuta perché si supera il limite di 3, non è
    un tentativo di caricamento e non viene contato.
- **Condivisioni:** `share` / voti riusciti, per metodo.

**Qualità**
- **Errori tecnici:** `error` per `kind`, `code` e `origin`, e visite con almeno un
  errore.

## Collegare un provider

**Non previsto.** Research Analytics usa l'adapter `server` e il nostro backend. Questa
sezione resta come riferimento storico.

L'adapter è un oggetto con `send({ name, props })`. Per collegare un servizio:

1. Includere lo script del provider nella pagina, come indicato dal provider.
2. In `js/analytics.js`, accanto a `createDevAdapter`, scrivere l'adapter e sceglierlo in
   base a `mode`.
3. Mettere `mode: "umami"` (o `"plausible"`) in `js/analytics-config.js`.
4. Aggiornare l'informativa privacy («Statistiche di visita»).

Esempi indicativi, da verificare sulla documentazione del provider al momento del
collegamento:

```js
// Umami: la page view la registra lo script da sé
function createUmamiAdapter() {
  return {
    name: "umami",
    send({ name, props }) {
      if (name === "page_view") return;
      window.umami && window.umami.track(name, props);
    },
    warn() {},
  };
}

// Plausible: idem; le proprietà vanno come stringhe e i numeri non si
// sommano, per questo section_time porta anche bucket
function createPlausibleAdapter() {
  return {
    name: "plausible",
    send({ name, props }) {
      if (name === "page_view") return;
      const stringProps = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, String(v)]));
      window.plausible && window.plausible(name, { props: stringProps });
    },
    warn() {},
  };
}
```

Da tenere presente:

- **Versione:** inviare `v` almeno con `page_view`, oppure come proprietà `tv` di ogni
  evento, per separare i dati quando la tassonomia cambia.
- **Page view e indirizzi:** entrambi gli script registrano la page view da soli,
  leggendo l'indirizzo della pagina. Prima del collegamento va verificato che cosa
  conservano della query string.
  - Se conservano più dei `utm_*`, l'adapter deve inviare la page view **a mano**, con un
    indirizzo ricostruito da `path` più i soli `utm_*` di `page_view`. Le opzioni sono la
    page view manuale di Plausible o l'esclusione della query di Umami, entrambe da
    verificare. Così l'attribuzione per campagna funziona senza raccogliere gli altri
    parametri.
  - `page_view` resta comunque utile per `device` e `reduced_motion`, come evento a parte.
- **Invio all'uscita:** `section_time` parte su `visibilitychange`/`pagehide`. L'adapter
  deve usare l'invio adatto all'uscita (`navigator.sendBeacon` o `keepalive`), che gli
  script di Umami e Plausible già usano.
- **Limiti del provider:** controllare quante proprietà per evento e quanti eventi
  personalizzati ammette il piano scelto. Qui le proprietà sono al massimo 4 per evento.

## Verifiche fatte (1 dicembre 2026, Chrome desktop)

**Con input reali (mouse e rotella):**
- **Scorrimento con la rotella:** le sezioni vengono raggiunte in ordine.
- **Link interni della barra:** si raggiunge solo la sezione d'arrivo, non quelle
  attraversate.
- **Trascinamento della barra della cronologia (1999 → 1962):** un solo `year_select`, al
  rilascio.
- **Trascinamento della barra d3 del dock:** l'anno registrato coincide con quello
  mostrato.
- **Mouse sugli archi della cronologia:** una sosta registra `sign_inspect`, un passaggio
  veloce no.

**Con eventi simulati:**
- **Tempi di visibilità e di attività**, compresi i limiti di 60 e 180 secondi. Per
  provarli l'orologio della pagina è stato spostato in avanti, perché i timer di una
  scheda in secondo piano vengono rallentati.
- **Pagina nascosta.**
- **Funnel di sondaggio e contributi.**
- **Errori, `utm_*` e trigger dei video.**

**Non verificato:**
- **Tocco reale:** gli strumenti di test inviano solo eventi del mouse, anche emulando un
  telefono. I percorsi `pointerType` `touch` sono provati con eventi simulati. Da
  ricontrollare su un telefono vero con `?analytics-debug`.

**Problema della pagina, non dell'analytics.** Al primo salto con un link interno verso
una sezione lontana, i contenuti sopra si allungano durante lo scorrimento animato: foto in
lazy loading senza dimensioni, catalogo costruito all'arrivo. La pagina si ferma così più in
alto della destinazione: «Catalogo» ha portato al capitolo 6. L'analytics registra
correttamente dove si trova il lettore.

## Verificare in locale

```bash
python3 serve.py 8743
```

Poi aprire `http://localhost:8743/articolo.html?analytics-debug` e guardare il pannello in
basso a destra, oppure la console filtrando per `[analytics]`. In console,
`LuciAnalytics.log` contiene gli eventi della visita.

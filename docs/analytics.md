# Analytics — livello indipendente dal provider

Un'interfaccia unica per misurare come viene letto *Le luci in Duomo*, senza alcun servizio
esterno. Oggi c'è solo un **adapter di sviluppo** (console e pannello di debug); domani si
collega Umami o Plausible scrivendo un adapter, senza toccare la pagina né le
visualizzazioni.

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

- `"auto"` (predefinita): `dev` in locale (`localhost`, `127.0.0.1`, `file://`), `off`
  altrove. Una pagina pubblicata per sbaglio non misura niente.
- `"dev"`: eventi validati, scritti in console (`console.debug("[analytics]", …)`) e
  tenuti in memoria in `window.LuciAnalytics.log` (ultimi 500).
- `"off"`: nessun ascolto, nessuna registrazione.

Dall'indirizzo: `?analytics=dev` o `?analytics=off` forzano la modalità;
`?analytics-debug` apre il **pannello di debug** in basso a destra (anche con
`debugPanel: true`). Il pannello elenca gli ultimi eventi. Il pulsante **flush** invia
subito i tempi per sezione, come quando si lascia la pagina.

## L'interfaccia

```js
LuciAnalytics.track(name, props)  // un evento, controllato contro EVENTS
LuciAnalytics.once(key, fn)       // fn solo la prima volta che si vede key (per visita)
LuciAnalytics.enabled             // false in modalità "off"
LuciAnalytics.mode                // "dev" | "off"
LuciAnalytics.log                 // gli eventi di questa visita, solo in "dev"
LuciAnalytics.EVENTS              // la tassonomia
```

Ogni evento deve stare in `EVENTS` con le sue proprietà, tutte obbligatorie salvo
`page_view.referrer_host`.

- **Proprietà sconosciuta:** viene tolta.
- **Evento con un valore mancante o non valido:** non viene inviato affatto. Meglio niente
  che un dato sbagliato.
- **Evento sconosciuto:** viene scartato.

In modalità `dev` ogni scarto è segnalato con un `console.warn`.

I valori ammessi sono solo questi:

- **Liste chiuse.**
- **Anni** tra 1945 e 1999.
- **Secondi.**
- **Identificativi brevi** `[a-z0-9_-]`, usati per cose pubbliche: una sezione, un'insegna,
  una foto, un file.
- **Messaggi d'errore ripuliti.**

Nessun testo libero arriva all'adapter.

## Tassonomia degli eventi

Nomi in `snake_case`, oggetto prima e azione dopo (`section_view`, `photo_open`). «Una
volta» vuol dire una volta per visita, cioè per caricamento della pagina. Nulla viene
salvato tra una visita e l'altra.

### Traffico

| Evento | Quando | Proprietà |
|---|---|---|
| `page_view` | Una volta, al caricamento. | `path` (senza query né hash), `referrer_host` (solo il dominio di provenienza, se esterno), `device` (`phone` < 720px, `tablet` < 1100px, `desktop`), `reduced_motion` (bool) |

### Lettura

| Evento | Quando | Proprietà |
|---|---|---|
| `section_view` | Una volta per sezione: la sezione resta sotto la metà della finestra per almeno **1 secondo**. Chi salta con il menu non «raggiunge» ciò che attraversa. | `section` |
| `section_time` | Quando la pagina viene nascosta o lasciata (o con *flush*): un evento per sezione, con i secondi **attivi** accumulati da allora (minimo 2). | `section`, `seconds`, `bucket` (`0-10s`, `10-30s`, `30-60s`, `1-3m`, `3-10m`, `10m+`) |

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

**Tempo attivo.** Il tempo conta solo per la sezione sotto la metà della finestra, e solo
se:

- **la pagina è visibile:** scheda in primo piano, `visibilitychange`;
- **il lettore non è inattivo:** dopo **60 secondi** senza scroll, puntatore, tasti o
  tocchi il conteggio si ferma, e riparte al primo gesto. Dei 60 secondi di attesa si
  conta solo il tratto fino al limite.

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
| `video_play` | Prima riproduzione di un `<video data-analytics-video="id">`. | `video` |
| `video_progress` | Al 25, 50 e 75%, una volta ciascuno. | `video`, `percent` |
| `video_complete` | Fine del video, una volta. | `video` |

Il video degli MM non è ancora nella pagina. Quando ci sarà, basta l'attributo
`data-analytics-video="milan-me-bel-belee"` sul `<video>`. Se arriva come embed (YouTube,
Vimeo) servirà un piccolo collegamento alla loro API che chiami gli stessi tre eventi. Il
video di sfondo della facciata è automatico e resta escluso.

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

Né i testi, né i nomi, né le email, né i file entrano negli eventi.

| Evento | Quando | Proprietà |
|---|---|---|
| `contrib_open` | Apertura di un modulo, una volta per modulo. | `path` (`materiale`, `ricordo`) |
| `contrib_close` | Chiusura con «Chiudi» senza inviare. | `path` |
| `contrib_invalid` | Un campo ferma l'invio: solo il **nome del campo**, una volta per campo. | `path`, `field` (`files`, `text`, `rights`, `email`, `consent`) |
| `contrib_submit` | Invio. | `path`, `mode` (`caricamento`, `segnalazione`, `testo` per i ricordi), `files` (`0`, `1`, `2-5`, `6-10`) |
| `contrib_result` | Esito dell'invio. | `path`, `outcome` |

### Condivisioni ed errori

| Evento | Quando | Proprietà |
|---|---|---|
| `share` | «Condividi la pagina» dopo il voto, riuscito. Un annullamento del foglio di condivisione non conta. | `context` (`poll`), `method` (`native`, `clipboard`, `manual` se resta solo il link da copiare) |
| `error` | Errore JavaScript, promessa rifiutata, immagine/video/script che non si carica. Al massimo **5 per visita**, ciascuno una volta. | `kind` (`js`, `promise`, `resource`), `source` (solo il nome del file), `message` (≤ 120 caratteri, senza URL né numeri lunghi) |

## Che cosa non viene raccolto

- **Dati personali:** nessun nome, email, testo dei moduli, file o loro nomi.
- **Sondaggio:** nessuna risposta individuale e nessun identificativo di chi vota.
- **Tracciamento tra visite:** nessun identificativo di visitatore o sessione, nessun
  cookie e nessun `localStorage`. Le deduplicazioni valgono solo per la visita in corso.
- **Indirizzi:** nessun URL completo, né di provenienza né negli errori. Solo il dominio
  di provenienza e il percorso della pagina.
- **Movimenti:** né la posizione esatta dello scroll né i movimenti del mouse.

Le statistiche del provider (IP, user agent, paese) dipendono dal servizio scelto e vanno
descritte nell'informativa privacy, sezione «Statistiche di visita».

## Metriche che se ne ricavano

**Lettura**
- **Raggiungimento per sezione:** visite con `section_view` di una sezione / page view.
  Si può leggere come curva di abbandono lungo le 20 sezioni.
- **Sezione più lontana raggiunta:** l'ultima `section_view` in ordine di pagina.
- **Tempo attivo per sezione:** somma dei `seconds` per sezione / visite che l'hanno
  raggiunta. Con Plausible, che non somma i numeri, si usa la distribuzione dei `bucket`.
- **Tempo attivo totale:** somma di tutti i `section_time` della visita.

**Esplorazione**
- **Uso dei controlli dell'anno:** quota di visite con almeno un `year_select`, e il
  `control` più usato.
- **Anni esplorati:** distribuzione di `year_select.year`, e numero medio di anni per
  visita che esplora.
- **Insegne consultate:** classifica di `sign_inspect.sign` per vista. Il confronto tra
  catalogo, cronologia e treemap dice quale vista invita di più a esplorare.
- **Fotografie:** classifica di `photo_open.photo`, quota di visite che aprono l'archivio,
  quota di foto viste con le frecce (`browse`).
- **Video:** play / visite che raggiungono la sezione `video`; completamento =
  `video_complete` / `video_play`; abbandono ai quarti.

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
- **Condivisioni:** `share` / voti riusciti, per metodo.

**Qualità**
- **Errori tecnici:** `error` per tipo e file, e visite con almeno un errore.

## Collegare un provider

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

- **Page view:** entrambi la registrano da soli. `page_view` resta utile solo in `dev`, o
  per `device` e `reduced_motion`. Si può inviarla come evento a parte, oppure tralasciarla.
- **Invio all'uscita:** `section_time` parte su `visibilitychange`/`pagehide`. L'adapter
  deve usare l'invio adatto all'uscita (`navigator.sendBeacon` o `keepalive`), che gli
  script di Umami e Plausible già usano.
- **Limiti del provider:** controllare quante proprietà per evento e quanti eventi
  personalizzati ammette il piano scelto. Qui le proprietà sono al massimo 4 per evento.

## Verificare in locale

```bash
python3 serve.py 8743
```

Poi aprire `http://localhost:8743/articolo.html?analytics-debug` e guardare il pannello in
basso a destra, oppure la console filtrando per `[analytics]`. In console,
`LuciAnalytics.log` contiene gli eventi della visita.

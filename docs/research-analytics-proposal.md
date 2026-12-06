# Research Analytics: proposta architetturale (da discutere)

6 dicembre 2026. Punto 3 della roadmap. **Nessuna implementazione** prima della
decisione.

Si parte da ciò che esiste già:
- la tassonomia 1.0 e il tracciamento locale ([analytics.md](analytics.md));
- l'infrastruttura collaudata con Participation e Contributions: Pages Functions,
  Hyperdrive, uno schema PostgreSQL per modulo, interruttore e marcatore d'ambiente;
- i vincoli fissati: piani Free, privacy by design, nessuna profilazione, nessun cookie
  o identificativo persistente, banner-free subordinatamente all'audit (B6), massima
  semplicità.

## 0. In sintesi

**Proposta:** nessun evento conservato singolarmente. La pagina invia gli eventi della
tassonomia già validati, in piccoli lotti all'uscita (`sendBeacon`). Il Worker li
valida di nuovo e il database li somma subito in **contatori giornalieri**: chiave
`giorno × evento × valore`.

Ne segue che:
- non si conserva nessuna riga per visita o per evento, nessun orario più fine del
  giorno e nessun identificativo;
- non servono una tabella grezza da ripulire né una retention per gli eventi individuali;
- le analisi sono query sui contatori;
- l'infrastruttura è quella che c'è già: lo schema `research_analytics`, il ruolo, la
  rotta prevista `POST /api/analytics/events`. Niente servizi nuovi, niente script di
  terzi.

Il prezzo: non si possono collegare tra loro gli eventi di una stessa visita (§ 5). Le
poche domande che lo richiedono si coprono calcolando il dato **nella pagina** e
inviandolo come un evento in più, a bande (§ 4.3). Resta un'opzione da decidere.

## 1. Punto di partenza

| Elemento | Stato |
|---|---|
| Tassonomia 1.0 | 24 eventi; valori solo da liste chiuse, anni, secondi, identificativi pubblici, codici d'errore, `utm_*` ripuliti; nessun testo libero; al massimo 4 proprietà per evento |
| Deduplicazione | «una volta per visita», solo in memoria, per gli eventi che misurano una presenza (`section_view`, `year_select`, `photo_open`, …). Per questo i conteggi giornalieri **sono già conteggi di visite** |
| Modalità | `dev` (console e pannello) solo in locale; `off` su ogni pagina pubblicata. Nessun adapter remoto |
| Invio all'uscita | `section_time` parte su `visibilitychange` / `pagehide`; manca solo l'adapter |
| Backend | schema, owner, ruolo `mv_research_analytics_backend` (limite 4 connessioni), binding `HYPERDRIVE_RESEARCH_ANALYTICS`, interruttore `research_analytics`: solo fondamenta, nessuna rotta |
| Bozza precedente | `supabase/proposals/0001_modules_draft.sql`: tabella di **eventi grezzi** con `props` jsonb e retention da decidere (13 mesi). Questa proposta la sostituisce (§ 3) |

## 2. Domande di ricerca

Il primo punto da discutere: **cosa vogliamo sapere**. Le domande sotto sono quelle a
cui la tassonomia attuale permette già di rispondere. Ciascuna indica i dati che usa.

**A. Lettura**
1. Fin dove si arriva? Raggiungimento delle 20 sezioni (`section_view`) rispetto alle
   visite (`page_view`): la curva di abbandono.
2. Dove ci si ferma a leggere o a guardare? Tempo attivo e di visibilità per sezione
   (`section_time`: somme e bande).
3. Il racconto funziona allo stesso modo su telefono e su desktop? Le stesse misure, per
   `device`.

**B. Esplorazione**
4. Quanto si usano i controlli dell'anno, e quali anni attirano (`year_select`)?
5. Quali insegne interessano, e in quale vista (`sign_inspect`: catalogo, cronologia,
   treemap)?
6. Quali fotografie si aprono, e da dove (`photo_open`)?
7. I video si guardano per scelta e fino in fondo (`video_*` per `trigger`)?

**C. Partecipazione**
8. Quanti di chi arriva al sondaggio scelgono, inviano e riescono? (funnel
   `section_view: sondaggio` → `poll_answer_select` → `poll_submit` → `poll_result`). La
   risposta non c'è mai.
9. Dove si inceppano i contributi? (`contrib_open` → `contrib_submit` →
   `contrib_result`; `contrib_invalid` per campo; `contrib_close`)
10. Si condivide dopo il voto, e come (`share`)?

**D. Provenienza**
11. Da dove arrivano i lettori? (`page_view.referrer_host`, `utm_*`)

**E. Qualità**
12. Ci sono errori tecnici, su quali dispositivi? (`error` per `kind`, `code`, `origin`)
13. Quanti lettori chiedono meno animazioni (`reduced_motion`)?

**Domande che il disegno esclude di proposito:**
- chi torna e quante volte;
- il percorso individuale nella pagina;
- la risposta al sondaggio di chi ha letto cosa;
- l'ora di lettura;
- la posizione geografica;
- qualunque dato demografico.

## 3. Tre opzioni a confronto

| | A. Eventi grezzi (bozza 0001) | **B. Contatori giornalieri (proposta)** | C. Servizio esterno (Umami, Plausible, Cloudflare Web Analytics) |
|---|---|---|---|
| Cosa resta nel database | una riga per evento, con il minuto | una riga per `giorno × evento × valore`, con un numero e due somme | nulla da noi; i dati stanno dal fornitore |
| Collegamento tra eventi della stessa visita | possibile solo con un identificativo di visita, che escludiamo; senza, nessuno | nessuno | dipende dal fornitore (di solito un hash giornaliero di IP e user agent) |
| Privacy e audit | righe individuali (anche se anonime) e orario: da giustificare, da cancellare | solo aggregati per giorno: il caso più semplice per l'esenzione | terza parte, script esterno, trasferimenti: una scheda propria, probabilmente un'informativa più lunga |
| Retention | obbligatoria (job di cancellazione) | facoltativa: gli aggregati non sono dati personali | del fornitore |
| Flessibilità | massima: domande nuove sui dati vecchi | le domande devono stare nella tassonomia prima di raccogliere | limitata agli strumenti del fornitore; eventi personalizzati spesso a pagamento o limitati |
| Costi | Free | Free | Cloudflare Web Analytics è gratuito ma non ha eventi personalizzati; Umami Cloud e Plausible hanno soglie o costi. Self-hosting: servizi in più |
| Componenti nuovi | job di retention | nessuno | script, account, adapter |

**Proposta: B.** È l'opzione più semplice che risponde alle domande della § 2, e
anche la più difendibile all'audit. La flessibilità persa di A conta poco: la
tassonomia è chiusa e versionata, e una domanda nuova si aggiunge con un evento nuovo
(versione minore). C contraddice «nessun servizio esterno» e non aggiunge nulla che ci
serva.

## 4. Il disegno proposto

### 4.1 Nella pagina

- **Nuova modalità `server`** in `js/analytics-config.js`. `auto` la sceglie solo sulle
  pagine pubblicate costruite per la produzione o per lo staging, decise nel build come
  per il sondaggio (`MV_POLL_MODE`). Nessun parametro dell'indirizzo può accenderla.
  Resta l'interruttore nel database.
- **Un adapter `server`** accanto a quello di sviluppo, con questo comportamento:
  - accumula in memoria gli eventi già validati della visita;
  - li invia con `navigator.sendBeacon` a `visibilitychange: hidden` e `pagehide`, cioè
    dove oggi parte `section_time`;
  - a ogni invio manda solo gli eventi nuovi, quindi gli invii si sommano senza doppi
    conteggi;
  - un lotto contiene al massimo 50 eventi e 8 KB;
  - ogni visita fa al massimo **4 invii**: oltre, gli eventi si scartano in silenzio;
  - nessun nuovo tentativo, nessuna coda persistente: un lotto perso è perso.
- **Contesto del lotto:** `v` (versione della tassonomia), `device` (`phone`, `tablet`,
  `desktop`) e `rate` (campionamento, § 6). Nessun altro dato del browser.
- **Nessuno storage:** niente cookie, `localStorage` o `sessionStorage`; nessun
  identificativo di visita, nemmeno in memoria. Le deduplicazioni restano quelle di oggi.

### 4.2 Nel Worker

`POST /api/analytics/events`, con lo stesso schema degli altri moduli:
- controllo dell'host, `MV_ENV` e interruttore `research_analytics`;
- validazione contro **la stessa tassonomia** della pagina. Oggi `EVENTS` vive in
  `js/analytics.js`; la si sposta in un file di dati condiviso (`analytics-taxonomy.json`
  o un modulo comune), da cui leggono pagina e backend, così non possono divergere;
- un evento non valido si scarta; un lotto malformato si rifiuta per intero (400);
- la risposta è `204`, senza corpo né cookie;
- log a codici chiusi, come per gli altri moduli: mai le proprietà degli eventi;
- l'IP e lo user agent della richiesta non vengono letti né registrati dal codice.

### 4.3 Nel database

Una sola tabella e una sola funzione applicativa:

```
research_analytics.daily_counts
  day          date      -- giorno a Roma, deciso dal database (nessun orario dal browser)
  v            text      -- versione della tassonomia
  device       text      -- phone | tablet | desktop
  name         text      -- l'evento
  key          text      -- i valori delle proprietà, in forma canonica (es. "section=poesia")
  n            bigint    -- quante volte
  active_s     bigint    -- solo section_time: somma
  visible_s    bigint    -- solo section_time: somma
  synthetic    boolean   -- deciso dal trigger, come negli altri moduli
  primary key (day, v, device, name, key)
```

- `research_analytics.record(p_env, p_batch jsonb)` fa i controlli abituali: per primo
  l'identità (`session_user`), poi il marcatore, poi l'interruttore. Quindi esegue un
  **upsert additivo** per riga: `on conflict … do update set n = n + excluded.n`. È
  atomico per costruzione (lezione § 2), senza letture preventive.
- **Limite giornaliero atomico** sugli invii accettati, per esempio 200.000 eventi al
  giorno, con lo stesso schema del limite dei voti. Protegge il database da un'ondata o
  da un abuso, non le richieste al Worker (§ 6).
- **Proprietà a cardinalità aperta:** nessuna. Ogni valore viene da una lista chiusa o
  da un insieme pubblico e finito: 20 sezioni, 55 anni, le insegne di `logos.csv`, le
  foto dell'archivio. Fanno eccezione i `utm_*` e `referrer_host`: per non far crescere
  le chiavi senza limite, oltre i primi 50 valori distinti del giorno si contano come
  `other`.
- **Dimensioni:** prevedibilmente qualche migliaio di righe al giorno nei giorni di
  picco, qualche decina di righe nei giorni quieti. Qualche MB l'anno: nessun problema
  con i 500 MB di Supabase Free.

**Facoltativo: legami «dentro la visita», calcolati nella pagina.** Alcune domande
uniscono due fatti della stessa visita. Per esempio «chi vota, quanto ha letto?» oppure
«qual è la sezione più lontana raggiunta?». Senza identificativo il database non può
collegarli. Li può collegare la pagina, che conosce la sua visita, mandando un solo
evento di riepilogo a bande. Un esempio:

| Evento (tassonomia 1.1) | Quando | Proprietà |
|---|---|---|
| `visit_summary` | una volta, al primo invio dopo 10 secondi di tempo attivo | `farthest` (ultima sezione raggiunta), `active_bucket` (tempo attivo totale, a bande), `explored` (bool: almeno un `year_select`, `sign_inspect` o `photo_open`), `participated` (`none`, `poll`, `contrib`, `both`) |

Sono 4 proprietà, tutte a bande. Il risultato resta un contatore giornaliero, non una
riga per visita. Da decidere: se serve, e quali incroci ammettere. Escluso in ogni caso
l'incrocio con la risposta al sondaggio.

### 4.4 Le analisi

Sono query aggregate sui contatori, prima nell'editor SQL e poi nella dashboard (punto 4
della roadmap). Ogni metrica di [analytics.md](analytics.md) («Metriche che se ne
ricavano») si ottiene come rapporto di somme. Esempi:

- **Raggiungimento** di una sezione = `n(section_view, section=x)` / `n(page_view)`,
  per giorno, settimana o periodo, e per `device`.
- **Tempo attivo medio** = `active_s(section_time, section=x)` /
  `n(section_view, section=x)`.
- **Funnel del sondaggio:** i quattro conteggi in fila. Gli eventi sono «una volta per
  visita», quindi ogni passo è un sottoinsieme del precedente.

**Soglia di pubblicazione:** in ogni vista condivisa fuori dal gruppo di lavoro, nessun
valore sotto 10 si mostra per un giorno singolo. Con pochi lettori un conteggio
giornaliero potrebbe raccontare il comportamento di una persona.

## 5. Cosa non si potrà sapere

- Quanti **lettori diversi**: si contano visite (caricamenti della pagina), non persone.
- Le **sequenze** dentro una visita, salvo i riepiloghi a bande della § 4.3.
- L'**ora** e il giorno della settimana oltre al giorno.
- Il **paese** o la città.
- Qualunque dato per **singola visita** o singolo lettore.

Questi limiti sono intenzionali: sono la ragione per cui il disegno resta
banner-free-compatibile.

## 6. Costi e budget delle richieste

- **Cloudflare Workers Free:** 100.000 richieste al giorno per l'account, condivise con
  Participation e Contributions. Gli asset statici di Pages non le consumano. Oltre il
  limite, le Functions **falliscono**: niente costi, ma anche voti e contributi
  bloccati fino al giorno dopo.
- **Stima:** 1–2 invii per visita, al massimo 4. Al limite, circa 30.000 visite al
  giorno con margine per gli altri moduli.
- **Protezioni:**
  1. **Campionamento nella pagina.** Il `rate` del lotto è una costante del build:
     predefinito 1, cioè tutte le visite. In un picco si abbassa con un rilascio, per
     esempio a 0,25. La scelta avviene per visita, con un numero casuale non
     conservato; i conteggi si riportano al totale dividendo per `rate`.
  2. **Massimo 4 invii per visita** (§ 4.1).
  3. **Interruttore nel database:** spegne la registrazione. Le richieste però arrivano
     comunque al Worker, quindi per fermarle davvero serve il campionamento a 0 o il
     modulo tolto da `MV_FEATURES`.
  4. **Priorità ai moduli di partecipazione:** se il budget è a rischio, si sacrificano
     prima gli analytics. Da scrivere nella procedura di monitoraggio (B11).
- **Hyperdrive Free:** una query per invio. Il limite giornaliero di query del piano
  Free va verificato sulla documentazione al momento dell'implementazione.
- **Supabase Free:** scritture e spazio trascurabili (§ 4.3).

Nessun costo aggiuntivo e nessun servizio a consumo.

## 7. Privacy e banner-free

Da riportare nella scheda di [backend-privacy-by-design.md](backend-privacy-by-design.md)
prima di implementare:

| Voce | Disegno |
|---|---|
| Cookie, storage | nessuno |
| Identificativi | nessuno, nemmeno temporaneo |
| Dati letti dal dispositivo | larghezza della finestra (ridotta a `device`) e preferenza `prefers-reduced-motion`, come oggi nella tassonomia |
| Dati conservati | solo contatori giornalieri, senza orario; nessuna riga individuale |
| IP, user agent | arrivano al Worker per il trasporto; mai letti, registrati o conservati dal codice |
| Terze parti | nessuna oltre all'infrastruttura già in uso (Cloudflare, Supabase UE) |
| Incroci | nessuno con il sondaggio, i contributi o altre fonti |
| Finalità | solo statistiche, per la ricerca e per migliorare la pagina |

**Da sottoporre all'audit (B6):**
- **Esenzione dal consenso.** Nessuna informazione viene archiviata sul dispositivo.
  L'invio di dati letti dal browser (larghezza, preferenza di movimento, eventi) va
  però valutato rispetto all'ambito dell'art. 122 del Codice privacy e dell'art. 5(3)
  ePrivacy, come lo interpretano le linee guida EDPB 2/2023 sull'ambito tecnico.
  L'impostazione aggregata e senza identificativi segue le condizioni del Garante (linee
  guida 2021) per gli strumenti statistici.
- **Informativa.** Una sezione «Statistiche di visita» che descriva il disegno.
- **Il caso dei pochi lettori:** la soglia di pubblicazione della § 4.4.

Questo documento non è una valutazione legale: il banner-free resta subordinato
all'audit.

## 8. Qualità dei dati e abusi

- **Bot.** Gli script automatici senza JavaScript non inviano nulla; quelli con
  JavaScript sì. Il dato va letto come visite di browser, non di persone.
- **Invii falsificati.** Chiunque può mandare lotti validi e gonfiare i contatori. Non
  si può impedire senza identificativi o verifiche, e Turnstile per gli analytics
  sarebbe sproporzionato. Si contiene con:
  - lotti piccoli e validati;
  - il limite giornaliero atomico;
  - il rate limiting al bordo, quando ci sarà (B4);
  - un controllo di plausibilità nella dashboard: un giorno con `section_time` senza
    `page_view` corrispondenti è sospetto.
- **Perdite.** Un lotto non inviato (rete, chiusura brusca su iOS) è perso, e ciò
  sottostima di poco i passi finali. Lo stesso vale per qualunque strumento basato su
  `sendBeacon`.
- **Versioni.** Ogni contatore porta `v`, quindi i dati di tassonomie diverse si
  separano.

## 9. Ambienti e collaudo

- Stesso metodo degli altri moduli:
  - marcatore d'ambiente;
  - dati sintetici per costruzione in development e staging;
  - interruttore spento fino all'autorizzazione;
  - Hyperdrive proprio (limite 5) sotto il ruolo, che va portato da 4 a **6**
    connessioni come gli altri;
  - collaudo in staging con fotografia e ripristino.
- **Test da avere:**
  - stessa tassonomia nella pagina e nel backend;
  - un evento non valido viene scartato;
  - nessun campo fuori tassonomia arriva al database;
  - upsert additivo sotto **concorrenza reale**;
  - limite giornaliero atomico;
  - massimo 4 invii per visita;
  - nessun cookie o storage nel browser;
  - campionamento corretto;
  - `pagehide` su Safari iOS (telefono vero).

## 10. Decisioni da prendere

1. **Le domande di ricerca** (§ 2): quali tenere, quali aggiungere, quali escludere.
2. **Modello dei dati:** contatori giornalieri (B, proposto) o eventi grezzi (A).
3. **Riepilogo della visita** (§ 4.3): se serve, e con quali proprietà e incroci.
4. **Dimensioni dei contatori:** solo `device` (proposto) oppure anche la provenienza
   (`utm_source` / `referrer_host`) su tutti gli eventi. In questo secondo caso le righe
   si moltiplicano e si possono rifare le analisi di lettura per campagna.
5. **Giorno:** fuso di Roma (proposto) o UTC.
6. **Conservazione dei contatori:** senza scadenza (sono aggregati) oppure per la durata
   del progetto di ricerca, con un'esportazione finale.
7. **Soglia di pubblicazione** (§ 4.4): 10, o un altro valore.
8. **Ordine:** prima la scheda privacy e la parte di audit su questo disegno, poi
   l'implementazione.

Dopo la decisione, si procede come per Contributions:
1. tassonomia condivisa e versione 1.1, se serve;
2. migration con test;
3. rotta e adapter;
4. test locali e nel browser;
5. piano di staging;
6. collaudo.

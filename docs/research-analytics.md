# Research Analytics V1

Implementato in locale il 7 dicembre 2026; collaudato in staging il 10 e l'11 dicembre,
poi dati di prova cancellati e modulo spento ([piano](research-analytics-staging-plan.md)
§ 7); non ancora in produzione.
Proposta approvata: [research-analytics-proposal.md](research-analytics-proposal.md).
Tassonomia degli eventi: [analytics.md](analytics.md). Privacy:
[backend-privacy-by-design.md](backend-privacy-by-design.md), scheda «Research
Analytics». Collaudo: [research-analytics-staging-plan.md](research-analytics-staging-plan.md).

**Finalità:** valutare l'efficacia dell'esperienza digitale e produrre conoscenza
sull'interesse del pubblico verso la storia e la memoria visiva di Milano. È un piccolo
osservatorio permanente di *Le luci in Duomo*, non un sistema di web analytics
generico.

**Principio:** ricchezza delle informazioni, povertà dell'infrastruttura.

**Componente trasversale.** Research Analytics va considerata in ogni modifica
funzionale, frontend o UX, su tutti i branch, compresi `lab-facciata` e la futura
esperienza immersiva mobile: impatto sugli eventi esistenti, non regressione con i test,
eventuali nuove domande di ricerca, estensioni della tassonomia proposte prima di
implementarle, principi di privacy invariati, frontend, backend, test e documentazione
allineati. Non vuol dire tracciare ogni nuova interazione: ogni dato risponde a una
domanda concreta. La regola completa è nel [CLAUDE.md](../CLAUDE.md) del repository.

## 1. Come funziona

```
pagina (js/analytics.js, modalità "server")
  eventi della tassonomia 1.1, validati nella pagina, tenuti in memoria
  → alla 1ª e alla 2ª volta che la pagina viene nascosta o lasciata: sendBeacon
POST /api/analytics/events      { v: "1.1", events: [...] }  (text/plain, ≤ 100 eventi)
  → middleware comune: origine, host, MV_ENV, configurazione
  → MV_FEATURES contiene research_analytics? altrimenti 503, nessuna query
  → ogni evento rivalidato contro la tassonomia (taxonomy.js); i non validi scartati
  → il lotto ridotto a righe (evento, chiave), sorgenti ridotte a valori ammessi
  → UNA chiamata: research_analytics.record(ambiente, versione, righe)
Hyperdrive dedicato → PostgreSQL, login mv_research_analytics_backend
  → identità (session_user) → marcatore d'ambiente → interruttore
  → upsert additivo nei contatori del giorno (Europe/Rome)
  → 204, nessun corpo, nessun cookie
```

| Parte | File |
|---|---|
| Pagina | `js/analytics.js` (adapter `server`), `js/analytics-config.js` (modalità), `js/analytics-bindings.js` (invariato) |
| Build | `scripts/build.py`: `MV_ANALYTICS_MODE=server` scrive la modalità; su Pages solo dal branch di staging |
| Endpoint | `functions/api/analytics/events.js` → `backend/modules/research-analytics/routes.js` |
| Tassonomia lato server | `backend/modules/research-analytics/taxonomy.js`: specchio di `EVENTS` della pagina, confrontato valore per valore da un test (RA1) |
| Sorgenti | `backend/modules/research-analytics/sources.js`: categorie di referrer e valori UTM ammessi |
| Database | migration `20261207090000_research_analytics_core.sql` |

**Modalità della pagina:**
- `auto`: `dev` in locale, `off` online.
- `server`: solo se scritta dal build. Nessun parametro dell'indirizzo la accende; in
  locale `?analytics=off` la spegne.
- In `off` la pagina non ascolta nulla e non invia nulla.

**Invii:**
- Al massimo **2 per visita**: alla prima e alla seconda volta che la pagina viene
  nascosta (`visibilitychange`) o lasciata (`pagehide`). Prima di ogni invio i tempi per
  sezione in corso vengono chiusi (`analytics:flush`).
- Ogni invio porta solo gli eventi nuovi: la coda si svuota a ogni invio, quindi nessun
  evento già trasmesso dalla stessa pagina viene contato di nuovo (verificato da BA1:
  nessun evento ripetuto tra i due invii, e i contatori nel database uguali agli eventi
  inviati). Dopo il secondo, gli eventi si scartano.
- Nessun nuovo tentativo, nessuna coda, nulla salvato nel browser.
- Durante la lettura non parte nessuna richiesta.

## 2. Il modello dei dati

```
research_analytics.settings      marcatore d'ambiente, interruttore, max_keys_per_day (3000)
research_analytics.daily_counts  day · v · name · key → n, seconds
research_analytics.export        vista per l'esportazione (solo owner)
```

- **`day`:** il giorno a Roma, ora legale compresa, deciso dal database.
- **`v`:** la versione della tassonomia.
- **`key`:** le proprietà dell'evento, ordinate, nella forma `nome=valore` separate da
  `;`. Due eccezioni:
  - **`page_view`** si conta una volta intero (chiave vuota) e una volta per ciascuna
    proprietà presa da sola, senza incroci: `path`, `device`, `reduced_motion`,
    `referrer`, ogni `utm_*` presente;
  - **`section_time`** ha come chiave `section=<id>`; `seconds` somma `active_s`.
    `visible_s` e `bucket` non si conservano.
- **Referrer:** si conserva solo la categoria (`google`, `instagram`, `corriere`,
  `gmail`, …), `none` senza referrer, `other` per il resto. Un host vale per il suo
  dominio e i sottodomini, e vince la **prima** regola dell'elenco: le etichette
  specifiche (`gmail`, `google_news`, `gemini`) stanno prima di `google`, e un test (RA5b)
  impedisce che un dominio sia catturato da un'etichetta precedente. Elenco completo in
  `sources.js`.
  **`none` significa provenienza sconosciuta o assente, non necessariamente traffico
  diretto.** Include un indirizzo digitato o un segnalibro, ma anche i link aperti da
  app che non inviano referrer (WhatsApp, Telegram, molte app di posta, i browser
  interni dei social), le pagine con politiche che lo tolgono e il passaggio da un'altra
  pagina dello stesso host. Per distinguere quel traffico servono i link con UTM.
- **UTM:** solo i valori elencati in `sources.js`, il resto è `other`. Per una nuova
  campagna si aggiunge il valore e si rilascia. Alcuni valori che le piattaforme
  aggiungono da sole hanno un alias fisso (`utm_source=chatgpt.com` → `chatgpt`): nel
  database arriva solo l'etichetta.
- **Classificazioni ampliate con B16, tassonomia sempre 1.1** (implementazione locale
  l'11 dicembre 2026; in vigore dal **rilascio effettivo**, la cui data si registra in B16
  nella checklist): 21
  etichette di referrer nuove (testate, riviste, istituzioni milanesi, posta, assistenti,
  aggregatori); `utm_source` +19 valori, `utm_medium` +6, `utm_campaign` `launch`.
  **I contatori già registrati non vengono riclassificati:** una riga `other` di prima
  resta `other`. Un confronto fra periodi a cavallo del rilascio deve tenerne conto.
  Eventi e proprietà non cambiano, quindi la versione resta 1.1.
- **Proprietà facoltativa non valida** (`referrer_host`, `utm_*`): pagina e server la
  tolgono e contano l'evento (prima si perdeva l'intera `page_view`). Il valore non
  valido non viene mai conservato.
- **Limite di chiavi per giorno:** quando il giorno ha già 3.000 righe, una chiave mai
  vista quel giorno finisce in `overflow`. Protegge lo spazio da eventi inventati con
  valori sempre nuovi.
  - **Sotto concorrenza è approssimato, di proposito.** Il numero di righe si legge prima
    dell'inserimento, senza lock. Lotti contemporanei possono vedere il giorno ancora
    sotto il limite e aggiungere ciascuno le proprie chiavi nuove.
  - **Superamento:** al massimo quanto portano i lotti in corso nello stesso istante,
    cioè (connessioni − 1) × chiavi nuove per lotto. Con 6 connessioni e lotti di poche
    chiavi sono decine di righe, non migliaia.
  - **Nessun conteggio si perde:** finisce nella sua chiave o in `overflow`.
  - Verificato dal test A8: 300 chiavi nuove offerte su 6 connessioni, con limite 50 e
    lotti da 5; superamento entro 25 righe, totale dei conteggi esatto.
  - Un limite esatto richiederebbe un lock per giorno, cioè serializzare tutte le
    scritture: non serve per proteggere lo spazio.
- **Spazio:** con traffico normale, qualche centinaio di righe al giorno.

**Non esistono:**
- eventi grezzi;
- righe per visita;
- orari;
- identificativi;
- IP o user agent;
- un flag `synthetic`: lo staging ha un database proprio e dopo il collaudo si svuota;
- idempotenza: un lotto ripetuto conta due volte;
- processi periodici o retention.

## 3. Copertura della tassonomia (verifica del 7 dicembre) e versione 1.1

La verifica ha confermato la copertura degli obiettivi e ha trovato due lacune nei
contributi. Sono state corrette con la **tassonomia 1.1**, approvata il 7 dicembre: è la
prima versione destinata alla pubblicazione, con **23 eventi** (i 22 della 1.0 più
`contrib_file`):

- `contrib_submit.files` passa da `0`, `1`, `2-5`, `6-10` a `0`, `1`, `2`, `3`, il limite
  di allegati;
- nuovo evento **`contrib_file`**, con la sola proprietà `outcome`: `ok`, `unsupported`,
  `too_large`, `network`, `other`. Si registra a ogni tentativo di aggiungere un file:
  rifiutato nella pagina, oppure caricato con o senza successo, «Riprova» compreso. Mai
  il nome, la dimensione, il contenuto, l'identificativo o il messaggio d'errore. Il
  quarto file, bloccato nella pagina dal limite di 3, non è un tentativo di caricamento
  e non viene contato.

Il comportamento di Contributions non cambia: la pagina aggiunge solo chiamate di
tracciamento. Lo stato HTTP dell'errore viaggia con l'errore, senza cambiarne il codice
né il messaggio, solo per distinguere un 413.

La 1.0 non è mai stata pubblicata: il server accetta solo la 1.1.

| Obiettivo | Eventi | Copertura |
|---|---|---|
| Visite, provenienza, UTM, desktop/mobile | `page_view` (`referrer_host` → categoria, `utm_*` → valori ammessi, `device`) | completa |
| Sezioni raggiunte, tempo attivo | `section_view`, `section_time.active_s` | completa |
| Navigazione e condivisioni | `nav_click`, `outbound_click`, `notice_open`, `share` | completa; la condivisione esiste solo dopo il voto (`context: poll`), come nella pagina |
| Selezione intenzionale degli anni | `year_select` | completa |
| Insegne e catalogo | `sign_inspect` (`timeline`, `catalog`, `treemap`) | completa: il catalogo non ha filtri o ricerche da misurare |
| Fotografie e video | `photo_open`, `video_play`, `video_progress`, `video_complete` | completa; il video degli MM non è ancora nella pagina |
| Funnel del sondaggio | `section_view: sondaggio`, `poll_answer_select`, `poll_submit`, `poll_result` | completa (mai la risposta) |
| Funnel dei contributi, caricamenti, completamenti, errori | `contrib_open`, `contrib_invalid`, `contrib_close`, `contrib_file`, `contrib_submit`, `contrib_result` | completa dalla 1.1 |
| Animazioni ridotte | `page_view.reduced_motion` | completa |

**Limite noto, accettato:** gli esiti di sondaggio e contributi sono a grana grossa.
`poll_result.outcome` e `contrib_result.outcome` riducono gli esiti a cinque valori: per
esempio «limite raggiunto» diventa `network`, «non ancora aperto» diventa `disabled`.
Per gli obiettivi basta.

## 4. Le analisi e l'esportazione

**Esportazione CSV** dall'editor SQL di Supabase, con «Download CSV» sul risultato:

```sql
set role mv_research_analytics_owner;
select * from research_analytics.export where day between '2027-01-01' and '2027-01-31';
reset role;
```

Colonne: `day`, `taxonomy_version`, `event`, `key`, `count`, `active_seconds`.

**Le metriche principali, come rapporti di somme sul periodo scelto:**

| Metrica | Calcolo |
|---|---|
| Visite rilevate | `count` di `page_view` con chiave vuota |
| Composizione delle visite | `page_view` per `device=…`, `referrer=…`, `utm_…=…`, `reduced_motion=…` / visite |
| Raggiungimento di una sezione | `section_view` `section=x` / visite |
| Tempo attivo medio per sezione | `active_seconds` di `section_time` `section=x` / `section_view` `section=x` |
| Funnel del sondaggio | visite → `section_view` `section=sondaggio` → `poll_answer_select` → `poll_submit` → `poll_result` `outcome=ok` |
| Funnel dei contributi | `contrib_open` `path=p` → `contrib_submit` `path=p;…` → `contrib_result` `outcome=ok;path=p` |
| Esplorazione | `year_select` per anno, `sign_inspect` per insegna e vista, `photo_open` per foto |
| Errori | `error` per `code;kind;origin` |

**Soglie:**
- nelle viste condivise fuori dal gruppo di lavoro, nessun valore sotto **10**
  osservazioni, da rivalutare nell'audit;
- nella consultazione amministrativa privata nessuna soglia, salvo esigenze di privacy.

## 5. Qualità dei dati: come leggerli

- **Visite rilevate, non visitatori unici.** Una visita è un caricamento della pagina
  con JavaScript attivo e modalità `server`. Chi torna, chi ricarica e chi apre due
  schede conta più volte. Nessuna misura di «persone» è possibile, per scelta.
- **Eventi, interazioni, conteggi deduplicati:**
  - **una volta per visita:** `section_view`, `year_select` (per anno), `sign_inspect`
    (per insegna e vista), `photo_open` (per foto), `video_*` (per video e trigger),
    `poll_answer_select`, `contrib_open` (per percorso), `contrib_invalid` (per campo),
    `error` (per combinazione, massimo 5). Il loro `count` è quindi un numero di visite;
  - **ogni volta:** `nav_click`, `outbound_click`, `notice_open`, `contrib_close`,
    `poll_submit`, `poll_result`, `contrib_submit`, `contrib_result`, `share`. Il loro
    `count` è un numero di interazioni;
  - **a pezzi:** `section_time` arriva in più pezzi per visita, uno a ogni uscita o pagina
    nascosta. Il `count` conta i pezzi, non le visite. Il tempo medio si calcola sulle
    visite che hanno raggiunto la sezione (§ 4).
- **Tempo attivo.** I secondi in cui la sezione è sotto la metà della finestra, con la
  pagina visibile e un gesto (scroll, puntatore, tasto, tocco) negli ultimi 60 secondi,
  180 con una foto aperta o un video avviato dal lettore. Dettagli:
  [analytics.md](analytics.md). È una stima dell'attenzione, non del tempo di lettura.
- **Limiti di `sendBeacon`, soprattutto sul telefono:**
  - una scheda chiusa dal sistema senza preavviso, un crash o una rete assente fanno
    perdere l'invio;
  - su iOS l'evento di uscita non è sempre garantito; l'invio a `visibilitychange`
    (cambio di app o di scheda) è il più affidabile;
  - una visita lunga con molti cambi di scheda esaurisce i 2 invii: ciò che succede dopo
    non viene registrato;
  - gli ultimi passi di una visita (tempo nelle ultime sezioni, completamenti) sono
    quindi leggermente sottostimati, più su mobile che su desktop.
- **`device` è una classe di larghezza, non un tipo di dispositivo.** Si decide solo da
  `innerWidth` al caricamento: `phone` sotto 720 px, `tablet` sotto 1100 px, altrimenti
  `desktop`. Un computer con la finestra stretta o affiancata conta come `tablet` o
  `phone`; un tablet in orizzontale come `desktop`. Nel collaudo di staging (§ 3.3 del
  [piano](research-analytics-staging-plan.md)) il browser integrato, largo 722 px, è
  stato contato `tablet`. Va letto come «visite da schermo stretto, medio, largo».
- **Perdite, duplicazioni, falsificazioni:**
  - un lotto perso non si recupera;
  - un lotto ripetuto dalla rete conta due volte (raro);
  - chiunque può inviare lotti validi inventati. La validazione, il limite di chiavi e
    il limite di 100 eventi per lotto contengono il danno ma non lo impediscono. Un
    giorno anomalo si riconosce, per esempio molti `section_time` senza `page_view`.
    I bot che eseguono JavaScript sono contati come visite.
- **Funnel aggregati.** I passi di un funnel sono conteggi indipendenti dello stesso
  giorno, non percorsi di visite collegate. Gli eventi «una volta per visita» rendono il
  funnel coerente in media, ma:
  - una visita a cavallo della mezzanotte può contare un passo in un giorno e il
    successivo nel giorno dopo;
  - gli invii persi tolgono soprattutto i passi finali;
  - un'interazione ripetuta (due invii del voto dopo un errore) conta due volte in
    `poll_submit`.

  Su periodi di una settimana o più gli effetti diventano trascurabili.
- **Versioni:** ogni riga porta `taxonomy_version`; non si sommano versioni diverse
  senza verificarne la compatibilità.

## 6. Operazioni

| Operazione | Come | Effetto |
|---|---|---|
| Interruttore del database | `scripts/remote/migrate.sh <target> --enable\|--disable --module research_analytics` | `record()` risponde `suspended`, nessuna scrittura. **Non** ferma richieste né query |
| Funzionalità del Worker | `research_analytics` dentro o fuori `MV_FEATURES` (`wrangler.toml`, poi rilascio) | fuori, dal deployment successivo: 503 senza **nessuna query Hyperdrive**, anche per le pagine già aperte; le richieste arrivano ancora |
| Modalità della pagina | `MV_ANALYTICS_MODE=server` al build, oppure assente (rilascio) | assente: la pagina non invia più nulla. È il vero freno sulle richieste |
| Rollback di Pages | dashboard → deployment precedente senza analytics → «Rollback» | senza build, e subito per le **pagine caricate da quel momento**. Le pagine **già aperte** hanno lo script di prima in memoria: possono ancora fare i loro 2 invii, finché il visitatore non le chiude o ricarica. Quegli invii consumano richieste delle Functions, e query Hyperdrive solo se il deployment attivo ha ancora `research_analytics` in `MV_FEATURES`. Lo stesso vale per un rilascio senza `MV_ANALYTICS_MODE` |
| Esportazione | vista `export` (§ 4) | sola lettura |
| Svuotare lo staging | `set role mv_research_analytics_owner; delete from research_analytics.daily_counts; reset role;` | solo in staging, dopo il collaudo |

**Quote condivise e priorità.**
- Le quote Free sono condivise con Participation e Contributions: Workers e Pages
  Functions hanno 100.000 richieste al giorno, Hyperdrive 100.000 query al giorno.
- Ogni visita con analytics consuma al massimo 2 richieste e 2 query.
- Research Analytics è il modulo sacrificabile. In caso di traffico eccezionale si
  spegne per primo:
  1. rollback (o rilascio) senza modalità `server`: le nuove pagine non inviano più;
  2. `research_analytics` fuori da `MV_FEATURES`: gli invii delle pagine già aperte
     ricevono 503 senza consumare query.
- **L'effetto non è istantaneo.** Le pagine già aperte possono ancora inviare, al
  massimo 2 volte ciascuna, per tutta la durata della visita. Nessun meccanismo lo
  impedisce lato pagina, per scelta: non c'è un interruttore remoto letto dalla pagina.
  Per questo la soglia d'intervento (B15) è prudente.
- La procedura e il controllo delle quote sono nella checklist pre-lancio (B15).

**Prestazioni.**
- Nessuna richiesta durante la lettura.
- `sendBeacon` non blocca l'uscita dalla pagina.
- La coda in memoria resta piccola: in una visita normale, poche decine di eventi.
- Nessuno script di terze parti.

## 7. Test

| Livello | File | Cosa verifica |
|---|---|---|
| Unitari | `tests/backend/research-analytics.test.js` (RA1–RA11, RA2b, RA2c, RA5b) | tassonomia 1.1 identica a quella della pagina, 23 eventi, `contrib_file` e bande 0–3; eventi non validi scartati, proprietà facoltative non valide tolte; ordine delle regole dei referrer, elenchi UTM e alias; riduzione in righe; `page_view` senza incroci; sorgenti; chiavi compatibili col database; rotta: 204, `text/plain`, rifiuti, interruttori, log senza dati |
| Build | `tests/backend/build-mode.test.js` | `MV_ANALYTICS_MODE` solo `server`, su Pages solo da `duomo-2026`, versione degli asset distinta |
| Database locale | `tests/local/research-analytics-db.test.js` (A1–A8) | ruoli e privilegi; identità prima di tutto; marcatore e interruttore; somme e giorno di Roma; lotti malformati senza effetti; 120 lotti concorrenti su 6 connessioni con totali esatti; limite di chiavi, anche sotto concorrenza (superamento limitato, nessun conteggio perso) |
| Wrangler locale | `tests/local/research-analytics-wrangler.test.js` (WA1–WA2) | due invii di una visita → contatori; nient'altro nel database; interruttore spento → 503 |
| Browser | `tests/browser/analytics.browser.test.mjs` (BA1–BA3; BA3: pagina e server insieme su B16); `poll.browser.test.mjs` B9–B11 per `contrib_file` e `files` | pagina vera in modalità `server`: nulla durante la lettura, al massimo 2 invii, nessun evento ricontato, `text/plain`, contatori nel database, nessun cookie o storage, nessuna richiesta esterna, nessun errore; uscita dalla pagina; `?analytics=off` |

# Sondaggio — progetto, deduplicazione, antiabuso, consumi, conservazione

Sondaggio «E se tornassero ad accendersi?» (`#riaccendere`). **Implementato e verificato
in locale** (dicembre 2026); spento online. **Permanente:** resta aperto a tempo
indeterminato, senza data di chiusura obbligatoria; si può chiudere in qualunque momento
con un'operazione amministrativa (`closed = true`, oppure `closes_at`). Il sistema misura
**risposte raccolte, non persone**: dopo la scadenza del cookie (90 giorni) lo stesso
browser può esprimere di nuovo la propria opinione, e questo è accettato. Contratto API:
[backend-poll-api.md](backend-poll-api.md). Collaudo: [backend-poll-testing.md](backend-poll-testing.md).
Scheda privacy: [backend-privacy-by-design.md](backend-privacy-by-design.md).

Principi: nessun account, email o dato personale richiesto; nessun IP, nessun
fingerprinting; risultati solo aggregati; banner-free by design.

## Dati

Migration `20261202160000_participation_poll.sql`, schema privato `participation`,
tabelle dell'owner `mv_participation_owner`, RLS forzata, nessun privilegio per nessun
altro ruolo (nemmeno il backend):

| Tabella | Contenuto |
|---|---|
| `polls` | `id`, `choices`, `opens_at`, `closes_at`, `closed`, `max_votes_per_minute` |
| `votes` | `poll_id`, `dedupe_key` (32 byte), `choice`, `cast_on` (solo il giorno, UTC), `synthetic` (voti di prova locali). Solo per il periodo della deduplica |
| `daily_totals` | voti per sondaggio, giorno e risposta, dopo l'aggregazione. Mai voti sintetici |
| `vote_rate` | voti accettati per sondaggio e minuto, tenuti un'ora |

Non conservati: IP, user agent, fingerprint, email, identificativi analytics, token in
chiaro, ora del voto, collegamenti con contributi o analytics.

Il backend (`mv_participation_backend`) può solo eseguire `participation.poll_state` e
`participation.cast_vote` (SECURITY DEFINER, owner del modulo, `search_path` vuoto), più
`ping`. Gli altri moduli non possono chiamarle (test).

## Deduplicazione e idempotenza

**Quattro problemi distinti:**

| Problema | Misura | Garanzia |
|---|---|---|
| 1. Doppio clic, retry, risposta persa | `submission` casuale per pagina, riusata a ogni tentativo; il token deriva da lì sul server; chiave primaria `(poll_id, dedupe_key)` | **forte**: stessa submission → un solo voto, anche con richieste simultanee (test con 6 e 40 richieste parallele) |
| 2. Più voti dallo stesso browser | cookie `mv_poll` con token casuale; chiave = HMAC(pepper, token) | **debole**: vale finché il cookie esiste |
| 3. Manipolazione intenzionale | tetto globale di scritture; Turnstile predisposto, non attivo | **nessuna garanzia** senza identificazione: chi cancella i cookie o li falsifica vota di nuovo |
| 4. Consumo di risorse | limiti di corpo e metodo, una query per richiesta, `CONNECTION LIMIT` del ruolo, timeout | parziale: le letture non hanno un limite globale (sotto) |

**Il primo voto.** Il cookie nasce solo dopo il voto accettato: senza accorgimenti, due
richieste simultanee senza cookie sembrerebbero due visitatori. Per questo:

1. la pagina genera **in memoria** un `submission` (128 bit) al primo invio e lo riusa per
   ogni tentativo dello stesso voto in quella pagina (nessuno storage del browser);
2. il server, se manca il cookie, calcola il token come
   `HMAC(pepper, "mv-poll-token" | sondaggio | submission)` (16 byte), poi la chiave
   `HMAC(pepper, "mv-poll-dedupe" | sondaggio | token)`;
3. stessa submission → stesso token → stessa chiave → la chiave primaria lascia passare
   un solo inserimento; le altre richieste ricevono «accepted» con il voto registrato e lo
   **stesso cookie**.

**Risposta persa** (il database accetta, il browser non riceve): il messaggio di errore
lascia il form attivo; il nuovo invio usa la stessa submission e riceve «accepted» con la
risposta registrata la prima volta (anche se nel frattempo il visitatore ne ha scelta
un'altra) e il cookie. Verificato in Wrangler interrompendo la prima richiesta.

**Con il cookie** il token è quello del cookie, qualunque sia la submission: un secondo
voto risponde «already_voted» con la risposta originale. Il voto non si modifica.

**Limiti residui, dichiarati:**

- ricaricare la pagina dopo una risposta persa genera una submission nuova: se il primo
  voto era arrivato, il secondo conta (raro: serve una risposta persa *e* un ricaricamento);
- chi cancella i cookie, usa la navigazione privata, un altro browser o dispositivo vota
  di nuovo;
- un cookie falsificato ma ben formato è un «visitatore nuovo» (test W5); uno malformato
  è ignorato;
- cookie scaduto (90 giorni): si può esprimere di nuovo l'opinione. Accettato: il
  sondaggio è permanente e conta risposte raccolte, non persone;
- nessuna misura identifica una persona: il sondaggio **non** garantisce «un voto per
  persona», e la nota sotto il sondaggio dice già che non è un'indagine rappresentativa.

## Antiabuso

- **Tetto globale di scritture nel database:** `max_votes_per_minute` (60 per
  `riaccendere-2026`), contato in `vote_rate` dentro la stessa transazione del voto; oltre,
  `rate_limited` (429, `Retry-After: 60`) e nulla scritto. È globale (non dipende dalle
  istanze del Worker), configurabile per sondaggio e non usa IP.
- **Il tetto limita le scritture, non i consumi.** 60 voti al minuto sono al massimo
  86.400 voti accettati al giorno, ma la quota gratuita (100.000 richieste Functions e
  100.000 query Hyperdrive al giorno, condivise dall'account) è consumata anche da: letture
  dello stato (`GET /poll`, `/results`), voti respinti dal tetto (ognuno costa comunque una
  richiesta e una query), ritentativi, richieste non valide che arrivano alle Functions e
  gli altri moduli quando saranno attivi. Il tetto **non garantisce** il rispetto della
  quota; serve un limite al bordo (sotto).
- **Saturazione, lato visitatore:** messaggio «In questo momento arrivano molte risposte.
  Riprova tra un minuto: la tua scelta è ancora selezionata.»; la risposta scelta resta
  selezionata, il pulsante resta attivo, nessun cookie e nessuna conferma; il nuovo invio
  usa la stessa `submission` ed è idempotente (test nel browser B7).
- **Rischio del tetto globale:** chi vota in massa (cookie cancellati a ogni richiesta) può
  saturarlo e far ricevere «riprova tra qualche istante» ai visitatori legittimi per la
  durata dell'attacco. Compromesso scelto: protegge quota e database; il rimedio
  all'attacco è Turnstile o una regola al bordo, non un tetto più alto.
- **Nessun limitatore solo in memoria** del Worker (non sarebbe globale).
- **Letture** (`/poll`, `/results`): nessun limite globale nell'applicazione. Ogni lettura
  costa una richiesta Functions e una query. Mitigazioni: caricamento differito nella
  pagina; interruttore `MV_FEATURES`.
- **Rate limiting al bordo: necessario prima del lancio pubblico.** Una regola di rate
  limiting Cloudflare per IP su `/api/participation/*` (l'IP resta a Cloudflare, non
  arriva al nostro database). Richiede che il dominio sia una zona Cloudflare: non è
  disponibile su `*.pages.dev`.
- **Connessioni:** il ruolo ha `CONNECTION LIMIT 6`. Misurato in locale (senza il pool di
  Hyperdrive): un burst di 40 connessioni simultanee ne vede rifiutate circa 28 con un 503
  pulito e nessuna scrittura parziale; con 6 alla volta, 440 chiamate in circa 1 secondo,
  nessun errore, conteggi esatti. **In produzione** il limite di connessioni verso
  l'origine della configurazione Hyperdrive va tenuto a 5, sotto quello del ruolo.
- **Turnstile:** predisposto lato server (`PARTICIPATION_BOT_CHECK=turnstile`, verifica
  server-to-server senza inviare l'IP), testato con una simulazione di `fetch`. **Non
  attivo**, nessuno script nella pagina pubblicata; sarà configurato e provato dopo una
  verifica privacy. In locale `dev` con `?bot=dev` /
  `?bot=fail` prova i due esiti senza servizi esterni; `dev` è rifiutato fuori da
  `development`.

## Prestazioni e consumi

- Nessuna libreria nuova; l'adapter aggiunge circa 3 KB al JavaScript già caricato.
- **Caricamento differito:** in modalità live lo stato si chiede solo quando la sezione è a
  meno di 800 px dallo schermo (`IntersectionObserver`). Verificato nel browser: nessuna
  richiesta all'apertura dell'articolo.
- Nessuna cache delle query Hyperdrive.

| Caso | Richieste Functions | Query Hyperdrive | Istruzioni SQL dentro la funzione |
|---|---|---|---|
| Non raggiunge il sondaggio | 0 | 0 | 0 |
| Raggiunge il sondaggio, non vota | 1 (`GET /poll`) | 1 | lettura del sondaggio |
| Vota | 2 (`GET /poll` + `POST /vote`) | 2 | sondaggio, chiave, contatore, insert, upsert del contatore, pulizia contatori, aggregazione |
| Ha già votato e torna | 1 (`GET /poll` con risultati) | 1 | sondaggio, voto della chiave, aggregazione |
| Riprova dopo un errore | +1 per tentativo | +1 | come «vota»; un ritentativo già registrato non scrive |

Hyperdrive conta le query inviate (una per richiesta), non le istruzioni interne alla
funzione. Stima: 1.000 lettori al giorno che raggiungono il sondaggio, 30% che vota:
circa 1.300 richieste e 1.300 query al giorno (1,3% delle quote gratuite).

**Il sito statico non dipende dal sondaggio:** con il database spento il sondaggio dice
«non disponibile», articolo e `/api/health` restano invariati (test W8, B5).

## Conservazione (direzione approvata il 3 dicembre 2026)

**Principio:** identificativi pseudonimi e record individuali solo per il tempo necessario
alla deduplica; poi solo statistiche aggregate: totali per risposta e conteggi per risposta
e giorno, per studiare l'evoluzione delle preferenze nel tempo.

| Dato | Conservazione |
|---|---|
| Cookie `mv_poll` (nel browser) | al massimo 90 giorni dal voto |
| `votes` (chiave, risposta, giorno) | finché la chiave serve alla deduplica: fino al giorno del voto + 91 (UTC); con il margine predefinito, aggregati dal **92° giorno** |
| `daily_totals` (giorno, risposta, numero) | a tempo indeterminato, come dato statistico del progetto |
| Totali storici per risposta | somma di `daily_totals` più i voti recenti: è quello che mostrano i risultati |
| `vote_rate` | un'ora |
| Voti `synthetic` | solo in locale, mai aggregati; li rimuove `npm run poll:reset` |

### Granularità e termine della deduplica

`cast_on` tiene solo il giorno (UTC); il cookie dura 90 giorni dal **momento** del voto. Un
voto del giorno D alle 23:59 ha un cookie valido fino a D+90 alle 23:59: la chiave serve
fino al giorno D+90 compreso e può andare dal giorno D+91. L'operazione rifiuta qualunque
valore sotto i 91 giorni e usa **92** come predefinito (un giorno di margine). Non si
conserva un orario più preciso per accorciare il termine: il guadagno (al più un giorno)
non giustifica un dato in più su ogni voto.

### L'operazione: `participation.aggregate_expired(poll, keep_days default 92)`

Migration `20261203090000_participation_retention.sql`. Funzione amministrativa,
eseguibile **solo dall'owner del modulo** (né dal backend né dai ruoli della piattaforma:
test R7), lanciata a mano; nessuna esecuzione automatica è attiva.

- **Atomica:** una transazione. Blocca brevemente `votes` e `daily_totals` (i voti
  arrivati nel frattempo aspettano qualche millisecondo, poi passano), sposta in
  `daily_totals` ogni voto non sintetico con `cast_on <= oggi − keep_days`, cancella le
  righe (e con esse le chiavi), poi confronta i conteggi per risposta prima e dopo: se
  differiscono, annulla tutto.
- **Idempotente:** una seconda esecuzione non trova nulla da spostare; voti tardivi dello
  stesso giorno si sommano alla stessa riga (test R3).
- **Verificabile:** restituisce giorno limite, voti aggregati, giorni toccati,
  `results_unchanged: true` e i conteggi per risposta.
- **Non altera i risultati:** i risultati sommano voti recenti e aggregati (test R1).
- **Recupero dai guasti:** un errore a metà lascia tutto com'era; l'esecuzione successiva
  completa il lavoro (test R6, con un guasto simulato).
- **Concorrenza:** cinque esecuzioni simultanee mentre arrivano 100 voti: una sposta tutto,
  le altre nulla, nessun voto perso o doppio (test R5).

In locale: `npm run poll:aggregate`. In remoto (dopo approvazione, a mano, dall'editor SQL):

```sql
set role mv_participation_owner;
select participation.aggregate_expired('riaccendere-2026');
reset role;
```

Frequenza suggerita: mensile, o più spesso se si vuole ridurre il periodo in cui le righe
individuali restano oltre il necessario (al massimo di un mese con la cadenza mensile).
L'automazione (per esempio `pg_cron`) è una decisione successiva.

### Interazioni

- **Scadenza del cookie:** è il termine della deduplica; dopo, lo stesso browser può
  rispondere di nuovo. L'aggregazione non anticipa mai questo momento.
- **Chiusura del sondaggio:** facoltativa; con il sondaggio chiuso le chiavi servono solo
  a mostrare «Hai già espresso la tua opinione» a chi torna. Le righe vengono aggregate
  con la stessa regola.
- **Rotazione del pepper:** cambia le chiavi future. Chi ha votato negli ultimi 90 giorni
  potrebbe rispondere di nuovo; aggregati e totali restano validi. Rotazione solo per
  sospetta esposizione (oppure doppio pepper per una transizione).

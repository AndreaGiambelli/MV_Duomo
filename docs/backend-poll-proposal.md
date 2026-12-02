# Sondaggio — progetto, deduplicazione, antiabuso, consumi, conservazione

Sondaggio «E se tornassero ad accendersi?» (`#riaccendere`). **Implementato e verificato
in locale** (dicembre 2026); spento online. Contratto API:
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
| `votes` | `poll_id`, `dedupe_key` (32 byte), `choice`, `cast_on` (solo il giorno, UTC), `synthetic` (voti di prova locali) |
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
- cookie scaduto (90 giorni o chiusura del sondaggio): si può votare di nuovo;
- nessuna misura identifica una persona: il sondaggio **non** garantisce «un voto per
  persona», e la nota sotto il sondaggio dice già che non è un'indagine rappresentativa.

## Antiabuso

- **Tetto globale di scritture nel database:** `max_votes_per_minute` (60 per
  `riaccendere-2026`), contato in `vote_rate` dentro la stessa transazione del voto; oltre,
  `rate_limited` (429, `Retry-After: 60`) e nulla scritto. È globale (non dipende dalle
  istanze del Worker) e non usa IP. 60 al minuto = 86.400 voti al giorno al massimo,
  sotto la quota gratuita di Hyperdrive.
- **Rischio del tetto globale:** chi vota in massa (cookie cancellati a ogni richiesta) può
  saturarlo e far ricevere «riprova tra qualche istante» ai visitatori legittimi per la
  durata dell'attacco. Compromesso scelto: protegge quota e database; il rimedio
  all'attacco è Turnstile o una regola al bordo, non un tetto più alto.
- **Nessun limitatore solo in memoria** del Worker (non sarebbe globale).
- **Letture** (`/poll`, `/results`): nessun limite globale nell'applicazione. Ogni lettura
  costa una richiesta Functions e una query. Mitigazioni: regola di rate limiting
  Cloudflare per IP quando ci sarà una zona sul dominio (l'IP resta a Cloudflare);
  caricamento differito nella pagina; interruttore `MV_FEATURES`.
- **Connessioni:** il ruolo ha `CONNECTION LIMIT 6`. Misurato in locale (senza il pool di
  Hyperdrive): un burst di 40 connessioni simultanee ne vede rifiutate circa 28 con un 503
  pulito e nessuna scrittura parziale; con 6 alla volta, 440 chiamate in circa 1 secondo,
  nessun errore, conteggi esatti. **In produzione** il limite di connessioni verso
  l'origine della configurazione Hyperdrive va tenuto a 5, sotto quello del ruolo.
- **Turnstile:** predisposto lato server (`PARTICIPATION_BOT_CHECK=turnstile`, verifica
  server-to-server senza inviare l'IP), testato con una simulazione di `fetch`. **Non
  attivo**, nessuno script nella pagina pubblicata. In locale `dev` con `?bot=dev` /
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

## Conservazione (proposta, da approvare)

Nulla di automatico è stato introdotto.

| Dato | Proposta |
|---|---|
| `dedupe_key` | servono solo a sondaggio aperto: **cancellarle alla chiusura**, o al più tardi quando nessun cookie è più valido (90 giorni dopo l'ultimo voto possibile) |
| Voti individuali (`choice`, `cast_on`) | alla chiusura: **sostituirli con i totali** per risposta (tabella dei risultati finali) e cancellare le righe; oppure tenerli senza chiave, se la ricerca vuole la distribuzione per giorno |
| Totali finali | conservati come risultato pubblico del progetto |
| `vote_rate` | già cancellati dopo un'ora |
| Voti `synthetic` | solo in locale; `npm run poll:reset` li rimuove |

**Interazioni:**

- **Scadenza del cookie** (fino alla chiusura, al massimo 90 giorni): dopo, lo stesso
  browser può votare di nuovo; cancellare le chiavi prima rende possibile il revoto prima.
- **Chiusura:** nessun voto nuovo; le chiavi servono solo a dire «hai già risposto» a chi
  torna (si può rinunciare).
- **Rotazione del pepper:** cambia tutte le chiavi future. A sondaggio aperto, chi ha già
  votato potrebbe votare di nuovo; i totali restano validi. Quindi: un pepper per
  sondaggio; rotazione solo per sospetta esposizione; eventualmente doppio pepper
  (attuale + precedente) per una transizione.

Operazione proposta alla chiusura (manuale, dopo approvazione): una funzione
`participation.finalize(poll)` eseguita dall'owner, non dal backend, che scrive i totali e
cancella chiavi e righe individuali.

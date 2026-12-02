# Proposta tecnica — modulo sondaggio (non implementata)

Sondaggio «E se tornassero ad accendersi?». **Solo documentazione**: l'implementazione
arriva dopo l'approvazione del nuovo adapter. Retention, contributi, upload e analytics si
decidono a parte.

Principi: nessun account, email o identificazione personale; nessun IP, nessun
fingerprinting; risultati solo aggregati; **banner-free by design**
([backend-privacy-by-design.md](backend-privacy-by-design.md), scheda Participation).

## Cinque problemi diversi, da non confondere

| Problema | Domanda | Strumento proposto |
|---|---|---|
| **Deduplicazione** | Lo stesso browser vota due volte? | Token casuale in un cookie strettamente funzionale, creato **al voto** |
| **Protezione da bot** | Uno script vota migliaia di volte? | Tetto di frequenza nel database; Turnstile **solo se approvato** |
| **Rate limiting** | Troppe richieste in poco tempo? | Tetto per minuto nel database, senza IP; regola al bordo quando ci sarà una zona Cloudflare |
| **Integrità delle scritture** | Due voti contemporanei rompono i conteggi? | Vincolo unico e funzione transazionale |
| **Limiti statistici** | Il risultato descrive i milanesi? | No: va detto; soglia minima di 20 voti |

Nessuno di questi strumenti impedisce del tutto i voti multipli a chi è determinato.
L'obiettivo è renderli scomodi senza schedare nessuno.

## 1. Deduplicazione: token casuale, cookie creato solo al voto

**Flusso:**

1. **Lettura del sondaggio** (`GET /api/participation/poll`): **nessun cookie** viene
   creato. Se il browser ha già `mv_poll`, il backend lo usa per rispondere `hasVoted`;
   altrimenti `hasVoted: false`.
2. **Voto** (`POST /api/participation/vote`):
   - se il cookie manca, il backend genera un token da 128 bit
     (`crypto.getRandomValues`, base64url) **in quel momento**;
   - calcola `dedupe_key = HMAC-SHA256(pepper, poll_id ‖ 0x00 ‖ token)`;
   - chiama `participation.vote(poll_id, choice, dedupe_key)`, che inserisce con
     `on conflict do nothing` e restituisce i conteggi e se il voto è stato contato;
   - **solo se il voto è stato accettato o era già presente**, imposta il cookie:

     ```
     Set-Cookie: mv_poll=<token>; HttpOnly; SameSite=Strict; Path=/api/participation; Max-Age=<scadenza>; Secure
     ```

     `Secure` sempre in produzione (HTTPS); in locale (`http://127.0.0.1`) omesso solo con
     `MV_ENV=development`, mai altrove. Nessun attributo `Domain`: vale solo per l'host
     del sito.
3. **Secondo voto con lo stesso cookie:** stessa chiave, voto non contato, risposta «hai
   già votato» con i risultati aggregati.

**Il token in chiaro non viene mai salvato** né registrato nei log; nel database c'è
solo l'HMAC.

**Scadenza del cookie:** fino alla chiusura del sondaggio, con un tetto (proposta: **90
giorni**). Se il sondaggio non ha una data di chiusura, 90 giorni; dopo, un nuovo voto
dallo stesso browser è possibile. Da confermare all'audit: la durata deve essere
proporzionata alla finalità.

**Perché un cookie `HttpOnly` e non `localStorage`:** lo script della pagina non può
leggerlo, vale solo per `/api/participation`, scade da solo, e non esiste prima che il
lettore voti. È uno strumento tecnico strettamente necessario a un servizio richiesto
(votare una volta); va comunque descritto nell'informativa.

**Limiti accettati:** chi cancella i cookie, usa un'altra app, la navigazione privata o un
altro dispositivo può votare di nuovo.

**Scartati:** IP (anche cifrati), fingerprinting, email o account.

### Pepper: gestione e rotazione

- **Cos'è:** 32 byte casuali, **secret** di Cloudflare (`POLL_DEDUPE_PEPPER`) nel solo
  ambiente Production; mai nel repository, nei log, in chat. In locale, un valore di
  sviluppo casuale in `.dev.vars`.
- **Perché:** senza il pepper l'HMAC non si può ricalcolare da un token; chi leggesse il
  database non potrebbe verificare se un dato browser ha votato.
- **Validazione:** assente o più corto di 32 byte → il modulo non si accende
  (fail-closed, come gli altri problemi di configurazione).
- **Rotazione:** il pepper è legato al sondaggio. Cambiarlo durante un sondaggio
  renderebbe irriconoscibili i voti già dati (chi ha votato potrebbe votare di nuovo).
  Quindi:
  - **per sondaggio:** un pepper nuovo per ogni nuovo sondaggio (o, equivalente, una
    derivazione `HKDF(pepper, poll_id)`);
  - **per sospetta esposizione:** si ruota subito, accettando che i voti precedenti non
    blocchino più i duplicati; i conteggi già fatti restano validi;
  - **opzionale:** due pepper per un periodo di transizione (`current`, `previous`),
    controllando entrambi; da introdurre solo se serve.
- **Dopo la chiusura:** le `dedupe_key` non servono più e si possono cancellare
  (rimangono i soli conteggi): decisione di retention.

## 2. Protezione da bot e Turnstile

**Senza Turnstile** (proposta di partenza): tetto di frequenza nel database (sotto). Per
un sondaggio spontaneo di un progetto culturale può bastare, accettando il rischio.

**Turnstile** (da valutare, anche sotto il profilo privacy):
- widget sul solo invio del voto, verificato dal backend con il secret prima di scrivere;
- **privacy:** lo script è servito da `challenges.cloudflare.com` (terza parte) ed esegue
  controlli sul browser e sull'ambiente; Cloudflare dichiara di non usare cookie per
  tracciare e di trattare i segnali solo per distinguere persone e bot. Resta una
  richiesta a terzi con dati del dispositivo: va valutato all'audit se rientra tra gli
  strumenti strettamente necessari senza consenso, e caricato **solo** quando il lettore
  sta per votare (mai all'apertura della pagina);
- gratuito (da verificare nelle condizioni attuali);
- se adottato: scheda propria in
  [backend-privacy-by-design.md](backend-privacy-by-design.md) e informativa.

## 3. Rate limiting

- **Nel database:** un tetto di voti per sondaggio per minuto (es. 60), nella stessa
  transazione del voto. Oltre, `rate_limited` (429). Protegge senza sapere chi vota.
- **Al bordo:** una regola di rate limiting Cloudflare su `POST /api/participation/vote`
  per IP, applicata da Cloudflare (il nostro database non riceve l'IP). Possibile solo
  quando il dominio sarà una zona Cloudflare.

## 4. Integrità delle scritture concorrenti

- **Unicità:** indice unico `(poll_id, dedupe_key)`.
- **`participation.vote(...)`:** SECURITY DEFINER posseduta da `mv_participation_owner`,
  `search_path` vuoto, nella stessa transazione: sondaggio aperto, scelta valida, tetto di
  frequenza, `insert … on conflict do nothing`, conteggi.
- **Conteggi:** aggregazione; se il volume crescesse, tabella di totali aggiornata nella
  stessa transazione.
- **Una query per richiesta** (budget Hyperdrive:
  [backend-hyperdrive-setup.md](backend-hyperdrive-setup.md), passo 9).

## 5. Limiti statistici e risultati

- **Soglia minima: 20 voti.** Sotto, nessuna percentuale né conteggio per scelta: solo
  «pochi voti finora» (e il numero totale, se si vuole). Evita che le percentuali
  rivelino il voto delle prime persone.
- **Solo aggregati:** totale e percentuali, con il numero dei votanti. Nessuna
  scomposizione per data, ora, dispositivo.
- **Rappresentatività:** opinioni spontanee di chi visita il sito, non un campione; la
  nota sotto il sondaggio lo dice.

## Schema dei dati

- **`participation.polls`:** `id`, scelte, apertura, chiusura.
- **`participation.votes`:** `poll_id`, `choice`, `cast_on` (solo il giorno),
  `dedupe_key` (32 byte). Nessun IP, user agent, ora, identificativo di sessione, né
  collegamento con contributi o analytics.
- **Funzioni** (concesse una per una a `mv_participation_backend`):
  - `participation.vote(poll, choice, dedupe_key)`;
  - `participation.results(poll)`: solo aggregati, già con la soglia di 20;
  - `participation.has_voted(poll, dedupe_key)`.

## API

| Metodo e percorso | Corpo | Risposta | Cookie |
|---|---|---|---|
| `GET /api/participation/poll` | — | `{ state, hasVoted, results? }` | **mai creato**; letto se presente |
| `POST /api/participation/vote` | `{ choice }`, validato contro l'elenco | `{ total, counts?, vote }` aggregati | creato solo qui, se manca e il voto è registrato |

Corrisponde a `getPollStatus`, `submitVote` e `getPollResults` di
`js/participation-service.js`.

## Da decidere prima di implementare

1. Cookie funzionale al voto (proposta) oppure nessuna deduplica.
2. Scadenza del cookie (proposta: fino alla chiusura, massimo 90 giorni).
3. Turnstile sì o no.
4. Tetto di frequenza per minuto.
5. Conservazione di voti e `dedupe_key` dopo la chiusura.

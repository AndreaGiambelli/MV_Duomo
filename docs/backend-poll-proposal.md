# Proposta tecnica — modulo sondaggio (non implementata)

Sondaggio «E se tornassero ad accendersi?». È una proposta da approvare: nulla è
implementato. Retention, contributi, upload e identificativi analytics si decidono a
parte.

Il sondaggio non richiede account, email o identificazione personale, e pubblica solo
risultati aggregati.

## Cinque problemi diversi, da non confondere

| Problema | Domanda | Strumento proposto |
|---|---|---|
| **Deduplicazione** | La stessa persona vota due volte? | Un token casuale in un cookie strettamente funzionale (sotto) |
| **Protezione da bot** | Uno script vota migliaia di volte? | Turnstile sul solo voto, **da approvare**; in alternativa nulla, con il limite di frequenza |
| **Rate limiting** | Troppe richieste in poco tempo? | Regola Cloudflare sul dominio (quando ci sarà) e un tetto di voti al minuto nel database, senza IP |
| **Integrità delle scritture** | Due voti contemporanei rompono i conteggi? | Vincoli e transazioni in Postgres (sotto) |
| **Limiti statistici** | Il risultato descrive i milanesi? | No: va detto (sotto) |

Nessuno di questi strumenti impedisce del tutto i voti multipli a chi è determinato.
L'obiettivo è renderli scomodi senza schedare nessuno.

## 1. Deduplicazione: token casuale in un cookie funzionale

**Come funziona:**

1. **Primo accesso:** alla prima `GET /api/participation/poll` il backend genera un token
   casuale (128 bit, `crypto.getRandomValues`) e lo restituisce in un cookie:

   ```
   Set-Cookie: mv_poll=<token>; HttpOnly; Secure; SameSite=Strict; Path=/api/participation; Max-Age=<fino alla chiusura del sondaggio>
   ```

2. **Voto:** il backend calcola `HMAC-SHA256(pepper, poll_id ‖ token)` e lo salva come
   `dedupe_key` del voto. Il pepper è un segreto di Cloudflare. Il token in chiaro non
   viene mai salvato.
3. **Secondo voto con lo stesso cookie:** stessa chiave, quindi il voto non viene contato
   (`on conflict do nothing`), e la risposta dice «hai già votato».
4. **`hasVoted`:** il backend verifica se esiste un voto con quella chiave.

**Perché un cookie e non `localStorage`:**
- con `HttpOnly` lo script della pagina non lo legge;
- vale solo per `/api/participation`;
- scade con il sondaggio;
- è **strettamente necessario** a una funzione richiesta dal lettore (votare una volta),
  quindi non serve un banner di consenso. Va comunque descritto nell'informativa.

**Limiti accettati:** chi cancella i cookie, usa un'altra app o un altro dispositivo può
votare di nuovo. È il compromesso dichiarato: niente IP, niente fingerprint.

**Scartati:**
- **IP**, anche cifrati: dati personali, condivisi da intere reti (uffici, scuole, reti
  mobili), e la richiesta esclude di conservarli;
- **fingerprinting** del browser: escluso per principio;
- **email o account**: esclusi per principio.

## 2. Protezione da bot (da approvare)

**Turnstile** di Cloudflare:
- un widget sul solo invio del voto, verificato dal backend con il secret di Turnstile
  prima di scrivere;
- è un servizio aggiuntivo che raccoglie segnali del browser per decidere, quindi va
  approvato e descritto nell'informativa;
- gratuito (da verificare nelle condizioni attuali).

**Senza Turnstile** resta il limite di frequenza. Per un sondaggio spontaneo di un
progetto culturale può bastare, accettando il rischio.

## 3. Rate limiting

- **Al bordo:** una regola di rate limiting di Cloudflare su `POST /api/participation/vote`
  per IP. L'IP lo vede Cloudflare per applicare la regola; il nostro database non lo
  riceve mai.
  - Possibile solo quando `milanovisibile.com` sarà una zona Cloudflare: non funziona su
    `*.pages.dev`.
  - Il piano gratuito ha regole limitate (da verificare).
- **Nel database:** un tetto di voti per sondaggio per minuto. Oltre il tetto, risposta
  `rate_limited` (429). Protegge anche senza dominio, senza sapere chi vota.

## 4. Integrità delle scritture concorrenti

- **Unicità:** indice unico `(poll_id, dedupe_key)`. Due richieste contemporanee con lo
  stesso token producono un solo voto.
- **Scrittura del voto:** `insert … on conflict do nothing` dentro una funzione SQL che,
  nella stessa transazione:
  - controlla che il sondaggio sia aperto e la scelta valida;
  - restituisce i conteggi aggiornati.
- **Conteggi:** calcolati con un'aggregazione, quindi sempre coerenti con i voti salvati.
  Se il volume crescesse, una tabella di totali aggiornata nella stessa transazione.

## 5. Limiti statistici

Il sondaggio raccoglie opinioni spontanee di chi visita il sito: non è un campione e non
rappresenta i milanesi. La nota sotto il sondaggio lo dice già. In più si propone di:

- **Pochi voti:** mostrare le percentuali solo da un numero minimo di voti (per esempio
  30); sotto, «pochi voti finora».
- **Nessuna scomposizione** (per data, per dispositivo, …): niente da collegare.
- **Esposizione:** pubblicare solo il totale e le percentuali, con il numero dei votanti.

## Schema dei dati

Riprende la bozza in `supabase/proposals/0001_modules_draft.sql`, adattata
all'architettura raccomandata ([backend-security.md](backend-security.md)):

- **Schema e ruoli:**
  - schema privato `participation`, posseduto dal ruolo `NOLOGIN` del modulo;
  - il backend si collega con un ruolo `LOGIN` dedicato al solo sondaggio, che può
    eseguire due funzioni e nient'altro.
- **`participation.polls`:** `id`, scelte, apertura, chiusura.
- **`participation.votes`:** `poll_id`, `choice`, `cast_on` (solo il giorno),
  `dedupe_key` (32 byte, HMAC). Nessun IP, user agent, ora, identificativo di sessione, né
  collegamento con contributi o analytics.
- **Funzioni:**
  - `participation.vote(poll, choice, dedupe_key)`: controlli, inserimento, conteggi;
  - `participation.results(poll)`: **solo aggregati**, mai un voto singolo;
  - `participation.has_voted(poll, dedupe_key)`.
- **Tetto di frequenza:** contatore per minuto per sondaggio, nella stessa transazione del
  voto.

## API

| Metodo e percorso | Corpo | Risposta |
|---|---|---|
| `GET /api/participation/poll` | — | `{ state, hasVoted, results? }`, e il cookie `mv_poll` se manca |
| `POST /api/participation/vote` | `{ choice }`, validato contro l'elenco delle scelte | `{ total, counts, vote }` aggregati |

Corrisponde a `getPollStatus`, `submitVote` e `getPollResults` di
`js/participation-service.js`. `demo` è `false` nei risultati veri.

## Da decidere prima di implementare

1. il cookie funzionale con token casuale, oppure nessuna deduplica;
2. Turnstile sì o no;
3. la soglia minima per mostrare le percentuali;
4. la conservazione dei voti dopo la chiusura (decisione separata).

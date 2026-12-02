# Backend — sicurezza e privacy

Principio: **deny by default**. Ogni cosa è negata finché una configurazione valida o una
migration esplicita non la concede. Lo stato si riferisce alle fondamenta del 2 dicembre
2026.

## Credenziali

- **Nessuna credenziale segreta nel frontend, nel repository o nella build.**
  - I valori stanno solo nelle variabili d'ambiente di Cloudflare: `SUPABASE_KEY` come
    secret. In locale stanno in `.dev.vars`, ignorato da git.
  - Un test cerca chiavi `sb_secret_…`, chiavi private e JWT nei file tracciati, e
    verifica che `.dev.vars`, `.env*` e `.wrangler/` siano ignorati.
  - La build pubblica solo la sua allowlist e rifiuta `functions/`, `backend/`,
    `supabase/`, `tests/`, i file nascosti e `package.json`.
- **Nessuna chiave con privilegi globali.** `config.js` rifiuta ogni chiave che scavalca
  la RLS:
  - le chiavi `sb_secret_…`;
  - i JWT con ruolo diverso da `anon`, compreso `service_role`.

  In quel caso la configurazione è invalida e tutto resta spento.

### Alternative valutate per l'accesso al database

| Opzione | Privilegi | Pro | Contro | Scelta |
|---|---|---|---|---|
| Chiave `service_role` / secret nel backend | globali, scavalca la RLS | semplice, serve agli URL firmati di Storage | un errore nel codice o una fuga della chiave espone tutto | **rifiutata** (salvo, eventualmente, Storage, da decidere a parte) |
| JWT con un ruolo dedicato, firmati dal backend | quelli del ruolo | privilegi su misura | serve il segreto di firma JWT del progetto, che permette di firmare qualunque ruolo (anche `service_role`): stesso rischio di prima | rifiutata |
| Connessione Postgres diretta con un utente dedicato (pooler) | quelli dell'utente | minimo privilegio reale, nessun Data API | un driver Postgres nel backend (dipendenza), gestione delle connessioni dai Workers, password da custodire | alternativa valida, più complessa |
| **Chiave publishable + sole funzioni `api.*` concesse ad `anon`** | solo le funzioni concesse una per una | nessuna dipendenza, privilegi stabiliti nelle migration e verificabili, le tabelle restano irraggiungibili | se la chiave trapela si possono chiamare le stesse funzioni (con gli stessi controlli) | **scelta** |

## Database: privilegi espliciti nelle migration

`supabase/migrations/20261202090000_foundations.sql`:

- **Schema `api`:** contiene solo funzioni. `usage` è concesso ad `anon` e nessuna
  funzione è eseguibile finché non viene concessa.
- **Privilegi predefiniti revocati:** per tutte le funzioni nuove (`execute` da `public`).
  In `api` e `public`, nessun privilegio automatico ad `anon` o `authenticated` su
  tabelle, sequenze e funzioni.
- **`api.ping()`:** l'unica funzione concessa. Restituisce `'ok'` e non legge nulla.

**Proposta per i moduli**, non applicata (`supabase/proposals/0001_modules_draft.sql`):

- uno schema privato per modulo, mai esposto;
- RLS **abilitata e forzata** su ogni tabella, nessuna policy per `anon` o
  `authenticated`;
- funzioni `security definer` con `search_path` vuoto, possedute da un ruolo `NOLOGIN` per
  modulo che ha solo i privilegi di quel modulo;
- per i contributi, solo inserimento: l'API non può rileggere un contributo né un
  recapito.

**Supabase Auth.** I visitatori non hanno account. Le iscrizioni vanno disattivate in
dashboard (vedi le operazioni manuali): altrimenti chiunque abbia la chiave publishable
potrebbe crearsi un utente `authenticated`. Le migration comunque non concedono nulla ad
`authenticated`.

**Data API.** Va esposto solo lo schema `api`; `public` va tolto. Da fare in dashboard, e
solo quando la migration sarà applicata.

## Richieste

- **Validazione lato server.** Ogni corpo viene validato con uno schema esplicito
  (`validate.js`):
  - tipi, liste chiuse, lunghezze massime, caratteri di controllo rifiutati;
  - **campi sconosciuti rifiutati**.

  Le funzioni SQL e i vincoli delle tabelle ricontrollano. L'autorizzazione non dipende
  mai dal JavaScript del browser.
- **Limiti espliciti:**
  - corpo JSON al massimo 16 KB, sia come `Content-Length` annunciato sia mentre viene
    letto (il flusso si interrompe oltre il limite);
  - `Content-Type: application/json` obbligatorio;
  - metodi consentiti per rotta;
  - timeout di 5 secondi verso Supabase.

  Gli upload dei file avranno limiti propri, decisi con il modulo.
- **Nessun CORS:**
  - `OPTIONS` (preflight) è rifiutato e nessuna risposta ha `Access-Control-Allow-*`;
  - le richieste di scrittura con `Origin` di un altro sito, `Origin: null` o
    `Sec-Fetch-Site` diverso da `same-origin`/`none` ricevono 403.

  Il sito chiama solo la propria API, quindi non serve altro.
- **Errori:**
  - messaggi fissi e codici;
  - mai stack trace, messaggi di eccezione, errori di Supabase o configurazione (test
    dedicati);
  - un `requestId` casuale per ritrovare la riga di log, non collegato a nulla.
- **Header su ogni risposta:** `Cache-Control: no-store`, `X-Content-Type-Options:
  nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none';
  frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin`.
- **Nessun endpoint diagnostico.**
  - `/api/health` risponde in modo identico qualunque sia la configurazione.
  - Non esiste una verifica pubblica della connessione al database: la si fa con i test
    locali o con un controllo dalla dashboard.

## Protezione dagli abusi (predisposta, non attiva)

C'è già il codice d'errore `rate_limited` (429). Opzioni, da decidere insieme ai moduli:

1. **Regole di rate limiting di Cloudflare:** si applicano a una zona, quindi al dominio
   personalizzato quando `milanovisibile.com` sarà su Cloudflare. Non funzionano su
   `*.pages.dev`.
2. **Turnstile** (Cloudflare) sui soli invii: sondaggio e contributi.
3. **Un contatore in Postgres** per finestra di tempo, senza IP, legato a ciò che si
   protegge (per esempio i voti per sondaggio al minuto).

## Logging

Una riga per richiesta, con campi fissi: `requestId`, `route` (ripulita e troncata),
`method`, `status`, `ms`, `code`, ed eventualmente `upstreamStatus`.

- **Mai:** IP, user agent, query string, corpo, header, valori di configurazione o chiavi.
  Un test manda un'email nella query, un IP e un user agent nelle intestazioni, e
  verifica che non compaiano.
- **Conservazione:** Cloudflare mostra queste righe nei log in tempo reale del
  deployment. Non è attivata nessuna conservazione dei log (Workers Logs).

## Ambienti separati

- **Valori per ambiente:** `MV_ENV` e le altre variabili sono separate tra Production e
  Preview su Cloudflare, e in `.dev.vars` in locale.
- **Anteprime e dati reali:** le anteprime non devono mai raggiungere il database con dati
  reali.
  - Oggi non hanno nessuna variabile Supabase.
  - In futuro, `PRODUCTION_SUPABASE_REFS` in `config.js` impedirà a `development` e
    `preview` di usare il progetto di produzione anche per errore di configurazione (test
    dedicato).
- **Anteprime pubbliche:** oggi lo sono. Raccomandazione: Cloudflare Access sulle
  anteprime (vedi le operazioni manuali). Anche senza, le funzionalità sono spente perché
  `MV_FEATURES` è vuota.
- **Configurazione richiesta:** senza una configurazione esplicita e valida (`MV_ENV`
  noto, funzionalità elencate, Supabase valido e non privilegiato) ogni funzionalità
  risponde «disabled».

## Privacy

La privacy è un requisito architetturale.

**Dati raccolti di proposito dall'applicazione** (quando i moduli esisteranno):

- **Participation:**
  - la scelta e il giorno del voto (non l'ora);
  - se approvata, una chiave di deduplica non reversibile, valida per quel solo
    sondaggio.
- **Contributions:**
  - il materiale e le sue informazioni;
  - il consenso e la versione dell'informativa;
  - **a parte**, i recapiti facoltativi (nome, email), con conservazione propria;
  - i file in un bucket privato.
- **Research Analytics:** gli eventi della tassonomia 1.0, già senza dati personali (vedi
  [analytics.md](analytics.md)), arrotondati al minuto.

**Mai raccolto né conservato:**
- indirizzi IP;
- user agent;
- fingerprint;
- identificativi di visitatore o di sessione;
- cookie di tracciamento;
- collegamenti tra voti, contributi ed eventi: nessuna chiave in comune.

**Metadati trattati dai fornitori, non dall'applicazione:**

- **Cloudflare:** vede l'IP e le intestazioni di ogni richiesta per consegnarla e
  proteggerla (log di rete, sicurezza). Questi dati restano nei sistemi di Cloudflare
  secondo le sue condizioni, non nel nostro database. Cloudflare Web Analytics, se
  attivato, non usa cookie.
- **Supabase:** vede le chiamate del backend, quindi l'IP dei server di Cloudflare,
  **non** quello del visitatore. Il browser non parla mai con Supabase.

Queste voci vanno descritte nell'informativa privacy («Dove sono conservati», «Statistiche
di visita»).

**Controllo dei dati:**
- tutto sta nel progetto Supabase dell'organizzazione Milano Visibile (regione Europa);
- l'esportazione si fa con `pg_dump` o con l'esportazione della dashboard;
- la cancellazione per richiesta dell'interessato è possibile, perché i recapiti stanno
  in una tabella a parte, collegata al solo contributo.

**Decisioni da approvare prima di implementare** (non ancora prese):
- identificativi temporanei;
- prevenzione dei voti multipli;
- tempi di conservazione di voti, recapiti ed eventi.

## Rischi residui

Sono nel [report](backend-report.md).

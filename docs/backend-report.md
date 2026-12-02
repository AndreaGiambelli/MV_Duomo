# Backend Foundations — report (2 dicembre 2026)

Fase: fondamenta del backend. Commit **locali** su `duomo-2026`, **non pushati**.

## Cosa è stato fatto

- **Audit:** letti repository, documentazione (partecipazione, analytics, pubblicazione)
  e adapter. I punti di aggancio sono:
  - `createRemoteAdapter()` in `js/participation-service.js`, oggi vuoto;
  - un futuro adapter di `js/analytics.js`;
  - `js/environment.js`, da mantenere.

  Il frontend **non è stato modificato**.
- **Struttura:**
  - Cloudflare Pages Functions in `functions/api/` (middleware, `/api/health`, 404 JSON
    per il resto);
  - codice comune in `backend/shared/` (risposte ed errori uniformi, limiti, validazione,
    configurazione validata, adapter Supabase, log minimo);
  - tre moduli indipendenti in `backend/modules/`, solo manifesti e README, spenti;
  - migration versionate in `supabase/migrations/` (solo le fondamenta) e proposta di
    schema in `supabase/proposals/`.
- **Sviluppo locale senza installare nulla:** `npm test` (test runner di Node) e
  `npm run dev:api` (server che imita le Pages Functions). `package.json` non ha
  dipendenze.
- **Documenti:** [architettura](backend-architecture.md), [sicurezza e
  privacy](backend-security.md), [proposta di schema](backend-schema-proposal.md),
  [operazioni manuali](backend-manual-operations.md), questo report. Le variabili
  d'ambiente sono in architettura, «Configurazione e variabili d'ambiente».

## Test (eseguiti in locale)

`npm test`: **37 test, 36 superati, 1 saltato, 0 falliti.**

| Ambito | Cosa verifica |
|---|---|
| Configurazione | tutto spento senza configurazione; ambienti e funzionalità sconosciuti invalidano tutto; le funzionalità richiedono Supabase; chiavi privilegiate rifiutate (`sb_secret_`, JWT `service_role`); `http` e host non Supabase solo in sviluppo; sviluppo e anteprima bloccati verso un progetto di produzione; nessun valore nei messaggi; configurazione immutabile |
| HTTP e validazione | limite di 16 KB (annunciato, letto, flusso senza lunghezza); `Content-Type`; JSON malformato o non oggetto; controllo dell'origine; errori a messaggio fisso senza dettagli; schemi che rifiutano campi sconosciuti e caratteri di controllo |
| API | `/api/health` (GET, HEAD, 405 con `Allow`, header di sicurezza, nessuna CORS); risposta identica con qualunque configurazione; preflight rifiutato; scrittura da altro sito rifiutata; 404 JSON per ogni altro `/api/*`; log con soli campi ammessi (niente email, token, IP, user agent) |
| Adapter Supabase | contro un finto Data API locale: endpoint, chiave, schema `api`, bearer solo per le chiavi JWT; solo funzioni dichiarate; errori, timeout, risposte malformate e chiave errata diventano `upstream_unavailable` senza riportare il testo di Supabase |
| Struttura | moduli che importano solo `backend/shared`; manifesti vuoti; solo Web API nel backend; nomi e regole delle migration; nessun segreto nei file tracciati e file locali ignorati da git; la build statica, su una copia, passa i controlli e non contiene file del backend |
| Server locale | `/api/health` via HTTP reale; sito statico servito; percorsi fuori da `dist/` rifiutati |
| **Saltato** | `supabase-local.test.js`: richiede un Supabase locale reale (Docker con la CLI), non disponibile |

Ho anche controllato che la build statica e il comportamento del sito siano invariati:
`dist/` è identica e la build esclude il backend.

## Decisioni prese

1. **Accesso al database:** solo funzioni RPC nello schema `api`, con la chiave
   **publishable**; nessuna chiave `service_role` o secret, e `config.js` le rifiuta.
   Il confronto con le alternative è in [backend-security.md](backend-security.md).
2. **Deny by default su tre livelli:**
   - **configurazione:** qualunque problema spegne tutto;
   - **API:** metodi, origine, dimensione, validazione;
   - **database:** privilegi revocati, RLS forzata, grant uno per uno.
3. **Nessun CORS:** l'API serve solo il sito stesso.
4. **`/api/health` senza informazioni** e nessun endpoint diagnostico. La connettività al
   database si verifica solo con i test locali.
5. **Moduli indipendenti:** schema, funzioni, interruttore e manifest propri; nessun
   import incrociato, nessuna chiave comune.
6. **Anteprime senza database.** Più avanti, `PRODUCTION_SUPABASE_REFS` impedirà
   comunque ad anteprime e sviluppo di usare il progetto di produzione.
7. **Nessuna nuova dipendenza.** Solo Web API e test runner di Node. wrangler, Supabase
   CLI e PGlite restano da approvare.
8. **Formato delle migration:** quello della Supabase CLI. La proposta di schema sta fuori
   dalle migration.

## Compromessi

- **Server locale su Node invece che su workerd.** Imita le Pages Functions abbastanza per
  sviluppare e testare. Il codice usa solo Web API, ma differenze sottili del runtime
  Cloudflare non sarebbero rilevate. La verifica autorevole sarà `wrangler pages dev`, se
  approvato, o il primo deployment di anteprima.
- **Data API simulato nei test.** L'adapter è verificato contro un finto PostgREST che
  risponde come quello vero per le chiamate RPC, non contro Supabase.
- **Chiave publishable invece di un utente Postgres dedicato.** È più semplice e non
  richiede dipendenze né gestione delle connessioni. In cambio la chiave, se trapelasse,
  permetterebbe di chiamare le funzioni `api.*` concesse (non le tabelle). L'alternativa
  con utente dedicato resta possibile più avanti.
- **`package.json` alla radice** (`"type": "module"`, necessario per eseguire le
  Functions nei test). Cloudflare potrebbe eseguire `npm install` prima della build: senza
  dipendenze è un'operazione vuota.

## Rischi residui

1. **Migration mai eseguite.** `20261202090000_foundations.sql` e la bozza dei moduli non
   sono state eseguite su nessun PostgreSQL (manca un database locale). Errori di sintassi
   o di permessi sono possibili. Esempi:
   - le `alter default privileges` per schema;
   - la proprietà delle funzioni assegnata a ruoli `NOLOGIN`, che richiede che il ruolo
     della migration ne sia membro.

   Vanno eseguite e testate in locale prima di qualunque uso remoto.
2. **Anteprime pubbliche.** Dopo il push, `/api/health` sarà raggiungibile da chiunque
   conosca l'URL di un'anteprima, finché Access non è attivo. Non espone nulla, ma rende
   visibile che esiste un'API.
3. **Nessuna limitazione di frequenza attiva.** Oggi non c'è nulla da abusare (nessun
   modulo acceso), ma va decisa prima di accendere sondaggio o contributi. Le regole di
   Cloudflare richiedono il dominio personalizzato.
4. **Iscrizioni Supabase Auth aperte**, se non sono già state chiuse in dashboard: vedi le
   operazioni manuali.
5. **Riconoscimento delle chiavi.** `config.js` riconosce le chiavi dal prefisso o dal
   ruolo dentro il JWT. Un formato futuro di Supabase verrebbe rifiutato
   («unrecognized»): sicuro, ma da aggiornare.
6. **Commenti con nomi interni.** I commenti nei file pubblicati citano nomi di documenti
   interni. È un rischio minimo, già segnalato.

## Da approvare prima della prossima fase

Il dettaglio è in [backend-architecture.md](backend-architecture.md), «Decisioni da
approvare»:

1. prevenzione dei voti multipli e identificativi temporanei;
2. tempi di conservazione di voti, recapiti ed eventi;
3. meccanismo di upload: URL firmati, che richiedono una chiave Storage privilegiata,
   oppure una policy Storage limitata;
4. strumenti locali: wrangler; Docker con la Supabase CLI; oppure PGlite;
5. protezione dagli abusi: rate limiting, Turnstile, contatori in Postgres;
6. attivazione di Cloudflare Web Analytics e aggiornamento dell'informativa;
7. Cloudflare Access sulle anteprime, raccomandato prima del push.

## Prossimo passo

Esamina questo report e i documenti. Se va bene:

1. fai le operazioni manuali di Cloudflare (`MV_ENV`, compatibility date, Access);
2. poi il push di `duomo-2026`, che resta fermo finché non lo autorizzi.

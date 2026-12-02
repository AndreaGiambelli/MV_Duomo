# Backend — architettura (fondamenta)

Stato al 2 dicembre 2026: **solo fondamenta**. C'è un endpoint, `/api/health`. I tre
moduli (Participation, Contributions, Research Analytics) non sono implementati e sono
spenti. Nessun database remoto è collegato e nessuna migration è stata applicata fuori
dal locale.

Documenti collegati:

- [backend-security.md](backend-security.md) — sicurezza e privacy;
- [backend-schema-proposal.md](backend-schema-proposal.md) — proposta di schema dei
  moduli;
- [backend-manual-operations.md](backend-manual-operations.md) — operazioni manuali
  nelle dashboard;
- [backend-report.md](backend-report.md) — decisioni, rischi, compromessi.

## In una riga

Il sito statico resta com'è (`scripts/build.py` → `dist/`). Le Cloudflare Pages Functions
in `functions/` rispondono solo sotto `/api/`. Il codice comune sta in `backend/`. Il
database è Supabase PostgreSQL, raggiungibile solo dal backend e solo attraverso funzioni
SQL dichiarate. I visitatori non hanno account.

## Struttura

```
functions/                    Cloudflare Pages Functions (routing a file)
  api/
    _middleware.js            prima di ogni /api/*: origine, configurazione, errori,
                              header di sicurezza, una riga di log
    health.js                 GET/HEAD /api/health
    [[path]].js               ogni altro /api/*: 404 JSON
backend/
  shared/                     usato da tutti i moduli, solo Web API
    http.js                   risposte, errori uniformi, limiti, lettura JSON
    config.js                 variabili d'ambiente validate, interruttori
    validate.js               validazione server-side delle richieste
    supabase.js               chiamate RPC al Data API di Supabase
    log.js                    log minimo, a campi fissi
  modules/
    participation/            sondaggio            (solo manifest e README)
    contributions/            contributi e file    (solo manifest e README)
    research-analytics/       eventi comportamentali (solo manifest e README)
supabase/
  migrations/                 migration versionate (formato Supabase CLI)
    20261202090000_foundations.sql
  proposals/                  bozze, mai applicate
    0001_modules_draft.sql
tests/backend/                test automatici (node --test, nessuna dipendenza)
scripts/dev-api.mjs           server locale: dist/ + functions/api/
package.json                  "type": "module", script test e dev:api; nessuna dipendenza
.dev.vars.example             configurazione locale d'esempio (.dev.vars è ignorato da git)
```

Il frontend non è stato toccato.

**Riuso per altri progetti di Milano Visibile.** `backend/shared/`, il middleware e la
struttura `supabase/` non contengono nulla di specifico di *Le luci in Duomo*. Un nuovo
progetto copia `functions/`, `backend/shared/`, `supabase/migrations/…_foundations.sql` e i
test, poi aggiunge i propri moduli.

## Una richiesta, dall'inizio alla fine

1. **Pages** riceve `/api/...` ed esegue `functions/api/_middleware.js`. Il resto del sito
   è servito come prima, statico.
2. **Il middleware:**
   - rifiuta `OPTIONS` (nessun CORS);
   - rifiuta le richieste di scrittura provenienti dalle pagine di altri siti (`Origin`,
     `Sec-Fetch-Site`);
   - legge e valida la configurazione (`loadConfig(env)`) e la passa alla rotta in
     `context.data.config`;
   - assegna un `requestId` casuale.
3. **La rotta:**
   - controlla il metodo (`allowMethods`);
   - legge il corpo con un limite di dimensione (`readJson`, massimo 16 KB);
   - lo valida con uno schema esplicito (`validate.js`);
   - controlla che la sua funzionalità sia accesa (`featureEnabled`);
   - chiama il database solo tramite le funzioni SQL dichiarate nel suo manifest
     (`createSupabaseClient(…, { allow })`).
4. **La risposta:**
   - qualunque cosa venga lanciata diventa `{ ok: false, error: { code, message } }`,
     con un messaggio fisso;
   - il successo è `{ ok: true, data }`;
   - il middleware aggiunge gli header di sicurezza e scrive una riga di log con
     campi fissi.

**Codici d'errore:**

| Codice | HTTP | Note |
|---|---|---|
| `bad_request` | 400 | con `field`: il nome del campo, mai il valore |
| `forbidden_origin` | 403 | |
| `not_found` | 404 | |
| `method_not_allowed` | 405 | |
| `payload_too_large` | 413 | |
| `unsupported_media_type` | 415 | |
| `rate_limited` | 429 | predisposto |
| `disabled` | 503 o 404, a scelta del modulo | |
| `upstream_unavailable` | 502 o 503 | |
| `internal` | 500 | |

Il frontend li tradurrà nei propri codici: `network`, `unavailable`, `disabled`,
`rejected`.

## `/api/health`

`GET` o `HEAD`, risponde sempre `{"ok":true,"data":{"status":"ok"}}` con
`Cache-Control: no-store`. Non dice nulla di ambiente, versione, configurazione,
funzionalità o database, e la risposta è identica qualunque sia la configurazione (c'è un
test apposito). Serve solo a verificare che le Functions girino. Non tocca il database:
una verifica di connettività con il database non va esposta pubblicamente (vedi
sicurezza).

## I tre moduli

| Modulo | Funzionalità (`MV_FEATURES`) | Rotte previste | Schema privato | Prefisso RPC |
|---|---|---|---|---|
| Participation | `participation` | `GET /api/participation/poll`, `POST /api/participation/vote` | `participation` | `participation_` |
| Contributions | `contributions` | `POST /api/contributions/uploads`, `POST /api/contributions` | `contributions` | `contributions_` |
| Research Analytics | `research_analytics` | `POST /api/analytics/events` | `research_analytics` | `analytics_` |

**Indipendenza:**
- un modulo importa solo `backend/shared/`;
- chiama solo le funzioni SQL elencate nel proprio `manifest.js`;
- ha tabelle in uno schema proprio, senza chiavi condivise con gli altri: un voto, un
  contributo e un evento non si possono collegare;
- si accende con un interruttore proprio.

Due test lo verificano: nessun import incrociato, manifest vuoti finché i moduli non
esistono.

**Punti di aggancio con il frontend** (da usare quando i moduli esisteranno):

- **`js/participation-service.js`:** `createRemoteAdapter(config)` va scritto con le
  cinque operazioni già definite in [partecipazione.md](partecipazione.md).
  - `getPollStatus`, `submitVote`, `getPollResults` usano Participation;
  - `uploadAttachment`, `submitContribution` usano Contributions.

  Nel config: `mode: "live"`, `endpoint: "/api/"`. `js/environment.js` resta: in locale
  la demo, online solo `live` o `disabled`.
- **`js/analytics.js`:** un adapter `send({ name, props, v })` che accumula pochi eventi
  e li invia a `/api/analytics/events`, con `fetch(..., { keepalive: true })` o
  `navigator.sendBeacon` all'uscita. La validazione lato browser resta; il server valida
  di nuovo contro la stessa tassonomia.

## Configurazione e variabili d'ambiente

Lette in `backend/shared/config.js`.

- **Validazione:** se qualcosa manca, è sconosciuto o non è sicuro, la configurazione non
  è valida e **tutte** le funzionalità restano spente (deny by default).
- **Segnalazione:** i problemi sono solo codici (`mv_env_missing`,
  `supabase_key_privileged`, …), mai valori.

| Variabile | Dove | Valori | Segreta? |
|---|---|---|---|
| `MV_ENV` | Cloudflare (Production e Preview separati), `.dev.vars` | `production`, `preview`, `development` | no |
| `MV_FEATURES` | idem | vuota (predefinito: tutto spento) oppure elenco: `participation`, `contributions`, `research_analytics` | no |
| `SUPABASE_URL` | idem, solo quando un modulo verrà acceso | `https://<project-ref>.supabase.co`; in sviluppo anche `http://127.0.0.1:<porta>` | no |
| `SUPABASE_KEY` | idem, come **secret** di Cloudflare | la chiave **publishable** (o anon legacy) del progetto; quelle che scavalcano la RLS (`service_role`, `sb_secret_…`) sono rifiutate | trattata come segreta |

**Previste più avanti, non usate ora:**
- un «pepper» per le chiavi di deduplica dei voti, se approvata;
- il secret di Turnstile, se approvato;
- eventuali credenziali Storage, a seconda della decisione sugli upload.

In questo repository non c'è nessun valore segreto: `.dev.vars` è ignorato da git e
`.dev.vars.example` contiene solo valori di sviluppo vuoti.

**Ambienti:**

- **`development`:** il Mac, con `.dev.vars`. Può usare un Supabase locale.
- **`preview`:** i deployment di `duomo-2026` su `*.mv-duomo.pages.dev`, oggi
  raggiungibili pubblicamente.
  - **Database:** nessuno. Se un giorno servisse, un progetto Supabase separato con dati
    finti.
  - **Progetto di produzione:** `PRODUCTION_SUPABASE_REFS` in `config.js` elenca i progetti
    con dati reali, e `development` e `preview` non possono puntarci (controllo nel codice,
    con un test). L'elenco va riempito quando il progetto di produzione riceverà dati veri.
- **`production`:** il branch `production` (oggi il placeholder, senza `functions/`).

## Adapter Supabase: perché RPC e chiave publishable

Il backend non legge né scrive tabelle: chiama funzioni nello schema `api` attraverso il
Data API (`POST /rest/v1/rpc/<funzione>`, header `Content-Profile: api`).

**Perché funzioni e non tabelle:**
- le tabelle stanno in schemi privati, mai esposti, con RLS forzata;
- le funzioni sono l'unica superficie: ognuna è concessa esplicitamente
  (`grant execute … to anon`) e ricontrolla i dati;
- un modulo può chiamare solo quelle del suo manifest.

**Perché la chiave publishable e non la `service_role`/secret:** la chiave secret ha
privilegi globali e scavalca la RLS. Con la publishable il backend ha esattamente i
privilegi concessi al ruolo `anon` nelle migration: nessuno, tranne le funzioni elencate.

Un effetto collaterale è voluto: chi ottenesse la chiave publishable potrebbe chiamare le
stesse funzioni, ma solo quelle e con gli stessi controlli. La chiave comunque non va mai
nel frontend. Il confronto con le alternative è in
[backend-security.md](backend-security.md).

**Errori e tempi:**
- **Messaggi:** nessun messaggio di Supabase arriva al client; si registra solo lo status
  HTTP.
- **Timeout:** 5 secondi, poi `upstream_unavailable`.
- **Redirect:** non vengono seguiti.

## Migration

- **Formato:** quello della Supabase CLI: `supabase/migrations/<AAAAMMGGhhmmss>_<nome>.sql`.
  Un test controlla nomi e regole (nessun `grant` a `public` o `authenticated`, nessun
  dato, nessun `service_role`).
- **Oggi:** solo `…_foundations.sql`, con:
  - schema `api`;
  - privilegi predefiniti revocati;
  - `api.ping()`, una costante che serve ai test di connettività.
- **Proposta dei moduli:** è in `supabase/proposals/`, fuori dalle migration. Si trasforma
  in migration un modulo alla volta, dopo l'approvazione.

## Sviluppo locale

```bash
npm test                       # tutti i test (Node ≥ 20, nessuna installazione)
python3 scripts/build.py       # il sito statico, come prima
npm run dev:api                # http://127.0.0.1:8788: dist/ + /api/* (env da .dev.vars)
```

- **`scripts/dev-api.mjs`** imita le Pages Functions: middleware, routing a file,
  `context`. Gira però su Node, non sul runtime di Cloudflare (workerd).
  - Il codice in `backend/` e `functions/` usa solo Web API (un test lo controlla), quindi
    il comportamento coincide.
  - La verifica autorevole sarebbe `wrangler pages dev`, ma wrangler non è installato (da
    approvare).
- **Supabase locale:** non disponibile su questo Mac. Servono Docker e la Supabase CLI,
  non installati (da approvare). Per ora:
  - `tests/backend/supabase.test.js` prova l'adapter contro un finto Data API locale
    (PostgREST simulato su `127.0.0.1`);
  - `supabase-local.test.js` è pronto per il Supabase locale vero e si attiva con
    `SUPABASE_LOCAL_URL` e `SUPABASE_LOCAL_KEY`. Oggi è saltato.

  Le migration **non sono state eseguite** su nessun PostgreSQL: vedi il report.

## Impatto sul sito statico e sulle prestazioni

- **Build:** `dist/` non cambia; la build esclude esplicitamente `functions/`, `backend/`,
  `supabase/`, `tests/` e `package.json` (un test lo verifica costruendo una copia).
- **Routing:** Pages esegue le Functions solo per `/api/*`. Le pagine e gli asset statici
  non passano dal codice, quindi tempi e cache restano invariati.
- **Avvio delle Functions:** nessuna dipendenza, bundle di pochi KB.
- **Build di Cloudflare:** con `package.json` alla radice, Cloudflare potrebbe eseguire
  `npm install` prima della build. Senza dipendenze è un'operazione vuota.
- **Branch `production`:** non ha `functions/` e non è toccato.

## Decisioni da approvare prima di implementare i moduli

1. **Voti multipli.** Opzioni:
   - nessuna deduplica, più un limite di frequenza;
   - un identificativo casuale temporaneo nel browser, per quel solo sondaggio, salvato
     come HMAC con un pepper lato server, mai IP né fingerprint;
   - una verifica anti-bot (Turnstile).

   Sono possibili combinazioni. Proposta: la seconda, più un limite di frequenza.
2. **Identificativi temporanei:** se e dove (vedi sopra); oggi nessuno.
3. **Retention:**
   - recapiti dei contributori (cancellati dopo la revisione del contributo, o entro N
     mesi);
   - eventi analytics (per esempio 13 mesi);
   - voti (fino alla chiusura del sondaggio, poi solo aggregati?).
4. **Upload dei file.** Opzioni:
   - URL firmati di Storage, che richiedono una chiave Storage privilegiata nel backend;
   - una policy Storage che permetta ad `anon` di scrivere solo in `incoming/<uuid>`, con
     tipo e dimensione limitati.

   In entrambi i casi il bucket è privato e non c'è lettura pubblica.
5. **Strumenti locali:**
   - wrangler (runtime Cloudflare in locale);
   - Docker con la Supabase CLI (database locale completo);
   - in alternativa più leggera, PGlite (PostgreSQL in WebAssembly, una dipendenza npm di
     sviluppo) per eseguire le migration e verificare grant e RLS nei test.
6. **Protezione dagli abusi:** limiti di frequenza (regole Cloudflare, disponibili sul
   dominio personalizzato), Turnstile, oppure un contatore in Postgres.
7. **Cloudflare Web Analytics:** da attivare e da descrivere nell'informativa.

# Backend — architettura

Stato al 2 dicembre 2026, moduli e database aggiornati all'11 dicembre: **adapter PostgreSQL via Hyperdrive, ruoli dedicati per modulo,
verificati in locale su Supabase reale e nel runtime Cloudflare.**

- **Endpoint:** `/api/health`; `/api/participation/{poll,vote,results}` (spenti online:
  rispondono `disabled`). Contratto: [backend-poll-api.md](backend-poll-api.md).
- **Moduli** (stato all'11 dicembre 2026): Participation, Contributions e Research
  Analytics V1 ([research-analytics.md](research-analytics.md)) collaudati in staging,
  tutti e tre spenti.
- **Database remoto:** solo staging (`mv-duomo-staging`), 10 migration, tre Hyperdrive
  (uno per modulo); production non configurata.
- **Autenticazione backend → database:** direzione E approvata (ruoli PostgreSQL dedicati,
  Hyperdrive, nessuno schema applicativo esposto dal Data API).
- **Privacy:** requisito «banner-free by design»
  ([backend-privacy-by-design.md](backend-privacy-by-design.md)).

Documenti collegati:

- [backend-security.md](backend-security.md) — privilegi, ambienti, log, backup;
- [backend-privacy-by-design.md](backend-privacy-by-design.md) — cookie, memorizzazione,
  identificativi; scheda obbligatoria per modulo;
- [backend-hyperdrive-setup.md](backend-hyperdrive-setup.md) — passi remoti, limiti,
  consumi, rotazione;
- [backend-local-environment.md](backend-local-environment.md) — strumenti, versioni,
  comandi;
- [backend-schema-proposal.md](backend-schema-proposal.md) — bozza di schema dei moduli;
- [backend-poll-proposal.md](backend-poll-proposal.md) — proposta per il sondaggio;
- [backend-manual-operations.md](backend-manual-operations.md) — operazioni nelle
  dashboard;
- [backend-report.md](backend-report.md) — esiti, rischi, decisioni.

## In una riga

Il sito statico resta com'è (`scripts/build.py` → `dist/`). Le Cloudflare Pages Functions
in `functions/` rispondono solo sotto `/api/`. Ogni modulo parla con PostgreSQL (Supabase)
tramite il **proprio** binding Hyperdrive, con il **proprio** ruolo, e può solo eseguire
le funzioni del **proprio** schema. I visitatori non hanno account e non contattano mai
Supabase.

## Struttura

```
functions/api/                Pages Functions: _middleware.js, health.js, [[path]].js
backend/shared/               http, config, validate, postgres (adapter), log
backend/modules/              participation, contributions, research-analytics: manifest e README
supabase/
  config.jsonc                Supabase locale (CLI 3.4.0)
  migrations/                 20261202090000_foundations.sql, 20261202130000_module_roles.sql
  proposals/                  bozze mai applicate
tests/backend/                test unitari: npm test (nessuna VM)
tests/local/                  Supabase locale reale e Wrangler: npm run test:local
wrangler.toml                 configurazione Pages e binding Hyperdrive locali
package.json, package-lock.json   una sola dipendenza di produzione: pg 8.23.1
devtools/                     Wrangler e Supabase CLI (sviluppo, fuori dalla build)
scripts/local-env/            install-tools.sh, env.sh, provision-local-roles.sh
scripts/dev-api.mjs           server Node leggero per i test unitari (senza database)
```

Il frontend non è stato modificato.

## Una richiesta, dall'inizio alla fine

1. **Pages** esegue `functions/api/_middleware.js` solo per `/api/*`.
2. **Il middleware:** rifiuta preflight CORS e scritture da altri siti; legge e valida la
   configurazione (`loadConfig(env)`); assegna un `requestId` casuale.
3. **La rotta:** controlla metodo, dimensione e schema del corpo; controlla
   l'interruttore; ottiene il database del modulo da `config.databases[modulo]` (presente
   solo se il modulo è acceso e il binding è valido); chiama solo le funzioni dichiarate
   nel manifest con `createModuleDatabase(...).call(fn, params)`.
4. **La risposta:** ogni errore diventa `{ ok: false, error: { code, message } }` con un
   messaggio fisso; il middleware aggiunge gli header di sicurezza e una riga di log a
   campi fissi.

Codici d'errore: `bad_request` (400), `forbidden_origin` (403), `not_found` (404),
`method_not_allowed` (405), `payload_too_large` (413), `unsupported_media_type` (415),
`rate_limited` (429), `disabled`, `upstream_unavailable` (502/503), `internal` (500).

## Adapter del database (`backend/shared/postgres.js`)

- **Driver:** node-postgres (`pg`) **8.23.1**, versione esatta, con `package-lock.json`.
  Hyperdrive richiede `pg` ≥ 8.16.3. Nessun ORM, nessun query builder.
  - Scelto rispetto a `postgres` (Postgres.js), l'altro driver documentato da Cloudflare
    per Hyperdrive: è il più diffuso, puro JavaScript, con API a query parametrizzate
    esplicite; 14 pacchetti in tutto, nessuna vulnerabilità nota (`npm audit`).
- **Un client per richiesta:** il pool lo tiene Hyperdrive; il client si chiude a fine
  richiesta (con `waitUntil`, senza ritardare la risposta).
- **Solo funzioni, solo parametri:** il testo SQL è sempre
  `select <schema>.<funzione>($1, …, $n) as result`. Schema e nome della funzione vengono
  dalle liste del modulo e rispettano `^[a-z][a-z0-9_]{0,62}$`; i valori sono sempre
  parametri. Test con tentativi di SQL injection, contro il database reale.
- **Un modulo, un ruolo:** il binding deve collegarsi come `mv_<modulo>_backend` (o
  `mv_<modulo>_backend.<ref>` tramite il session pooler); altrimenti nessuna
  connessione.
- **Errori:** connessione fallita → 503; errore SQL → 502, oppure 503 per le classi
  `08`/`53`/`57` (connessione, risorse, timeout). Nei log solo l'evento e il codice
  SQLSTATE a cinque caratteri, mai messaggi, valori, host o utenti.
- **Timeout:** 5 s di connessione e di query lato client; `statement_timeout` del ruolo 5 s
  (3 s per gli analytics); `idle_in_transaction_session_timeout` 10 s.
- **Workerd:** `pg` usa i socket TCP di `nodejs_compat`. A runtime è attivo di default
  dalla compatibility date 2026-08-04, ma **il build di Cloudflare Pages lo richiede
  esplicitamente**: il deployment dell'anteprima `6b9d75e` (il primo con `pg` nel bundle)
  è fallito senza il flag. Da allora `wrangler.toml` dichiara
  `compatibility_flags = ["nodejs_compat"]`, come chiede la documentazione di Pages per
  Hyperdrive.

Il vecchio adapter Data API (`backend/shared/supabase.js`) è stato rimosso; la sua storia
resta in git (commit `3e2244a`, `7023bb3`).

## Database: ruoli e schemi per modulo

Migration `20261202130000_module_roles.sql`:

| | Participation | Contributions | Research Analytics |
|---|---|---|---|
| Schema privato | `participation` | `contributions` | `research_analytics` |
| Owner (`NOLOGIN NOINHERIT`) | `mv_participation_owner` | `mv_contributions_owner` | `mv_research_analytics_owner` |
| Backend (`LOGIN NOINHERIT NOBYPASSRLS`) | `mv_participation_backend` | `mv_contributions_backend` | `mv_research_analytics_backend` |
| `CONNECTION LIMIT` | 6 | 4 | 4 |
| `statement_timeout` | 5 s | 5 s | 3 s |
| Binding | `HYPERDRIVE_PARTICIPATION` | `HYPERDRIVE_CONTRIBUTIONS` | `HYPERDRIVE_RESEARCH_ANALYTICS` |

- Il backend ha **solo** `USAGE` sul proprio schema ed `EXECUTE` su funzioni concesse una
  per una (oggi `ping()`). Nessun privilegio su tabelle.
- `search_path` vuoto per i ruoli backend: ogni riferimento è qualificato.
- Funzioni `SECURITY INVOKER` per default; `SECURITY DEFINER` solo dove serve leggere o
  scrivere tabelle che il backend non vede, sempre possedute dall'owner (mai da
  `postgres`, che ha `BYPASSRLS`) e con `search_path` fissato.
- Nessuna password nelle migration: il provisioning è manuale
  ([backend-hyperdrive-setup.md](backend-hyperdrive-setup.md)).
- Il Data API non espone nessuno schema applicativo (`supabase/config.jsonc`:
  `api.schemas = ["graphql_public"]`; sul progetto ospitato da verificare).

## `/api/health`

`GET`/`HEAD`, sempre `{"ok":true,"data":{"status":"ok"}}` con `no-store`. Non tocca il
database e non rivela ambiente, versione, configurazione o funzionalità. Verificato in
Wrangler con configurazioni valide e non valide e con il database irraggiungibile.

## Moduli

| Modulo | Interruttore (`MV_FEATURES`) | Rotte previste | Schema |
|---|---|---|---|
| Participation | `participation` | `GET /api/participation/poll`, `POST /api/participation/vote`, `GET /api/participation/results` (implementate) | `participation` |
| Contributions | `contributions` | `POST /api/contributions/uploads`, `POST /api/contributions` | `contributions` |
| Research Analytics | `research_analytics` | `POST /api/analytics/events` | `research_analytics` |

**Indipendenza:** import solo da `backend/shared/`; funzioni del database solo dal proprio
manifest; schema, ruolo, binding, limite di connessioni e interruttore propri. Verificato
da test strutturali, sul database e in Wrangler.

**Prima di implementare un modulo:** la sua scheda in
[backend-privacy-by-design.md](backend-privacy-by-design.md) (cookie, memorizzazione,
terze parti, dati, identificativi, ricostruibilità, alternative aggregate).

## Configurazione e variabili

Validata in `backend/shared/config.js`, **fail-closed**: qualunque problema spegne tutte
le funzionalità. I problemi sono solo codici, mai valori.

| Nome | Dove | Valori | Segreto |
|---|---|---|---|
| `MV_ENV` | `wrangler.toml` per ambiente; dashboard per il branch `production` (impostato) | `development`, `preview`, `production` | no |
| `MV_FEATURES` | assente ovunque (tutto spento) | `participation`, `contributions`, `research_analytics` | no |
| `HYPERDRIVE_*` | binding: in locale da `wrangler.toml` + variabili `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_*`; remoti non ancora creati | oggetto binding | la password vive solo in Hyperdrive |
| `SUPABASE_URL`, `SUPABASE_KEY` | **non più usate**: se presenti, configurazione non valida | — | — |

**Identità del login: la verifica PostgreSQL (principio per tutti i moduli).**
Dietro Hyperdrive, `user`, `password` e `host` del binding sono quelli del proxy, non del
database di origine (verificato il 4 dicembre: [guida staging § 12.10](backend-staging-guide.md)).
Il Worker non può quindi sapere con quale ruolo si collegherà. Regola per ogni modulo,
Participation oggi, Contributions e Research Analytics quando nasceranno:

- ogni entry point applicativo (`ping` compreso) controlla per primo `session_user` contro
  il ruolo backend del modulo, scritto nel codice SQL e mai passato dal chiamante, prima
  di qualunque altro controllo o dato. Dentro SECURITY DEFINER si usa `session_user`, non
  `current_user`;
- i percorsi amministrativi (retention, manutenzione) restano separati e non passano da
  quel controllo: li esegue l'owner;
- nel Worker, il binding è verificato in modo stretto solo in development, dove i valori
  sono reali. In staging e production si rifiutano solo un ruolo riconoscibile come
  sbagliato e un host che non è Hyperdrive; la forma si registra a categorie, mai i
  valori;
- invariati per tutti: owner NOLOGIN, `search_path` vuoto, privilegi minimi, una
  migration incrementale per ogni cambiamento.

`contributions.ping()` ha il controllo dalla migration 8,
`research_analytics.ping()` dalla migration `20261207090000_research_analytics_core`.

**Limiti e contatori: atomici (principio per tutti i moduli).** Un limite si applica
nella stessa istruzione che consuma la risorsa (upsert condizionato sotto il limite); se
non c'è posto, l'operazione si annulla nella stessa transazione. Una lettura preliminare
del contatore è solo un rifiuto anticipato. Trovato e corretto nel collaudo
(`max_votes_per_minute`, migration `20261204180000_participation_rate_atomic`). Regole e
checklist per un modulo nuovo: [backend-lessons.md](backend-lessons.md).

**Database per ambiente:**

| Ambiente | Ammesso | Come è garantito |
|---|---|---|
| `development` | Supabase locale | id Hyperdrive segnaposto in `wrangler.toml`; stringhe di connessione locali solo in variabili d'ambiente sul Mac |
| `preview` | **nessuno** | branch con il proprio `wrangler.toml` senza binding (`lab-facciata`); il codice rifiuta qualunque binding con `MV_ENV=preview` |
| `staging` | Supabase `mv-duomo-staging`, solo dati sintetici | `[env.preview]` di `duomo-2026` (commit A): solo `HYPERDRIVE_PARTICIPATION`, `MV_ENV=staging`, `MV_STAGING_HOST`; build consentito solo da `duomo-2026`; backend attivo solo sull'alias esatto ([guida staging § 12](backend-staging-guide.md)) |
| `production` | Supabase `le-luci-in-duomo` | `[env.production] hyperdrive = []` finché non approvi; poi solo gli id remoti in quell'ambiente |

**Limite verificato:** dall'interno del Worker un binding locale e uno remoto sono
indistinguibili (entrambi `<id>.hyperdrive.local:5432`, Wrangler fa da proxy). Il codice
verifica che sia un vero binding Hyperdrive del ruolo giusto e che le anteprime non ne
abbiano; la separazione locale/remoto è garantita dalla configurazione, non dal codice.

## `wrangler.toml` e dashboard: precedenza

- **Branch che contengono il file** (`duomo-2026` e le sue anteprime): Pages prende dal
  file `compatibility_date`, variabili, binding e cartella di output; la dashboard li
  mostra in sola lettura e i suoi valori per quei campi non si applicano.
- **Branch `production`** (senza file): usa la dashboard. Impostati da te: `MV_ENV` e
  compatibility date `2026-12-01`, identici al file.
- **Restano sempre in dashboard:** comando di build, secret.
- I blocchi `vars` e `hyperdrive` **non si ereditano**: ogni ambiente li ripete.
- **Compatibility date:** `2026-12-01` ovunque, con il flag `nodejs_compat`. **Il branch
  `production`**, che non ha `wrangler.toml`, usa la dashboard: quando vi arriveranno le
  Functions con `pg`, il flag va aggiunto anche lì (*Settings → Runtime → Compatibility
  flags*, Production). Il runtime locale fissato
  (Wrangler 4.170.0, workerd 1.20261129.1) supporta date fino al 2026-11-29 e usa quella:
  scarto noto, nessuna differenza rilevante per il nostro codice tra le due date.

## Sviluppo e test in locale

Comandi e versioni: [backend-local-environment.md](backend-local-environment.md). Accendere e
spegnere l'ambiente: `npm run db:start`, `npm run db:status`, `npm run db:stop`.
- `npm test`: unitari, nessuna VM (39 test);
- `npm run test:local`: migration riproducibili, ruoli e privilegi, login reali,
  adapter contro il database, Data API, Wrangler con i binding Hyperdrive simulati, bundle
  senza credenziali (21 test).

## Impatto sul sito statico

- **`dist/`:** invariata. La build copia solo un elenco chiuso di file pubblici: niente
  `functions/`, `backend/`, `supabase/`, `tests/`, `package.json`, `node_modules/` (test
  dedicato).
- **Functions:** solo per `/api/*`; pagine e asset non passano dal codice.
- **`npm install` di Cloudflare:** installa ora `pg` (radice) per il bundle delle
  Functions; `devtools/` non viene installato.
- **Branch `production`:** non toccato.

## Decisioni aperte

1. **Remoto:** migration, password, configurazioni Hyperdrive (guida pronta).
2. **Connessione:** diretta IPv6 o session pooler (da provare alla creazione).
3. **Sondaggio:** implementazione dopo l'approvazione dell'adapter
   ([proposta](backend-poll-proposal.md)): Turnstile sì/no, durata del cookie, pepper.
4. **Analytics:** eventi o soli contatori aggregati; budget di richieste.
5. **Contributi e upload, retention:** decisioni separate.
6. **Audit tecnico e normativo** prima del lancio.

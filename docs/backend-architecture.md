# Backend — architettura

Stato al 2 dicembre 2026: **fondamenta, verificate in locale su Supabase reale e nel
runtime Cloudflare**.

- **Endpoint:** solo `/api/health`.
- **Moduli:** Participation, Contributions, Research Analytics non implementati e spenti.
- **Database remoto:** nessuno collegato; nessuna migration applicata fuori dal locale.
- **Autenticazione:** l'architettura backend → database è **raccomandata ma non ancora
  approvata** ([backend-security.md](backend-security.md)).

Documenti collegati:

- [backend-security.md](backend-security.md) — sicurezza, privacy, alternative di
  autenticazione, log, backup;
- [backend-local-environment.md](backend-local-environment.md) — strumenti, versioni,
  comandi;
- [backend-schema-proposal.md](backend-schema-proposal.md) — bozza di schema dei moduli;
- [backend-poll-proposal.md](backend-poll-proposal.md) — proposta per il sondaggio;
- [backend-manual-operations.md](backend-manual-operations.md) — operazioni nelle
  dashboard;
- [backend-report.md](backend-report.md) — esiti, rischi, decisioni.

## In una riga

Il sito statico resta com'è (`scripts/build.py` → `dist/`). Le Cloudflare Pages Functions
in `functions/` rispondono solo sotto `/api/`. Il codice comune sta in `backend/`. Il
database è Supabase PostgreSQL, raggiungibile solo dal backend. I visitatori non hanno
account.

## Struttura

```
functions/api/                Pages Functions: _middleware.js, health.js, [[path]].js
backend/shared/               http, config, validate, supabase (adapter), log: solo Web API
backend/modules/              participation, contributions, research-analytics: manifest e README
supabase/
  config.jsonc                Supabase locale (CLI 3.4.0), vedi local environment
  migrations/                 migration versionate; oggi solo 20261202090000_foundations.sql
  proposals/                  bozze mai applicate
tests/backend/                test unitari: npm test (nessuna dipendenza, nessuna VM)
tests/local/                  test su Supabase locale reale e Wrangler: npm run test:local
wrangler.toml                 configurazione Pages (fonte di verità per i deployment del branch)
devtools/                     Wrangler e Supabase CLI (dipendenze di sviluppo, fuori dalla build)
scripts/local-env/            install-tools.sh (Colima, Lima, Docker CLI), env.sh
scripts/dev-api.mjs           server Node leggero (senza VM), per i test unitari
package.json                  radice: script, nessuna dipendenza
```

Il frontend non è stato modificato.

## Una richiesta, dall'inizio alla fine

1. **Pages** esegue `functions/api/_middleware.js` solo per `/api/*`.
2. **Il middleware:**
   - rifiuta il preflight CORS e le scritture provenienti da altri siti;
   - legge e valida la configurazione (`loadConfig(env)`);
   - assegna un `requestId` casuale.
3. **La rotta:**
   - controlla il metodo;
   - legge il corpo con un limite (16 KB);
   - lo valida con uno schema esplicito;
   - controlla l'interruttore della funzionalità;
   - chiama il database solo tramite le funzioni dichiarate nel manifest del modulo.
4. **La risposta:**
   - ogni errore diventa `{ ok: false, error: { code, message } }` con un messaggio fisso;
   - il middleware aggiunge gli header di sicurezza e una riga di log a campi fissi.

Codici d'errore: `bad_request` (400, con il nome del campo), `forbidden_origin` (403),
`not_found` (404), `method_not_allowed` (405), `payload_too_large` (413),
`unsupported_media_type` (415), `rate_limited` (429), `disabled`, `upstream_unavailable`
(502/503), `internal` (500).

## `/api/health`

`GET`/`HEAD`, sempre `{"ok":true,"data":{"status":"ok"}}` con `no-store`. Non tocca il
database e non rivela ambiente, versione, configurazione o funzionalità.

È verificato in Wrangler:
- risposta identica con configurazione valida, invalida, con chiavi privilegiate e con
  il database irraggiungibile;
- nessuna verifica pubblica della connessione al database.

## Moduli

| Modulo | Interruttore (`MV_FEATURES`) | Rotte previste | Schema (raccomandato) |
|---|---|---|---|
| Participation | `participation` | `GET /api/participation/poll`, `POST /api/participation/vote` | `participation` |
| Contributions | `contributions` | `POST /api/contributions/uploads`, `POST /api/contributions` | `contributions` |
| Research Analytics | `research_analytics` | `POST /api/analytics/events` | `research_analytics` |

**Indipendenza:**
- import solo da `backend/shared/`;
- funzioni del database solo dal proprio manifest;
- schema, credenziale e interruttore propri;
- nessuna chiave in comune con gli altri moduli (verificato da test).

**Punti di aggancio del frontend** (quando i moduli esisteranno):
- `createRemoteAdapter()` in `js/participation-service.js`;
- un adapter `send()` in `js/analytics.js`;
- `js/environment.js` resta: online solo `live` o `disabled`.

## Configurazione e variabili

Validata in `backend/shared/config.js`, **fail-closed**: qualunque problema spegne tutte
le funzionalità. I problemi sono solo codici, mai valori.

| Variabile | Dove | Valori | Segreta |
|---|---|---|---|
| `MV_ENV` | `wrangler.toml` per ambiente (`[vars]`, `[env.preview.vars]`, `[env.production.vars]`); `.dev.vars` in locale | `development`, `preview`, `production` | no |
| `MV_FEATURES` | non definita (tutto spento) | elenco: `participation`, `contributions`, `research_analytics` | no |
| `SUPABASE_URL`, `SUPABASE_KEY` | solo in locale, verso il Supabase locale. **Da sostituire** se verrà approvata la raccomandazione (credenziali in Hyperdrive) | `http://127.0.0.1:54321`; chiave publishable locale | la chiave: trattata come segreta |

**Database ammessi per ambiente**, controllati nel codice oltre che nell'infrastruttura:

| Ambiente | Database ammesso |
|---|---|
| `development` | solo Supabase locale |
| `preview` | solo progetti in `STAGING_SUPABASE_REFS` (vuoto: nessuno) |
| `production` | solo progetti in `PRODUCTION_SUPABASE_REFS` (vuoto: nessuno) |

Dettagli in [backend-security.md](backend-security.md).

## `wrangler.toml` e fonte di verità

- **Contenuto:** `pages_build_output_dir = "dist"`, `compatibility_date = "2026-11-27"`
  (nessun flag), `MV_ENV` per ambiente, nessun segreto.
- **Fonte di verità:** per ogni deployment costruito da un branch che contiene il file
  (`duomo-2026` e le sue anteprime), Pages prende quei campi dal file e la dashboard li
  mostra in sola lettura.
- **Branch `production`:** è il placeholder e non ha il file, quindi i suoi deployment
  usano ancora la dashboard finché il file non vi arriva.
- **Restano nella dashboard:**
  - comando di build e cartella di output;
  - i secret, mai nel file.
- **Compatibility date:** 2026-11-27, la data più recente supportata dal runtime locale
  fissato (workerd 1.20261127.1). Vale identica in locale, Preview e Production, e cambia
  solo con un commit.
- **Variabili:** i blocchi `vars` non si ereditano, quindi ogni ambiente le ripete tutte.

## Adapter del database: stato e raccomandazione

- **Oggi:** `backend/shared/supabase.js` chiama funzioni nello schema `api` tramite il Data
  API, con la chiave publishable. Funziona, ed è verificato in Wrangler contro il Supabase
  locale.
- **Il problema:** il database reale ha confermato che **chiunque abbia la chiave
  publishable può chiamare le stesse funzioni** (oggi solo `api.ping()`, innocua). Questa
  architettura **non soddisfa** il requisito che il backend sia l'unica via.
- **Raccomandazione, in attesa di approvazione:** un ruolo PostgreSQL `LOGIN` dedicato per
  modulo, con soli `EXECUTE` sulle funzioni del modulo, e connessioni tramite Cloudflare
  Hyperdrive. Nessuno schema applicativo esposto dal Data API. Il confronto completo è in
  [backend-security.md](backend-security.md).
- **Cosa non è ancora cambiato:**
  - l'adapter;
  - la migration delle fondamenta, che crea `api` e concede `api.ping()` ad `anon`.

  Cambieranno dopo l'approvazione, insieme all'esposizione degli schemi in
  `supabase/config.jsonc`.

## Sviluppo e test in locale

Comandi e versioni sono in
[backend-local-environment.md](backend-local-environment.md). In breve:
- `npm test`: unitari, nessuna VM;
- `npm run test:local`: migration riproducibili, privilegi, Data API con credenziali
  pubbliche, separazione con ruolo dedicato, adapter in Wrangler.

## Impatto sul sito statico

- **`dist/`:** invariata. La build esclude `functions/`, `backend/`, `supabase/`,
  `tests/`, `package.json` (test dedicato).
- **Functions:** girano solo per `/api/*`; pagine e asset non passano dal codice.
- **Bundle:** 23,7 KB, compilato da Wrangler.
- **`npm install` di Cloudflare:** riguarda la sola radice, senza dipendenze (`devtools/`
  non viene installato).
- **Branch `production`:** non toccato.

## Decisioni aperte

1. **Autenticazione backend → database:** raccomandazione E (Hyperdrive e ruoli dedicati)
   oppure D.
2. **Esposizione degli schemi** nel Data API, che dipende dal punto 1. Proposta: nessuno
   schema applicativo.
3. **Sondaggio:** deduplica, Turnstile, soglia minima
   ([proposta](backend-poll-proposal.md)).
4. **Retention, contributi, upload** (chiavi S3 dello Storage?) e identificativi
   analytics: decisioni separate.
5. **Cloudflare Access** sulle anteprime e **Cloudflare Web Analytics**.

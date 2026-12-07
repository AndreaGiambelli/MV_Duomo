# Modulo `research_analytics` — Research Analytics V1

Contatori giornalieri degli eventi della tassonomia 1.0. Implementato in locale; spento
in staging e in produzione. Documentazione: [docs/research-analytics.md](../../../docs/research-analytics.md).

**Rotta:** `POST /api/analytics/events` (`functions/api/analytics/events.js`)
- `{ v: "1.0", events: [...] }`, al massimo 100 eventi; `text/plain` (sendBeacon) o JSON;
- risposta 204, senza corpo e senza cookie.

**File:**
- `routes.js`: validazione, riduzione in righe, una chiamata a `record()`;
- `taxonomy.js`: specchio di `EVENTS` di `js/analytics.js`. Il test RA1 li confronta
  valore per valore, quindi vanno cambiati insieme;
- `sources.js`: categorie di referrer e valori UTM ammessi;
- `manifest.js`: funzionalità `research_analytics`, funzioni `ping` e `record`.

**Database** (migration `20261207090000_research_analytics_core.sql`):
- `settings`: marcatore, interruttore e limite di chiavi per giorno;
- `daily_counts`: i contatori;
- `export`: la vista per il CSV, solo owner;
- `record()`: controlla per prima l'identità (`session_user`), poi il marcatore e
  l'interruttore; poi un upsert additivo in una sola istruzione;
- il ruolo backend ha un limite di 6 connessioni.

**Regole per il modulo:**
- importa solo `backend/shared/`, mai un altro modulo;
- parla con il database solo tramite `createModuleDatabase(config.databases.research_analytics, …)`,
  con il binding `HYPERDRIVE_RESEARCH_ANALYTICS` e il ruolo `mv_research_analytics_backend`;
- non legge né registra IP, user agent o altre intestazioni;
- non conserva eventi grezzi;
- nei log scrive solo codici chiusi.

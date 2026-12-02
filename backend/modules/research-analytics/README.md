# Modulo `research_analytics` — non ancora implementato

Gli eventi comportamentali della tassonomia 1.0 (docs/analytics.md).

**Stato:** solo fondamenta. Nessuna rotta, nessuna tabella applicata, funzionalità spenta
(`MV_FEATURES` non lo contiene).

**Rotte previste** (proposta, da confermare):

- `POST /api/analytics/events` — un piccolo lotto di eventi (anche con `navigator.sendBeacon`)

**Dati:** eventi validati contro la tassonomia, senza identificativi di visitatore o di sessione e senza IP.

**Regole per il modulo:**
- importa solo `backend/shared/`, mai un altro modulo;
- parla con il database solo tramite `createModuleDatabase(config.databases.research_analytics, { module: "research_analytics", allow: manifest.functions })`:
  binding `HYPERDRIVE_RESEARCH_ANALYTICS`, ruolo `mv_research_analytics_backend`, solo le funzioni
  dello schema `research_analytics` elencate in `manifest.js` (oggi `ping`), solo parametri;
- le sue tabelle stanno nello schema `research_analytics`, possedute da `mv_research_analytics_owner`, con RLS
  forzata; il ruolo backend non ha privilegi su di esse;
- risponde «disabled» se la sua funzionalità non è attiva (`featureEnabled(config, "research_analytics")`);
- valida ogni richiesta con `backend/shared/validate.js` prima di qualunque chiamata;
- **prima dell'implementazione:** scheda in `docs/backend-privacy-by-design.md` (cookie,
  memorizzazione, terze parti, dati, identificativi, alternative aggregate).

Schema proposto: `supabase/proposals/0001_modules_draft.sql` e
`docs/backend-schema-proposal.md`.

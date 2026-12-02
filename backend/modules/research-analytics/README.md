# Modulo `research_analytics` — non ancora implementato

Gli eventi comportamentali della tassonomia 1.0 (docs/analytics.md).

**Stato:** solo fondamenta. Nessuna rotta, nessuna tabella applicata, funzionalità spenta
(`MV_FEATURES` non lo contiene).

**Rotte previste** (proposta, da confermare):

- `POST /api/analytics/events` — un piccolo lotto di eventi (anche con `navigator.sendBeacon`)

**Dati:** eventi validati contro la tassonomia, senza identificativi di visitatore o di sessione e senza IP.

**Regole per il modulo:**
- importa solo `backend/shared/`, mai un altro modulo;
- chiama solo le funzioni del database elencate in `manifest.js` (prefisso `analytics_`),
  nello schema `api`; le sue tabelle stanno in uno schema privato proprio;
- risponde «disabled» se la sua funzionalità non è attiva (`featureEnabled(config,
  "research_analytics")`);
- valida ogni richiesta con `backend/shared/validate.js` prima di qualunque chiamata.

Schema proposto: `supabase/proposals/0001_modules_draft.sql` e
`docs/backend-schema-proposal.md`.

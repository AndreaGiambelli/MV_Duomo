# Modulo `contributions` — non ancora implementato

Fotografie, documenti, segnalazioni e ricordi inviati dai lettori.

**Stato:** solo fondamenta. Nessuna rotta, nessuna tabella applicata, funzionalità spenta
(`MV_FEATURES` non lo contiene).

**Rotte previste** (proposta, da confermare):

- `POST /api/contributions/uploads` — prepara il caricamento di un file (Storage privato)
- `POST /api/contributions` — un contributo

**Dati:** i contributi, i file in Storage privato e, separati, i recapiti (nome, email) di chi li ha inviati, con una conservazione propria.

**Regole per il modulo:**
- importa solo `backend/shared/`, mai un altro modulo;
- chiama solo le funzioni del database elencate in `manifest.js` (prefisso `contributions_`),
  nello schema `api`; le sue tabelle stanno in uno schema privato proprio;
- risponde «disabled» se la sua funzionalità non è attiva (`featureEnabled(config,
  "contributions")`);
- valida ogni richiesta con `backend/shared/validate.js` prima di qualunque chiamata.

Schema proposto: `supabase/proposals/0001_modules_draft.sql` e
`docs/backend-schema-proposal.md`.

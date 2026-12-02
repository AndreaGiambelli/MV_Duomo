# Modulo `participation` — non ancora implementato

Il sondaggio «E se tornassero ad accendersi?».

**Stato:** solo fondamenta. Nessuna rotta, nessuna tabella applicata, funzionalità spenta
(`MV_FEATURES` non lo contiene).

**Rotte previste** (proposta, da confermare):

- `GET /api/participation/poll` — stato del sondaggio e risultati aggregati
- `POST /api/participation/vote` — un voto

**Dati:** voti e risultati aggregati; nessun dato personale. Come riconoscere un voto ripetuto è una decisione aperta (docs/backend-architecture.md, «Decisioni da approvare»).

**Regole per il modulo:**
- importa solo `backend/shared/`, mai un altro modulo;
- chiama solo le funzioni del database elencate in `manifest.js` (prefisso `participation_`),
  nello schema `api`; le sue tabelle stanno in uno schema privato proprio;
- risponde «disabled» se la sua funzionalità non è attiva (`featureEnabled(config,
  "participation")`);
- valida ogni richiesta con `backend/shared/validate.js` prima di qualunque chiamata.

Schema proposto: `supabase/proposals/0001_modules_draft.sql` e
`docs/backend-schema-proposal.md`.

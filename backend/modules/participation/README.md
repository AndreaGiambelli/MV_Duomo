# Modulo `participation` — non ancora implementato

Il sondaggio «E se tornassero ad accendersi?».

**Stato:** solo fondamenta. Nessuna rotta, nessuna tabella applicata, funzionalità spenta
(`MV_FEATURES` non lo contiene).

**Rotte previste** (proposta, da confermare):

- `GET /api/participation/poll` — stato del sondaggio e risultati aggregati
- `POST /api/participation/vote` — un voto

**Dati:** voti e risultati aggregati; nessun dato personale. Come riconoscere un voto ripetuto è una decisione aperta (docs/backend-poll-proposal.md).

**Regole per il modulo:**
- importa solo `backend/shared/`, mai un altro modulo;
- parla con il database solo tramite `createModuleDatabase(config.databases.participation, { module: "participation", allow: manifest.functions })`:
  binding `HYPERDRIVE_PARTICIPATION`, ruolo `mv_participation_backend`, solo le funzioni
  dello schema `participation` elencate in `manifest.js` (oggi `ping`), solo parametri;
- le sue tabelle stanno nello schema `participation`, possedute da `mv_participation_owner`, con RLS
  forzata; il ruolo backend non ha privilegi su di esse;
- risponde «disabled» se la sua funzionalità non è attiva (`featureEnabled(config, "participation")`);
- valida ogni richiesta con `backend/shared/validate.js` prima di qualunque chiamata;
- **prima dell'implementazione:** scheda in `docs/backend-privacy-by-design.md` (cookie,
  memorizzazione, terze parti, dati, identificativi, alternative aggregate).

Schema proposto: `supabase/proposals/0001_modules_draft.sql` e
`docs/backend-schema-proposal.md`.

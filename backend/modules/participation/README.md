# Modulo `participation` — il sondaggio

Il sondaggio «E se tornassero ad accendersi?».

**Stato:** implementato e verificato in locale (`routes.js`, `dedupe.js`, `settings.js`,
`botcheck.js`; migration `20261202160000_participation_poll.sql`). Spento online
(`MV_FEATURES` non lo contiene, nessun binding). Contratto:
`docs/backend-poll-api.md`; collaudo: `docs/backend-poll-testing.md`.

**Rotte:**

- `GET /api/participation/poll` — stato del sondaggio, partecipazione di questo browser
- `POST /api/participation/vote` — un voto (crea il cookie `mv_poll` se manca)
- `GET /api/participation/results` — risultati aggregati, pubblici

**Dati:** per voto: risposta, giorno, chiave HMAC; risultati solo aggregati (soglia 20). Scheda privacy in `docs/backend-privacy-by-design.md`.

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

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
- parla con il database solo tramite `createModuleDatabase(config.databases.contributions, { module: "contributions", allow: manifest.functions })`:
  binding `HYPERDRIVE_CONTRIBUTIONS`, ruolo `mv_contributions_backend`, solo le funzioni
  dello schema `contributions` elencate in `manifest.js` (oggi `ping`), solo parametri;
- le sue tabelle stanno nello schema `contributions`, possedute da `mv_contributions_owner`, con RLS
  forzata; il ruolo backend non ha privilegi su di esse;
- risponde «disabled» se la sua funzionalità non è attiva (`featureEnabled(config, "contributions")`);
- valida ogni richiesta con `backend/shared/validate.js` prima di qualunque chiamata;
- **prima dell'implementazione:** scheda in `docs/backend-privacy-by-design.md` (cookie,
  memorizzazione, terze parti, dati, identificativi, alternative aggregate).

Schema proposto: `supabase/proposals/0001_modules_draft.sql` e
`docs/backend-schema-proposal.md`.

## Identità del login (obbligatoria dalla prima migration applicativa)

Come Participation (migration `20261204150000_participation_identity.sql`): ogni
funzione applicativa di `contributions`, `ping` compreso, controlla **per prima** che
`session_user` sia `mv_contributions_backend`, scritto nel codice SQL e mai passato dal chiamante, prima
di qualunque altro controllo o dato. Si usa `session_user`, non `current_user`: dentro
SECURITY DEFINER `current_user` è l'owner, e `SET ROLE` non cambia `session_user`. Le
funzioni amministrative restano separate. Il motivo: dietro Hyperdrive `user` e `host`
del binding sono quelli del proxy, e il Worker non può verificare il ruolo
([docs/backend-architecture.md](../../../docs/backend-architecture.md)).

Anche ogni limite o contatore (per esempio invii per minuto) va applicato in modo
**atomico**, con test concorrenti reali. Regole e checklist completa per un modulo nuovo:
[docs/backend-lessons.md](../../../docs/backend-lessons.md) § 7.

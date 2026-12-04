# Modulo `contributions` — V1 in costruzione

Fotografie, documenti, segnalazioni e ricordi inviati dai lettori: un form di contatto
con allegati ([docs/backend-contributions-proposal.md](../../../docs/backend-contributions-proposal.md)).

**Stato (4 dicembre 2026):**

- **fatto in locale:**
  - strato del database, migration `20261204200000_contributions_core.sql`;
  - rotte `routes.js`, con il riconoscimento dei formati in `format.js`;
  - storage **Workers KV** (`CONTRIBUTIONS_FILES`, giurisdizione `eu` in staging e produzione; in locale un namespace simulato), con il database come fonte di verità (`confirm_file`);
  - adapter del frontend;
  - test unitari, del database (K1–K10), in workerd (WC1–WC4) e nel browser (B9);
- **staging:** nessun binding;
- funzionalità spenta (`MV_FEATURES` non la contiene).

**Rotte previste:**

- `POST /api/contributions/files`: un file per richiesta → `register_file`, poi lo
  storage;
- `POST /api/contributions`: il contributo → `submit` (`created` o `duplicate`; la
  futura notifica email solo su `created`).

**Dati:**
- `submissions`: risposte del form, nome ed email azzerabili, versione del consenso,
  giorno, «esaminato»;
- `files`: metadati degli allegati; gli oggetti stanno nello storage privato con l'`id`
  come chiave;
- `usage`: contatori dei limiti atomici;
- `settings`: marcatore, interruttore e limiti.

Mai IP, agente, ora del giorno, cookie o nome originale dei file.

**Funzioni:**
- API, eseguibili solo da `mv_contributions_backend`: `ping`, `register_file(env,
  submission, content_type, byte_size)`, `submit(env, submission, p jsonb)`;
- amministrative, solo dell'owner: `mark_reviewed`, `clear_contacts`,
  `delete_submission`, `orphan_files`, `discard_files`, `pending_deletions`,
  `release_files`. La cancellazione è in due tempi: il file viene scartato (resta
  tracciato e contato), poi si cancella da KV, e solo allora `release_files`
  restituisce lo spazio.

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

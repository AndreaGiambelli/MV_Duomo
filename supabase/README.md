# `supabase/` — schema del database

- `migrations/` — migration SQL versionate, nel formato della Supabase CLI
  (`<timestamp>_<nome>.sql`). Si applicano **solo in locale** finché non è deciso
  altrimenti. Oggi c'è solo `20261202090000_foundations.sql`: regole di base (deny by
  default, schema `api`, `api.ping()`), nessun dato.
- `proposals/` — bozze da discutere, **non migration**: nessuno strumento le applica.
  `0001_modules_draft.sql` è la proposta di schema dei tre moduli
  (`docs/backend-schema-proposal.md`).

Mancano di proposito `config.toml` e `seed.sql`: li genera `supabase init` della Supabase
CLI, che non è installata (servono Docker e la CLI, da approvare). Vedi
`docs/backend-manual-operations.md`, «Supabase locale».

Mai `supabase link` né `supabase db push` verso il progetto remoto senza una decisione
esplicita.

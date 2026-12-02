# `supabase/` — schema del database

- `config.jsonc` — Supabase locale (Supabase CLI 3.4.0, `devtools/`). Il Data API non
  espone schemi applicativi.
- `migrations/` — migration SQL versionate (`<timestamp>_<nome>.sql`), applicate **solo
  in locale** finché non è deciso altrimenti:
  - `20261202090000_foundations.sql` — privilegi predefiniti chiusi (deny by default);
  - `20261202130000_module_roles.sql` — per ogni modulo uno schema privato, un owner
    `NOLOGIN`, un ruolo backend `LOGIN` minimo, `ping()`. Nessuna password.
- `proposals/` — bozze da discutere, **non migration**: nessuno strumento le applica.

Password dei ruoli: in locale `scripts/local-env/provision-local-roles.sh`; in remoto
`docs/backend-hyperdrive-setup.md`. Mai `supabase link` né `supabase db push` verso il
progetto remoto senza una decisione esplicita.

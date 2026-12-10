# Research Analytics: piano di staging

## Stato (10 dicembre 2026)

| Passo | Stato |
|---|---|
| R1–R4 | **fatti** (utente): 10 migration applicate, nessuna in sospeso; i tre moduli `staging (disabled)`; password di `mv_research_analytics_backend` impostata; Hyperdrive `mv-staging-research-analytics`, id `0cad4c495af343ce9df16363b6e67a62` (verify-full con `mv-supabase-staging-ca`, caching off, limite d'origine 5) |
| § 2 configurazione | commit di `[env.preview]` in `wrangler.toml`: terzo binding, `MV_FEATURES` con `research_analytics`, `MV_ANALYTICS_MODE = "server"`; `[env.production]` invariato |
| § 3.1 connettività a interruttore spento, primo tentativo | **non superato** il 10 dicembre (deployment `21a91d26`): `config_invalid` con `*_binding_not_hyperdrive` per tutti e tre i moduli, `hostShape: other`, nessuna query. Causa: il formato non documentato dell'host Hyperdrive è cambiato (non più `*.hyperdrive.local`); il nostro codice era invariato. Correzione `ba3251a`: il controllo usa l'interfaccia ufficiale del binding (`connect()` e i campi) |
| § 3.1 connettività a interruttore spento | **superata** il 10 dicembre (deployment `27c669cd`). Dall'alias, alle 07:23:39 UTC: Participation, Contributions e Research Analytics → 503, con `*_blocked` / **`suspended`** nei log (121, 71 e 119 ms: la catena Worker → Hyperdrive → login → marcatore fino al database); nessun `config_invalid`. URL con hash: `staging_host_mismatch`, 0 ms, nessuna query. SQL (utente): moduli `staging false`, nessuna scrittura, privilegi corretti, `wrong_identity` da `postgres`, TLS sulle connessioni dei ruoli. Diagnostica temporanea `hostForm` (tutti e tre i binding): `labels=3;local=n;internal=n;hyperdrive=n;hex32=y;ip240=n`, poi rimossa |
| § 3.2 e seguenti | da fare, un passo alla volta |

7 dicembre 2026, aggiornato alla **tassonomia 1.1** (23 eventi, `contrib_file`). Riusa le
procedure già collaudate con Participation e Contributions:
- [backend-staging-guide.md](backend-staging-guide.md);
- [backend-contributions-staging-plan.md](backend-contributions-staging-plan.md).

Stesso progetto Supabase `mv-duomo-staging`, stesso progetto Pages, stesso Access.
Proporzionato: si verifica solo ciò che Research Analytics aggiunge.

**Chi fa cosa:**
- **io:** modifiche e test locali, lettura dei risultati, push e prove dal browser
  integrato, ciascuno dopo la tua autorizzazione;
- **tu:** dashboard, password, login, `--apply`, `--enable` / `--disable`, scritture
  SQL.

Participation e Contributions restano spenti; production intatta; solo piani Free.

## 1. Risorse remote (tu)

| Passo | Cosa | Atteso |
|---|---|---|
| R1 | `scripts/remote/migrate.sh staging --check` | in sospeso solo `20261207090000_research_analytics_core.sql`; marcatori di Participation e Contributions `staging (disabled)`; Research Analytics `none` |
| R2 | `scripts/remote/migrate.sh staging --apply` | migration applicata; `environment marker declared [research_analytics]: staging (operations disabled …)` |
| R3 | `scripts/remote/migrate.sh staging --set-backend-password --module research_analytics` | password del solo ruolo, inserita da te, mai in chat |
| R4 | Hyperdrive `mv-staging-research-analytics` | origine come gli altri due (`db.pyfjaexoqxlwbxgkomlg.supabase.co:5432`, database `postgres`), utente `mv_research_analytics_backend`; SSL **verify-full** con la CA `mv-supabase-staging-ca`; caching **off**; limite d'origine **5**, sotto il ruolo (6). L'id va comunicato a me |

**R5: verifiche in sola lettura** (editor SQL):

```sql
select (select environment || ' ' || operations_enabled from participation.settings) as p, (select environment || ' ' || operations_enabled from contributions.settings) as c, (select environment || ' ' || operations_enabled || ' ' || max_keys_per_day from research_analytics.settings) as ra, research_analytics.ping() as ping;
```

Atteso: `staging false | staging false | staging false 3000 | wrong_identity`.

```sql
select string_agg(p.proname, ',' order by p.proname) filter (where has_function_privilege('mv_research_analytics_backend', p.oid, 'execute')) as backend_can_execute, (select rolconnlimit from pg_roles where rolname = 'mv_research_analytics_backend') as conn_limit, has_schema_privilege('anon', 'research_analytics', 'usage') as anon, has_schema_privilege('mv_participation_backend', 'research_analytics', 'usage') as p_into_ra, (select count(*) from information_schema.role_table_grants where table_schema = 'research_analytics' and grantee in ('mv_research_analytics_backend', 'anon', 'authenticated', 'service_role')) as table_grants from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'research_analytics';
```

Atteso: `ping,record | 6 | f | f | 0`.

## 2. Configurazione (io, in locale, poi push su autorizzazione)

Un commit che cambia soltanto `wrangler.toml`, in `[env.preview]`:
- terzo binding Hyperdrive `HYPERDRIVE_RESEARCH_ANALYTICS` con l'id di R4;
- `MV_FEATURES = "participation,contributions,research_analytics"`;
- `MV_ANALYTICS_MODE = "server"`. Le variabili di `wrangler.toml` arrivano al build, come
  già verificato per `MV_POLL_MODE`. Il build lo accetta solo da `duomo-2026`.

`[env.production]` non cambia. Test locali completi prima del push. Dopo il push,
nel log di build deve comparire `analytics: server (daily counters)`.

## 3. Collaudo

Con Access attivo e i Real-time logs aperti sul nuovo deployment.

**3.1 Connettività con l'interruttore spento** (io):
- l'alias è caricato e la pagina è in modalità `server`;
- `POST /api/analytics/events` riceve un lotto valido.

Atteso:
- **503**, con `research_analytics_blocked` / `suspended` nei log. È la catena completa
  Worker → Hyperdrive → login → marcatore;
- `select count(*) from research_analytics.daily_counts` vale 0 (tu);
- Participation e Contributions rispondono ancora 503 come prima.

**3.2 Accensione** (tu): `scripts/remote/migrate.sh staging --enable --module research_analytics`.

**3.3 Una visita da desktop** (io, browser integrato):
- caricamento della pagina, lettura di qualche sezione, poi pagina nascosta, ancora
  lettura, pagina nascosta di nuovo;
- atteso: **2** richieste `/api/analytics/events`, entrambe 204, nessuna durante la
  lettura, nessun cookie, nessuno storage, nessun errore di script.

Poi tu esegui:

```sql
set role mv_research_analytics_owner; select day, name, key, n, seconds from research_analytics.daily_counts order by name, key; reset role;
```

Atteso:
- `page_view` con chiave vuota = 1, `device=desktop`, `referrer=none`;
- le sezioni lette in `section_view`, i secondi in `section_time`;
- `day` = oggi a Roma.

**3.4 Una visita da telefono** (tu, Safari su iPhone, dietro Access):
- lettura, poi passaggio a un'altra app, ritorno, chiusura della scheda;
- atteso: `device=phone` (+1) e i passi della visita. È la prova di `sendBeacon` su iOS,
  che i test locali non possono dare.

**3.4b Contributi e allegati** (io, browser integrato), solo se Contributions è acceso
per la prova, con la tua autorizzazione separata. Altrimenti si verifica in locale
(B9–B11) e qui solo via API:
- un lotto con `contrib_file` (`ok`, `unsupported`) e `contrib_submit` con `files=2`;
- atteso: righe `contrib_file|outcome=ok`, `contrib_file|outcome=unsupported`,
  `contrib_submit|files=2;mode=…;path=…`.

**3.5 Rifiuti e riduzione** (io, via API), tutti senza scritture:
- versione sbagliata (anche `1.0`), oltre 100 eventi, campo in più, corpo non JSON → 400;
- `contrib_submit` con le vecchie bande (`2-5`) o `contrib_file` con un nome di file → scartati;
- eventi fuori tassonomia scartati, gli altri contati;
- `utm_campaign` sconosciuta → `utm_campaign=other`; referrer sconosciuto → `other`.

**3.6 Limite di chiavi** (tu e io):
1. tu abbassi il limite:
   `set role mv_research_analytics_owner; update research_analytics.settings set max_keys_per_day = <righe di oggi + 3>; reset role;`
2. io invio 5 chiavi nuove. Atteso: 3 righe nuove, il resto in `overflow`;
3. tu ripristini 3000.

**3.7 Kill switch a pagina aperta:**
1. tu esegui `--disable --module research_analytics`;
2. io nascondo la pagina, che fa un nuovo invio. Atteso: 503, `suspended` nei log,
   contatori invariati.

Questo passo mostra anche il limite noto: una pagina già aperta continua a provare i
suoi invii, al massimo 2. Interruttore, `MV_FEATURES` e rollback fermano le scritture
o le query, non le richieste di pagine già caricate.

**3.8 Quote** (tu): nel pannello Cloudflare, richieste Functions e query Hyperdrive del
giorno coerenti con le prove (poche decine). Si annotano come riferimento per B15.

## 4. Pulizia (tu)

Con l'interruttore spento:

```sql
begin;
set local role mv_research_analytics_owner;
do $$
declare s research_analytics.settings;
begin
  select * into s from research_analytics.settings where singleton for update;
  if not found or s.environment <> 'staging' or s.operations_enabled then
    raise exception 'not staging with operations disabled: nothing changed';
  end if;
end
$$;
delete from research_analytics.daily_counts;
select (select count(*) from research_analytics.daily_counts) as rows, (select environment || ' ' || operations_enabled || ' ' || max_keys_per_day from research_analytics.settings) as marker;
commit;
```

Atteso: `0 | staging false 3000`. In staging sono dati di prova per costruzione: il
database è separato dalla produzione e il marcatore lo garantisce.

## 5. Rollback

1. `--disable --module research_analytics`: nessuna scrittura, subito.
2. Rollback di Pages al deployment precedente, oppure revert del commit di configurazione
   (§ 2) e push:
   - le pagine **caricate da quel momento** non inviano più nulla;
   - quelle **già aperte** possono ancora fare i loro invii (al massimo 2 ciascuna)
     finché restano aperte. Ricevono 404 o 503: richieste delle Functions sì, query
     no, se il deployment attivo non ha `research_analytics` in `MV_FEATURES`.
3. Pulizia (§ 4).
4. L'Hyperdrive `mv-staging-research-analytics` si può eliminare: è indipendente dagli
   altri moduli.

## 6. Autorizzazioni, in ordine

1. R1–R5 (tu), poi la consegna dell'id Hyperdrive.
2. Il commit di configurazione (§ 2) in locale, poi il push.
3. § 3.1, poi l'accensione (3.2) e §§ 3.3–3.8.
4. Pulizia e `--disable`.

# Contributions: piano di staging (preparato, non eseguito)

4 dicembre 2026. Riusa le procedure già collaudate con Participation
([backend-staging-guide.md](backend-staging-guide.md) §§ 4–13) e lo stesso progetto
Supabase `mv-duomo-staging`, lo stesso progetto Pages e lo stesso Access. Proporzionato:
non ripete i test infrastrutturali già superati da Participation, verifica ciò che
Contributions aggiunge.

**Chi fa cosa:**
- **io:** solo modifiche e test **locali**, la lettura dei risultati, i push e le prove
  dal browser integrato, ciascuno dopo la tua autorizzazione;
- **tu:** ogni operazione in dashboard, ogni comando con password o login e ogni
  `--enable` / `--disable`.

Production intatta in ogni passo.

## Stato (6 dicembre 2026)

| Passo | Stato |
|---|---|
| R1 namespace KV | `mv-staging-contributions`, id `abaa2388e2b3481b848d4a6e06484e28`, giurisdizione `eu`, Workers Free, nessun upgrade (utente, Wrangler 4.170.0) |
| R2–R4 migration 8, marcatore, password | applicata; marcatore Contributions `staging`, interruttore spento; password di `mv_contributions_backend` impostata (utente) |
| R5 Hyperdrive | `mv-staging-contributions`, id `6be44a48638c41ed865f11bd4f5a6ebb`, verify-full con `mv-supabase-staging-ca`, caching off, limite d'origine **5**: Cloudflare non accetta meno |
| Adeguamento | il ruolo passa da 4 a **6** connessioni (migration 9 `20261206090000_contributions_connection_limit.sql`), come per Participation (Hyperdrive 5 sotto il ruolo 6). **Da applicare (R5b)** |
| C2 e migration 9 | pubblicati il 6 dicembre (`03313c0`, deployment `ca869266`); migration 9 applicata; verifiche R5b superate (marcatori spenti, `wrong_identity`, privilegi, funzioni C0, isolamento 15/15, nessun privilegio sulle tabelle) |
| § 4.2 connettività a moduli spenti | **superata**. Sull'alias: `GET /poll`, `POST /api/contributions` e `POST /files` → 503, con `participation_blocked` / `contributions_blocked` / `suspended` nei log (catena completa; il binding KV `eu` funziona dalle Pages Functions). Sull'URL con hash: `config_invalid` / `staging_host_mismatch`. Database `0 \| 0 \| 0 \| 0 \| 0`, KV vuoto, due connessioni `mv_contributions_backend` e una `mv_participation_backend` in TLSv1.3. Access attivo su pagine e rotte |

### Collaudo funzionale: registro

- **6 dicembre, Contributions acceso** (utente; Participation resta spento).
- **Contributo 1:** materiale con una foto JPG sintetica (43.222 byte), dal form vero.
  Upload 200, `id` del file `31ce93f1-…`; invio `created`, contributo `8c341194-…`;
  nessun cookie, nessuno storage.
- **Contributo 2 (PDF + PNG): difetto del frontend trovato.** `renderFile` usava una
  variabile inesistente (`file` invece di `item.file`) per l'etichetta dei file senza
  anteprima (PDF, HEIC). Il file entrava nell'elenco interno ma non veniva mostrato né
  caricato, e il form restava in «Attendi che finiscano i caricamenti».
  - Nessuna scrittura sul server: nessuna richiesta partita.
  - Introdotto con il cambio dei limiti; i test, solo con JPEG, non lo vedevano.
  - Corretto in locale, con il nuovo test nel browser B10 (PDF e HEIC senza tipo
    dichiarato: elencati, caricati, inviati, nessun errore di script).
  - Correzione pubblicata (`104c6c4`, deployment `fd246f07`, Access verificato).
- **Contributi dopo la correzione** (6 dicembre, dal form vero, materiali sintetici):

  | # | Contributo | File (`id`, tipo, byte) | Esito |
  |---|---|---|---|
  | 1 | materiale, caricamento | `31ce93f1-…` JPG 43.222 | `created` `8c341194-…` |
  | 2 | materiale, caricamento | `3493dea2-…` PDF 218 (etichetta «PDF»); `4c1c377f-…` PNG 13.957 | `created` `ad421996-…` |
  | 2b | materiale, caricamento | `c9c4ad2b-…` HEIC 4.024, **tipo vuoto** come in Chrome (etichetta «HEIC») | `created` `994a0eb8-…` |
  | 3 | materiale, segnalazione, senza file | — | `created` `ee020a86-…` |
  | 4 | ricordo | — | `created` `289b429b-…` |

  - In tutta la sessione: nessun errore di script, nessun cookie, nessuno storage nel
    browser, richieste solo verso l'alias.
  - L'HEIC è sintetico: ha l'intestazione reale del formato (box `ftyp` con marca
    `heic`), che è ciò che il server controlla, ma non è un'immagine decodificabile.
    Una prova con una vera foto da iPhone resta per il collaudo su telefono.
  - Totale atteso nel contatore: 43.222 + 218 + 13.957 + 4.024 = **61.421** byte.

### R5b: migration 9 e verifiche (tu, editor SQL e terminale)

1. `scripts/remote/migrate.sh staging --check`: in sospeso solo
   `20261206090000_contributions_connection_limit.sql`; entrambi i marcatori
   `staging (disabled)`.
2. `scripts/remote/migrate.sh staging --apply`.
3. Verifiche nell'editor SQL, tutte in sola lettura:

   ```sql
   select (select environment || ' ' || operations_enabled from participation.settings) as participation, (select environment || ' ' || operations_enabled from contributions.settings) as contributions, participation.ping() as p_ping, contributions.ping() as c_ping;
   ```

   Atteso: `staging false | staging false | wrong_identity | wrong_identity`.

   ```sql
   select string_agg(p.proname, ',' order by p.proname) filter (where has_function_privilege('mv_contributions_backend', p.oid, 'execute')) as backend_can_execute, string_agg(p.proname, ',' order by p.proname) as all_functions from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'contributions';
   ```

   Atteso:
   - `backend_can_execute` = `confirm_file,ping,register_file,submit`;
   - `all_functions` comprende `discard_files`, `pending_deletions`, `release_files` e
     **non** `delete_files`. Questo conferma che sullo staging c'è la versione con C0.

   ```sql
   select has_schema_privilege('mv_contributions_backend', 'participation', 'usage') as c_into_p, has_schema_privilege('mv_participation_backend', 'contributions', 'usage') as p_into_c, has_schema_privilege('anon', 'contributions', 'usage') as anon, has_schema_privilege('authenticated', 'contributions', 'usage') as authenticated, (select count(*) from information_schema.role_table_grants where table_schema = 'contributions' and grantee in ('mv_contributions_backend', 'anon', 'authenticated', 'service_role')) as table_grants;
   ```

   Atteso: `f | f | f | f | 0`.

   ```sql
   select string_agg(rolname || '=' || rolconnlimit, ' ' order by rolname) from pg_roles where rolname in ('mv_participation_backend', 'mv_contributions_backend');
   ```

   Atteso: `mv_contributions_backend=6 mv_participation_backend=6`.

   ```sql
   select (select count(*) from contributions.submissions) as submissions, (select count(*) from contributions.files) as files, (select max_total_bytes from contributions.settings) as total_limit, (select max_files_per_submission from contributions.settings) as files_limit, (select count(*) from participation.votes) as votes;
   ```

   Atteso: `0 | 0 | 100000000 | 3 | 0`.

## 0. Esito della verifica sulla pulizia degli orfani

Requisito: lo spazio nel database non deve liberarsi prima che la cancellazione da KV sia
stata accettata.

| Funzione (migration 8, oggi) | Comportamento | Problema |
|---|---|---|
| `delete_files(ids)` (prima di C0) | cancellava le righe non collegate e **liberava subito** lo spazio | il database non può sapere se gli oggetti sono già stati tolti da KV: l'ordine dipende solo da chi esegue la procedura |
| `delete_submission(id)` (prima di C0) | cancellava il contributo; le righe dei file spariscono **a cascata** e lo spazio si libera subito; restituisce gli `id` | se quell'elenco si perde, gli oggetti restano in KV **senza più traccia** nel database, e lo spazio risulta libero mentre è ancora occupato |

**Correzione C0: fatta in locale il 4 dicembre** (migration 8, test K8, K10, K12, K14):
- **`delete_submission`** cancella subito il contributo, cioè testi e recapiti, per la
  privacy. I file però non spariscono: si **staccano** (`on delete set null`) e vengono
  segnati `discarded`. Continuano a occupare spazio e restano elencati da
  `orphan_files`.
- **Gli orfani** si scartano con `discard_files(ids)`: diventano non collegabili e non
  confermabili, ma restano contati.
- **`pending_deletions()`** elenca le chiavi KV da cancellare.
- **Una sola funzione libera lo spazio:** `release_files(ids)`, che sostituisce
  `delete_files`. Accetta solo file scartati e va eseguita **dopo** la conferma di
  cancellazione da KV. Ripeterla non cambia nulla.
- **Verifiche di K14:**
  - nessun file perde la riga;
  - nessuno spazio torna prima di `release_files`;
  - un file in attesa non si collega né si conferma, nemmeno a mano: lo impedisce un
    vincolo della tabella;
  - un errore di KV o un'interruzione prima di `release_files` lascia tutto com'era;
  - ripetere un passo non ha effetti.
- **Nella dashboard futura** sarà un'unica azione del Worker, nell'ordine: `delete` in KV
  con esito positivo, poi `release_files`. Finché la dashboard non c'è, l'ordine è
  quello della procedura del § 4.6.

Il database non può verificare KV. La correzione però garantisce che nessun oggetto
resti senza riga, e che lo spazio si liberi solo con un passo esplicito, l'ultimo.

## 1. Modifiche locali prima dello staging (io)

Ogni modifica arriva con i suoi test e un commit locale.

| # | Modifica | Perché |
|---|---|---|
| C0 | correzione della pulizia (§ 0) nella migration 8, ancora non pubblicata — **fatta** | nessun oggetto senza traccia; spazio liberato solo per ultimo |
| C1 (**fatta**) | `migrate.sh`: opzione `--module participation\|contributions` per `--enable`, `--disable` e `--set-backend-password`; `--check` mostra il marcatore di **ogni** modulo; `--apply` dichiara il marcatore di ogni modulo che ne ha la tabella, con l'interruttore **spento**; il rifiuto per ambiente sbagliato vale per ogni marcatore. Il comportamento attuale senza `--module` resta quello di Participation | marcatore e interruttore indipendenti per Contributions, con le protezioni già collaudate (sola lettura prima della conferma, verify-full, password su stdin, almeno una riga aggiornata) |
| C2 (dopo R1 e R5, con gli id veri) | `wrangler.toml`, `[env.preview]`: `[[env.preview.kv_namespaces]] CONTRIBUTIONS_FILES` con l'id del namespace di staging; `[[env.preview.hyperdrive]] HYPERDRIVE_CONTRIBUTIONS` con l'id della nuova configurazione; `MV_FEATURES = "participation,contributions"`. `[env.production]` invariato | collegamento esplicito, solo per Preview. Il controllo del build tratta già un id reale in Preview come configurazione di staging, costruibile solo da `duomo-2026` |
| C3 | test: M9–M11 e R8 per `--module` (**fatti**), K14 per la pulizia (**fatto**); struttura di `wrangler.toml` con C2 | come per Participation |

Gli id di KV e di Hyperdrive non sono segreti e possono stare nel repository, come quello
di Participation.

## 2. Consolidamento dei commit locali

Oggi ci sono 9 commit non pubblicati (da `9263b25` a `a265fe2`), più quelli di C0–C3.

**Proposta:** unire i due commit di Contributions sullo storage, `2393705` (R2) e
`a265fe2` (KV), in un unico commit «Contributions V1». Così la cronologia pubblicata non
contiene codice R2 che non è mai andato in staging. La decisione su R2 resta comunque
documentata nella proposta (§§ 9–11). Gli altri commit restano come sono.

- È una riscrittura **solo locale**, possibile perché nulla è ancora pubblicato. Va
  fatta in modo non interattivo e verificata con le suite complete.
- In alternativa li tengo tutti com'è: la cronologia resta più lunga ma fedele.

**Cosa pubblicherà il push** (riepilogo prima del push, come sempre):
- B2 di Participation;
- la documentazione;
- la migration 8;
- il modulo Contributions con il frontend e con `wrangler.toml` collegato allo staging;
- la pagina live `duomo-2026`, con anche i form dei contributi attivi.

Finché Contributions ha l'interruttore spento, la pagina risponde «L'invio non è ancora
aperto.».

## 3. Preparazione remota

| # | Operazione | Chi | Dettagli |
|---|---|---|---|
| R1 | Namespace KV `mv-staging-contributions`, giurisdizione **`eu`** | **tu** | dashboard *Storage & databases → KV → Create*, se offre la giurisdizione; altrimenti, con login OAuth temporaneo: `wrangler kv namespace create mv-staging-contributions --jurisdiction=eu`, poi `wrangler logout`. Mi serve l'**id** del namespace, che non è segreto |
| R2 | `scripts/remote/migrate.sh staging --check` | **tu** | in sospeso solo `20261204200000_contributions_core.sql`; marcatore di Participation `staging (disabled)` |
| R3 | `scripts/remote/migrate.sh staging --apply` | **tu** | una transazione; dichiara il marcatore di Contributions `staging` con l'interruttore **spento**; totale predefinito 100 MB |
| R4 | password del ruolo: `scripts/remote/migrate.sh staging --module contributions --set-backend-password` | **tu** | `\password` in `psql`: solo l'hash lascia il Mac; mai in chat |
| R5 | Hyperdrive `mv-staging-contributions` | **tu** | origine `db.pyfjaexoqxlwbxgkomlg.supabase.co:5432`, database `postgres`, utente `mv_contributions_backend`, password di R4, SSL **verify-full** con la CA già caricata `mv-supabase-staging-ca`, caching **off**, limite di connessioni **5**, il minimo che Cloudflare accetta. Il ruolo passa da 4 a 6 con la migration `20261206090000`, come per Participation. Mi serve l'**id** |
| R6 | Verifiche nell'editor SQL (sola lettura) | **tu** | query del § 4.1 |
| R7 | C2 con gli id di R1 e R5, test, riepilogo, `git fetch`, push | **io** | dopo la tua autorizzazione |
| R8 | Build: riuscito; Access su alias e URL con hash | **io** | come nella fase 1 |

Nessun secret nuovo: Contributions non usa pepper. Nessun cambiamento al branch control,
che è già `duomo-2026` e `lab-facciata`.

## 4. Collaudo

### 4.1 Identità e privilegi (prima dell'attivazione)

Nell'editor SQL di staging, che si collega come `postgres`:

```sql
select contributions.ping() as ping_as_postgres, (select environment || ' ' || operations_enabled from contributions.settings) as marker, (select max_total_bytes from contributions.settings) as total_limit;
```

Atteso: `wrong_identity | staging false | 100000000`.

```sql
select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'contributions' and has_function_privilege('mv_contributions_backend', p.oid, 'execute');
```

Atteso: `confirm_file,ping,register_file,submit`.

```sql
select has_schema_privilege('mv_contributions_backend', 'participation', 'usage') as into_participation, has_schema_privilege('mv_participation_backend', 'contributions', 'usage') as into_contributions, has_schema_privilege('anon', 'contributions', 'usage') as anon;
```

Atteso: `f | f | f`.

### 4.2 Connettività e isolamento, con il modulo spento (io e tu)

Log in tempo reale aperti (tu).

1. Dalla pagina sull'alias, un invio di prova dalla console: `POST /api/contributions`
   con un ricordo valido. Atteso: 503 `disabled`; nei log `contributions_blocked` /
   **`suspended`**, che è la prova della catena Worker → Hyperdrive → login
   `mv_contributions_backend` → marcatore.
2. Lo stesso sull'URL con hash. Atteso: 503, `config_invalid` / `staging_host_mismatch`,
   nessuna riga di database.
3. Un upload dalla console, sempre con il modulo spento. Atteso: 503 e **KV vuoto**
   (dashboard KV: nessuna chiave `files/`).
4. Participation non è disturbata: `GET /api/participation/poll` risponde 503 `suspended`
   come prima, perché il suo interruttore è spento.
5. `pg_stat_activity` / `pg_stat_ssl` (tu): connessioni di `mv_contributions_backend`
   in TLS 1.3, al massimo 3.

### 4.3 Collaudo remoto di B2 (Participation)

Con il codice nuovo già pubblicato:

1. `scripts/remote/migrate.sh staging --enable` (tu, Participation).
2. Pagina aperta sull'alias, sondaggio aperto (io).
3. `opens_at` nel futuro, come owner (tu).
4. Voto dalla pagina rimasta aperta (io). Atteso: 409 `poll_not_open`, «Il sondaggio
   aprirà a breve.», nessuna riga.
5. Ripristino di `opens_at = null` (tu), poi `--disable` (tu).
6. Un solo voto sintetico al massimo, se serve per il controllo. Pulizia con la
   transazione già collaudata (§ 13.14 della guida).

### 4.4 Attivazione e invii (io e tu)

1. Fotografia iniziale (tu):

   ```sql
   select (select count(*) from contributions.submissions) as submissions, (select count(*) from contributions.files) as files, (select coalesce(sum(n), 0) from contributions.usage where kind = 'total') as total_bytes, (select count(*) from contributions.submissions where not synthetic) + (select count(*) from contributions.files where not synthetic) as real_rows;
   ```

   Atteso: `0 | 0 | 0 | 0`. KV: nessuna chiave.
2. `scripts/remote/migrate.sh staging --module contributions --enable` (tu).
3. Dalla pagina (io):
   - un materiale con **una foto JPG**;
   - un materiale con **un PDF e una foto PNG**;
   - una **segnalazione** senza file;
   - un **ricordo**.

   Atteso: ringraziamento ogni volta, nessun cookie, nessuno storage nel browser.
4. **Corrispondenza tra KV e PostgreSQL:**
   - io ti do l'elenco degli `id` attesi;
   - tu esegui questa query:

     ```sql
     select f.id, f.content_type, f.byte_size, f.stored, (f.submission_id is not null) as attached, f.synthetic from contributions.files f order by f.id;
     ```

   - tu controlli in dashboard KV che esista una chiave `files/<id>` **per ogni riga**,
     e nessuna di più;
   - le dimensioni degli oggetti in KV corrispondono a `byte_size`.

   Atteso: 3 righe, tutte `stored`, `attached` e `synthetic`.
5. **Rifiuti dalla pagina o dalla console** (io):
   - WebP, anche rinominato `.jpg`: 415;
   - quarto file: 400;
   - un file di 10 MB + 1 byte: 413;
   - in nessuno dei tre casi deve comparire una nuova chiave in KV né una nuova riga.
6. **Idempotenza:** lo stesso invio ripetuto dalla console. Atteso: `duplicate`, con lo
   stesso `id`.

### 4.5 Limiti e kill switch

1. **Spazio totale.** Tu abbassi il limite:

   ```sql
   set role mv_contributions_owner; update contributions.settings set max_total_bytes = 1000000; reset role;
   ```

   Poi un upload da 2 MB (io). Atteso: 507, nessuna chiave in KV. Ripristino (tu):

   ```sql
   set role mv_contributions_owner; update contributions.settings set max_total_bytes = 100000000; reset role;
   ```

2. **Kill switch** (tu: `--module contributions --disable`), con la pagina già aperta
   (io). Atteso: upload e invio rispondono 503; nei log `suspended`; nessuna scrittura,
   né in KV né nel database.

### 4.6 Pulizia finale (tu), KV prima del database

Con l'interruttore di Contributions spento. Tre passi; lo spazio si libera solo
nell'ultimo, e ogni passo si può ripetere.

**1. Scarto (database, nessuno spazio restituito).** I contributi si cancellano e i file
restano tracciati:

```sql
begin;
set local role mv_contributions_owner;
do $$
declare s contributions.settings;
begin
  select * into s from contributions.settings where singleton for update;
  if not found or s.environment <> 'staging' or s.operations_enabled then
    raise exception 'not staging with operations disabled: nothing changed';
  end if;
  if exists (select 1 from contributions.submissions where not synthetic) or exists (select 1 from contributions.files where not synthetic) then
    raise exception 'real data present: nothing changed';
  end if;
end
$$;
select count(contributions.delete_submission(id)) from contributions.submissions;
select contributions.discard_files(coalesce(array_agg(id), '{}')) from contributions.files where submission_id is null and not discarded;
commit;
```

Poi l'elenco delle chiavi da cancellare:

```sql
set role mv_contributions_owner; select kv_key from contributions.pending_deletions(); reset role;
```

**2. KV.** Cancella quelle chiavi dal namespace `mv-staging-contributions` (dashboard KV),
poi verifica che non resti nessuna chiave `files/`. Se KV rifiuta o la procedura si
interrompe: nulla da sistemare, si riprende dal passo 2.

**3. Rilascio (database, solo dopo KV):**

```sql
begin;
set local role mv_contributions_owner;
do $$
declare s contributions.settings;
begin
  select * into s from contributions.settings where singleton for update;
  if not found or s.environment <> 'staging' or s.operations_enabled then
    raise exception 'not staging with operations disabled: nothing changed';
  end if;
end
$$;
select contributions.release_files(coalesce(array_agg(id), '{}')) from contributions.pending_deletions();
delete from contributions.usage;
commit;
```

**4. Fotografia finale** (query del § 4.4): `0 | 0 | 0 | 0`; KV vuoto; marcatore
`staging false`.

### 4.7 Cosa non si ripete

Questi controlli restano coperti da Participation e dai test locali:
- verify-full e TLS di `migrate.sh`;
- forma del binding Hyperdrive;
- controllo dell'host e del build;
- concorrenza estesa;
- ripetizioni e interruzioni di rete del frontend;
- risposta persa.

## 5. Rollback

1. `migrate.sh staging --module contributions --disable`: Contributions bloccato
   subito, anche con le connessioni aperte. Participation non è toccata, perché
   l'interruttore è per modulo.
2. Revert di C2 e push: Preview senza binding di Contributions.
3. Pulizia del § 4.6.
4. Hyperdrive `mv-staging-contributions` e namespace KV si possono eliminare: sono
   indipendenti da Participation.

## 6. Autorizzazioni, in ordine

1. C0–C3 in locale, e la scelta sul consolidamento dei commit (§ 2).
2. R1–R6 (tu) e la consegna degli id.
3. Push (R7).
4. § 4.2, poi B2 (§ 4.3).
5. `--enable` di Contributions e § 4.4–4.5.
6. Pulizia (§ 4.6) e `--disable`.

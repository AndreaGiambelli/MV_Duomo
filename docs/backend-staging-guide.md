# Staging remoto — guida operativa (da eseguire solo dopo approvazione)

Aggiornata il 4 dicembre 2026 con le correzioni approvate (marcatore protetto, dati
sintetici, interruttore amministrativo, credenziali, Hyperdrive, Pages, Wrangler 3).
**Nulla di remoto è stato eseguito.** Ogni passo remoto richiede la tua approvazione.
Nessuna credenziale compare qui né deve passare dalla chat.

Collegati: [backend-hyperdrive-setup.md](backend-hyperdrive-setup.md),
[backend-security.md](backend-security.md), [backend-poll-proposal.md](backend-poll-proposal.md).

## 1. Tre ambienti

| | Sviluppo locale | Staging remoto | Produzione remota |
|---|---|---|---|
| Sito | `npm run poll:dev` sul Mac | anteprime Pages dietro Access | `milanovisibile.com` (futuro) |
| Database | Supabase locale | **nuovo** progetto gratuito `mv-duomo-staging` | `le-luci-in-duomo` |
| Dati | sintetici | **solo sintetici** (lo impone il database) | reali (il database rifiuta i sintetici) |
| `MV_ENV` | `development` | `staging` | `production` |
| Marcatore nel database | `development` | `staging` | `production` |
| Hyperdrive | simulato | `mv-staging-participation` | `mv-participation` |
| Ruoli con credenziali | 3 (locali, casuali) | **1**: `mv_participation_backend` | 1 per modulo attivo |
| Pepper | `.dev.vars` | secret Preview | secret Production |
| Modalità del sondaggio nella pagina | build `MV_POLL_MODE=live` | build `MV_POLL_MODE=live` (variabile di build Preview) | build senza variabile → spento; il build di `production` rifiuta `live` |

## 2. Vincoli dei piani gratuiti (pagine ufficiali, 3 dicembre 2026)

- **Supabase Free:** 2 progetti attivi in tutto (organizzazioni dove sei Owner o Admin; i
  progetti in pausa non contano); 500 MB di database, 5 GB di egress, 1 GB di storage;
  pausa dopo **una settimana** di inattività; **nessun backup automatico**. Limiti di
  connessione del piano Free e IPv6 della connessione diretta: non indicati, da leggere
  sul progetto (`show max_connections;`).
- **Hyperdrive Free:** 100.000 query al giorno (azzerate alle 00:00 UTC), 10
  configurazioni per account, circa 20 connessioni verso l'origine per configurazione:
  un **limite indicativo (soft)**, che secondo la documentazione «may occasionally
  exceed the listed limits».
- **Workers Free:** 100.000 richieste al giorno, 10 ms di CPU per richiesta.
- **Quote dell'account, condivise da staging e produzione.**
- **Pages:** un solo ambiente Preview per tutti i branch («Pages does not currently
  support branch-based configuration»).

## 3. Separazione: credenziali prima di tutto, poi il marcatore

1. **Credenziali separate** (il confine vero): due progetti Supabase, password diverse,
   configurazioni Hyperdrive diverse, pepper diversi. Le credenziali di produzione non
   esistono in Preview, quelle di staging non esistono in Production né sul Mac oltre il
   tempo di un comando.
2. **Marcatore d'ambiente protetto** (controllo aggiuntivo contro gli errori di
   configurazione, già implementato e testato in locale: migration
   `20261204090000_participation_environment.sql`):
   - tabella privata `participation.settings`, una sola riga, scritta solo dall'owner del
     modulo (ruolo amministrativo `NOLOGIN`, usato da `postgres`); il backend non ha alcun
     privilegio; nessuna esposizione via Data API o GraphQL; `SET`/`set_config` non la
     toccano (è una tabella, non un parametro);
   - **nessun valore predefinito**: senza la riga, `environment_missing` e nulla
     funziona; l'ambiente si dichiara esplicitamente al provisioning; valori ammessi solo
     `development`, `staging`, `production`;
   - il Worker passa il proprio `MV_ENV` come primo argomento di `poll_state` e
     `cast_vote`; la funzione lo confronta **prima di qualsiasi lettura o scrittura**:
     ambiente diverso → `environment_mismatch`, nessun voto, nessun contatore, nessun
     risultato; **una sola query** per richiesta, come prima;
   - le vecchie funzioni senza ambiente sono state eliminate (non solo revocate).
3. **Dati sintetici decisi dal database:** in `development` e `staging` ogni voto e ogni
   aggregato è `synthetic = true`, chiunque lo scriva (anche dall'interfaccia, anche
   `postgres`); in `production` ogni riga sintetica è rifiutata. L'aggregazione conserva il
   flag (`daily_totals.synthetic`): in staging si collauda **tutta** la retention su dati
   sintetici, mentre in produzione non possono esistere aggregati sintetici.
4. **Interruttore amministrativo** `participation.settings.operations_enabled`: nel
   database, quindi vale per **ogni** deployment, anche le vecchie anteprime ancora
   raggiungibili al loro URL; controllato a ogni query, quindi anche sulle connessioni già
   aperte nel pool di Hyperdrive; il backend non può riattivarlo. Non è la chiusura
   editoriale del sondaggio (`polls.closed`, che lascia leggere i risultati).

## 4. Creare il progetto di staging (dashboard Supabase, a mano)

1. *New project*, nome `mv-duomo-staging`, stessa regione UE della produzione, piano
   **Free**, nessun add-on (nessun IPv4 a pagamento).
2. Password di `postgres` dal gestore di password, **diversa** da quella di produzione.
3. Auth: iscrizioni, accessi anonimi e provider disattivati. Data API: automatic grants
   disattivato, automatic RLS attivo, **nessuno schema applicativo esposto**. Storage:
   nessun bucket.
4. In locale, file **ignorato da git** `.remote-projects` (i ref non sono segreti):

   ```
   staging_ref=<ref di staging>
   staging_region=<regione, es. eu-central-1>
   production_ref=<ref di le-luci-in-duomo>
   ```

## 5. Migration remote senza esporre credenziali

Con gli strumenti già installati: `scripts/remote/migrate.sh` (testato in locale,
`tests/local/remote-migrate.test.js`).

```bash
npm run db:start
```

Serve solo per avere sul Mac l'immagine con `psql`: nessun download.

```bash
scripts/remote/migrate.sh staging --check
```

- **Password:** richiesta da un prompt nascosto (`read -s`); resta nell'ambiente dello
  script e arriva a `psql` come variabile `PGPASSWORD` passata **per nome** (`docker run
  -e PGPASSWORD`): mai negli argomenti di un processo, nella cronologia, in un file o nei
  log. Nessuna stringa di connessione completa viene composta.
- **Identità del bersaglio, prima di cambiare qualunque cosa:**
  - utente `postgres.<ref>` sul session pooler (il pooler raggiunge solo quel progetto);
  - TLS obbligatorio (`PGSSLMODE=require`), mostrato nell'output;
  - rifiuto se il ref di staging coincide con quello di produzione;
  - rifiuto se il database dichiara già un altro ambiente;
  - elenco delle migration già applicate e di quelle in sospeso;
  - con `--apply`, conferma digitando di nuovo il ref.
- **Nessun collegamento permanente:** niente `supabase link`, niente file `.temp`.
- **Produzione:** rifiutata dallo script in questa fase.

```bash
scripts/remote/migrate.sh staging --apply
```

- Ogni migration è **una transazione** insieme alla sua riga di tracciamento
  (`supabase_migrations.schema_migrations`, lo stesso formato della CLI): se fallisce, non
  resta nulla. Rieseguire è sicuro (applica solo ciò che manca).
- Al termine dichiara il marcatore `staging` con l'interruttore **spento**.

```bash
scripts/remote/migrate.sh staging --set-backend-password
```

Usa il `\password` di `psql`: la nuova password è digitata due volte, calcolata come hash
SCRAM sul Mac, ed è inviato solo l'hash. **Solo** `mv_participation_backend`: i ruoli di
Contributions e Research Analytics restano senza password (nessun login possibile).

Verifiche nell'editor SQL dello staging dopo l'applicazione: le query del passo 2 della
guida Hyperdrive, più `select count(*) from pg_extension where extname in ('dblink',
'postgres_fdw');` e `select count(*) from pg_foreign_server;` (attesi 0).

## 6. Connessione e Hyperdrive di staging (dashboard Cloudflare, a mano)

| Campo | Valore |
|---|---|
| Nome | `mv-staging-participation` |
| Origine | prima la **diretta** `db.<ref>.supabase.co:5432` (raccomandata da Cloudflare); se non raggiungibile (IPv6), il **session pooler** `aws-0-<regione>.pooler.supabase.com:5432`, utente `mv_participation_backend.<ref>` (il codice lo accetta). **Mai** il transaction pooler |
| Password | quella impostata al passo 5, digitata nel modulo |
| Caching | **disattivato** |
| Limite di connessioni verso l'origine | **5**: è un limite **soft** di Hyperdrive, che può essere superato occasionalmente; il limite duro resta il `CONNECTION LIMIT 6` del ruolo in PostgreSQL, che rifiuta le connessioni in eccesso (503 pulito, verificato in locale) |

**TLS verso l'origine:** durante il collaudo, nell'editor SQL dello staging:

```sql
select a.usename, s.ssl, s.version
  from pg_stat_activity a join pg_stat_ssl s using (pid)
 where a.usename like 'mv\_%';
```

Atteso `ssl = true` per le connessioni di Hyperdrive, con la connessione diretta e con il
session pooler (in quel caso la connessione vista è quella del pooler).

**Test di concorrenza remoto, moderato:** 30 voti da 10 richieste parallele sull'anteprima
(≈ 30 richieste Functions e 30 query: lo 0,03% delle quote giornaliere). Atteso: 30 voti
o pochi 503 puliti, conteggi uguali alle righe, nessun errore nei log. Ripetere una volta
con la connessione alternativa (diretta / session pooler). Nessuna prova di carico più
grande sul piano gratuito.

## 7. Pages: staging attivato esplicitamente

**Stato predefinito, invariato:** anteprime senza database (`MV_ENV=preview`,
`hyperdrive = []`, nessun `MV_FEATURES`).

Per attivare lo staging (un commit dedicato, da approvare, più due impostazioni):

1. `wrangler.toml`:

   ```toml
   [env.preview]
   [[env.preview.hyperdrive]]
   binding = "HYPERDRIVE_PARTICIPATION"
   id = "<id di mv-staging-participation>"

   [env.preview.vars]
   MV_ENV = "staging"
   MV_FEATURES = "participation"
   ```

2. *Settings → Variables and Secrets*, **Preview**: secret `PARTICIPATION_PEPPER`
   (`openssl rand -hex 32` sul Mac, incollato solo lì, diverso da produzione) e variabile
   di build `MV_POLL_MODE=live`.
3. *Settings → Builds → Branch control*: anteprime **solo** per i branch personalizzati
   `duomo-2026` (Pages non separa i binding per branch).
4. Dopo il deploy, **verificare Access su entrambi gli URL**: quello con hash
   (`https://<hash>.mv-duomo.pages.dev`) e l'alias `https://duomo-2026.mv-duomo.pages.dev`
   (in finestra privata: schermata di Access).

**La modalità live della pagina è decisa dal build, mai dall'URL.** `scripts/build.py`
scrive `mode: "live"` solo con `MV_POLL_MODE=live`, e **rifiuta** (errore, build fallito)
sul branch `production` o su un build Pages che non dichiara il branch. Il parametro
`?poll=live` non esiste più. Test: `tests/backend/build-mode.test.js` (produzione non
può attivarsi) e il test nel browser B4 (nessun URL rende live la build normale).

**Quote esaurite: fail closed per l'API, sito indipendente.** Superate le 100.000
richieste o query giornaliere, le Functions rispondono errore (Workers) o `503`
(`upstream_unavailable`): il sondaggio mostra «non disponibile», non accetta voti e non
mostra risultati; nessun voto viene «finto» o messo in coda nel browser. Le pagine e gli
asset statici non passano dalle Functions (`_routes.json`: solo `/api/*`) e restano
raggiungibili.

**Fonte di verità per Production (futuro, non ora):** portare `wrangler.toml` anche sul
branch `production` invece di duplicare a mano in dashboard data, flag (`nodejs_compat`) e
variabili. Fino ad allora la dashboard di Production va tenuta allineata a mano.

## 8. Wrangler 3.114.17 (quello di Cloudflare) e 4.170.0 (locale)

Riprodotto in locale con la versione esatta (in `.tools/wrangler3`, ignorata da git, il
Wrangler principale resta 4.170.0):

| Build | Wrangler 3.114.17 | Wrangler 4.170.0 |
|---|---|---|
| data 2026-12-01, **senza** `nodejs_compat` | **fallisce** (25 errori, «Could not resolve "events"»…): lo stesso esito del deployment `6b9d75e` | riesce (ricava `nodejs_compat` dalla data, regola dal 2026-08-04) |
| con `nodejs_compat` | riesce, 328 KB | riesce, 304 KB |
| moduli Node lasciati al runtime | `crypto`, `events`, `net`, `process`, `stream`, `util`, `util/types` | `events`, `process`, `stream` (il resto da polyfill) |

**Il bundle di Wrangler 3 eseguito in workerd locale** contro il database locale (con
`wrangler dev --no-bundle`): `/api/health`, stato, voto e cookie, retry con la stessa
submission, «already_voted», 25 voti paralleli (6 respinti dal limite di connessioni
locale, senza pool), risultati coerenti, voti classificati sintetici, nessun errore di
runtime, nessun segreto nei log. Resta da verificare solo l'esecuzione sul runtime
remoto, al primo collaudo dello staging.

## 9. Test di isolamento (dopo l'attivazione)

Già verificati in locale, in entrambe le direzioni (database: E1–E6; HTTP: W10–W11).
Sullo staging:

1. Anteprima: `GET /api/participation/poll` → 200; log senza `participation_blocked`.
2. Editor SQL di staging: `update participation.settings set environment = 'production'`
   (come owner) → l'anteprima risponde `disabled` e i log mostrano
   `environment_mismatch`; ripristinare `staging`. Stesso esito con la riga cancellata
   (`environment_missing`).
3. `scripts/remote/migrate.sh staging --disable` → l'anteprima risponde `disabled` anche
   con connessioni già aperte; `--enable` ripristina.
4. La password di staging del ruolo **non** apre la produzione.
5. Nessuna estensione `dblink`/`postgres_fdw` né foreign server su nessuno dei due
   progetti.
6. Un voto dallo staging risulta `synthetic = true`.
7. Dashboard: Production senza binding Hyperdrive e senza `MV_FEATURES`; Preview con il
   solo binding di staging.

## 10. Rollback

Dal più rapido al più radicale; **nessun passo è sufficiente da solo per le connessioni
già aperte**, tranne l'interruttore.

| Passo | Effetto | Nuovi deployment | Vecchie anteprime | Connessioni già aperte nel pool |
|---|---|---|---|---|
| 1. `migrate.sh staging --disable` | interruttore nel database | bloccati | **bloccate** | **bloccate** alla query successiva |
| 2. Revert del commit di attivazione (o `MV_FEATURES` vuoto, `hyperdrive = []`) e push | il nuovo deployment non ha più il modulo | spenti | **non** toccate: ogni deployment resta raggiungibile al suo URL con la sua configurazione | non toccate |
| 3. `alter role mv_participation_backend nologin;` | nessun **nuovo** login | — | — | **restano aperte** finché non si chiudono: serve il passo 4 |
| 4. `select pg_terminate_backend(pid) from pg_stat_activity where usename = 'mv_participation_backend';` | chiude le sessioni esistenti | — | — | chiuse (Hyperdrive riprova e fallisce per il passo 3) |
| 5. Revoca dei privilegi: `revoke execute on function participation.poll_state(text, text, bytea, boolean), participation.cast_vote(text, text, text, bytea) from mv_participation_backend;` | effetto immediato anche sulle sessioni aperte | bloccati | bloccate | bloccate |
| 6. Nuova password (`--set-backend-password`) e aggiornamento o eliminazione di `mv-staging-participation` in Hyperdrive; nuovo pepper Preview | invalida le credenziali | — | — | chiuse solo con il passo 4 |
| 7. Eliminare le anteprime obsolete (*Deployments → … → Delete deployment*) | i vecchi URL smettono di rispondere | — | rimosse | — |
| 8. Pausa o eliminazione del progetto di staging | tutto si ferma; si ricrea da zero (dati solo sintetici) | — | — | chiuse |

La produzione non è toccata da nessun passo.

## 11. Ordine delle approvazioni

1. Questa guida e i commit locali di questa fase.
2. Creazione del progetto di staging, `.remote-projects`, `migrate.sh --check` e
   `--apply`, password del solo ruolo Participation.
3. Hyperdrive di staging (diretta o session pooler).
4. Secret e variabile di build Preview, branch control.
5. Commit di attivazione (`wrangler.toml`), push, `migrate.sh --enable`, collaudo
   (passi 6 e 9).

## Requisiti obbligatori prima del lancio pubblico (invariati)

| # | Requisito | Stato |
|---|---|---|
| 1 | Retention automatica giornaliera (`aggregate_expired`), esito registrato | operazione pronta, automazione da decidere |
| 2 | Turnstile: configurazione, prova, valutazione privacy | predisposto lato server, nuovo token a ogni tentativo; spento |
| 3 | Rate limiting al bordo su `/api/participation/*` (zona Cloudflare: decisione DNS) | da fare |
| 4 | Approvazione dei testi | approvati con le modifiche del 4 dicembre; resta la conferma finale |
| 5 | Audit tecnico e normativo (cookie, informativa, banner-free) | da fare |
| 6 | Backup ed esportazione dei dati di produzione (Free: nessun backup automatico) | strategia scritta |
| 7 | Produzione: migration con `migrate.sh` esteso a production, password con `\password`, Hyperdrive caching off e limite 5, pepper, marcatore `production` | da fare |
| 8 | Produzione: `nodejs_compat` (dashboard o `wrangler.toml` sul branch) | da fare |
| 9 | Monitoraggio delle quote Workers e Hyperdrive | da definire |
| 10 | Collaudo completo sullo staging, desktop e telefono | dopo lo staging |

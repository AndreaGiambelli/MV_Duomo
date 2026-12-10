# Staging remoto — guida operativa (da eseguire solo dopo approvazione)

Aggiornata il 4 dicembre 2026 con le correzioni approvate (marcatore protetto, dati
sintetici, interruttore amministrativo, credenziali, Hyperdrive, Pages, Wrangler 3).
Ogni passo remoto richiede la tua approvazione. Nessuna credenziale compare qui né deve
passare dalla chat.

## 0. Stato effettivo (4 dicembre 2026)

Eseguito a mano dall'utente, passi 4–6 di questa guida:

| Parte | Stato |
|---|---|
| Supabase `mv-duomo-staging` (ref `pyfjaexoqxlwbxgkomlg`, `eu-central-1`, Free) | creato; SSL Enforcement attivo |
| `migrate.sh staging --check` | verify-full riuscito sul session pooler `aws-1-eu-central-1.pooler.supabase.com`, TLS true: la CA del progetto vale anche per il pooler |
| Migration | tutte e sei applicate (la sesta, `20261204150000_participation_identity`, il 4 dicembre); ruoli e privilegi su schemi, tabelle e funzioni verificati; `participation.ping()` come `postgres` → `wrong_identity` |
| Marcatore | `staging`, **`operations_enabled = false`** (resta così fino ad autorizzazione esplicita) |
| `mv_participation_backend` | password dedicata impostata con `\password` |
| Hyperdrive `mv-staging-participation` | id `efc349d680624a40a7ea451c03789e20`; origine **diretta** `db.pyfjaexoqxlwbxgkomlg.supabase.co:5432`, database `postgres`, utente `mv_participation_backend`; caching off; max 5 connessioni; SSL **verify-full** con la CA `mv-supabase-staging-ca` (id `54509806-92ca-4ea6-a505-c5d80aeb2068`); nessun client certificate |
| Wrangler | login OAuth solo per caricare la CA, poi `wrangler logout`; nessun API token |
| Locale | `.remote-projects` e `.remote-certs/prod-ca-2021.crt` (Supabase Root 2021 CA, fino al 26/4/2031), entrambi ignorati da git |
| Pages | `duomo-2026` pubblicato a `ee33459` (deployment `409d9ea7`): Preview collegata allo staging, sondaggio della pagina spento (`auto`); secret `PARTICIPATION_PEPPER` solo in Preview; branch control: `duomo-2026` e `lab-facciata` |
| Fase 1 (connettività) | **superata** il 4 dicembre: § 12.11 |
| Fase 2 | **completata** il 4 dicembre: collaudo in 5 gruppi (§ 13.11), report in [participation-staging-report.md](participation-staging-report.md) |
| Stato finale dello staging | 7 migration; marcatore `staging`, `operations_enabled = false`; nessun dato; pagina `duomo-2026` live (sondaggio spento dal database) |
| Contributions (6 dicembre) | collaudo **superato**: [contributions-staging-report.md](contributions-staging-report.md); 9 migration; KV `mv-staging-contributions` (`eu`) vuoto; Hyperdrive `mv-staging-contributions`; entrambi i marcatori `staging`, interruttori spenti; `duomo-2026` a `104c6c4` (deployment `fd246f07`) |
| Produzione | invariata |

Prossimo passo: requisiti pre-lancio ([participation-prelaunch-checklist.md](participation-prelaunch-checklist.md)).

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
4. Certificato CA del progetto: *Database Settings → SSL Configuration → Download
   certificate*. Salvarlo in locale, per esempio in `.remote-certs/` (ignorata da git; il
   certificato non è segreto, ma è del singolo progetto e non va nel repository).
5. In locale, file **ignorato da git** `.remote-projects` (nessun valore segreto), con i
   valori **copiati dalla dashboard**, mai composti a mano:

   ```
   staging_ref=<ref di staging>
   staging_pooler_host=<Connect → Session pooler: l'host, es. aws-1-eu-central-1.pooler.supabase.com>
   staging_ca_cert=<percorso del certificato, es. .remote-certs/mv-duomo-staging.crt>
   production_ref=<ref di le-luci-in-duomo>
   ```

   L'host non si deduce dalla regione: il numero dopo il provider (`aws-0`, `aws-1`, …)
   è l'indice del cluster del pooler, assegnato da Supabase. Lo script controlla la forma
   (`<provider>-<indice>-<regione>.pooler.supabase.com`, niente porta, niente altri
   domini) e rifiuta il resto.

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

- **Solo lettura, in senso stretto:** `--check` non crea nulla, nemmeno su un database
  vuoto. Ogni sessione prima della conferma apre con `set session characteristics as
  transaction read only`, quindi anche un errore dello script non potrebbe scrivere. Se
  la tabella delle migration non esiste, lo dice («absent») e considera tutto in
  sospeso. Gli errori di lettura fermano lo script, non vengono ignorati.
- **TLS verificato:** `PGSSLMODE=verify-full` con il certificato CA del progetto
  (`PGSSLROOTCERT`, montato in sola lettura nel container), come indica la documentazione
  Supabase: sono verificati la catena del certificato **e** il nome dell'host, non solo la
  cifratura (`require` non protegge da un intermediario). La documentazione usa lo stesso
  certificato anche con gli host `*.pooler.supabase.com`, ma non lo afferma in una frase:
  il primo `--check` lo conferma. Se fallisse per il certificato, ci si ferma: **non** si
  ripiega su `require`.
- **Identità del bersaglio, prima di cambiare qualunque cosa:**
  - utente `postgres.<ref>` sul session pooler, porta 5432 (il pooler raggiunge solo quel
    progetto), host esattamente quello della dashboard;
  - utente, versione e TLS mostrati nell'output;
  - rifiuto se il ref di staging coincide con quello di produzione;
  - rifiuto se il database dichiara già un altro ambiente;
  - elenco delle migration già applicate e di quelle in sospeso;
  - per ogni azione che cambia qualcosa, conferma digitando di nuovo il ref; **ogni DDL
    viene dopo la conferma** (anche la creazione della tabella delle migration).
- **Nessun collegamento permanente:** niente `supabase link`, niente file `.temp`.
- **Produzione:** rifiutata dallo script in questa fase.

**Password: dove passa e cosa resta esposto.**

- Digitata in un prompt nascosto (`read -s`) in una variabile dello script **non
  esportata**: nessun processo del Mac (nemmeno il client `docker`) la riceve
  nell'ambiente o negli argomenti. Lo script rifiuta di partire se `PGPASSWORD` è già
  nell'ambiente della shell.
- Arriva al container come **prima riga dello standard input**: una shell nel container
  la legge e avvia `psql` con il resto dell'input (le query). Non fa parte della
  configurazione del container: `docker inspect` non la mostra, e il container è
  eliminato a fine esecuzione (`--rm`).
- **Rischio residuo:** mentre `psql` è in esecuzione, la password è nell'ambiente del
  suo processo dentro il container (`/proc/1/environ`). Può leggerla chi controlla il
  socket Docker o la VM di Colima, cioè questo utente macOS (o un amministratore), che
  già può leggere la memoria dei propri processi e digita la password. È lo stesso
  livello di esposizione di un `psql` nativo, senza dipendenze nuove. Un'alternativa con
  zero esposizione in ambiente sarebbe il prompt di `psql` sul terminale, che però non si
  presta alle query in batch; lo usa solo `--set-backend-password` (vedi sotto).
- Mai negli argomenti di un processo, nella cronologia, in un file, nei log o nella chat;
  nessuna stringa di connessione completa viene composta.

```bash
scripts/remote/migrate.sh staging --apply
```

- Ogni migration è **una transazione** insieme alla sua riga di tracciamento
  (`supabase_migrations.schema_migrations`, lo stesso formato della CLI): se fallisce, non
  resta nulla. Rieseguire è sicuro (applica solo ciò che manca).
- Al termine dichiara il marcatore `staging` con l'interruttore **spento**.
- `--enable` e `--disable` falliscono esplicitamente se il marcatore non c'è (rifiuto prima
  della conferma) o se l'aggiornamento non tocca **esattamente una** riga: nessun
  «successo» dopo zero righe.

```bash
scripts/remote/migrate.sh staging --set-backend-password
```

Usa il `\password` di `psql` in un container interattivo (`docker run -it`): qui la
password di `postgres` **non** passa dallo script, la chiede `psql` stesso sul terminale
(quindi va digitata una seconda volta). La nuova password è digitata due volte, calcolata
come hash SCRAM sul Mac, ed è inviato solo l'hash. **Solo** `mv_participation_backend`: i ruoli di
Contributions e Research Analytics restano senza password (nessun login possibile).

Verifiche nell'editor SQL dello staging dopo l'applicazione: le query del passo 2 della
guida Hyperdrive, più `select count(*) from pg_extension where extname in ('dblink',
'postgres_fdw');` e `select count(*) from pg_foreign_server;` (attesi 0).

## 6. Connessione e Hyperdrive di staging (dashboard Cloudflare, a mano)

| Campo | Valore |
|---|---|
| Nome | `mv-staging-participation` |
| Origine | prima la **diretta** `db.<ref>.supabase.co:5432` (raccomandata da Cloudflare); se non raggiungibile (IPv6), il **session pooler** con l'host della dashboard (*Connect → Session pooler*, es. `aws-1-<regione>.pooler.supabase.com`), porta 5432, utente `mv_participation_backend.<ref>` (il codice lo accetta). **Mai** il transaction pooler |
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
   `--apply`, password del solo ruolo Participation. **Fatto** (§ 0).
3. Hyperdrive di staging (diretta o session pooler). **Fatto** (§ 0).
4. Secret e variabile di build Preview, branch control. → § 12.5
5. Commit di attivazione (`wrangler.toml`), push, `migrate.sh --enable`, collaudo
   (passi 6 e 9). → § 12.7, in due fasi

## 12. Collegamento dello staging a Hyperdrive

Obiettivo: il backend dell'anteprima `duomo-2026` raggiunge il database di staging
attraverso Hyperdrive, **solo** dietro Cloudflare Access, con il sondaggio ancora spento
(`operations_enabled = false`).

**Stato:** piano approvato il 4 dicembre con integrazioni; **commit A preparato in
locale** (§ 12.3), non pushato. Nessun deployment, login, secret o modifica alla
dashboard è stato fatto.

### 12.1 Pages e branch multipli: cosa può raggiungere lo staging

Fatti (documentazione Cloudflare Pages, 4 dicembre 2026):

- Pages ha **un solo ambiente Preview** per tutti i branch: «Pages does not currently
  support branch-based configuration». `[env.preview]` vale per ogni anteprima.
- Con `wrangler.toml` i campi che contiene diventano la fonte di verità e in dashboard
  sono solo leggibili. I **secret** restano in dashboard e sono anch'essi dell'intero
  ambiente Preview: `PARTICIPATION_PEPPER` arriverà anche alle anteprime degli altri
  branch.
- La documentazione **non dice esplicitamente** se un build Git legge `wrangler.toml`
  dal commit che costruisce (comportamento atteso) o no. Il piano **non dipende** da
  questo punto.
- Le variabili `CF_PAGES_BRANCH` e simili sono documentate per il build, non per le
  Functions: a runtime il codice non conosce il branch.
- Ogni deployment resta raggiungibile al suo URL con hash finché non è eliminato; l'alias
  `<branch>.mv-duomo.pages.dev` punta sempre all'**ultimo** deployment del branch.

Branch presenti su GitHub (refs locali, senza `git fetch`): `duomo-2026`,
`lab-facciata`, `fix/svg-rendering-compatibility`, `production`, `master`.

| Branch | Cosa ha | Può toccare lo staging? |
|---|---|---|
| `lab-facciata`, `fix/svg-rendering-compatibility` | `wrangler.toml` con `[env.preview] hyperdrive = []` e `MV_ENV = "preview"`; codice **precedente** al marcatore | no, per tre barriere indipendenti: (1) il loro `wrangler.toml` non ha binding; (2) anche se ricevessero la configurazione di `duomo-2026`, il loro codice non conosce `MV_ENV=staging` (`ENVIRONMENTS` senza `staging`) e spegne tutto; (3) le funzioni SQL che chiamano (firme senza ambiente) **non esistono più** sullo staging |
| un **nuovo** branch creato da `duomo-2026`, o `duomo-2026` fuso in `lab-facciata` | lo stesso `wrangler.toml` e lo stesso codice: binding e `MV_ENV=staging` | no, con il commit A: (1) `build.py` rifiuta il build fuori da `duomo-2026`, quindi nessun deployment; (2) se un deployment esistesse comunque, il suo alias non è `MV_STAGING_HOST` e il backend non apre il database; (3) branch control |
| vecchi deployment di `duomo-2026` (URL con hash) | la configurazione del loro commit | no: il controllo dell'host accetta solo l'alias, quindi solo l'ultimo deployment del branch |
| `production` | nessun `wrangler.toml`; dashboard Production, nessun binding | no; e se `duomo-2026` vi fosse fuso, `build.py` rifiuterebbe il build |

### 12.2 Variabili per ambiente

| | development (Mac) | preview (altri branch) | **staging** (`duomo-2026`) | production |
|---|---|---|---|---|
| Fonte | `wrangler.toml` (radice) + `.dev.vars` | il loro `wrangler.toml`, `[env.preview]` | `wrangler.toml` di `duomo-2026`, `[env.preview]` | dashboard Production (il branch non ha `wrangler.toml`) |
| `MV_ENV` (runtime) | `development` | `preview` | `staging` | `production` |
| `MV_FEATURES` (runtime) | `participation` (`.dev.vars`) | — | `participation` | — |
| `MV_STAGING_HOST` (runtime) | — (se presente: configurazione non valida) | — (idem) | `duomo-2026.mv-duomo.pages.dev`, obbligatoria | — (idem) |
| Hyperdrive | id segnaposto, stringhe locali | nessuno | `HYPERDRIVE_PARTICIPATION` = `efc349d680624a40a7ea451c03789e20` | nessuno |
| `PARTICIPATION_PEPPER` (secret) | `.dev.vars`, generato in locale | il secret Preview arriva anche qui, inutilizzato | secret Preview | — |
| `PARTICIPATION_POLL_ID` | predefinito | — | predefinito (`riaccendere-2026`) | — |
| `PARTICIPATION_BOT_CHECK` | `dev` o `off` | — | `off` (`dev` rifiutato fuori da development; Turnstile è un requisito pre-lancio) | — |
| `MV_POLL_MODE` (build) | `live` con `npm run poll:dev` | — | **assente nella fase 1**; `live` solo nella fase 2, su autorizzazione | rifiutato da `build.py` |
| `nodejs_compat` | `wrangler.toml` | il loro `wrangler.toml` | `wrangler.toml` (ereditato) | requisito pre-lancio n. 8 |

### 12.3 Commit A: cosa contiene (preparato in locale)

1. **`wrangler.toml`**, solo la sezione Preview. Verificata con Wrangler 3.114.17 e
   4.170.0: Preview ha il solo `HYPERDRIVE_PARTICIPATION`, Production nessun binding;
   gli avvisi sui binding di sviluppo mancanti negli ambienti sono quelli voluti.
   Wrangler 3 compila le Functions (336 KB).

   ```toml
   [env.preview]
   [[env.preview.hyperdrive]]
   binding = "HYPERDRIVE_PARTICIPATION"
   id = "efc349d680624a40a7ea451c03789e20"

   [env.preview.vars]
   MV_ENV = "staging"
   MV_FEATURES = "participation"
   MV_STAGING_HOST = "duomo-2026.mv-duomo.pages.dev"
   ```

   L'id di Hyperdrive non è una credenziale. `[env.production]` è invariato. Nessun
   `MV_POLL_MODE`: la pagina resta `auto`, sondaggio non attivo online.
2. **Controllo dell'host** (`backend/shared/config.js`, chiamato dal middleware di
   `/api/*`): vale per **tutti i moduli**, perché decide la validità dell'intera
   configurazione e quindi ogni binding. Con `MV_ENV=staging`:
   - l'host confrontato è quello dell'URL della richiesta (`new URL(request.url).hostname`),
     **mai** un header (`X-Forwarded-Host`, `Forwarded`, `Origin`, `Referer`);
   - confronto esatto con `MV_STAGING_HOST` (l'URL normalizza le maiuscole; un punto
     finale, un prefisso o un suffisso non coincidono);
   - altrimenti `staging_host_mismatch`: tutti i moduli spenti, nessun database
     consegnato al codice, nessuna connessione;
   - `MV_STAGING_HOST` mancante o malformato: `staging_host_missing` /
     `staging_host_invalid`; presente in un altro ambiente: `staging_host_unexpected`.
     Sempre fail-closed.
   - Development: nessun controllo dell'host (indirizzi locali).
3. **Controllo nel build** (`scripts/build.py`, prima di ogni altra cosa): su Cloudflare
   Pages (`CF_PAGES=1`), un `wrangler.toml` con la configurazione di staging
   (`MV_ENV = "staging"`, oppure un id Hyperdrive non segnaposto al livello principale o
   in `[env.preview]`) si costruisce **solo** se `CF_PAGES_BRANCH` è esattamente
   `duomo-2026`. Altrimenti il build termina con errore prima di produrre qualunque
   file. Si applica alla configurazione distribuita, non solo al frontend: Pages esegue
   il comando di build **prima** di compilare le Functions e di pubblicare la
   configurazione, e un build fallito non crea alcun deployment (comportamento
   documentato e già osservato con il deployment fallito di `6b9d75e`). Branch senza la
   configurazione di staging (`lab-facciata`, `production`) costruiscono come prima. In
   locale il controllo non si applica.
4. **Diagnostica a tassonomia chiusa:** con una configurazione non valida il middleware
   scrive `config_invalid` con i soli codici di `CONFIG_CODES` (elenco chiuso; qualunque
   altro valore diventerebbe `unlisted`). Campi della riga: `level`, `event`,
   `requestId`, `route`, `code`. Mai valori di configurazione, credenziali, stringhe di
   connessione, IP, header, URL completi, query, cookie o payload. Le righe esistono solo
   nel monitoraggio live (*Real-time logs*): nessun Workers Logs, nessun Logpush.
5. **`suspended` senza falsi positivi:** `participation_blocked` (con `suspended`,
   `environment_mismatch` o `environment_missing`) è scritto solo leggendo lo stato
   nella riga restituita da una query riuscita. Una connessione o una query fallita
   produce invece `database_unreachable` / `database_error` e la risposta
   `upstream_unavailable`, mai `participation_blocked`. Verificato con l'adapter reale e
   un client `pg` simulato.

**Test nuovi o aggiornati**

| Test | Cosa verifica |
|---|---|
| `tests/backend/participation.test.js`, host | alias `duomo-2026` sì; URL con hash, alias `lab-facciata`, branch derivati (`duomo-2026-test`, altro alias), `mv-duomo.pages.dev`, dominio di produzione, alias come prefisso o suffisso, punto finale, `127.0.0.1` no, su `poll`, `vote` e `results`, senza chiamate al database |
| idem, header | `X-Forwarded-Host`, `X-Original-Host`, `Forwarded`, `Referer` non spostano il controllo |
| idem, fail-closed | host mancante, vuoto, con schema, maiuscolo, con porta, con punto finale; host in production o preview; binding mancante; pepper mancante |
| idem, sviluppo | `127.0.0.1`, `localhost`, `[::1]` funzionano senza controllo |
| idem, diagnostica | solo codici dell'elenco chiuso, nessun valore (password, host, IP, cookie, query, feature sconosciuta); nessuna riga con configurazione valida; `suspended` solo da una risposta del database |
| `tests/backend/config.test.js` | host esatto obbligatorio in staging; ogni codice prodotto è in `CONFIG_CODES` |
| `tests/backend/build-mode.test.js` | la configurazione di staging si costruisce su Pages solo da `duomo-2026`; rifiutati `lab-facciata`, `duomo-2026-test`, `feature/from-duomo-2026`, `Duomo-2026`, `production`, `master`, branch vuoto o assente, senza produrre `dist/`; `lab-facciata` e `production` con il loro `wrangler.toml` costruiscono; build locali liberi; cosa conta come configurazione di staging (anche commentata: no) |
| `tests/backend/structure.test.js` | Preview: un solo binding, quello di Participation con l'id di staging, le tre variabili; Production senza binding, feature né host; livello principale solo segnaposto; nessun `MV_POLL_MODE` |
| `tests/local/participation-wrangler.test.js` W10, W12 | in workerd: con l'host sbagliato nessuna connessione al database e `staging_host_mismatch` nel log; con l'host giusto la richiesta arriva al database, che la rifiuta per il marcatore |

### 12.4 `PARTICIPATION_PEPPER` senza esporlo

Il valore non passa mai da chat, repository, log, cronologia o argomenti di processo.
Per lo staging non va conservato: perderlo azzera solo la deduplicazione dei voti
sintetici. Deve essere **diverso** da quello futuro di produzione. Va impostato **prima**
del deployment che lo usa.

Metodo approvato: il valore va da `openssl` a Wrangler in una pipe, senza essere mai
mostrato. Serve un login OAuth temporaneo, come per la CA, da fare **solo su
autorizzazione**.

**Sintassi verificata nella CLI locale (Wrangler 4.170.0, codice sorgente e prova):**
- `wrangler pages secret put` accetta `--env` (opzione globale nascosta dall'help) con
  due soli valori, `production` e `preview`. Un valore diverso è rifiutato **prima** di
  qualunque autenticazione (provato con `--env staging`: «Only "production" and
  "preview" are valid»).
- **Senza `--env` l'ambiente predefinito è `production`.** Va quindi sempre scritto
  `--env preview`.
- Senza terminale interattivo il valore è letto dallo standard input, e lo spazio
  finale (il ritorno a capo di `openssl`) viene tolto.
- Prima di inviare, Wrangler stampa `Creating the secret for the Pages project
  "mv-duomo" (preview)`. Se tra parentesi non compare `preview`, interrompere.

```bash
cd /Users/andreagiambelli/Documents/gitProjects/MV_Duomo && source scripts/local-env/env.sh
```

```bash
wrangler login
```

```bash
openssl rand -hex 32 | wrangler pages secret put PARTICIPATION_PEPPER --project-name mv-duomo --env preview
```

```bash
wrangler logout
```

`env.sh` disattiva le metriche di Wrangler. Wrangler controlla però la disponibilità di
aggiornamenti: una richiesta al registro npm, senza dati del progetto.

Alternativa dalla dashboard (*Settings → Variables and Secrets → Preview → Add*, tipo
**Secret**, nome `PARTICIPATION_PEPPER`): il valore passa dagli appunti, che vanno
svuotati subito (attenzione anche ai gestori di cronologia degli appunti):

```bash
openssl rand -hex 32 | tr -d '\n' | pbcopy
```

```bash
pbcopy < /dev/null
```

Verifica: in dashboard compare solo il nome, come secret cifrato. Il backend controlla
la forma (64–128 esadecimali); se manca o non è valido risponde `disabled` e nel log
compare `participation_misconfigured` con `pepper_missing` o `pepper_invalid`.

### 12.5 Operazioni manuali nella dashboard Cloudflare

1. **Branch control** (*Settings → Builds → Branch control*), **prima** del push:
   - Production branch: `production`, invariato;
   - Preview: **Custom branches**, Include `duomo-2026` e `lab-facciata` (le cui
     anteprime restano disponibili, senza database: § 12.1). `fix/svg-rendering-compatibility`
     è già fuso in `duomo-2026`: includerlo solo se servono ancora le sue anteprime.
     Tutto il resto non viene costruito. È una riduzione del rumore: la protezione vera
     sono il controllo nel build e quello dell'host.
2. **Secret** `PARTICIPATION_PEPPER` in Preview (§ 12.4).
3. **Access**: la policy deve coprire sia `*.mv-duomo.pages.dev` (URL con hash) sia
   `duomo-2026.mv-duomo.pages.dev`; verifica in finestra privata dopo il deploy.
4. Nessuna variabile Preview in dashboard: con `wrangler.toml` non si possono modificare.
   `MV_POLL_MODE` solo nella fase 2 (§ 12.7).
5. Production: **nessuna** modifica.

### 12.6 Test remoto di connettività, con il sondaggio spento

Dopo il deploy del commit A, con `operations_enabled = false`. Non scrive nulla: con
l'interruttore spento `poll_state` si ferma al controllo del marcatore, prima di
leggere o scrivere qualunque dato.

1. Log del build: Wrangler legge `wrangler.toml`, nessun errore; Functions compilate.
2. Finestra privata: sia l'URL con hash sia l'alias mostrano la schermata di Access.
3. Dopo l'accesso, `https://duomo-2026.mv-duomo.pages.dev/api/health` → `{"status":"ok"}`.
4. `https://duomo-2026.mv-duomo.pages.dev/api/participation/poll` → **503 `disabled`**.
   Nei log in tempo reale delle Functions (*Deployments → deployment → Functions →
   Real-time logs*, aperti solo per la durata del test: nessun log persistente) deve
   comparire `participation_blocked` con codice **`suspended`**:
   è la prova dell'intera catena (Worker → Hyperdrive → TLS verify-full → Supabase →
   ruolo → funzione → marcatore `staging` riconosciuto). Altri esiti:
   - `upstream_unavailable` (503) e `database_unreachable` nei log: connessione fallita
     (TLS, password, rete);
   - `participation_blocked` con `environment_mismatch`: il database non dichiara
     `staging`;
   - `config_invalid` con un codice (§ 12.3, punto 4), per esempio
     `participation_binding_not_hyperdrive` se l'host del binding remoto non avesse la
     forma `<32 hex>.hyperdrive.local` verificata in locale.
5. Stesso percorso sull'URL con hash → 503 `disabled`, `config_invalid` con
   `staging_host_mismatch`, nessuna connessione. Facoltativo: un'anteprima di
   `lab-facciata`, `/api/participation/poll` → 503 `disabled`, nessuna riga di database.
6. Editor SQL dello staging: la query TLS del § 6 mostra le connessioni di
   `mv_participation_backend` con `ssl = true`; `select count(*) from
   participation.votes;` e `select count(*) from participation.vote_rate;` danno 0.
7. Dashboard Hyperdrive: le query compaiono nelle metriche.

### 12.7 Sequenza completa

| Fase | Passo | Chi | Autorizzazione |
|---|---|---|---|
| 0 | Revisione di questo piano | tu | fatto |
| 1 | Commit A in locale (§ 12.3), test locali | io | **fatto** |
| 1 | Riepilogo di tutto ciò che il push pubblicherebbe | io | prima del push |
| 1 | `git fetch` e controllo che `origin/duomo-2026` non sia cambiato in altre sessioni | io | insieme al push |
| 1 | Branch control (§ 12.5) e secret pepper (§ 12.4) | tu | — |
| 1 | Push di `duomo-2026`: pubblica anche i commit locali già esistenti, compresa la fusione di `fix/svg-rendering-compatibility` fatta in un'altra sessione | io | richiesta |
| 1 | Test di connettività (§ 12.6) | tu (dashboard e browser), io (lettura dei risultati) | — |
| 2 | `MV_POLL_MODE=live` per il build di `duomo-2026` (preferibilmente in `wrangler.toml`, da verificare che Pages lo passi al build: `build.py` stampa `poll: live` nel log; altrimenti in dashboard) e nuovo deploy | io / tu | **esplicita** |
| 2 | `migrate.sh staging --enable` | tu | **esplicita** |
| 2 | Collaudo: § 9 (isolamento), voto sintetico, test moderato del § 6, desktop e telefono | tu e io | — |
| 2 | Fine collaudo: `migrate.sh staging --disable` | tu | — |

### 12.8 Rollback del collegamento

Dal più rapido:

1. `scripts/remote/migrate.sh staging --disable`: tutto bloccato, anche le connessioni
   aperte (nella fase 1 è già così).
2. Revert del commit A e push: il nuovo deployment non ha binding; con il controllo
   dell'host i deployment precedenti, raggiungibili solo con hash, non arrivano
   comunque al database.
3. Hyperdrive: eliminare `mv-staging-participation` (le connessioni del pool si chiudono)
   oppure cambiare la password del ruolo (`--set-backend-password`) e chiudere le
   sessioni (§ 10, passi 3–4).
4. Secret: eliminare `PARTICIPATION_PEPPER` da Preview.
5. Branch control: Preview su **None**.
6. Deployment obsoleti: *Deployments → … → Delete deployment*, oppure `wrangler pages
   deployment delete <id> --project-name mv-duomo` (login temporaneo). L'ultimo
   deployment di un branch non si può eliminare.

### 12.10 Primo tentativo di connettività (4 dicembre) e commit B

**Esito del primo tentativo** (deployment `707ae1f1`, commit `bf96061`): entrambe le GET
hanno risposto 503 `disabled` **senza contattare il database**. Il log dell'URL con hash
riportava `config_invalid` con `staging_host_mismatch,participation_binding_wrong_role`:
il primo codice era atteso, il secondo no. Nessuna scrittura, nessun voto, interruttore
mai toccato.

**Causa.** In un Worker pubblicato, `user`, `password` e `host` del binding Hyperdrive
sono quelli del **proxy** di Hyperdrive, non del database di origine. La documentazione
Cloudflare non descrive questi campi; il test remoto ha mostrato che l'utente non è
`mv_participation_backend`. Il codice usava l'utente del binding per verificare il ruolo,
quindi rifiutava un binding corretto.

**Perché i test locali non l'hanno visto.** In locale Wrangler non usa Hyperdrive: si
collega direttamente al database con la stringa di connessione locale, e il binding porta
i valori reali (utente vero, host `<32 hex>.hyperdrive.local`). Nessun test locale può
riprodurre le proprietà del proxy remoto: le verifiche locali dicono come si comporta il
codice con i valori locali, non quali valori darà Cloudflare. Restano da verificare in
remoto: la forma dell'host del binding e tutto ciò che riguarda il proxy.

**Correzione (commit B, locale):**

1. **L'identità la verifica PostgreSQL**, unica fonte autorevole. Migration
   `20261204150000_participation_identity.sql`, la sesta, incrementale (le cinque già
   applicate non sono toccate):
   - `participation.blocked()` controlla per primo `session_user =
     'mv_participation_backend'`, prima del marcatore e dell'interruttore. Altrimenti
     `wrong_identity`: niente letto, scritto o contato, e nemmeno `suspended` viene
     rivelato;
   - `session_user`, non `current_user`: dentro le funzioni SECURITY DEFINER
     `current_user` è l'owner; `SET ROLE` non cambia `session_user`; `SET SESSION
     AUTHORIZATION`, che lo cambierebbe, richiede un superuser, e `postgres` su
     Supabase non lo è;
   - il ruolo atteso è scritto nel codice SQL, mai passato dal chiamante;
   - entry point coperti: `poll_state`, `cast_vote` (tramite `blocked`) e `ping`
     (`wrong_identity` invece di `ok`);
   - percorsi amministrativi separati e invariati: `aggregate_expired` (retention) e il
     trigger dei dati sintetici;
   - `CREATE OR REPLACE` conserva owner e privilegi: owner NOLOGIN, `search_path` vuoto,
     revoche, grant e firme identici (verificato confrontando il catalogo prima e dopo);
     dati e marcatore non toccati, `operations_enabled` invariato; una sola transazione.
2. **Nel Worker, proprietà del proxy distinte dall'identità:**
   - development: i valori del binding sono reali, quindi il controllo resta stretto
     (ruolo esatto del modulo, host `<32 hex>.hyperdrive.local`);
   - staging e production: un utente opaco è accettato. È rifiutato solo un ruolo
     riconoscibile come sbagliato: un altro `mv_*`, un owner, un ruolo di piattaforma
     come `postgres`, `service_role` o `anon`. Il binding deve avere l'interfaccia
     ufficiale di Hyperdrive (`connect()` e i campi): un oggetto della configurazione
     non può contenere funzioni, quindi resta rifiutato. Un host riconoscibile come
     database diretto (Supabase, `localhost`) è rifiutato. **Dal 10 dicembre** il nome
     dell'host non è più una condizione: il suffisso `*.hyperdrive.local`, richiesto
     fino ad allora, è cambiato ([backend-lessons.md](backend-lessons.md) § 3);
   - diagnostica di forma `binding_shape`, a categorie chiuse (`userShape`: `module_role`,
     `module_role_pooler`, `other_module_role`, `platform_role`, `empty`, `opaque`;
     `hostShape`: `hyperdrive_local_32hex`, `hyperdrive_local_other`, `supabase_direct`,
     `supabase_pooler`, `ip_literal`, `localhost`, `empty`, `other`). Scritta sempre in
     staging, e altrove solo con una configurazione non valida. Mai valori, mai hash di
     user, host, password o stringa di connessione;
   - la risposta `wrong_identity` del database diventa 503 `disabled`, con
     `participation_blocked` / `wrong_identity` nel log.
3. **Invariati:** il controllo dell'hostname della richiesta HTTP, l'ambiente, il
   marcatore, l'interruttore, Hyperdrive e la sua configurazione TLS verify-full, i
   secret, i privilegi del backend, Production, la pagina (sondaggio spento).

**Verifiche locali del commit B**

| Test | Esito |
|---|---|
| I1: login `mv_participation_backend` | `ping` → `ok`; interruttore spento → `suspended`; acceso → il sondaggio |
| I2: login `postgres` | ogni entry point → `wrong_identity`, con interruttore acceso o spento; nessuna scrittura |
| I3: `SET ROLE` | `postgres` non può passare al ruolo backend; anche concedendosi il SET (ha ADMIN) in una transazione annullata, `current_user` diventa il backend ma `session_user` resta `postgres` → `wrong_identity`; lo stesso come owner; `SET SESSION AUTHORIZATION` rifiutato |
| I4: altri login e ruoli | `mv_contributions_backend`, `anon`, `authenticated`, `service_role`: permesso negato; nessuna scrittura |
| I5: ruolo errato a interruttore spento | `wrong_identity`, mai `suspended` |
| I6: binding con credenziali proxy opache | l'adapter si collega, il database vede il login reale (`ping` → `ok`, `suspended` a interruttore spento); un binding con l'aspetto giusto ma un login diverso viene rifiutato dal database |
| I7: catalogo | owner, SECURITY DEFINER, `search_path`, privilegi del backend (`cast_vote`, `ping`, `poll_state`) invariati; retention invariata; migration tracciata una volta |
| Unitari | opaco accettato in staging/production e rifiutato in development; ruoli riconoscibili rifiutati ovunque; host Hyperdrive obbligatorio; `binding_shape` solo a categorie; `wrong_identity` → 503 |
| Transizione | codice vecchio (`bf96061`) e nuovo, sul database vecchio e nuovo: 200 a interruttore acceso, 503 `suspended` a interruttore spento, in tutte e quattro le combinazioni |

**Sequenza del secondo tentativo (da autorizzare)**

1. `scripts/remote/migrate.sh staging --check`: deve mostrare in sospeso solo
   `20261204150000_participation_identity.sql`, marcatore `staging (disabled)`.
2. `scripts/remote/migrate.sh staging --apply`: una transazione, interruttore che resta
   spento. Verifica nell'editor SQL di staging, che si collega come `postgres`: `select
   participation.ping();` → `wrong_identity`, la prova che il controllo è attivo.
3. Push del commit B. Il nuovo deployment sostituisce `707ae1f1` sull'alias.
4. Log in tempo reale aperti, una GET sull'alias `/api/participation/poll`. Atteso:
   `binding_shape` (forma del proxy, a categorie), poi `participation_blocked` con
   `suspended`, poi `api_request` 503. Esiti diversi:
   - `config_invalid` con `participation_binding_not_hyperdrive`: l'host remoto non è
     `*.hyperdrive.local`; `binding_shape` dice in quale categoria cade;
   - `participation_blocked` con `wrong_identity`: Hyperdrive si collega con un ruolo
     diverso da `mv_participation_backend` (configurazione di Hyperdrive da
     ricontrollare);
   - `database_unreachable` o `database_error`: connessione o TLS.
5. Una GET sull'URL con hash: `config_invalid` con `staging_host_mismatch`.

L'ordine migration → push è preferibile ma non necessario: la transizione è compatibile
nei due sensi, e l'interruttore è spento.

**Rollback**

- Commit B: revert e push. Il codice precedente torna a rifiutare il binding remoto
  (`wrong_role`), quindi non contatta il database: sicuro.
- Migration 6: non si modifica né si cancella. Se servisse tornare indietro, si scrive una
  nuova migration che ripristina le funzioni precedenti. Non è mai urgente: la migration
  aggiunge solo un rifiuto.
- In ogni caso: `migrate.sh staging --disable` resta il blocco immediato.

### 12.11 Fase 1 superata (4 dicembre 2026)

Secondo tentativo, commit B `ee33459`, deployment `409d9ea7`, con i log in tempo reale
aperti solo per la durata del test. Una GET per URL, nessuna scrittura.

| Richiesta | Risposta | Log |
|---|---|---|
| alias `duomo-2026.mv-duomo.pages.dev/api/participation/poll` (requestId `8e227e7b-…`) | 503 `disabled`, nessun cookie, 29 ms | `binding_shape` (`userShape=opaque`, `hostShape=hyperdrive_local_32hex`) → `participation_blocked` / **`suspended`** → `api_request` 503 |
| URL con hash `409d9ea7.mv-duomo.pages.dev/api/participation/poll` | 503 `disabled` | `binding_shape` (stesse categorie) → `config_invalid` / `staging_host_mismatch` → `api_request` 503; nessuna riga di database |

**Cosa è dimostrato**

- **Catena completa:** Worker → Hyperdrive → TLS verify-full verso l'origine diretta →
  Supabase. Il login `mv_participation_backend` è stato accettato dal controllo
  `session_user` della migration 6. La funzione ha letto il marcatore, riconosciuto
  `staging` e rifiutato per l'interruttore spento. `suspended` viene solo dalla riga di
  una query riuscita (§ 12.3, punto 5), quindi non è un falso positivo.
- **Forma effettiva del binding remoto:**
  - l'utente è **opaco**: credenziali del proxy di Hyperdrive, non il ruolo di origine.
    È la causa del primo tentativo fallito;
  - l'host è `<32 esadecimali>.hyperdrive.local`, la stessa forma del locale.
- **Isolamento dell'host:** l'URL con hash dello stesso deployment non apre il database.
- **Access:** senza credenziali, tutti e due gli URL (pagina, `/api/health`, API)
  rispondono `302` verso `mv-duomo-pages.cloudflareaccess.com`; verificato anche a mano
  in finestra privata.
- **Build:** accettato su `duomo-2026` (controllo del branch), Functions compilate da
  Wrangler 3.
- **Pagina:** articolo invariato (asset `420fde7bf8`, 385 filtri SVG, nessun errore),
  sondaggio spento, nessuna chiamata alle API dalla pagina.
- **Database:** dopo la migration 6, `ping()` come `postgres` → `wrong_identity`,
  marcatore `staging`, `operations_enabled = false`, `votes = 0`, `vote_rate = 0`.
- **Nessun effetto collaterale:** nessun voto, nessuna scrittura applicativa, nessun
  cookie, nessun log persistente. Production, master, `lab-facciata`, Hyperdrive e TLS
  invariati.

**Non verificato in questo test:** `pg_stat_activity` / `pg_stat_ssl` durante le
richieste (facoltativo; § 13.4 lo ripete con il sondaggio attivo).

**Possibile irrigidimento (4 dicembre), superato:** l'idea era richiedere in remoto
proprio la forma `<32 hex>.hyperdrive.local`. Il 10 dicembre la forma remota è cambiata,
senza annuncio. Il controllo usa ora l'interfaccia ufficiale del binding, non il nome
([backend-lessons.md](backend-lessons.md) § 3).

### 12.9 Limiti effettivi delle difese

Le difese di `duomo-2026` sono **contro gli incidenti** (un branch nuovo, una fusione,
un vecchio deployment), non un confine di sicurezza dell'infrastruttura. Il confine vero
resta: Cloudflare Access sulle anteprime, credenziali del solo ruolo Participation in
Hyperdrive, privilegi minimi nel database, marcatore `staging`, interruttore spento.

| Difesa | Cosa ferma | Cosa **non** ferma |
|---|---|---|
| Controllo nel build (`CF_PAGES_BRANCH`) | un deployment Git di un altro branch con la configurazione di staging | un comando di build cambiato in dashboard; un branch che modifica `build.py`; un deployment caricato direttamente (`wrangler pages deploy`), che non esegue il build. Il nome del branch viene da Cloudflare, non dal codice; se Pages non eseguisse il build prima della configurazione (contro la documentazione), resterebbero le altre difese |
| Controllo dell'host (`MV_STAGING_HOST`) | URL con hash, alias di altri branch, vecchi deployment di `duomo-2026`, header come `X-Forwarded-Host` | un altro deployment pubblicato con il nome di branch `duomo-2026` (che diventa l'alias); codice modificato che salta il controllo. Su Cloudflare l'host dell'URL è quello che instrada la richiesta (header `Host`): può nominare solo il deployment che risponde. In locale chiunque può mandare un `Host` arbitrario (test W12): è un limite noto, non una difesa locale |
| Branch control | build inutili e accidentali | nulla di intenzionale: si cambia in dashboard |
| Marcatore e interruttore nel database | qualunque deployment con `MV_ENV` sbagliato; tutti, a interruttore spento | un deployment con `MV_ENV=staging` mentre l'interruttore è acceso |
| Identità del login nel database (`session_user`, commit B) | qualunque login diverso da `mv_participation_backend`, compreso `postgres` anche con `SET ROLE`; una configurazione Hyperdrive con le credenziali sbagliate | un superuser (che su Supabase non è accessibile all'utente); chi conosce la password del ruolo backend |
| Forma del binding nel Worker (commit B) | in development, un binding locale sbagliato; ovunque, un ruolo riconoscibile come sbagliato o un host che non è Hyperdrive | in staging e production non dice chi si collegherà: le proprietà sono del proxy. Per questo l'identità la verifica il database |
| Secret Preview | — | arriva a **tutte** le anteprime, `lab-facciata` compresa (Pages non ha secret per branch); serve solo per la deduplicazione dei voti sintetici di staging |

Inoltre: le anteprime già pubblicate di `lab-facciata` restano come sono (codice
precedente, nessun binding). L'alias `duomo-2026` punta sempre all'ultimo deployment:
un deployment fallito non lo sposta.

## 13. Fase 2: sondaggio attivo nello staging (piano approvato; commit C locale)

Obiettivo: il sondaggio funziona da capo a fondo sull'anteprima `duomo-2026`, dietro
Access, con dati **solo sintetici**. Ogni passo con effetti remoti richiede la tua
autorizzazione esplicita; quelli marcati «tu» li esegui tu. Produzione esclusa.

### 13.1 Cosa cambia e cosa no

| Cambia | Non cambia |
|---|---|
| la pagina di `duomo-2026` costruita con `MV_POLL_MODE=live` (commit C) | Production, master, `lab-facciata` |
| `operations_enabled = true` sullo staging, solo per il collaudo | Hyperdrive, TLS verify-full, secret, privilegi |
| voti sintetici nello staging (classificati dal database) | Access, controllo dell'host, controllo del branch nel build |
| | nessun log persistente (solo Real-time logs durante i test) |
| | Turnstile spento (`PARTICIPATION_BOT_CHECK` assente = `off`): resta un requisito pre-lancio |

### 13.2 Commit C: la pagina in modalità live (preparato in locale)

- `wrangler.toml`, `[env.preview.vars]`: `MV_POLL_MODE = "live"`. È l'unica occorrenza:
  nessuna al livello principale né in Production (test di struttura).
- `scripts/build.py`: su Pages `live` è accettato **solo** con `CF_PAGES_BRANCH` esattamente
  `duomo-2026`. Su `production`, `lab-facciata`, `master`, branch derivati
  (`duomo-2026-test`, `feature/from-duomo-2026`, `Duomo-2026`), branch vuoto o assente il
  build **fallisce**: rifiuto fail-closed e visibile, invece di una pagina accesa in
  silenzio. In locale `live` resta possibile (`npm run poll:dev`).
- Il controllo del branch per la configurazione di staging (§ 12.3) resta invariato e
  indipendente.
- Nessuna modifica grafica o di testo: `js/participation-config.js` resta `auto` nel
  repository; il build riscrive solo la copia in `dist/`.
- Verificato: Wrangler 3.114.17 e 4.170.0 leggono `MV_POLL_MODE` e il solo binding di
  Participation in Preview; un build simulato di Pages su `duomo-2026` con la variabile
  produce `mode: "live"` e la riga `poll: live (real API)`; senza la variabile produce
  `auto` senza errori.
- Controllo dell'host Hyperdrive: **invariato** sul suffisso `*.hyperdrive.local` (scelta
  del 4 dicembre: non dipendere dalla forma a 32 esadecimali osservata ma non
  documentata; l'identità la verifica PostgreSQL).

**Da verificare al deploy: Pages passa al build le variabili di `wrangler.toml`?** La
documentazione dice che le variabili sono disponibili «at build time and at runtime», ma
non lo conferma per quelle definite nel file.

- **Prova:** nel log del build di Cloudflare deve comparire `poll: live (real API)`.
- **Se non compare:** il build riesce in `auto` e la pagina resta spenta. Nessun danno,
  ma la fase 2 si ferma lì.
- **Fallback, documentato e non applicato:** variabile di build `MV_POLL_MODE=live` in
  dashboard, *Settings → Variables and Secrets → Preview*. Conseguenze da accettare prima:
  - vale per **tutte** le anteprime (Pages non ha variabili per branch);
  - il `build.py` attuale di `lab-facciata` non conosce `MV_POLL_MODE` e la ignora;
  - un branch che abbia il `build.py` nuovo e non sia `duomo-2026` vedrebbe il build
    **fallire** (il rifiuto qui sopra). È voluto, ma rende il fallback incompatibile con
    anteprime di altri branch aggiornati;
  - con `wrangler.toml` presente, la dashboard potrebbe mostrare le variabili Preview
    come sola lettura: in quel caso il fallback non è applicabile e la variabile resta
    nel file.
- **Alternativa possibile, non implementata:** far leggere a `build.py` il valore
  direttamente da `[env.preview.vars]` del file quando gira su `duomo-2026`. Sarebbe
  deterministica, ma è un meccanismo in più: da valutare solo se la prova fallisce.

### 13.3 Stato iniziale e ripristino, prima di ogni prova amministrativa

**Fotografia dello stato iniziale** (editor SQL di staging, sola lettura), da salvare
prima delle prove:

```sql
select id, closed, opens_at, closes_at, max_votes_per_minute, array_to_string(choices, ',') as choices from participation.polls order by id;
```

```sql
select environment, operations_enabled from participation.settings;
```

```sql
select (select count(*) from participation.votes) as votes, (select count(*) from participation.votes where not synthetic) as real_votes, (select count(*) from participation.vote_rate) as vote_rate, (select count(*) from participation.daily_totals) as totals, (select count(*) from participation.daily_totals where not synthetic) as real_totals;
```

Atteso oggi: `riaccendere-2026 | false | null | null | 60 | permanente,occasioni,no,indeciso`;
`staging | false`; `0 | 0 | 0 | 0 | 0`.

**Ripristino esatto** (come owner del modulo; i valori di `opens_at` e `closes_at` sono
quelli della fotografia, oggi `null`):

```sql
set role mv_participation_owner;
update participation.polls set closed = false, opens_at = null, closes_at = null, max_votes_per_minute = 60 where id = 'riaccendere-2026';
delete from participation.votes where poll_id = 'riaccendere-2026' and synthetic;
delete from participation.daily_totals where poll_id = 'riaccendere-2026' and synthetic;
delete from participation.vote_rate where poll_id = 'riaccendere-2026';
reset role;
```

- La pulizia tocca **solo** dati sintetici dello staging: voti e aggregati hanno il flag
  (`synthetic`), e in staging il trigger lo impone a ogni riga. Comprende anche gli
  aggregati prodotti dal test di retention.
- `vote_rate` non ha flag: sono solo contatori per minuto, senza chiavi né scelte, e in
  staging nascono esclusivamente da voti sintetici.
- Dopo il ripristino, la query dei conteggi deve tornare a `0 | 0 | 0 | 0 | 0` e quella
  del sondaggio ai valori della fotografia.
- Prima di qualunque `delete`, `select count(*) from participation.votes where not
  synthetic;` deve dare 0. Se no, ci si ferma: non è un dato di prova.

### 13.4 Sequenza

| # | Passo | Chi | Atteso |
|---|---|---|---|
| 1 | Commit C in locale e test | io | **fatto** (§ 13.2) |
| 2 | `git fetch`, verifica, push di `duomo-2026` | io, su autorizzazione | build riuscito; nel log `poll: live (real API)` (altrimenti § 13.2, fallback) |
| 3 | Pagina sull'alias, interruttore spento | io (pannello autenticato) | sondaggio visibile, «non disponibile», 503 `suspended` nei log, **nessun cookie** |
| 4 | Pagina sull'URL con hash | io | 503 `staging_host_mismatch` |
| 5 | Fotografia dello stato iniziale (§ 13.3) | tu | valori attesi |
| 6 | `scripts/remote/migrate.sh staging --enable` | tu, su autorizzazione | `operations_enabled = true` |
| 7 | Log in tempo reale aperti; pagina sull'alias | io | `GET /poll` 200, `open`, 4 risposte; **nessun cookie prima del voto**; niente in `localStorage` / `sessionStorage` legato al sondaggio |
| 8 | **Primo voto sintetico**, un clic | io | `accepted`; «Grazie per aver risposto.», «La tua risposta: …», testo sotto soglia |
| 9 | Cookie dopo il voto | io | solo `mv_poll`: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/participation`, `Max-Age` effettivo ≤ 90 giorni (scadenza letta dall'intestazione `Set-Cookie`), nessun altro cookie applicativo; storage ancora vuoti |
| 10 | Editor SQL | tu | `votes = 1`, `synthetic = true`, `vote_rate = 1`; nessuna colonna con IP, user agent o token |
| 11 | Ricarica | io | «Hai già espresso la tua opinione.», stessa risposta, nessun secondo voto |
| 12 | Collaudo (§ 13.5–13.8) | io e tu | come indicato |
| 13 | Kill switch con la pagina aperta (§ 13.7) | tu e io | blocco immediato |
| 14 | Verifica finale: tutto sintetico, poi ripristino (§ 13.3) e `--disable` | tu | `real_votes = 0`, `real_totals = 0`; poi conteggi a 0 |

### 13.5 Collaudo funzionale

1. **Stati della pagina:** aperto, già votato, sotto soglia, sopra soglia (percentuali con
   il metodo dei resti maggiori, «N risposte raccolte.»), chiuso, non ancora aperto,
   saturazione, servizio non disponibile.
2. **Soglia (20):** 19 voti inseriti come owner nell'editor SQL, con chiavi casuali (il
   trigger li rende sintetici), più il ventesimo dalla pagina.
3. **Chiuso / non ancora aperto:** `closed = true`, poi `opens_at` nel futuro, come owner;
   testi giusti, form disabilitato, risultati solo a sondaggio chiuso. Poi ripristino.
4. **Doppio clic:** due clic rapidi sul pulsante. Atteso un solo voto: il pulsante si
   disabilita, e comunque la stessa `submission` non conta due volte.
5. **Richiesta lenta:** manuale, con la limitazione di rete degli strumenti per
   sviluppatori di Chrome (*Slow 3G*). La pagina resta in attesa senza doppi invii; al
   timeout del client compare il messaggio di errore temporaneo e il form resta com'era.
6. **Interruzione durante l'invio e risposta persa:** dalla console della pagina, un
   `POST` con una `submission` fissata, interrotto da `AbortController` subito dopo
   l'invio; poi lo stesso `POST` con la **stessa** `submission`. Atteso: in ogni caso un
   solo voto. Se il database l'aveva già registrato, la seconda risposta è `duplicate`
   con la stessa scelta. Nessuna seconda riga.
7. **Nuovo tentativo dalla pagina:** con la connessione interrotta (modalità offline degli
   strumenti per sviluppatori) il clic mostra l'errore; al ritorno della connessione lo
   stesso clic riusa la stessa `submission` (in memoria, per pagina) → un solo voto.
8. **Safari/iPhone (manuale):** su un iPhone autenticato in Access, un voto. Controllare
   testi, layout, conferma, «già votato» alla ricarica. Se l'iPhone ha già un cookie
   `mv_poll` dalla prova desktop, nessuno: i cookie sono per dispositivo.
9. **Retention** (§ 13.6).

### 13.6 Retention, nello staging

Come owner, nell'editor SQL:

1. 25 voti sintetici con `cast_on` di 100 giorni fa (oltre i 92 di conservazione), chiavi
   casuali, scelte note; più quelli recenti già presenti.
2. Conteggi prima: `select participation.counts_of('riaccendere-2026');`
3. `select participation.aggregate_expired('riaccendere-2026');`. Atteso:
   `votes_aggregated = 25`, `results_unchanged = true`, ambiente `staging`.
4. Verifiche:
   - conteggi identici a prima;
   - nessuna chiave individuale con `cast_on` oltre il limite (`select count(*) from
     participation.votes where cast_on <= (now() at time zone 'utc')::date - 92;` → 0);
   - i voti recenti intatti;
   - `daily_totals` con le righe di quel giorno, `synthetic = true`.
5. Seconda esecuzione: `votes_aggregated = 0`, conteggi identici (idempotenza).
6. La pagina mostra gli stessi risultati di prima.

La pulizia del § 13.3 rimuove anche questi aggregati.

### 13.7 Kill switch dopo l'attivazione

1. Pagina aperta sull'alias, voto già dato; log aperti.
2. `pg_stat_activity` (§ 13.8): connessioni di Hyperdrive ancora aperte.
3. `scripts/remote/migrate.sh staging --disable`.
4. Senza ricaricare, un'azione che chiama l'API (per esempio un nuovo `GET /poll` dalla
   console). Poi una ricarica. Atteso: 503, nei log `participation_blocked` /
   `suspended`, anche se le connessioni del pool erano già aperte. Nessuna scrittura.
5. Se il collaudo continua, `--enable`.

### 13.8 Sicurezza, connessioni e concorrenza

**Sicurezza**

- Access su entrambi gli URL, a sondaggio attivo.
- URL con hash: 503, nessun voto possibile.
- Editor SQL, come `postgres`: `select participation.ping();` → `wrong_identity`;
  `select participation.cast_vote('staging', 'riaccendere-2026', 'no', '\x00'::bytea);`
  → `wrong_identity`, nessuna riga.
- Pagina: nessuna richiesta verso altri siti; nessun cookie prima del voto, solo `mv_poll`
  dopo; nessun identificativo in `localStorage` o `sessionStorage`.
- Log: solo codici e categorie. Nessun log persistente.

**Connessioni e TLS** (non completate nella fase 1; da ripetere durante il collaudo, a
pagina appena usata):

```sql
select a.usename, a.application_name, a.state, s.ssl, s.version, s.cipher from pg_stat_activity a join pg_stat_ssl s using (pid) where a.usename = 'mv_participation_backend';
```

Atteso: `ssl = true` su ogni riga, al massimo 5 connessioni (limite di Hyperdrive), mai
oltre 6 (limite del ruolo).

**Concorrenza, moderata**, sempre dal browser autenticato in Access, senza token di
servizio e senza aggirare Access:

1. Dieci `POST` paralleli dalla console di una finestra privata appena autenticata, prima
   che esista il cookie, con dieci `submission` diverse. Atteso: dieci righe distinte,
   conteggi coerenti, nessun errore nei log.
2. La stessa `submission` dieci volte in parallelo: un solo voto.
3. Limite di scrittura: `max_votes_per_minute` a 5 (owner), poi dieci `POST` paralleli.
   Atteso: 5 accettati, gli altri «Stiamo ricevendo molte risposte. Riprova tra un
   minuto.», nessuna scrittura oltre il limite. Ripristino a 60.
4. In tutto circa 30 richieste e 30 query.

### 13.9 Rollback

1. `scripts/remote/migrate.sh staging --disable`: tutto bloccato, anche le connessioni
   aperte.
2. Ripristino dei dati (§ 13.3).
3. Revert del commit C e push: la pagina torna `auto`.
4. I passi del § 12.8 (Hyperdrive, secret, branch control, deployment).

La produzione non è toccata da nessun passo.

### 13.10 Autorizzazioni richieste, in ordine

1. ~~Commit C in locale~~ (fatto).
2. Push del commit C.
3. `--enable` (tu) e primo voto sintetico.
4. Scritture amministrative di prova nello staging (soglia, stati, limite di scrittura,
   retention), dopo la fotografia del § 13.3.
5. Kill switch, verifica finale, ripristino e `--disable`.

### 13.11 Esecuzione della fase 2 (registro)

**Deployment** (4 dicembre): push `ee33459..7dfcda2`, deployment `396e8415`.

- **Build e modalità live:**
  - `MV_POLL_MODE` **arriva al build** da `wrangler.toml`: il file servito contiene
    `mode: "live", // MV_POLL_MODE=live at build time`, la riga che solo `build.py`
    scrive; la versione degli asset è `ee79a7bd65`;
  - né fallback in dashboard né lettura del file da `build.py` sono necessari.
- **Access**, senza credenziali, su entrambi gli URL: pagina, asset, `/api/health`,
  `poll` e `results` rispondono `302`. Anche un `POST /vote` anonimo è fermato al bordo.
- **Interruttore spento:** form disabilitato, «Il sondaggio aprirà a breve.», una sola
  `GET /poll` → 503. Sull'URL con hash il comportamento è lo stesso.

**Fotografia iniziale** (utente): conforme alle attese del § 13.3 (`riaccendere-2026 |
false | null | null | 60 | …`, `staging | false`, `0 | 0 | 0 | 0 | 0`).

**Attivazione e primo voto remoto** (utente, 4 dicembre):

- `operations_enabled = true` sullo staging;
- sondaggio utilizzabile, voto inviato, conferma visibile;
- percentuali nascoste sotto la soglia di 20;
- voto riconosciuto alla ricarica;
- SQL: `votes = 1`, `synthetic_votes = 1`, `real_votes = 0`;
- connessioni: due di `mv_participation_backend`, `application_name = mv-participation`,
  TLSv1.3 (verifica `pg_stat_activity` / `pg_stat_ssl` completata).

**Gruppo 1: cookie, storage, privacy, stati dell'interfaccia** (pannello del browser
integrato, un browser che **non** ha votato):

| Verifica | Esito |
|---|---|
| Stato iniziale senza voto | `GET /poll` 200: `voted: false`, `vote: null`, `results: null`, `Cache-Control: no-store`; pagina «aperta», form attivo |
| Cookie prima del voto | nessun cookie leggibile dalla pagina; l'API conferma che questo browser non ha un `mv_poll` valido (`voted: false`). `GET /poll` non imposta mai cookie |
| Storage | `localStorage`, `sessionStorage` e IndexedDB vuoti; nessun service worker |
| Richieste di terze parti | nessuna: tutte le risorse della pagina vengono dall'alias stesso |
| Intestazioni | `Content-Security-Policy`, `Referrer-Policy`, `X-Content-Type-Options`, `Cross-Origin-Resource-Policy` presenti. **Da segnalare all'audit privacy:** Cloudflare aggiunge `NEL` e `Report-To` (Network Error Logging verso Cloudflare). Non viene dal nostro codice ed è attivo per impostazione predefinita sulla piattaforma |

**Verifiche manuali** (§ 13.12), confermate dall'utente il 4 dicembre:
- cookie `mv_poll` in Chrome conforme agli attributi previsti;
- Safari su iPhone: layout, interazione, invio, conferma e riconoscimento del voto alla
  ricarica funzionano.

**Gruppo 1 completato.**

**Gruppo 2: soglia** (4 dicembre):
- passi 0–1 (utente): 2 voti sintetici, 0 reali; inseriti come owner fino a 19, tutti
  sintetici; risultati ancora nascosti;
- passo 2: ventesimo voto dal pannello del browser integrato («occasioni», un clic):
  `POST /vote` 200 → «Grazie per aver risposto.»;
- risultati visibili, con la risposta data marcata «La tua risposta»: permanente 30%,
  occasioni 30%, no 20%, indeciso 20%, somma 100%, «20 risposte raccolte.»;
- `GET /results` conferma i conteggi 6/6/4/4 su 20, `available: true`, soglia 20;
- nessuno storage, nessun cookie leggibile dalla pagina.

Con 20 voti le percentuali sono esatte: i resti maggiori non intervengono, e restano
coperti dai test unitari.

**Gruppo 2: sondaggio chiuso** (utente: `closed = true`):
- pagina: titolo «Il sondaggio è chiuso.», form nascosto, pulsante disabilitato;
  risultati visibili e invariati (30/30/20/20 %, «20 risposte raccolte.», «La tua
  risposta» sulla scelta del pannello);
- API: `GET /poll` → `state: closed`; `GET /results` → 6/6/4/4 su 20;
- un `POST /vote` dal pannello, con una nuova `submission`, è rifiutato: 409
  `poll_closed`; conteggi invariati, nessuna scrittura.

**Gruppo 2: apertura futura** (utente: `closed = false`, poi `opens_at` a domani):
- pagina: «Il sondaggio aprirà a breve.», form e pulsante disabilitati, risultati nascosti
  (anche per questo browser, che aveva votato);
- API: `GET /poll` → `state: not_open`; `GET /results` → 6/6/4/4 su 20, invariati;
- un `POST /vote` con una nuova `submission` è rifiutato (409), conteggi invariati,
  nessuna scrittura.

**Osservazione (non bloccante):** per `not_open` l'API risponde con lo stesso codice del
sondaggio chiuso (`poll_closed`, «The poll is closed.»;
`backend/modules/participation/routes.js`). Il caricamento della pagina usa lo stato e
mostra il testo giusto. Ma se un visitatore avesse la pagina aperta mentre l'apertura
viene spostata nel futuro e poi votasse, leggerebbe «Il sondaggio è chiuso.» invece di
«Il sondaggio aprirà a breve.». Correzione possibile: un codice `poll_not_open` distinto
e il testo corrispondente nella pagina. Da decidere.

**Gruppo 2 completato** (utente): `opens_at = null`, sondaggio di nuovo
`riaccendere-2026 | false | null | null | 60`.
**Da correggere prima del lancio** (decisione dell'utente): distinguere `poll_not_open`
da `poll_closed` nell'API e nella pagina.

Altra osservazione: `GET /results` è pubblico e restituisce i conteggi anche a sondaggio
non ancora aperto, se superano la soglia. È coerente con il disegno (risultati uguali per
tutti sopra la soglia); in produzione un sondaggio non ancora aperto non ha voti.

**Gruppo 3** (4 dicembre, nel Chrome dell'utente, cancellando `mv_poll` prima di ogni
test):

| Test | Esito |
|---|---|
| 1. Doppio clic | una sola richiesta, un solo voto |
| 2. Connessione lenta | indicazione di invio e pulsante disabilitato corretti |
| 3. Connessione assente e ripristino | errore gestito, scelta conservata, nuovo invio riuscito |
| 4. Risposta persa dopo la registrazione | primo invio registrato (verificato in SQL), corpo scartato e cookie cancellato; nuovo invio con la stessa `submission` e una risposta diversa → `accepted` con la risposta **originale**; nessuna seconda riga |
| 5. Deduplicazione tramite cookie | dal pannello, che ha il cookie: nuova `submission` e risposta diversa → `already_voted` con la risposta originale, conteggi invariati; alla ricarica «Hai già espresso la tua opinione.» |

Totale dopo il test 5: 25 voti, tutti sintetici; uno in più del previsto, verificato
dall'utente con i conteggi in SQL prima del test 6.

| Test | Esito |
|---|---|
| 6A. Dieci richieste parallele, `submission` diverse, senza cookie | 10/10 `accepted`, esattamente 10 voti nuovi, latenza media 164 ms |
| 6B. Dieci richieste parallele, stessa `submission`, senza cookie | 10/10 `accepted` con la stessa risposta (la prima arrivata), un solo voto nuovo, latenza media 332 ms |
| Connessioni durante il test | 5 connessioni `mv_participation_backend` (il limite di Hyperdrive), tutte TLS 1.3 |
| Database dopo il test 6 | 36 voti, 36 sintetici, 0 reali |

**Test 7: saturazione del limite di scrittura** (limite abbassato a 5 dall'utente). Dieci
richieste parallele all'inizio di un minuto: **7 accettate** invece di 5. Il database lo
conferma: 43 voti (36 + 7), 0 reali; `vote_rate` per minuto `13:32=10, 13:34=1,
13:39=7`.

**Difetto confermato.** Il limite veniva applicato in tre passi (lettura del contatore,
scrittura del voto, aumento del contatore). Le transazioni concorrenti leggevano tutte lo
stesso conteggio prima che una di loro lo aumentasse. Il test locale P9 era sequenziale e
non poteva vederlo.

**Correzione: migration 7** `20261204180000_participation_rate_atomic.sql`, preparata e
applicata solo in locale.
- Per un nuovo votante il voto viene scritto prima.
- Poi **una sola istruzione** prende un posto nel contatore del minuto, e solo sotto il
  limite: `insert … on conflict (poll_id, minute) do update set votes = votes + 1 where
  votes < max_votes_per_minute`. La riga in conflitto viene bloccata e la condizione
  valutata sull'ultima versione confermata, quindi i votanti concorrenti prendono i posti
  uno alla volta.
- Senza posto, il voto appena scritto viene cancellato nella stessa transazione e la
  risposta è `rate_limited`.
- Un duplicato non consuma mai un posto: la copia concorrente della stessa chiave aspetta
  sull'indice unico e diventa duplicato.
- Firma, ordine dei primi controlli (login, marcatore, interruttore), risposte, owner,
  privilegi, SECURITY DEFINER e `search_path` sono invariati (catalogo confrontato prima e
  dopo).

**Test nuovi** (`tests/local/participation-db.test.js`):

| Test | Cosa verifica |
|---|---|
| C1 | 5 round da 30 voti, 6 alla volta (il pool), limite 5: per ogni minuto mai oltre il limite; righe = accettati = contatore. **Fallisce** con la funzione precedente (6 voti in un minuto con limite 5), passa con la migration 7, anche ripetuto 3 volte (15 round) |
| C2 | la stessa chiave 12 volte in parallelo con limite 5: un `accepted`, 11 `duplicate`, una riga, contatore 1 |
| C3 | al limite, un votante nuovo è rifiutato e non lascia righe; chi ha già votato riceve la sua risposta (`duplicate`), mai `rate_limited` |

**Sequenza remota proposta (da autorizzare):**

1. Ripristino del limite a 60 sullo staging (§ 13.13, test 7.5), se non già fatto.
2. `scripts/remote/migrate.sh staging --check`: in sospeso solo
   `20261204180000_participation_rate_atomic.sql`.
3. `scripts/remote/migrate.sh staging --apply`. Non serve alcun deploy: il codice del
   Worker non cambia.
4. Ripetizione del test 7: limite a 5, dieci richieste parallele all'inizio di un minuto.
   Attesi esattamente 5 `accepted` e 5 `rate_limited` (429, `Retry-After: 60`); `vote_rate`
   di quel minuto = 5. Poi il messaggio nell'interfaccia nello stesso minuto e il
   ripristino a 60.

Rollback: una nuova migration che ripristina la funzione precedente. Non è mai urgente:
la correzione rende il limite solo più stretto.

**Migration 7 sullo staging** (4 dicembre, utente): applicata con `migrate.sh`, poi il
test 7 ripetuto con il limite a 5:
- **5** richieste accettate e **5** rifiutate con HTTP 429 e `Retry-After: 60`;
- nessun superamento del limite;
- limite poi ripristinato a 60.

**Difetto di atomicità risolto. Gruppo 3 completato.**

**Gruppo 4: retention** (4 dicembre; SQL eseguito dall'utente come owner, pagina
verificata nel pannello del browser integrato):

| Passo | Esito |
|---|---|
| 4.0 Fotografia F0 | 48 voti, 0 reali, 0 chiavi scadute, 0 aggregati; `{"no":10,"indeciso":8,"occasioni":12,"permanente":18}` |
| 4.1 Voti scaduti (100 giorni fa) | inserimento eseguito due volte: **50** voti scaduti invece di 25. C1: 98 voti, 98 sintetici, 0 reali, 50 chiavi scadute; `{"no":22,"indeciso":20,"occasioni":26,"permanente":30}` (= F0 + 2 × (6, 7, 6, 6)) |
| 4.2 Prima aggregazione | `votes_aggregated = 50`, `days_touched = 1`, `results_unchanged = true` |
| 4.3 Verifiche | 48 voti individuali rimasti (= F0), **0 chiavi scadute**; 4 righe in `daily_totals`, tutte sintetiche, 50 voti in tutto; conteggi = C1 |
| 4.4 Seconda aggregazione | `votes_aggregated = 0`, `days_touched = 0`, `results_unchanged = true`: idempotente |
| 4.5 Pagina | «98 risposte raccolte.»; API `30/26/22/20` = C1; percentuali **31 / 27 / 22 / 20**, somma 100. È il primo caso reale con resti: esatti 30,61 / 26,53 / 22,45 / 20,41, la parte intera somma 98, i due punti mancanti vanno ai resti maggiori (permanente, occasioni). Il voto recente del pannello è ancora riconosciuto |

**Gruppo 4 completato.**

**Gruppo 5: kill switch, verifica finale, ripristino** (4 dicembre):

| Passo | Esito |
|---|---|
| 5.1 Preparazione | pagina aperta alle 15:13:45 (`GET /poll` 200, 98 voti); connessioni Hyperdrive attive (utente) |
| 5.2 `--disable` | eseguito dall'utente |
| 5.3 Pagina rimasta aperta, senza ricaricare (15:17:01) | `GET /poll`, `GET /results` e `POST /vote` → 503 `disabled`; nei log `participation_blocked` / `suspended`; connessioni del pool ancora aperte ma bloccate (utente). Dopo la ricarica: «Il sondaggio aprirà a breve.», form disabilitato, nessun risultato |
| 5.4 Verifica finale | `48 | 0 | 4 | 0 | 28 | staging false`: tutto sintetico, nessuna scrittura dopo lo spegnimento |
| 5.5 Pulizia | transazione unica: `FOR UPDATE` sulla riga del marcatore, poi i controlli (solo `staging`, solo a interruttore spento, nessun dato reale), poi ripristino e cancellazione dei soli dati sintetici. Esito `COMMIT` (utente) |
| 5.6 Fotografia finale | identica a quella iniziale: `riaccendere-2026 | false | null | null | 60 | permanente,occasioni,no,indeciso`; `staging | false`; `0 | 0 | 0 | 0 | 0`; `ping()` come `postgres` → `wrong_identity`; 7 migration applicate |
| 5.7 Interfaccia (15:22:31) | pagina live, «Il sondaggio aprirà a breve.», form disabilitato, nessun risultato, `GET /poll` 503, nessuno storage, nessuna richiesta a terzi |

**Gruppo 5 completato. Fase 2 completata.** Il report conclusivo è
[participation-staging-report.md](participation-staging-report.md).

### 13.14 Gruppo 5: kill switch, verifica finale, ripristino (preparato, non eseguito)

Obiettivo: lo stato finale dello staging uguale alla fotografia iniziale del § 13.3, con
l'interruttore spento. Nessun dato reale può essere toccato.

**5.1. Preparazione.** Log in tempo reale aperti sul deployment `396e8415`; pagina aperta
sull'alias nel pannello del browser integrato. Connessioni presenti (editor SQL):

```sql
select a.usename, a.application_name, a.state, s.ssl, s.version from pg_stat_activity a join pg_stat_ssl s using (pid) where a.usename = 'mv_participation_backend';
```

**5.2. Kill switch** (utente):

```bash
scripts/remote/migrate.sh staging --disable
```

**5.3. Effetto immediato** (pannello, **senza** ricaricare): una `GET /poll` dalla console
della pagina già aperta → 503 `disabled`; nei log `participation_blocked` / `suspended`.
Poi la query del 5.1: le connessioni di Hyperdrive possono essere ancora aperte, ma ogni
query viene rifiutata. Infine la ricarica: «Il sondaggio aprirà a breve.», form
disabilitato, nessun risultato.

**5.4. Verifica finale: tutto sintetico** (sola lettura):

```sql
select (select count(*) from participation.votes) as votes, (select count(*) from participation.votes where not synthetic) as real_votes, (select count(*) from participation.daily_totals) as totals, (select count(*) from participation.daily_totals where not synthetic) as real_totals, (select coalesce(sum(votes), 0) from participation.vote_rate) as rate_total, (select environment || ' ' || operations_enabled from participation.settings) as marker;
```

Atteso: `real_votes = 0`, `real_totals = 0`, marcatore `staging false`.

**5.5. Ripristino, solo dati sintetici, in una transazione che si annulla da sola se
trova un dato reale:**

Versione definitiva, eseguita il 4 dicembre:

```sql
begin;
set local role mv_participation_owner;
do $$
declare
  s participation.settings;
begin
  -- 0. lock the marker row first: until commit, nobody can re-enable the poll
  select * into s from participation.settings where singleton for update;
  -- 1. only the staging database, and only with the kill switch off
  if not found or s.environment <> 'staging' or s.operations_enabled then
    raise exception 'not staging with operations disabled: nothing changed';
  end if;
  -- 2. no real data anywhere: otherwise nothing is deleted
  if exists (select 1 from participation.votes where not synthetic) or exists (select 1 from participation.daily_totals where not synthetic) then
    raise exception 'real data present: nothing changed';
  end if;
end
$$;
update participation.polls set closed = false, opens_at = null, closes_at = null, max_votes_per_minute = 60 where id = 'riaccendere-2026';
delete from participation.votes where poll_id = 'riaccendere-2026' and synthetic;
delete from participation.daily_totals where poll_id = 'riaccendere-2026' and synthetic;
delete from participation.vote_rate where poll_id = 'riaccendere-2026';
commit;
```

Se compare l'eccezione, la transazione è annullata e nulla è cancellato: ci si ferma.

**5.6. Fotografia finale:** le tre query del § 13.3. Atteso: `riaccendere-2026 | false |
null | null | 60 | permanente,occasioni,no,indeciso`; `staging | false`; `0 | 0 | 0 | 0 |
0`.

**5.7. Pagina** (pannello): «Il sondaggio aprirà a breve.», nessun risultato. Il cookie
`mv_poll` dei browser usati nel collaudo resta, ma non corrisponde più a nessun voto.

**Stato finale previsto:** pagina `duomo-2026` in modalità live ma sondaggio spento dal
database, nessun dato, Hyperdrive e secret invariati. Riattivazione futura solo con
`--enable`, su autorizzazione.

### 13.12 Verifiche manuali del gruppo 1

**Chrome (il browser con cui hai votato):** strumenti per sviluppatori.

1. *Application → Storage → Cookies → `https://duomo-2026.mv-duomo.pages.dev`*, riga
   `mv_poll`. Atteso:
   - Path `/api/participation`;
   - Domain `duomo-2026.mv-duomo.pages.dev`, host-only, senza punto iniziale;
   - Expires circa 90 giorni dopo il voto (`Max-Age=7776000`);
   - HttpOnly ✓, Secure ✓, SameSite `Strict`, nessuna partizione.

   Il valore (22 caratteri) non va copiato. Le altre righe (`CF_Authorization`,
   eventualmente `CF_AppSession`) sono di Cloudflare Access.
2. *Network*, ricarica, richiesta `poll`: nell'intestazione `Cookie` della richiesta
   compare `mv_poll`; nella risposta **nessun** `set-cookie`.
3. *Application → Local storage* e *Session storage* per l'alias: vuoti.
4. Se la richiesta di voto è ancora nella scheda *Network* (altrimenti si rivede al
   prossimo voto da una finestra privata), *Response Headers*: `set-cookie: mv_poll=…;
   Path=/api/participation; Max-Age=7776000; HttpOnly; SameSite=Strict; Secure`.

**Safari su iPhone:**

1. Safari, `https://duomo-2026.mv-duomo.pages.dev/le-luci-in-duomo/`, accesso con Access.
2. Scorrere fino al sondaggio. Controllare layout, testi, tocco sulle risposte e
   pulsante.
3. Un voto (sintetico: secondo voto del collaudo). Conferma, «La tua risposta: …», testo
   sotto soglia.
4. Ricarica: «Hai già espresso la tua opinione.».
5. Attributi del cookie (facoltativo): iPhone collegato al Mac, *Impostazioni → Safari →
   Avanzate → Web Inspector* attivo, poi sul Mac Safari *Sviluppo → [iPhone] → pagina →
   Archiviazione → Cookie*. Stessi attributi di Chrome.
6. *Impostazioni → Safari → Avanzate → Dati siti web*: compare `mv-duomo.pages.dev`
   (cookie di Access e `mv_poll`), nient'altro dal sito.

**Stati dell'interfaccia senza scritture amministrative:** aperto (pannello ✓), già votato
(✓, da te), sotto soglia (✓, da te). Gli altri stati (sopra soglia, chiuso, non ancora
aperto, saturazione) richiedono le operazioni del gruppo 2; «non disponibile» arriva con
il kill switch (gruppo 5).

### 13.13 Operazioni esatte dei gruppi successivi (da autorizzare uno per uno)

Tutte **solo** sullo staging, nell'editor SQL (che si collega come `postgres`, membro
dell'owner del modulo), su dati che il trigger rende sintetici. Prima di ogni gruppo:
`select count(*) from participation.votes where not synthetic;` → deve dare 0.

**Gruppo 2: soglia e stati.**

2a. Portare il totale a 19, così il ventesimo arriva dalla pagina:

```sql
set role mv_participation_owner;
insert into participation.votes (poll_id, dedupe_key, choice)
select 'riaccendere-2026', decode(md5(random()::text) || md5(random()::text), 'hex'), (array['permanente','occasioni','no','indeciso'])[1 + (g % 4)]
from generate_series(1, 19 - (select count(*) from participation.votes where poll_id = 'riaccendere-2026')::int) g;
reset role;
select count(*) as votes, count(*) filter (where synthetic) as synthetic from participation.votes where poll_id = 'riaccendere-2026';
```

Atteso: `19 | 19`. Poi un voto dal pannello (io): risultati visibili, percentuali con i
resti maggiori, «20 risposte raccolte.».

2b. Sondaggio chiuso, poi riaperto:

```sql
set role mv_participation_owner; update participation.polls set closed = true where id = 'riaccendere-2026'; reset role;
```

Pagina: testo di sondaggio chiuso, form disabilitato, risultati visibili. Ripristino:

```sql
set role mv_participation_owner; update participation.polls set closed = false where id = 'riaccendere-2026'; reset role;
```

2c. Non ancora aperto, poi ripristino:

```sql
set role mv_participation_owner; update participation.polls set opens_at = now() + interval '1 day' where id = 'riaccendere-2026'; reset role;
```

```sql
set role mv_participation_owner; update participation.polls set opens_at = null where id = 'riaccendere-2026'; reset role;
```

**Gruppo 3: invio, ripetizioni e concorrenza.** Ogni prova richiede un browser **senza**
`mv_poll`: con il cookie ogni invio è un «già votato» e non scrive. Si usano quindi il
pannello (prima di votare) o finestre private appena aperte e autenticate in Access,
chiuse del tutto tra una prova e l'altra.

3a. *Risposta persa e stessa `submission` ripetuta* (dalla console di un browser senza
cookie): un `POST` con `submission` fissata, interrotto con `AbortController` subito dopo
l'invio; poi la **stessa** `submission` dieci volte in parallelo. Atteso: una sola riga;
tutte le risposte `accepted` o `duplicate` con la stessa scelta.

3b. *Doppio clic* (a mano, finestra privata): doppio clic rapido su «Esprimi la tua
opinione». Atteso: un solo voto.

3c. *Richiesta lenta e connessione interrotta* (a mano, Chrome, finestra privata):
*Network → Slow 3G*, poi *Offline* durante l'invio. Atteso: messaggio di errore
temporaneo, form intatto; tornando *Online*, lo stesso clic → un solo voto.

3d. *Dieci voti paralleli* (console, finestra privata senza cookie): dieci `POST` con
dieci `submission` diverse. Atteso: dieci righe nuove, conteggi coerenti.

3e. *Limite di scrittura* (in un minuto diverso da 3d), prima come owner:

```sql
set role mv_participation_owner; update participation.polls set max_votes_per_minute = 5 where id = 'riaccendere-2026'; reset role;
```

Poi dieci `POST` paralleli da una nuova finestra privata. Atteso: 5 `accepted` e 5
`rate_limited` («Stiamo ricevendo molte risposte. Riprova tra un minuto.»). Ripristino:

```sql
set role mv_participation_owner; update participation.polls set max_votes_per_minute = 60 where id = 'riaccendere-2026'; reset role;
```

Lo snippet per la console lo fornisco al momento, da incollare nella finestra già
autenticata. Totale del gruppo: circa 40 richieste.

**Gruppo 4: retention.**

```sql
set role mv_participation_owner;
insert into participation.votes (poll_id, dedupe_key, choice, cast_on)
select 'riaccendere-2026', decode(md5(random()::text) || md5(random()::text), 'hex'), (array['permanente','occasioni','no','indeciso'])[1 + (g % 4)], (now() at time zone 'utc')::date - 100
from generate_series(1, 25) g;
select participation.counts_of('riaccendere-2026') as before;
select participation.aggregate_expired('riaccendere-2026') as first_run;
select participation.counts_of('riaccendere-2026') as after;
select count(*) as expired_keys_left from participation.votes where poll_id = 'riaccendere-2026' and cast_on <= (now() at time zone 'utc')::date - 92;
select day, choice, synthetic, votes from participation.daily_totals where poll_id = 'riaccendere-2026' order by day, choice;
select participation.aggregate_expired('riaccendere-2026') as second_run;
reset role;
```

Atteso:
- `before` uguale ad `after`;
- `first_run`: `votes_aggregated = 25`, `results_unchanged = true`, `environment = staging`;
- `expired_keys_left = 0`;
- in `daily_totals`, 4 righe (25 voti) con `synthetic = true`;
- `second_run`: `votes_aggregated = 0`;
- la pagina mostra gli stessi risultati.

**Gruppo 5: kill switch, verifica finale, ripristino.**

1. Pagina aperta e log in tempo reale aperti; `pg_stat_activity` mostra le connessioni.
2. `scripts/remote/migrate.sh staging --disable`.
3. Dalla pagina già aperta, una nuova `GET /poll` dalla console, poi una ricarica.
   Atteso: 503, `participation_blocked` / `suspended` nei log, form non disponibile.
4. Verifica finale: `real_votes = 0`, `real_totals = 0`.
5. Ripristino del § 13.3, poi la fotografia di nuovo: `0 | 0 | 0 | 0 | 0` e il sondaggio
   come all'inizio.

## Requisiti obbligatori prima del lancio pubblico

Elenco consolidato, con la distinzione tra bloccanti e facoltativi:
[participation-prelaunch-checklist.md](participation-prelaunch-checklist.md).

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
| 10 | Collaudo completo sullo staging, desktop e telefono | **completato** il 4 dicembre (§ 13.11) |
| 11 | API: codice `poll_not_open` distinto da `poll_closed`, con il testo «Il sondaggio aprirà a breve.» nella pagina (collaudo staging, gruppo 2) | da fare |

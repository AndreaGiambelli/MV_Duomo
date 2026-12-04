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
| Migration | tutte e cinque applicate; ruoli e privilegi su schemi, tabelle e funzioni verificati |
| Marcatore | `staging`, **`operations_enabled = false`** (resta così fino ad autorizzazione esplicita) |
| `mv_participation_backend` | password dedicata impostata con `\password` |
| Hyperdrive `mv-staging-participation` | id `efc349d680624a40a7ea451c03789e20`; origine **diretta** `db.pyfjaexoqxlwbxgkomlg.supabase.co:5432`, database `postgres`, utente `mv_participation_backend`; caching off; max 5 connessioni; SSL **verify-full** con la CA `mv-supabase-staging-ca` (id `54509806-92ca-4ea6-a505-c5d80aeb2068`); nessun client certificate |
| Wrangler | login OAuth solo per caricare la CA, poi `wrangler logout`; nessun API token |
| Locale | `.remote-projects` e `.remote-certs/prod-ca-2021.crt` (Supabase Root 2021 CA, fino al 26/4/2031), entrambi ignorati da git |
| Pages | **invariato**: anteprime senza database (`MV_ENV=preview`, `hyperdrive = []`), nessun secret Participation, nessuna variabile di build |
| Produzione | invariata |

Prossimo passo: § 12 (collegamento dello staging), da approvare.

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

## 12. Collegamento dello staging a Hyperdrive (piano, da approvare)

Obiettivo: il backend Participation dell'anteprima `duomo-2026` raggiunge il database di
staging attraverso Hyperdrive, **solo** dietro Cloudflare Access, con il sondaggio
ancora spento (`operations_enabled = false`). Nulla di quanto segue è stato eseguito.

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
| un **nuovo** branch creato da `duomo-2026` dopo il collegamento, o `duomo-2026` fuso in un altro branch | lo stesso `wrangler.toml` e lo stesso codice: binding e `MV_ENV=staging` | **sì, oggi**. Va chiuso: § 12.3, punto 2 (controllo dell'host) e branch control |
| vecchi deployment di `duomo-2026` (URL con hash) | la configurazione del loro commit | con il controllo dell'host, no: solo l'alias, quindi solo l'ultimo deployment |
| `production` | nessun `wrangler.toml`; dashboard Production, nessun binding | no |

### 12.2 Variabili per ambiente

| | development (Mac) | preview (altri branch) | **staging** (`duomo-2026`) | production |
|---|---|---|---|---|
| Fonte | `wrangler.toml` (radice) + `.dev.vars` | il loro `wrangler.toml`, `[env.preview]` | `wrangler.toml` di `duomo-2026`, `[env.preview]` | dashboard Production (il branch non ha `wrangler.toml`) |
| `MV_ENV` (runtime) | `development` | `preview` | `staging` | `production` |
| `MV_FEATURES` (runtime) | `participation` (`.dev.vars`) | — | `participation` | — |
| `MV_STAGING_HOST` (runtime, proposta) | — | — | `duomo-2026.mv-duomo.pages.dev` | — |
| Hyperdrive | id segnaposto, stringhe locali | nessuno | `HYPERDRIVE_PARTICIPATION` = `efc349d680624a40a7ea451c03789e20` | nessuno |
| `PARTICIPATION_PEPPER` (secret) | `.dev.vars`, generato in locale | il secret Preview arriva anche qui, inutilizzato | secret Preview | — |
| `PARTICIPATION_POLL_ID` | predefinito | — | predefinito (`riaccendere-2026`) | — |
| `PARTICIPATION_BOT_CHECK` | `dev` o `off` | — | `off` (`dev` rifiutato fuori da development; Turnstile è un requisito pre-lancio) | — |
| `MV_POLL_MODE` (build) | `live` con `npm run poll:dev` | — | **assente nella fase 1**; `live` solo nella fase 2, su autorizzazione | rifiutato da `build.py` |
| `nodejs_compat` | `wrangler.toml` | il loro `wrangler.toml` | `wrangler.toml` (ereditato) | requisito pre-lancio n. 8 |

### 12.3 Modifiche al repository proposte (commit A, locale, da approvare)

1. **`wrangler.toml`**, solo la sezione Preview (verificata con Wrangler 3.114.17 e
   4.170.0: Preview ha il solo `HYPERDRIVE_PARTICIPATION`, Production nessun binding;
   gli avvisi sui binding di sviluppo mancanti negli ambienti sono quelli voluti):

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

   L'id di Hyperdrive non è una credenziale: senza l'account Cloudflare non serve a
   nulla. `[env.production]` resta com'è.
2. **Controllo dell'host per lo staging** (codice, `backend/shared/config.js` e
   middleware): con `MV_ENV=staging` la configurazione è valida solo se la richiesta
   arriva a `MV_STAGING_HOST`; altrimenti `staging_host_mismatch`, tutto spento, nessuna
   connessione al database. Effetti:
   - un branch nuovo che eredita il `wrangler.toml` ha un altro alias e viene rifiutato;
   - i vecchi deployment di `duomo-2026` (solo URL con hash) non raggiungono più il
     database: solo l'ultimo deployment lo fa, quindi un rollback con un nuovo push
     scollega automaticamente quelli precedenti;
   - senza `MV_STAGING_HOST`, lo staging resta spento (`staging_host_missing`).
3. **Log dei problemi di configurazione** (solo codici, mai valori): oggi una
   configurazione non valida risponde `disabled` senza dire perché. Serve per leggere il
   test di connettività, in particolare la forma dell'host del binding remoto
   (`<32 hex>.hyperdrive.local`, verificata solo in locale: se differisse il codice
   rifiuterebbe il binding con `participation_binding_not_hyperdrive`).
4. Test: unitari per il controllo dell'host e per il log; aggiornamento dei test che
   oggi richiedono `hyperdrive = []` in Preview (struttura e Wrangler locale) perché
   verifichino invece: un solo binding, quello di Participation, con l'id di staging,
   `MV_ENV=staging`, nessun binding in Production.

Nessuna modifica grafica o funzionale al frontend: nella fase 1 la pagina resta `auto`
(sondaggio non attivo online).

### 12.4 `PARTICIPATION_PEPPER` senza esporlo

Il valore non passa mai da chat, repository, log, cronologia o argomenti di processo.
Per lo staging non va conservato: perderlo azzera solo la deduplicazione dei voti
sintetici. Deve essere **diverso** da quello futuro di produzione. Va impostato **prima**
del deployment che lo usa.

Opzione consigliata, senza appunti: il valore va da `openssl` a Wrangler in una pipe,
mai visualizzato (login OAuth temporaneo, come per la CA):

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

Alternativa dalla dashboard (*Settings → Variables and Secrets → Preview → Add*, tipo
**Secret**, nome `PARTICIPATION_PEPPER`): il valore passa dagli appunti, che vanno
svuotati subito (e attenzione ai gestori di cronologia degli appunti):

```bash
openssl rand -hex 32 | tr -d '
' | pbcopy
```

```bash
pbcopy < /dev/null
```

Verifica: in dashboard compare solo il nome, come secret cifrato. Il backend controlla
la forma (64–128 esadecimali) e, se manca o è errato, risponde `disabled` con il codice
`pepper_missing` o `pepper_invalid` nei log.

### 12.5 Operazioni manuali nella dashboard Cloudflare

1. **Branch control** (*Settings → Builds → Branch control*), **prima** del push:
   - Production branch: `production`, invariato;
   - Preview: **Custom branches**, Include `duomo-2026`. Aggiungere `lab-facciata` (ed
     eventualmente `fix/svg-rendering-compatibility`, già fuso in `duomo-2026`) solo se
     se ne vogliono ancora le anteprime: sono sicure per le barriere del § 12.1. Tutto il
     resto non viene costruito.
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
   Real-time logs*) deve comparire `participation_blocked` con codice **`suspended`**:
   è la prova dell'intera catena (Worker → Hyperdrive → TLS verify-full → Supabase →
   ruolo → funzione → marcatore `staging` riconosciuto). Altri esiti:
   - `upstream_unavailable` (503) e `database_unreachable` nei log: connessione fallita
     (TLS, password, rete);
   - `participation_blocked` con `environment_mismatch`: il database non dichiara
     `staging`;
   - un codice di configurazione (punto 3 del § 12.3): il binding o le variabili non
     sono come previsto.
5. Stesso percorso sull'URL con hash → 503 `disabled`, codice `staging_host_mismatch`,
   nessuna connessione.
6. Editor SQL dello staging: la query TLS del § 6 mostra le connessioni di
   `mv_participation_backend` con `ssl = true`; `select count(*) from
   participation.votes;` e `select count(*) from participation.vote_rate;` danno 0.
7. Dashboard Hyperdrive: le query compaiono nelle metriche.

### 12.7 Sequenza completa

| Fase | Passo | Chi | Autorizzazione |
|---|---|---|---|
| 0 | Revisione di questo piano | tu | ora |
| 1 | Commit A in locale (§ 12.3), test locali | io | richiesta |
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

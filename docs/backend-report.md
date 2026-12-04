# Backend — report

## Collaudo di Participation in staging completato (4 dicembre 2026)

I 5 gruppi di collaudo sono superati. Lo staging è tornato allo stato iniziale, con
l'interruttore spento.

**Due difetti trovati e corretti:**
- identità del login dietro Hyperdrive (migration 6);
- limite di scrittura non atomico (migration 7).

**Documenti:**
- [participation-staging-report.md](participation-staging-report.md): report conclusivo,
  anomalie, questioni aperte;
- [participation-prelaunch-checklist.md](participation-prelaunch-checklist.md): requisiti
  bloccanti e facoltativi, piano della prossima fase;
- [backend-lessons.md](backend-lessons.md): lezioni e checklist per Contributions e
  Research Analytics.

Aggiornati anche `backend-architecture.md`, `backend-manual-operations.md` e i README
dei moduli futuri.

## Gruppo 4 (retention) completato nello staging (4 dicembre 2026)

**Aggregazione di 50 voti scaduti:**
- conteggi invariati;
- nessuna chiave individuale scaduta rimasta;
- 4 aggregati, tutti sintetici;
- seconda esecuzione senza effetti.

**Pagina:** 98 risposte, percentuali 31 / 27 / 22 / 20. È il primo caso reale con
resti, ed è corretto.

**Gruppo 5** (kill switch, verifica finale, ripristino): preparato nella
[guida § 13.14](backend-staging-guide.md), non eseguito.

## Limite di scrittura non atomico: trovato nello staging, corretto in locale (4 dicembre 2026)

**Collaudo, gruppo 3:**
- test 1–6 superati: doppio clic, rete lenta e assente, risposta persa con la stessa
  `submission`, deduplicazione tramite cookie, 10 voti paralleli (+10), 10 copie dello
  stesso invio (+1);
- 5 connessioni TLS 1.3.

**Test 7:** con il limite a 5 ne sono passati 7 (`vote_rate 13:39=7`). Il controllo era in
tre passi non atomici.

**Correzione:** migration 7 `20261204180000_participation_rate_atomic.sql`. Il posto nel
minuto si prende con un solo upsert condizionato; senza posto, il voto viene cancellato
nella stessa transazione.

**Test nuovi:** C1–C3, concorrenti. C1 fallisce con la funzione precedente e passa con la
nuova.

**Stato:** migration 7 applicata allo staging. Retest con limite 5: 5 accettate, 5 rifiutate (429, `Retry-After: 60`); limite ripristinato a 60. Gruppo 3 completato. Commit non pushati.

## Fase 2: primo voto remoto riuscito (4 dicembre 2026)

- **Deployment** `396e8415` (`7dfcda2`): `MV_POLL_MODE` arriva al build da
  `wrangler.toml`, la pagina è live. Access protegge pagina, asset e API su entrambi gli
  URL.
- **Primo voto** (dall'utente):
  - `operations_enabled = true`;
  - voto inviato e confermato, riconosciuto alla ricarica, percentuali nascoste sotto
    soglia;
  - `votes = 1`, `synthetic = 1`, `real = 0`;
  - due connessioni `mv_participation_backend` (`mv-participation`) in TLSv1.3.
- **Gruppo 1:**
  - browser senza voto: `voted: false`, nessun cookie leggibile, storage vuoti, nessun
    service worker, nessuna richiesta di terze parti;
  - **da segnalare all'audit privacy:** intestazioni `NEL` / `Report-To` aggiunte da
    Cloudflare;
  - restano le verifiche manuali: cookie `HttpOnly` in Chrome, Safari su iPhone.
- **Prossimi gruppi:** operazioni esatte in
  [guida § 13.13](backend-staging-guide.md), non eseguite.

## Commit C: pagina live solo per lo staging (4 dicembre 2026)

Commit locale, non pushato. Nessun deployment, `--enable`, voto o scrittura remota.

- **Configurazione:** `MV_POLL_MODE = "live"` in `[env.preview.vars]`, l'unica
  occorrenza nel file.
- **Build:** su Pages `build.py` accetta `live` solo da `duomo-2026`. Production,
  `lab-facciata`, `master` e i branch derivati falliscono il build.
- **Host Hyperdrive:** controllo invariato sul suffisso `*.hyperdrive.local`.
- **Incertezza:** non è documentato che Pages passi al build le variabili di
  `wrangler.toml`. La prova è la riga `poll: live (real API)` nel log; se manca, la
  pagina resta spenta. Il fallback in dashboard è documentato e non applicato
  ([guida § 13.2](backend-staging-guide.md)).
- **Piano della fase 2 esteso** (guida § 13.3–13.10):
  - fotografia iniziale e ripristino esatto, solo su dati sintetici;
  - cookie e storage;
  - doppio clic, richieste lente, interruzioni e risposta persa;
  - Safari/iPhone;
  - retention completa;
  - kill switch a pagina aperta;
  - `pg_stat_activity` / `pg_stat_ssl`;
  - concorrenza moderata dietro Access.

## Fase 1 superata: lo staging risponde attraverso Hyperdrive (4 dicembre 2026)

Commit B `ee33459` pubblicato (deployment `409d9ea7`) dopo la migration 6 sullo staging.

**Alias** (requestId `8e227e7b-…`, 29 ms): `binding_shape` → `participation_blocked` /
`suspended` → 503. È la prova dell'intera catena: Worker, Hyperdrive, TLS verify-full,
login `mv_participation_backend` accettato dal database, marcatore `staging`
riconosciuto, interruttore spento.

**URL con hash:** `config_invalid` / `staging_host_mismatch`, nessuna connessione.

**Forma del binding remoto:** utente **opaco** (del proxy), host
`<32 hex>.hyperdrive.local`.

**Nessun effetto collaterale:** nessuna scrittura, nessun voto, `operations_enabled =
false`. Production, master e `lab-facciata` invariati.

**Fase 2:** il piano è in [backend-staging-guide.md § 13](backend-staging-guide.md),
non eseguito.

## Commit B: l'identità del login la verifica PostgreSQL (4 dicembre 2026)

Il primo test di connettività remoto (`bf96061`, deployment `707ae1f1`) si è fermato prima
del database con `participation_binding_wrong_role`: dietro Hyperdrive l'utente del
binding è quello del proxy, non il ruolo di origine. Nessuna scrittura, interruttore
spento. Correzione **locale, non pushata**, migration **non applicata** allo staging:

- migration 6 `20261204150000_participation_identity.sql`: `session_user =
  mv_participation_backend` controllato per primo in `poll_state`, `cast_vote` e `ping`,
  prima di marcatore e interruttore; retention invariata; owner, privilegi e
  `search_path` identici;
- Worker: binding stretto solo in development; in staging e production utente opaco
  accettato, ruoli riconoscibili rifiutati, host Hyperdrive obbligatorio; diagnostica
  `binding_shape` a categorie chiuse; `wrong_identity` → 503;
- test: I1–I7 sul database reale (backend, `postgres`, `SET ROLE`, altri ruoli,
  interruttore spento, credenziali proxy opache, catalogo), unitari, transizione vecchio
  e nuovo nei due sensi.

Dettagli, limiti e sequenza in [backend-staging-guide.md § 12.10](backend-staging-guide.md).

## Commit A: staging collegato in configurazione, sondaggio spento (4 dicembre 2026)

Locale, **non pushato**. Nessun deployment, login, secret o modifica alla dashboard.
Dettagli in [backend-staging-guide.md § 12.3 e § 12.9](backend-staging-guide.md).

- `wrangler.toml`, sezione Preview: `HYPERDRIVE_PARTICIPATION` verso
  `mv-staging-participation`, `MV_ENV=staging`, `MV_FEATURES=participation`,
  `MV_STAGING_HOST=duomo-2026.mv-duomo.pages.dev`. Production invariata.
- **Controllo dell'host** nella configurazione condivisa, quindi per tutti i moduli. Lo
  staging funziona solo se l'host dell'URL della richiesta è esattamente l'alias; gli
  header non contano. In tutti gli altri casi la configurazione è fail-closed.
- **Controllo nel build:** su Pages la configurazione di staging si costruisce solo da
  `duomo-2026`. Il rifiuto avviene prima di qualunque file, quindi non esiste nessun
  deployment, né di configurazione né di Functions.
- **Diagnostica** `config_invalid`, con soli codici di un elenco chiuso. `suspended` può
  venire solo da una risposta effettiva del database.
- **Accettazione:** frontend invariato (pagina `auto`), `operations_enabled` invariato
  (`false` sullo staging), nessuna scrittura remota, nessun binding o secret in
  Production.
- **Pepper:** la CLI locale accetta `--env preview` (o `production`, che è il valore
  predefinito). Va sempre indicato esplicitamente.

## Staging remoto creato; piano di collegamento (4 dicembre 2026)

L'utente ha creato e configurato a mano Supabase `mv-duomo-staging` e Hyperdrive
`mv-staging-participation` (verify-full, caching off, 5 connessioni). Lo stato effettivo è
in [backend-staging-guide.md § 0](backend-staging-guide.md). Pages e produzione sono
invariati, e `operations_enabled = false`.

Il piano per collegare l'anteprima `duomo-2026` è al § 12 della guida, non ancora
eseguito. Si fa in due fasi: prima la connettività con il sondaggio spento, poi
l'attivazione su autorizzazione. Prevede tre modifiche al codice, ancora da approvare:
binding in `[env.preview]` (configurazione verificata con Wrangler 3 e 4), controllo
dell'host per lo staging, log dei codici di configurazione.

**Branch.** `lab-facciata` e `fix/svg-rendering-compatibility` non possono raggiungere
lo staging, per tre barriere indipendenti. Un branch **nuovo** derivato da `duomo-2026`
invece potrebbe: lo chiudono il controllo dell'host e il branch control.

## Correzioni a `migrate.sh` prima della prima esecuzione remota

Revisione dell'utente dopo la creazione di `mv-duomo-staging`. Commit **locale**, non
pushato; nessuna connessione remota.

| # | Problema | Correzione | Verifica |
|---|---|---|---|
| 1 | `--check` creava schema e tabella delle migration prima della conferma, con `\|\| true` | `--check` rigorosamente in sola lettura (ogni sessione prima della conferma è `transaction read only`); tabella assente gestita senza crearla; ogni DDL dopo la conferma; errori non più ignorati | R1 (database vuoto, nessun DDL), R5 (ref sbagliato: nessun DDL); prova reale: `create table` rifiutato dalla sessione read-only |
| 2 | In `run_psql()` le opzioni di `psql` (`-q`, `-At`, `-v`, `-c`) finivano a `docker run` prima dell'immagine (`-v` sarebbe diventato un volume) | opzioni Docker e opzioni `psql` separate (`DOCKER_OPTS` prima dell'immagine, `PSQL_BATCH` dopo); `\password` in un `psql` interattivo con `-it` | R2, R7, con un Docker simulato (`MV_DOCKER`) |
| 3 | TLS solo `require` | `PGSSLMODE=verify-full` con il certificato CA del progetto (`staging_ca_cert`, montato in sola lettura) | R4, M6 |
| 4 | Host `aws-0-<regione>` composto | `staging_pooler_host` copiato dalla dashboard e validato (`<provider>-<indice>-<regione>.pooler.supabase.com`) | R4 (aws-0, aws-1, gcp accettati; porta, altri domini, host diretto rifiutati) |
| 5 | `PGPASSWORD` nell'ambiente del container (visibile con `docker inspect`) | password in una variabile non esportata, consegnata come prima riga di stdin; fuori da argomenti, ambiente del client Docker e configurazione del container. Rischio residuo documentato: l'ambiente di `psql` nel container durante l'esecuzione | R3, M7; prova reale con l'immagine Supabase |
| 6 | `--enable`/`--disable` dichiaravano successo con zero righe | rifiuto se il marcatore manca; errore se l'aggiornamento non tocca esattamente una riga | M8 (locale), R6 |
| 7 | Testo sotto soglia | solo «I risultati saranno visibili dopo aver raccolto almeno 20 risposte.» | B1 |

Il primo `--check` remoto resta la prova che il certificato CA scaricato verifica anche
l'host del pooler (la documentazione Supabase lo mostra negli esempi, senza affermarlo).

## Staging Isolation & Readiness (4 dicembre 2026)

Commit **locali** su `duomo-2026`, **non pushati**. Nessuna operazione remota, nessuna
dashboard toccata, `production` e `master` invariati.

### Fatto

| # | Richiesta | Implementazione | Verifica |
|---|---|---|---|
| 1 | Marcatore d'ambiente protetto | migration `20261204090000_participation_environment.sql`: tabella `participation.settings` (una riga, nessun default, tre valori, solo l'owner scrive); `poll_state`/`cast_vote` ricevono l'ambiente atteso e lo controllano **per primo**; vecchie funzioni eliminate; una query per richiesta | E1–E3, E6 (database), W10 (HTTP, nei due sensi), unitari |
| 2 | Dati sintetici | trigger su `votes` e `daily_totals`: sintetici forzati in development/staging, rifiutati in production; aggregati con il flag | E5, R4 |
| 3 | Interruttore amministrativo | `operations_enabled` nel database, controllato a ogni query (anche connessioni già aperte); il backend non può riattivarlo; distinto da `polls.closed`; `migrate.sh --enable/--disable` | E4, W11, M5 |
| 4 | Credenziali | `scripts/remote/migrate.sh`: prompt nascosto, password come prima riga di stdin (non esportata), TLS `verify-full`, host del pooler dalla dashboard, nessuna stringa di connessione, nessun `supabase link`, controllo dell'identità (ref, ambiente dichiarato, conferma), una transazione per migration, marcatore dichiarato con interruttore spento, `\password` per il solo ruolo Participation; produzione rifiutata | M1–M8 in locale, R1–R7 con Docker simulato |
| 5 | Hyperdrive | documentati il limite soft (5) e quello duro (6 nel ruolo), la verifica TLS (`pg_stat_ssl`), il test remoto moderato | — (remoto) |
| 6 | Pages | anteprime senza database per default; staging solo con un commit e impostazioni esplicite; modalità live **solo dal build** (`MV_POLL_MODE=live`, rifiutata su `production`), `?poll=live` eliminato; branch control; Access su entrambi gli URL; fail closed per l'API | build-mode (4 test), B4 |
| 7 | Wrangler 3.114.17 | installato in `.tools/wrangler3` (ignorato da git); build con entrambe le versioni; **il bundle di Wrangler 3 eseguito in workerd** contro il database locale | guida staging § 8 |
| 8 | Testi | modificati sotto soglia, saturazione e verifica fallita; il form resta intatto e il nuovo tentativo chiede un token nuovo (compatibile con Turnstile) | B5 (`?bot=flaky`), B7 |

**Confermato:** «Risultati sotto soglia» è la sola frase «I risultati saranno visibili
dopo aver raccolto almeno 20 risposte.» (la frase iniziale è stata tolta).

### Wrangler 3 contro 4 (sintesi)

Wrangler 3.114.17 **senza** `nodejs_compat` fallisce esattamente come il deployment
`6b9d75e`; con il flag produce 328 KB e lascia al runtime più moduli Node nativi
(`crypto`, `net`, `util`) rispetto ai 304 KB del 4. Il bundle di Wrangler 3 in workerd
locale: stato, voto, cookie, retry idempotente, «already_voted», risultati, sintetici,
nessun errore. Resta da vedere solo il runtime remoto.

### Test

| Suite | Esito |
|---|---|
| `npm test` | **69/69** (marcatore e staging lato API, build-mode) |
| `npm run test:local` | **63/63** (E1–E6, W10–W11, M1–M7 nuovi) |
| `npm run test:browser` | **7/7** |
| `render/check-modes.mjs` | ok, 20 combinazioni pubbliche |

### Rischi residui

1. **Runtime remoto non ancora provato:** il bundle di Wrangler 3 è verificato in workerd
   locale, non sul runtime di Cloudflare con Hyperdrive vero (TLS, pool, IPv6).
2. **Il marcatore non sostituisce le credenziali:** chi avesse le credenziali di un ruolo
   di produzione e un Worker configurato `production` raggiungerebbe la produzione. La
   separazione vera resta nei progetti, nelle password e nei binding separati.
3. **Un solo ambiente Preview:** i binding di staging, una volta attivati, valgono per ogni
   anteprima; mitigato dal branch control (solo `duomo-2026`) e da Access.
4. **Vecchie anteprime:** restano raggiungibili con la loro configurazione; l'interruttore
   nel database le blocca, ma vanno eliminate quando non servono.
5. **Connessioni già aperte:** `NOLOGIN` e cambio password non le chiudono; servono
   l'interruttore, la revoca dei privilegi o `pg_terminate_backend` (guida § 10).
6. **Il limite di Hyperdrive è soft:** il limite duro è nel ruolo PostgreSQL (6): oltre,
   503 puliti, senza scritture parziali.
7. **Quote condivise** tra staging e produzione; fail closed per l'API.
8. **`.remote-projects`** deve restare fuori da git (verificato: ignorato).
9. I file `render/.tmp-*.mjs` non tracciati, di provenienza incerta, sono lasciati dove
   sono, come richiesto.

---

## Deployment checkpoint (3 dicembre 2026)

**Fase A.** Revisione dei 6 commit non pubblicati superata: nessuna credenziale nella
storia (le password locali e il pepper non compaiono in nessun commit), `dist/` con 111
file pubblici e nessun dato sintetico o personale, nessun binding remoto, `MV_FEATURES`
assente, Turnstile spento, 20 combinazioni pubbliche senza modalità attivabili, test
62 + 48 + 7 superati. Push di `duomo-2026` (`c9a0634..6b9d75e`).

**Il deployment di `6b9d75e` è fallito al build** (il log è visibile solo nella
dashboard). Causa riprodotta in locale: il bundle ora contiene `pg`, che senza il flag
`nodejs_compat` passato al build non si compila («Could not resolve "events"»); la
documentazione di Pages lo richiede per Hyperdrive. Correzione: `compatibility_flags =
["nodejs_compat"]` in `wrangler.toml` (commit `82614a8`), test aggiornati e ripetuti,
secondo push (`6b9d75e..82614a8`): **deployment riuscito**.

- Anteprima: https://b6d20cbe.mv-duomo.pages.dev (alias di branch:
  https://duomo-2026.mv-duomo.pages.dev)
- Verificato da fuori: pagine e API rispondono `302` verso il login di Cloudflare Access.
- `production` (`aed2dd5`) e `master` (`65ffd63`) invariati.
- Il branch `production` non ha `wrangler.toml`: quando riceverà le Functions con `pg`, il
  flag andrà aggiunto anche in dashboard (Production).

**Fase B.** Guida allo staging: [backend-staging-guide.md](backend-staging-guide.md), con
le quote verificate sulle pagine ufficiali e i requisiti obbligatori pre-lancio. Nessuna
operazione remota eseguita.

---

## Participation: Final Review (3 dicembre 2026)

Commit **locali** su `duomo-2026`, **non pushati**. Nessuna operazione remota. Contributions
non iniziato.

### Modifiche

1. **Testi:** «Hai già espresso la tua opinione.» (era «Hai già risposto a questo
   sondaggio.»); «N risposte raccolte.» / «1 risposta raccolta.» (era «Hanno risposto N
   persone.»); sotto soglia riformulato senza «persone»; nuovo messaggio di saturazione.
   Elenco completo da approvare: [backend-poll-testing.md](backend-poll-testing.md).
2. **Percentuali:** metodo dei maggiori resti (`Participation.percentages` in
   `js/participation-service.js`), somma sempre 100; parità: prima più voti, poi l'ordine
   delle risposte; nessun voto: tutte 0. Solo presentazione. Il caso del collaudo (101%)
   corrisponde a 10/11/10/8 su 39: ora 26/28/26/20. 6 test, tra cui 5.000 distribuzioni
   casuali.
3. **Sondaggio permanente:** nessuna data di chiusura obbligatoria (già così); chiusura
   amministrativa possibile. Documentato che si contano risposte, non persone.
4. **Conservazione:** migration `20261203090000_participation_retention.sql`:
   `daily_totals` (risposta per giorno) e `aggregate_expired(poll, keep_days = 92)`,
   atomica, idempotente, verificabile, eseguibile solo dall'owner, mai sui voti sintetici;
   i risultati sommano voti recenti e aggregati. `npm run poll:aggregate` in locale.
   Nessuna procedura automatica.
5. **Privacy:** scheda aggiornata (sondaggio permanente, conservazione). Nessun nuovo
   cookie, identificativo o servizio esterno.
6. **Antiabuso:** tetto di 60 voti al minuto invariato e configurabile; in saturazione la
   pagina mostra un messaggio dedicato, lascia selezionata la risposta e riprova con la
   stessa `submission` (test B7). Corretta l'affermazione secondo cui il tetto
   garantirebbe la quota Hyperdrive: letture, richieste respinte, ritentativi e altri
   moduli consumano anch'essi. Rate limiting al bordo indicato come necessario prima del
   lancio. Turnstile predisposto e spento.

### Il test browser instabile: causa

Fallimento riprodotto (2 esecuzioni su 4 con la CPU satura), sempre dopo il
**ricaricamento** della pagina in B1. Al reload il browser ripristina la posizione di
scorrimento (sul sondaggio, ~30.000 px): la pagina chiede subito lo stato, una volta sola,
come previsto. Con la CPU carica la risposta arrivava **prima** che `page.reload()`
restituisse il controllo; il test si metteva in ascolto dopo e aspettava 30 s un evento già
passato (misurato: risposta prima di `load` in 3 casi su 5 con CPU rallentata 6×, mai
senza rallentamento). Esclusa anche l'ipotesi di una richiesta anticipata all'apertura
dell'articolo (0 casi su 32, CPU rallentata fino a 12×, desktop e telefono).

Correzione: il test si mette in ascolto prima del reload, non scorre di nuovo e verifica
che la richiesta al ritorno sia una sola. Nessun timeout aumentato. Dopo la correzione: 5
esecuzioni su 5 superate con la CPU satura.

### Test

| Suite | Esito |
|---|---|
| `npm test` (unitari e frontend) | **62/62** |
| `npm run test:local` (database reale e Wrangler) | **48/48** (7 nuovi per la conservazione) |
| `npm run test:browser` (Chrome, desktop e telefono) | **7/7**; 5/5 anche con la CPU satura |
| `render/check-modes.mjs` | ok, 20 combinazioni pubbliche; badge «Prototipo» nascosti online (verificato anche lo stile calcolato) |

Conservazione (R1–R7): soglia dei giorni (91 resta, 92 va; sotto 91 rifiutato); risultati
identici prima e dopo, con voti recenti e aggregati insieme; ripetizione senza effetti;
voti sintetici esclusi; cinque esecuzioni simultanee con 100 voti in arrivo (uno sposta
tutto, nessun voto perso o doppio); guasto simulato a metà (nulla cambia, la volta dopo
completa); solo l'owner può eseguirla.

### Rischi e compromessi aggiornati

1. Si contano **risposte**, non persone: dopo 90 giorni, con cookie cancellati o
   falsificati, in navigazione privata o da un altro dispositivo si può rispondere di nuovo.
2. La quota gratuita è condivisa: il tetto di scritture non la protegge; serve il rate
   limiting al bordo prima del lancio pubblico.
3. Il tetto globale può essere saturato da un attacco: i visitatori legittimi vedono il
   messaggio di saturazione finché dura.
4. L'aggregazione blocca le scritture per la sua durata (millisecondi; misurato con un lock
   tenuto 1,5 s: i voti hanno atteso e sono passati). Non va eseguita dentro transazioni
   lunghe.
5. Fra due aggregazioni le righe individuali restano oltre il 92° giorno fino alla
   successiva esecuzione manuale (al più un mese con cadenza mensile).
6. Testi, classificazione del cookie e informativa: da approvare / all'audit.

---

## Module 01: Participation / Poll (2 dicembre 2026)

Commit **locali** su `duomo-2026`, **non pushati**. Nessuna operazione remota: niente
Supabase remoto, migration remote, Hyperdrive remoto, Turnstile, DNS, piani a pagamento,
cookie banner. Contributions e Research Analytics non toccati e spenti.

### Consegnato

| # | Deliverable | Dove |
|---|---|---|
| 1 | Sondaggio funzionante in locale, end-to-end | `npm run poll:dev` → http://127.0.0.1:8788/le-luci-in-duomo/?poll=live |
| 2 | Migration | `supabase/migrations/20261202160000_participation_poll.sql` |
| 3 | API e integrazione | `backend/modules/participation/`, `functions/api/participation/[[path]].js`, `js/participation-service.js` (adapter reale), `js/participation.js` (stati nuovi, caricamento differito) |
| 4 | Test | `tests/backend/participation.test.js`, `tests/local/participation-db.test.js`, `tests/local/participation-wrangler.test.js`, `tests/browser/poll.browser.test.mjs` |
| 5 | Scheda privacy | [backend-privacy-by-design.md](backend-privacy-by-design.md) |
| 6 | Contratto API | [backend-poll-api.md](backend-poll-api.md) |
| 7 | Consumi Functions e Hyperdrive | [backend-poll-proposal.md](backend-poll-proposal.md), «Prestazioni e consumi» |
| 8 | Proposta di conservazione | [backend-poll-proposal.md](backend-poll-proposal.md), «Conservazione» |
| 9 | Guida al collaudo | [backend-poll-testing.md](backend-poll-testing.md) |
| 10 | Rischi e compromessi | qui sotto |

### Interventi sul frontend (minimi)

- `js/participation-service.js`: `createRemoteAdapter()`; `?poll=live` solo in locale.
- `js/participation.js`: caricamento dello stato quando la sezione si avvicina (solo
  live); stati «chiuso», «non ancora aperto», «sotto soglia», «già votato» dal server,
  «errore temporaneo», «verifica fallita»; successo mostrato solo dopo la risposta del
  server. Cinque testi nuovi, da approvare (elenco nella guida al collaudo).
- `js/participation-config.js`: solo commenti.
- **Difetto preesistente corretto** in `css/participation.css`: i badge «Prototipo · dati
  dimostrativi, nessuna risposta viene registrata» (e quello dei contributi) avevano
  `hidden`, ma `display: inline-block`/`table` li mostrava comunque, **anche
  sull'anteprima pubblicata**. Ora `[data-demo-only][hidden] { display: none !important }`.
  `render/check-modes.mjs` controllava l'attributo e non la visibilità reale: ora controlla
  la visibilità ed è stato esteso a `?poll=live` e `?bot` (20 combinazioni pubbliche, ok).
- HTML e resto del CSS invariati: design, testi approvati, opzioni, posizione.

### Interventi sulle fondamenta (solo dove serviva)

- `backend/shared/http.js`: due codici d'errore (`poll_closed`, `verification_failed`).
- Test strutturali: import interni al modulo ammessi; manifest del sondaggio; nelle
  migration ammesso solo l'inserimento della definizione del sondaggio (non dati
  personali), corpi delle funzioni esclusi dal controllo.
- Test locale 2d: SECURITY DEFINER ammesse solo per `poll_state` e `cast_vote`.

### Test

| Suite | Esito |
|---|---|
| `npm test` (unitari) | **56/56** (17 nuovi per il sondaggio) |
| `npm run test:local` (database reale e Wrangler) | **41/41** (20 nuovi) |
| `npm run test:browser` (Chrome, desktop e telefono) | **6/6**; 1 fallimento intermittente su 6 esecuzioni, sotto forte carico della CPU, non riprodotto in 5 esecuzioni successive |
| `render/check-modes.mjs` | ok, 20 combinazioni pubbliche |

Coperti: migration da database pulito; voto per ogni opzione; opzione non valida;
sondaggio inesistente, chiuso, non ancora aperto, scaduto; payload malformati, campi in
più, oltre 4 KB, tipo sbagliato, metodo sbagliato, origine estranea; SQL injection (API e
database); richieste simultanee con la stessa chiave (6 via HTTP, 40 sul database); primo
voto senza cookie; risposta persa e retry; cookie malformati, falsificati, assenti;
scadenza calcolata; voto già registrato; soglia a 19 e 20; coerenza conteggi = righe (401
voti con 40 retry; 50 visitatori via HTTP); nessun record individuale nelle risposte; Data
API e GraphQL con quattro chiavi; privilegi e tentativi di escalation; nessun accesso a o
da Contributions e Research Analytics; database irraggiungibile; configurazioni incoerenti
(11 casi); funzionalità spenta; nessun segreto in log, output di Wrangler e risposte;
nessun cookie prima del voto; tutte le richieste della pagina su 127.0.0.1.

Non coperti da test automatici: scadenza reale del cookie nel browser (calcolo testato,
attesa di 90 giorni no); Turnstile reale (solo simulato); comportamento con il pool di
Hyperdrive remoto.

**Accessi di rete durante i test:** nessuno dai processi del progetto (node, workerd,
Supabase CLI, docker) con il campionamento `lsof`. Il binario di Chrome usato da
Playwright è lo stesso del Chrome personale aperto sul Mac: le sue connessioni ai servizi
Google non sono separabili per nome e non sono state attribuite; le richieste della
**pagina** sono tutte locali (test B6).

### Rischi residui e compromessi

1. **Un voto per browser, non per persona:** cookie cancellati, navigazione privata,
   altri dispositivi o cookie falsificati permettono voti multipli. Dichiarato.
2. **Tetto globale di scritture sfruttabile:** un attacco può far attendere i visitatori
   legittimi (429 «riprova tra qualche istante»). Scelto per proteggere quota e database;
   rimedio: Turnstile o regola al bordo.
3. **Letture senza limite globale:** ogni `GET` costa una richiesta e una query; serve una
   regola al bordo con una zona Cloudflare sul dominio.
4. **Burst di connessioni:** oltre 6 connessioni simultanee il ruolo rifiuta (503 pulito).
   In produzione il pool di Hyperdrive va limitato a 5; da verificare con l'Hyperdrive
   remoto.
5. **Ricaricamento dopo una risposta persa:** nuova submission, possibile doppio voto
   (raro).
6. **Rotazione del pepper a sondaggio aperto:** consente il revoto a chi ha già votato.
7. **Risultati aggregati pubblici:** `/results` risponde a chiunque; mostrarli dopo il
   voto è solo una scelta dell'interfaccia.
8. **Testi nuovi** non ancora approvati; informativa privacy in bozza; valutazione
   giuridica del cookie (durata compresa) rimandata all'audit.
9. **Test nel browser intermittente** sotto carico (1 su 6): da tenere d'occhio.

### Decisioni da prendere

1. Approvare i cinque testi nuovi.
2. Conservazione di chiavi e voti individuali (proposta pronta).
3. Data di chiusura del sondaggio (determina la durata del cookie).
4. Turnstile sì o no prima del lancio.
5. Tetto di voti al minuto (oggi 60).

---

## Hyperdrive Integration & Backend Security (2 dicembre 2026)

Commit **locali** su `duomo-2026`, **non pushati**. Nessuna connessione a Supabase remoto,
nessuna configurazione Hyperdrive remota, nessuna migration remota, nessuna credenziale di
produzione, nessuna modifica a `production`, `master` o DNS, nessuna funzionalità pubblica
attivata. Sondaggio non implementato (solo documentato).

Le fasi precedenti (fondamenta, security review) sono nella storia git di questo file.

## 1. Cosa è cambiato

| Area | Prima | Ora |
|---|---|---|
| Adapter | `backend/shared/supabase.js`: Data API con chiave publishable, funzioni in `api` concesse ad `anon` (aggirabile) | `backend/shared/postgres.js`: `pg` 8.23.1 via binding Hyperdrive, un ruolo per modulo, solo funzioni dichiarate, solo parametri. Vecchio adapter rimosso con `git rm` (storia in `3e2244a`, `7023bb3`) |
| Migration | schema `api`, `api.ping()` ad `anon` | `foundations`: solo privilegi predefiniti chiusi. Nuova `module_roles`: 3 schemi privati, 3 owner `NOLOGIN`, 3 backend `LOGIN` minimi, `ping()` per modulo, nessuna password |
| Data API | esponeva `api` | nessuno schema applicativo (`config.jsonc`) |
| Configurazione | `SUPABASE_URL`/`KEY`, elenchi di project ref | binding `HYPERDRIVE_*` per modulo; vecchie variabili rifiutate; fail-closed |
| `wrangler.toml` | data 2026-11-27 | 2026-12-01, nessun flag, 3 binding locali, `hyperdrive = []` in preview e production |
| Dipendenze | radice senza dipendenze | `pg` 8.23.1 (14 pacchetti, 0 vulnerabilità), lockfile |
| Tooling locale | Wrangler 4.169.1 | 4.170.0 (workerd 1.20261129.1); `provision-local-roles.sh` |
| Documenti | — | nuovi: [backend-hyperdrive-setup.md](backend-hyperdrive-setup.md), [backend-privacy-by-design.md](backend-privacy-by-design.md); aggiornati tutti gli altri |

## 2. Test eseguiti

**`npm test` (unitari, Node, nessuna VM): 39 superati, 0 falliti.**
- configurazione: politica per ambiente, solo veri binding Hyperdrive, ruolo del modulo
  (anche nella forma del session pooler, nient'altro), 13 configurazioni incoerenti tutte
  spente, nessuna credenziale in `JSON.stringify` o nei codici di problema, oggetto
  congelato;
- adapter con client finto: SQL `select schema.fn($1…)`, valori separati, nomi validati,
  funzioni non dichiarate rifiutate, binding di un altro ruolo rifiutato, 503/502 per
  classe SQLSTATE, client sempre chiuso (anche se la connessione fallisce: **bug trovato
  e corretto** dal test), nessun segreto o messaggio nei log;
- API: `/api/health` identico con ogni configurazione, CORS, 404, log a campi fissi;
- struttura: moduli indipendenti; `pg` importato solo dall'adapter; unica dipendenza
  fissata; migration senza grant a ruoli del Data API, senza password, `BYPASSRLS` o
  superuser; nessun segreto nei file tracciati (anche stringhe di connessione con
  password); file locali ignorati da git; build statica senza file del backend;
  `wrangler.toml` (data, nessun flag né `MV_FEATURES`, nessun binding in preview e
  production, solo segnaposto locali).

**`npm run test:local` (Supabase locale reale + Wrangler): 21 superati, 0 falliti.**

| # | Verifica | Esito |
|---|---|---|
| 1 | Migration da database pulito, due volte, stesso hash (schemi, ruoli, ACL predefinite); `api` non esiste | ✔ |
| 2a | Attributi, limiti e impostazioni dei 6 ruoli | ✔ |
| 2b | Appartenenze: backend membri di nulla; nessun ruolo della piattaforma raggiunge `mv_*`; `postgres` solo ADMIN sui backend | ✔ |
| 2c | Schemi: owner corretto, `USAGE` solo al backend del modulo, nulla ad altri | ✔ |
| 2d | `ping()` eseguibile solo dal proprio backend; nessun SECURITY DEFINER; `search_path` fissato | ✔ |
| 2e | Privilegi predefiniti: oggetti futuri chiusi a tutti | ✔ |
| 3a | Prima del provisioning nessuna password e nessun login | ✔ |
| 3b | Login reali: proprio `ping`, non quello degli altri moduli; password errata rifiutata | ✔ |
| 3c | Tabella del proprio schema non leggibile; nessuna creazione; `SET ROLE`/`SET SESSION AUTHORIZATION` negati; `auth`, `storage`, `vault`, `pg_read_file`, `COPY` negati; nome non qualificato non trovato; `GRANT` a `anon` senza effetto | ✔ |
| 4a | Adapter da Node contro il database: SQL injection restituita come testo, tabella intatta | ✔ |
| 4b | Adapter: password errata 503, funzione di un altro schema 502, database irraggiungibile 503 | ✔ |
| 5a | Data API con 4 chiavi su 8 schemi: nulla raggiungibile; OpenAPI e GraphQL non nominano i moduli | ✔ |
| 5b | JWT contraffatti con ruolo `mv_*` o `postgres`: rifiutati (controllo positivo con `anon`) | ✔ |
| 5c–d | Niente iscrizioni né accessi anonimi; nessun bucket | ✔ |
| W1 | Wrangler + 3 binding Hyperdrive simulati: ogni modulo raggiunge il proprio schema; adapter con il binding di un altro modulo rifiutato | ✔ |
| W2 | Moduli spenti senza `MV_FEATURES`; binding come `postgres` o come un altro modulo → tutto spento; password errata → 503 | ✔ |
| W3 | `/api/health` indipendente dal database; database irraggiungibile → 503, log senza indirizzo né ruolo | ✔ |
| W4 | Preview rifiuta ogni binding; in production locale e remoto sono indistinguibili (limite documentato) | ✔ |
| W5 | `nodejs_compat`: con data 2026-08-03 il bundle non si costruisce; il file non ha flag | ✔ |
| W6 | Bundle delle Functions costruito: nessuna password, nessuna stringa di connessione; output di Wrangler senza password | ✔ |

## 2b. Revisione finale prima del push

Eseguita su tutti i commit non pubblicati (`origin/duomo-2026..HEAD`).

| Controllo | Esito |
|---|---|
| Credenziali nella storia (ogni riga aggiunta in ogni commit) | nessuna: solo checksum SHA-256 degli strumenti e chiavi finte dei test; le chiavi locali reali e le password Hyperdrive locali non compaiono in nessun punto della storia |
| `.tools/`, `node_modules/`, `.env*`, `.dev.vars`, `.wrangler/`, `supabase/.temp/` | ignorati da git; nessun file tracciato sotto quei percorsi; `.env.hyperdrive.local` con permessi 600 |
| `dist/` | 111 file pubblici, nessun file privato; **identica byte per byte** alla build dell'ultimo push |
| Configurazione letta come la legge Pages (`wrangler pages functions build-env`) | valida, `pages_build_output_dir = dist` |
| Compatibility date | 2026-12-01 nel file e in dashboard |
| MV_ENV | `preview` in `[env.preview.vars]`, `production` in `[env.production.vars]` |
| Binding Hyperdrive remoti | nessuno necessario: `hyperdrive = []` in preview e production; il bundle compila senza (48 KB, `pg` non incluso finché nessun modulo lo importa) |
| Funzionalità | `MV_FEATURES` assente ovunque; nessuna rotta di modulo (404) |
| Routing | `_routes.json` generato: `include: ["/api/*"]`; le pagine statiche non passano dalle Functions (nessun `X-Request-Id`) |
| `/api/health` senza database | 200, verificato con `wrangler pages dev` e nessuna stringa di connessione |
| Cookie e tracciamento | nessun `Set-Cookie` su pagine, asset e API; nessun uso di cookie o storage nel codice |
| Accessi remoti durante i test | **trovato e corretto:** la Supabase CLI inviava telemetria (PostHog) e controllava gli aggiornamenti. Disattivati in `env.sh`; rimisurato con `lsof` ogni 100 ms: nessuna connessione non locale |
| Avvio locale senza database | **trovato e corretto:** `wrangler pages dev` non partiva senza le stringhe Hyperdrive; ora c'è un `localConnectionString` con password segnaposto dichiarata, solo locale |

## 3. Non eseguito / richiede l'Hyperdrive remoto

- Connessione reale da Hyperdrive a Supabase: diretta IPv6 (piano Free) o session pooler.
- Pooling, TLS verso l'origine, comportamento con caching disattivato.
- Forma dell'host dei binding remoti (atteso `<id>.hyperdrive.local`; se diverso, il
  codice li rifiuta: fail-closed).
- Permessi della piattaforma sul progetto ospitato (query pronte nella guida, passo 2).
- Esposizione degli schemi sul progetto ospitato.
- Conteggio reale delle query nella dashboard; latenza da Production.
- Compatibility date 2026-12-01 eseguita davvero (in locale si usa 2026-11-29).
- Build di Cloudflare con `npm ci` della radice (bundle con `pg`): al primo push.

## 4. Decisioni prese

1. **Driver `pg` 8.23.1**, versione esatta e lockfile; nessun ORM.
2. **Un client per richiesta**, pool delegato a Hyperdrive; chiusura in `waitUntil`.
3. **Funzioni `SECURITY INVOKER`** per `ping()`; `SECURITY DEFINER` solo quando un modulo
   dovrà accedere a tabelle, sempre con owner dedicato.
4. **Limiti di connessione per ruolo** (6/4/4) e timeout più corti per gli analytics.
5. **Controllo dei binding** sul tipo (vero Hyperdrive) e sul ruolo, non sull'host
   locale/remoto, che il Worker non può distinguere.
6. **Session pooler** ammesso come riserva (utente `ruolo.<ref>`), **transaction pooler
   mai**.
7. **`nodejs_compat` non serve** con la data 2026-12-01 (provato).
8. **Banner-free by design**: scheda obbligatoria per modulo; cookie del sondaggio creato
   solo al voto; nessun banner né CMP senza decisione.

## 5. Costi

- **Denaro:** 0. Tutto rientra nei piani gratuiti; nessun add-on (l'IPv4 di Supabase non
  serve se si usa il session pooler).
- **Quote condivise** (dettagli e stime nella guida, passo 9): 100.000 richieste di
  Functions e 100.000 query Hyperdrive al giorno per account. ~2.300 al giorno con 1.000
  lettori; il limite si raggiunge intorno ai 40.000 lettori al giorno con analytics a
  lotto unico, molto prima con eventi singoli.
- **Manutenzione:** una dipendenza da aggiornare (`pg`), tre password da ruotare.

## 6. Rischi residui

1. **Quota condivisa:** un picco di analytics può esaurire richieste e query di tutti i
   moduli; sul piano gratuito non si può riservare quota per modulo. Mitigazioni:
   invio unico per visita o contatori aggregati, interruttore, campionamento.
2. **Locale/remoto indistinguibili nel codice:** la separazione dipende dalla
   configurazione (nessuna credenziale remota sul Mac o in Preview; nessuna locale nei
   deployment).
3. **IPv6 della connessione diretta** non verificato: si ripiega sul session pooler.
4. **Data locale ≠ data dichiarata** (2026-11-29 vs 2026-12-01) finché non esce un
   workerd più recente.
5. **Rotazione con breve interruzione** del solo modulo interessato.
6. **Valutazioni giuridiche** (cookie del sondaggio, durata, Turnstile, analytics): non
   coperte da test, rimandate all'audit tecnico e normativo prima del lancio.
7. **Pausa del progetto Supabase Free** per inattività: i moduli rispondono 503.

## 7. Prossimi passi (ciascuno su tua approvazione)

1. Revisione e push di `duomo-2026` (anteprima protetta da Access).
2. Esecuzione remota della guida Hyperdrive (migration, verifica dei permessi, password,
   configurazioni), senza accendere moduli.
3. Implementazione del sondaggio secondo la proposta, dopo l'approvazione dell'adapter e
   della scheda «banner-free».
4. Audit tecnico e normativo prima del lancio.

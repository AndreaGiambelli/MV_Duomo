# Staging remoto — guida operativa (da eseguire solo dopo approvazione)

Preparata il 3 dicembre 2026. **Nulla di questa guida è stato eseguito.** Ogni passo
remoto (Supabase, Hyperdrive, dashboard Cloudflare) richiede la tua approvazione esplicita.
Nessuna credenziale compare qui né deve passare dalla chat.

Collegati: [backend-hyperdrive-setup.md](backend-hyperdrive-setup.md) (produzione),
[backend-security.md](backend-security.md), [backend-poll-proposal.md](backend-poll-proposal.md).

## 1. Tre ambienti

| | Sviluppo locale | Staging remoto | Produzione remota |
|---|---|---|---|
| Dove gira il sito | `wrangler pages dev` sul Mac | anteprime Pages (`*.mv-duomo.pages.dev`), dietro Access | `milanovisibile.com` (futuro) |
| Database | Supabase locale (Colima) | **nuovo** progetto Supabase gratuito, es. `mv-duomo-staging` | progetto esistente `le-luci-in-duomo` |
| Dati | sintetici, usa e getta | **solo sintetici**, il progetto è ricreabile | reali |
| `MV_ENV` | `development` | `staging` (nuovo valore, sotto) | `production` |
| Hyperdrive | simulato (`localConnectionString`) | 1 configurazione per modulo attivo: `mv-staging-participation` | `mv-participation`, … |
| Credenziali | casuali, solo nel container locale | proprie, mai uguali alla produzione | proprie |
| Pepper | `.dev.vars` | secret Preview | secret Production |

## 2. Vincoli dei piani gratuiti (verificati sulle pagine ufficiali il 3 dicembre 2026)

**Supabase Free** ([pricing](https://supabase.com/pricing),
[billing](https://supabase.com/docs/guides/platform/billing-on-supabase)):

- **2 progetti gratuiti attivi**, contati su tutte le organizzazioni di cui sei Owner o
  Administrator; i progetti in pausa non contano. Con `le-luci-in-duomo` e lo staging il
  limite è raggiunto: **verifica prima che non ci siano altri progetti attivi**.
- 500 MB di database, 5 GB di egress, 1 GB di storage per progetto.
- **Pausa dopo una settimana di inattività**: lo staging andrà spesso in pausa; si
  riattiva dalla dashboard. In pausa, l'anteprima mostra «servizio non disponibile» (il
  sito statico no).
- **Backup automatici non inclusi.**
- Limiti di connessione del piano Free (Nano): **non indicati** nelle pagine lette (60
  dirette e 200 al pooler sono i valori di Micro, a pagamento). Da leggere sul progetto:
  `show max_connections;`. I nostri limiti per ruolo (6/4/4) restano molto sotto.
- IPv6 della connessione diretta e costo dell'IPv4: **non indicati** nelle pagine lette;
  da verificare alla creazione (passo 6). L'add-on IPv4 è a pagamento: escluso.

**Cloudflare** ([Hyperdrive limits](https://developers.cloudflare.com/hyperdrive/platform/limits/),
[pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[Pages config](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)):

- Hyperdrive Free: **100.000 query al giorno**, azzerate alle 00:00 UTC; **10
  configurazioni per account**; circa **20 connessioni** verso l'origine per
  configurazione; istruzioni fino a 60 s; nessun costo di trasferimento.
- Workers Free: **100.000 richieste al giorno**, 10 ms di CPU per richiesta.
- **Le quote sono dell'account, condivise da staging e produzione.** Prove di carico sullo
  staging consumano la stessa quota della produzione: dopo il lancio, solo prove piccole.
- Configurazioni Hyperdrive: staging 1–3 + produzione 1–3 ≤ 10.
- **Pages ha un solo ambiente Preview, per tutti i branch**: «Pages does not currently
  support branch-based configuration». I binding dello staging saranno quindi disponibili
  a ogni anteprima, di qualunque branch. Mitigazioni al passo 9.
- Pages con Hyperdrive richiede `nodejs_compat` (già in `wrangler.toml` dal commit
  `82614a8`, dopo il build fallito di `6b9d75e`).

## 3. Isolamento: il principio

Staging e produzione sono **due progetti Supabase distinti**: host, database, ruoli,
password, chiavi API e backup diversi. Nessuna rete o estensione li collega. Ne segue che:

- nessuna credenziale è condivisa (ruoli con lo stesso nome, password diverse);
- nessuna estensione che apra connessioni verso l'esterno (`dblink`, `postgres_fdw`) è
  installata su nessuno dei due (verifica al passo 5);
- nessun binding di produzione esiste in Preview e nessun binding di staging in
  Production;
- **nuovo controllo nel codice** (passo 8): ogni database dichiara il proprio ambiente, e
  il backend rifiuta di usare un database di un ambiente diverso dal proprio.

## 4. Creare il progetto Supabase di staging

Dashboard Supabase, a mano:

1. *New project* nell'organizzazione attuale, nome `mv-duomo-staging`, **stessa regione**
   della produzione (UE), piano **Free**, nessun add-on.
2. Password del database (`postgres`): generata dal gestore di password, **diversa** da
   quella di produzione, salvata solo lì.
3. *Authentication*: iscrizioni disattivate, accessi anonimi disattivati, nessun provider.
4. *Data API*: automatic API grants **disattivato**, automatic RLS attivo; *Exposed
   schemas*: nessuno schema applicativo (non `public`, non `participation`).
5. *Storage*: nessun bucket.
6. Annota il project ref (non è un segreto).

## 5. Migration e verifica

Le stesse migration, nello stesso ordine:
`20261202090000_foundations`, `20261202130000_module_roles`,
`20261202160000_participation_poll`, `20261203090000_participation_retention` (più la
migration del marcatore d'ambiente del passo 8, quando approvata).

- **Via CLI senza collegare il progetto** (consigliato: nessuno stato salvato nel
  repository, nessun rischio di spingere sul progetto sbagliato):

  ```bash
   supabase db push --db-url "<stringa del session pooler di STAGING, incollata qui>"
  ```

  Lo spazio iniziale, con `setopt HIST_IGNORE_SPACE` in zsh, evita che la stringa (con la
  password) finisca nella cronologia. Mai `supabase link` in questa copia di lavoro.
- In alternativa, *SQL Editor*: il contenuto dei file, in ordine.

Verifiche nell'editor SQL dello staging: le query della guida Hyperdrive (passo 2:
attributi dei ruoli, appartenenze, privilegi sugli schemi, privilegi predefiniti), più:

```sql
-- nessuna estensione che colleghi a un altro database: atteso 0
select count(*) from pg_extension where extname in ('dblink', 'postgres_fdw');
select count(*) from pg_foreign_server;
-- le tabelle del sondaggio: owner del modulo, RLS forzata
select relname, pg_get_userbyid(relowner), relrowsecurity, relforcerowsecurity
  from pg_class where relnamespace = 'participation'::regnamespace and relkind = 'r';
```

## 6. Password dei ruoli e connessione

- Tre password nuove (o una sola, per `mv_participation_backend`, finché gli altri moduli
  sono spenti: consigliato), **diverse da quelle di produzione**, impostate con
  `\password` da `psql` (mai `ALTER ROLE … PASSWORD '…'` nell'editor). Procedura: guida
  Hyperdrive, passo 3.
- Connessione: prima la **diretta** (`db.<ref>.supabase.co:5432`), raccomandata da
  Cloudflare. Se Hyperdrive non la raggiunge (IPv6), il **session pooler** (porta 5432,
  utente `mv_participation_backend.<ref>`: il codice lo accetta). **Mai** il transaction
  pooler (6543): Hyperdrive fa già il pooling.

## 7. Hyperdrive di staging

Dashboard Cloudflare, *Hyperdrive → Create*:

| Campo | Valore |
|---|---|
| Nome | `mv-staging-participation` |
| Origine | dal passo 6 |
| Utente / password | `mv_participation_backend` / quella di staging |
| **Caching** | **disattivato** |
| Limite di connessioni verso l'origine | **5** (sotto il `CONNECTION LIMIT 6` del ruolo) |

Annota l'id (non è un segreto). Contributions e Analytics: nessuna configurazione finché
non esistono.

## 8. Modifiche al codice (commit da approvare, prima di collegare il binding)

Oggi `MV_ENV=preview` rifiuta **qualunque** binding (`DATABASE_POLICY.preview = "none"`).
La modifica proposta, controllata e reversibile:

1. **Nuovo valore `staging`** in `ENVIRONMENTS` e `DATABASE_POLICY.staging = "hyperdrive"`
   in `backend/shared/config.js`. `preview` resta «nessun database»: un'anteprima senza
   staging dichiarato continua a non toccare database.
2. **Marcatore d'ambiente nel database** (nuova migration): `alter database postgres set
   mv.environment = '<ambiente>'` eseguito a mano una volta per progetto (`staging` o
   `production`; non sta nella migration perché è diverso per progetto), e
   `poll_state`/`cast_vote` restituiscono `current_setting('mv.environment', true)` nella
   stessa query (nessuna query in più). Il backend confronta con `MV_ENV` e, se diverso o
   assente, risponde `disabled` e registra `participation_environment_mismatch`. Un
   binding di staging finito in produzione, o viceversa, **non legge e non scrive nulla**.
3. **Guardia sui dati sintetici**: un trigger rifiuta `synthetic = true` quando
   `mv.environment = 'production'`. Nello staging i voti di prova si caricano con
   `synthetic = true` (la stessa istruzione di `npm run poll:seed`, eseguita nell'editor SQL
   dello staging).
4. `wrangler.toml`:

   ```toml
   [env.preview]
   [[env.preview.hyperdrive]]
   binding = "HYPERDRIVE_PARTICIPATION"
   id = "<id di mv-staging-participation>"

   [env.preview.vars]
   MV_ENV = "staging"
   MV_FEATURES = "participation"
   ```

   (Gli altri due binding restano assenti: il codice li richiede solo se il modulo è
   acceso.)
5. Test: unitari per `staging` (binding ammessi, marcatore diverso → `disabled`), locali
   con il marcatore impostato sul database locale (`development`), un test che verifica il
   rifiuto di un database con marcatore `production` da un Worker `staging`.

## 9. Segreti e controlli in Cloudflare

- *Settings → Variables and Secrets*, ambiente **Preview**: secret
  `PARTICIPATION_PEPPER` (`openssl rand -hex 32` sul Mac, incollato solo nel campo),
  **diverso** da quello di produzione.
- Ambiente **Production**: nessuna modifica in questa fase.
- *Settings → Builds → Branch control*: anteprime solo per **branch personalizzati**,
  elenco `duomo-2026`. Così nessun altro branch eredita i binding di staging (Pages non li
  separa per branch).
- Cloudflare Access resta attivo su tutte le anteprime.

## 10. Feature flag

| Ambiente | `MV_FEATURES` | `PARTICIPATION_CONFIG.mode` |
|---|---|---|
| Locale | `participation` in `.dev.vars` | `auto` (`?poll=live` locale) |
| Staging | `participation` in `[env.preview.vars]` | `auto` → `disabled` online. **Per provare lo staging dal browser serve una via esplicita**: proposta, `PARTICIPATION_CONFIG.mode = "live"` solo nelle build delle anteprime (variabile di build letta da `scripts/build.py`), mai nella build di produzione. Da approvare con il passo 8 |
| Produzione | assente | `disabled` |

## 11. Test di isolamento (dopo il collegamento)

1. Anteprima, `GET /api/participation/poll` (dopo Access): `200`, sondaggio aperto.
2. Log in tempo reale dell'anteprima: nessun `participation_environment_mismatch`.
3. Editor SQL **di produzione**: `select count(*) from participation.votes;` invariato
   dopo un voto sullo staging (la produzione oggi non ha nemmeno le tabelle: atteso errore
   «relation does not exist»).
4. Da `psql` sul Mac: la password di staging di `mv_participation_backend` **non** apre
   la produzione (`password authentication failed`).
5. Editor SQL di staging: nessuna estensione `dblink`/`postgres_fdw`, nessun foreign
   server (passo 5).
6. Prova del marcatore: impostare temporaneamente `mv.environment = 'production'` sullo
   staging → l'anteprima risponde `disabled`; ripristinare `staging`.
7. Dashboard Cloudflare: Production senza binding Hyperdrive e senza `MV_FEATURES`;
   Preview con il solo binding di staging.
8. Il cookie di staging (`mv_poll` sull'host dell'anteprima) non è mai inviato alla
   produzione: host diversi, cookie host-only.

## 12. Rollback

In ordine, dal più leggero:

1. **Spegnere il modulo:** togliere `MV_FEATURES` da `[env.preview.vars]`, commit e push
   (o revert del commit del passo 8). Il backend risponde `disabled`.
2. **Staccare il database:** `hyperdrive = []` in `[env.preview]` (stato attuale), push.
3. **Anteprima precedente:** ogni deployment resta raggiungibile al suo URL; per tornare
   alla configurazione precedente basta il push del revert.
4. **Hyperdrive:** eliminare `mv-staging-participation` (dashboard).
5. **Credenziali:** `alter role mv_participation_backend nologin;` sullo staging, o nuova
   password; ruotare il pepper di Preview.
6. **Database:** lo staging contiene solo dati sintetici: si mette in pausa o si elimina e
   ricrea (nessuna migration «down» necessaria).

La produzione non è toccata da nessuno di questi passi.

## 13. Ordine delle approvazioni

1. Questa guida.
2. Il commit del passo 8 (codice e test, solo in locale).
3. Creazione del progetto Supabase di staging e migration (passi 4–6).
4. Hyperdrive di staging e secret di Preview (passi 7, 9).
5. Push del commit con il binding e verifica (passi 10–11).

## Requisiti obbligatori prima del lancio pubblico

| # | Requisito | Stato |
|---|---|---|
| 1 | **Retention automatica giornaliera** in produzione (`aggregate_expired` una volta al giorno, es. `pg_cron` se disponibile sul piano Free, o un job esterno), con esito registrato | operazione pronta, automazione da decidere |
| 2 | **Turnstile**: configurazione, prova e valutazione privacy (script di terza parte, segnali del dispositivo) | predisposto, spento |
| 3 | **Rate limiting al bordo** su `/api/participation/*` (richiede una zona Cloudflare per il dominio: decisione DNS separata) | da fare |
| 4 | **Approvazione dei testi** del sondaggio (elenco in [backend-poll-testing.md](backend-poll-testing.md)) | in attesa |
| 5 | **Audit tecnico e normativo**: cookie `mv_poll` (classificazione, durata), informativa definitiva, banner-free by design | da fare |
| 6 | **Backup ed esportazione** dei dati di produzione (il piano Free non ha backup automatici): `pg_dump` periodico cifrato, prova di ripristino | strategia scritta, non attiva |
| 7 | Produzione: migration, password con `\password`, Hyperdrive con caching disattivato e limite 5, pepper di produzione | guida pronta |
| 8 | Produzione: flag `nodejs_compat` in dashboard (il branch `production` non ha `wrangler.toml`) | da fare con il primo deploy delle Functions in produzione |
| 9 | Marcatore d'ambiente e guardia sui dati sintetici (passo 8) attivi anche in produzione | da approvare |
| 10 | `PARTICIPATION_CONFIG.mode = "live"` e `MV_FEATURES=participation` in produzione, in un commit dedicato | ultimo passo |
| 11 | Monitoraggio delle quote (Workers, Hyperdrive) nella dashboard e piano in caso di superamento | da definire |
| 12 | Collaudo completo sullo staging (scenari della guida al collaudo, desktop e telefono) | dopo lo staging |

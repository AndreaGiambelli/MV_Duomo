# Hyperdrive e ruoli PostgreSQL remoti — guida passo passo

**Da eseguire solo dopo la tua approvazione esplicita.** Oggi nessuna di queste operazioni
è stata fatta: nessuna migration remota, nessuna configurazione Hyperdrive, nessuna
password remota. La guida non contiene credenziali e non ne chiede: le password le generi e
le inserisci tu, direttamente nei sistemi che le usano.

Riferimenti: architettura in [backend-architecture.md](backend-architecture.md), privilegi
in [backend-security.md](backend-security.md), ambiente locale in
[backend-local-environment.md](backend-local-environment.md).

## Cosa si costruisce

```
browser ──HTTPS──> Pages Function (modulo X)
                     │ binding HYPERDRIVE_X (nessuna password nel codice o nelle variabili)
                     ▼
                  Hyperdrive config "mv-x"  (pool verso l'origine, caching disattivato)
                     │ TLS, utente mv_x_backend
                     ▼
                  Supabase PostgreSQL: schema x, funzioni x.*()
```

Tre configurazioni indipendenti: `mv-participation`, `mv-contributions`,
`mv-research-analytics`. Ognuna conosce solo la password del suo ruolo.

## 0. Prerequisiti

- Approvazione di: migration remote, creazione delle configurazioni, accensione dei
  moduli (separatamente: crearle non accende niente).
- Le migration del repository applicate e verificate in locale (`npm run test:local`).
- Un gestore di password per conservare le tre password generate.
- **Mai** incollare password in chat, nel repository, nei messaggi di commit, in un
  ticket o nel *SQL Editor* di Supabase (vedi passo 3).

## 1. Applicare le migration al progetto remoto

Due strade, entrambe da decidere al momento:

- **CLI:** `supabase link --project-ref <ref>` e `supabase db push`. Richiede di
  autenticare la CLI (token personale o login): è una decisione a sé.
- **Dashboard:** *SQL Editor*, incollando **in ordine** il contenuto dei file di
  `supabase/migrations/` (non contengono password). Poi annotare in
  `supabase_migrations.schema_migrations` le versioni applicate, se si vuole passare
  alla CLI in seguito.

Le migration creano ruoli, schemi e `ping()` **senza password**: nessuno può collegarsi
finché non fai il passo 3.

## 2. Verificare i permessi ereditati dalla piattaforma

Sul progetto ospitato i ruoli della piattaforma possono differire da quelli locali. Nel
*SQL Editor* (nessun segreto coinvolto), il risultato atteso è indicato a fianco:

```sql
-- 1) attributi dei ruoli del progetto: backend LOGIN, NOINHERIT, niente BYPASSRLS
select rolname, rolcanlogin, rolinherit, rolbypassrls, rolcreaterole, rolconnlimit, rolconfig
from pg_roles where rolname like 'mv\_%' order by 1;

-- 2) chi è membro dei nostri ruoli: solo postgres, e sui ruoli backend
--    solo con ADMIN (inherit_option = false, set_option = false)
select roleid::regrole, member::regrole, admin_option, inherit_option, set_option
from pg_auth_members where roleid::regrole::text like 'mv\_%' order by 1, 2;

-- 3) nessun ruolo della piattaforma raggiunge i nostri: atteso 0 righe
select r.rolname as platform, m.rolname as module_role
from pg_roles r, pg_roles m
where r.rolname in ('anon','authenticated','service_role','authenticator','supabase_admin',
                    'supabase_auth_admin','supabase_storage_admin','pgbouncer','supavisor')
  and m.rolname like 'mv\_%' and pg_has_role(r.oid, m.oid, 'USAGE');

-- 4) privilegi sugli schemi dei moduli: solo il backend del modulo, solo USAGE
select n.nspname, a.grantee::regrole, a.privilege_type
from pg_namespace n, aclexplode(n.nspacl) a
where n.nspname in ('participation','contributions','research_analytics') order by 1, 2;

-- 5) privilegi predefiniti che potrebbero concedere in futuro: nessuna riga verso
--    anon/authenticated per i nostri owner
select defaclrole::regrole, defaclnamespace::regnamespace, defaclobjtype, defaclacl
from pg_default_acl order by 1;
```

Nota: `supabase_admin` (superuser della piattaforma) può comunque tutto, come ogni
superuser; non è raggiungibile dai visitatori né dal backend.

**Se un risultato differisce** dall'atteso, fermarsi e annotarlo: non si procede.

In *Project Settings → Data API → Exposed schemas* nessuno dei tre schemi deve comparire
(l'impostazione consigliata è non esporre schemi applicativi).

## 3. Impostare le password dei ruoli backend

Le password **non** vanno scritte in SQL in chiaro: un'istruzione `ALTER ROLE … PASSWORD
'…'` può finire nella cronologia del *SQL Editor* o nei log delle istruzioni. Si usa il
comando `\password` di `psql`, che calcola l'hash SCRAM sul Mac e invia solo quello.

1. Genera tre password lunghe (almeno 32 caratteri) nel gestore di password, una per
   ruolo. Solo lettere e cifre evitano problemi di codifica nelle stringhe di connessione.
2. Collegati come `postgres` con la stringa della dashboard (*Connect*), da un terminale
   sul Mac (il client `psql` è nel container locale o installabile a parte):

   ```bash
   psql "<stringa di connessione di postgres, incollata nel terminale, non salvata>"
   ```

3. Per ogni ruolo:

   ```
   \password mv_participation_backend
   \password mv_contributions_backend
   \password mv_research_analytics_backend
   ```

4. Verifica: `select rolname, rolpassword is not null from pg_authid where rolname like
   'mv\_%\_backend';` (se `pg_authid` non è leggibile, prova un collegamento al passo 5).

Gli owner restano `NOLOGIN` e senza password.

## 4. Scegliere la connessione verso Supabase

| Tipo | Host e porta | Utente | Quando |
|---|---|---|---|
| **Diretta** (consigliata da Cloudflare) | `db.<ref>.supabase.co:5432` | `mv_x_backend` | se Hyperdrive la raggiunge: sul piano Free di Supabase è **solo IPv6** (l'indirizzo IPv4 è un add-on a pagamento, escluso). Il supporto IPv6 dell'origine in Hyperdrive va **verificato al momento**: se la creazione fallisce con un errore di connessione, passare alla riga sotto |
| **Session pooler** (riserva) | host copiato da *Connect → Session pooler* (`<provider>-<indice>-<regione>.pooler.supabase.com`, l'indice non si deduce), porta 5432 | `mv_x_backend.<ref>` | IPv4; una connessione del pooler per ogni connessione di Hyperdrive, nessun doppio pooling di transazione. Il codice accetta questa forma dell'utente (test dedicato) |
| Transaction pooler | `…:6543` | — | **mai**: Hyperdrive fa già il pooling; due pooler in modalità transazione si sovrappongono e rompono le istruzioni preparate |

TLS: Hyperdrive si collega all'origine con TLS; Supabase lo accetta su entrambe le strade.

## 5. Creare le tre configurazioni Hyperdrive (caching disattivato)

**Dalla dashboard** (consigliato: la password si digita nel modulo e non resta nella
cronologia della shell): *Storage & Databases → Hyperdrive → Create configuration*.

| Campo | `mv-participation` | `mv-contributions` | `mv-research-analytics` |
|---|---|---|---|
| Host, porta, database | dal passo 4, database `postgres` | idem | idem |
| Utente | `mv_participation_backend` (o `….<ref>`) | `mv_contributions_backend` | `mv_research_analytics_backend` |
| Password | quella del passo 3 | quella del passo 3 | quella del passo 3 |
| **Caching** | **disattivato** | **disattivato** | **disattivato** |
| Origin connection limit | 5 | **5** (Cloudflare non accetta meno di 5) | 5 |

Il limite di connessioni di Hyperdrive verso l'origine è **soft** (la documentazione
avverte che può essere superato occasionalmente). Il limite duro è il `CONNECTION LIMIT`
del ruolo in PostgreSQL, che deve restare **sopra** quello di Hyperdrive: 6 per
Participation e, dalla migration `20261206090000`, 6 anche per Contributions. Oltre, la
connessione è rifiutata e il backend risponde 503, senza scritture parziali. Research
Analytics (oggi 4) andrà portato a 6 quando avrà il suo Hyperdrive.

**In alternativa, da Wrangler** (`devtools/node_modules/.bin/wrangler`, dopo
`wrangler login`): `wrangler hyperdrive create mv-participation --caching-disabled
--origin-host … --origin-port 5432 --database postgres --origin-user …
--origin-password …`. La password finirebbe nella cronologia della shell: preferire la
dashboard, oppure anteporre uno spazio al comando con `HIST_IGNORE_SPACE` attivo.

Il caching resta spento: le funzioni dei moduli sono scritture o letture che devono
essere aggiornate (risultati del sondaggio dopo il voto). Si valuterà caso per caso, per
letture pubbliche e tolleranti, solo dopo il lancio.

Annota i tre **id** delle configurazioni (non sono segreti).

## 6. Collegare i binding all'ambiente Production

- **Branch che contiene `wrangler.toml`:** sostituire `hyperdrive = []` in
  `[env.production]` con un blocco per modulo, in un commit:

  ```toml
  [[env.production.hyperdrive]]
  binding = "HYPERDRIVE_PARTICIPATION"
  id = "<id di mv-participation>"
  ```

- **Branch `production` senza `wrangler.toml`** (oggi): *Pages → mv-duomo → Settings →
  Bindings → Add → Hyperdrive*, ambiente **Production**, un binding per modulo con il
  nome esatto (`HYPERDRIVE_PARTICIPATION`, …).
- **Preview:** solo lo staging di `duomo-2026` (`HYPERDRIVE_PARTICIPATION` verso
  `mv-staging-participation`, [guida staging § 12](backend-staging-guide.md)); per gli
  altri branch nessun binding, e il codice rifiuta qualunque binding con
  `MV_ENV=preview`. **Attenzione per la produzione:** `scripts/build.py` rifiuta su Pages
  ogni branch diverso da `duomo-2026` se `wrangler.toml` contiene la configurazione di
  staging. Portare `wrangler.toml` sul branch `production` richiede quindi di togliere
  prima lo staging da `[env.preview]` (gli id in `[env.production]` non sono toccati
  dal controllo).
- Collegare un binding **non accende** il modulo: serve anche `MV_FEATURES` (passo 7).

## 6b. Sondaggio: impostazioni proprie

- **Pepper:** *Pages → Settings → Variables and Secrets*, ambiente Production, **secret**
  `PARTICIPATION_PEPPER`: 64 caratteri esadecimali generati sul Mac con
  `openssl rand -hex 32` e incollati solo nel campo del secret (mai in chat o nel
  repository). Un pepper diverso da quello locale.
- **Sondaggio:** la migration crea `riaccendere-2026` aperto, senza data di chiusura. Date
  e chiusura si impostano con un `update participation.polls …` dall'editor SQL, come
  decisione esplicita.
- **Hyperdrive:** origin connection limit della configurazione `mv-participation` a **5**
  (sotto il `CONNECTION LIMIT 6` del ruolo: misurato in locale, oltre il limite le
  connessioni sono rifiutate con 503).
- **Turnstile:** non attivo (`PARTICIPATION_BOT_CHECK` assente = `off`).
- **Frontend:** `PARTICIPATION_CONFIG.mode = "live"` in `js/participation-config.js`, in un
  commit, solo quando si accende il modulo.

## 7. Accendere un modulo (decisione separata)

- *Settings → Variables*, Production: `MV_FEATURES=participation` (testo, non segreto).
- Prima di farlo: scheda «banner-free» del modulo approvata
  ([backend-privacy-by-design.md](backend-privacy-by-design.md)), rotte implementate e
  testate, informativa aggiornata.
- Verifica: le rotte del modulo rispondono; `/api/health` resta identico. Un errore di
  configurazione spegne **tutti** i moduli (fail-closed): nei log compare solo il codice.

## 8. Rotazione delle password

Per un modulo alla volta, senza toccare gli altri:

1. genera la nuova password;
2. `\password mv_x_backend` (passo 3): da quel momento le nuove connessioni con la vecchia
   password falliscono, quelle già aperte restano valide fino alla chiusura;
3. subito dopo, aggiorna la configurazione Hyperdrive (*Edit* in dashboard, oppure
   `wrangler hyperdrive update <id> --origin-password …`);
4. verifica con una richiesta del modulo; nei log non devono comparire
   `database_unreachable`.

Tra i passi 2 e 3 il modulo può rispondere 503 per qualche secondo. Per una rotazione
senza interruzione: secondo ruolo `LOGIN` gemello e scambio, da introdurre solo se serve.
Rotazione consigliata: a ogni sospetto di esposizione, e periodicamente (es. ogni 12
mesi). Revoca d'emergenza: `alter role mv_x_backend nologin;` spegne il modulo a livello
di database, gli altri continuano.

## 9. Limiti gratuiti e stima dei consumi

**Limiti** (condizioni dichiarate dai fornitori a dicembre 2026; da ricontrollare al
momento):

| Risorsa | Limite Free | Ambito |
|---|---|---|
| Workers / Pages Functions | 100.000 richieste al giorno; 10 ms di CPU per richiesta; 6 connessioni simultanee per invocazione | **per account**; contano solo le richieste che eseguono Functions (`/api/*`), non gli asset statici |
| Hyperdrive | 100.000 query al giorno; 10 configurazioni; ~20 connessioni verso l'origine per configurazione | query **per account**, condivise dalle tre configurazioni (da confermare nelle condizioni attuali) |
| Supabase Free (Nano) | 60 connessioni dirette; pooler 200 client e pool da 15 | per progetto |

Superato un limite giornaliero, le richieste falliscono fino alla mezzanotte UTC: per
noi diventano 503 `upstream_unavailable`, il sito statico non ne risente.

**Budget delle connessioni:** 3 configurazioni × ~20 connessioni potrebbero chiedere 60
connessioni, cioè tutte quelle di Supabase. Per questo ogni ruolo ha un `CONNECTION
LIMIT` nella migration (participation 6, contributions 6, research_analytics 4: 16 in
tutto) e si imposta un limite d'origine in Hyperdrive dove disponibile. Un picco di un
modulo esaurisce le **sue** connessioni, non quelle degli altri né quelle della
piattaforma.

**Stima** (una query per chiamata di funzione, una chiamata per richiesta):

| Scenario | Richieste `/api/*` al giorno | Query |
|---|---|---|
| 1.000 lettori; 30% vota; analytics a lotto unico per visita | 1.000 letture sondaggio + 300 voti + 1.000 lotti ≈ **2.300** | ≈ 2.300 |
| 10.000 lettori (picco da stampa o social) | ≈ **23.000** | ≈ 23.000 |
| 40.000 lettori | ≈ **92.000**: al limite | al limite |

Con analytics a eventi singoli invece che a lotto (es. 10 eventi per visita), lo stesso
picco da 10.000 lettori arriverebbe a ~110.000 richieste: oltre il limite.

**Evitare che gli analytics consumino la quota degli altri moduli.** Sul piano gratuito
la quota di richieste e di query è dell'account e **non si può riservare per modulo**.
Mitigazioni, in ordine:

1. **Un solo invio per visita** (lotto a fine visita con `sendBeacon`/`fetch keepalive`),
   o contatori aggregati invece di eventi ([backend-privacy-by-design.md](backend-privacy-by-design.md)).
2. **Interruttore:** togliere `research_analytics` da `MV_FEATURES` spegne gli analytics
   senza toccare il resto (un deployment non serve se la variabile è in dashboard).
3. **Campionamento** lato client in caso di picco (configurazione statica).
4. **Connessioni separate** per ruolo (già nella migration) e `statement_timeout` più
   corto per gli analytics (3 s).
5. **Monitoraggio** delle metriche aggregate di Workers e Hyperdrive nella dashboard; un
   avviso di utilizzo, se disponibile sul piano gratuito.
6. Se il traffico lo richiedesse: il piano a pagamento è una decisione esplicita, fuori
   da questa fase.

## 10. Cosa resta da verificare con l'Hyperdrive remoto

In locale Wrangler simula i binding collegandosi direttamente al database: niente pool,
niente cache, niente TLS verso l'origine. Verificato in locale: il percorso del codice
(binding → configurazione → adapter → `pg` in workerd → ruolo del modulo) e tutti i
rifiuti. **Da verificare dopo la creazione remota**, prima di accendere un modulo:

- connessione diretta IPv6 oppure session pooler (passo 4);
- **utente del binding remoto: verificato il 4 dicembre, non è il ruolo di origine** (è
  del proxy di Hyperdrive). Il ruolo lo verifica il database (`session_user`, migration
  `20261204150000`); il Worker non lo usa più come identità fuori da development
  ([guida staging § 12.10](backend-staging-guide.md));
- forma dell'host del binding remoto: **verificata il 4 dicembre**, `<32 hex>.hyperdrive.local`
  come in locale (`binding_shape`: `hyperdrive_local_32hex`); il codice in staging e
  production richiede `*.hyperdrive.local`;
- latenza di una chiamata (`ping`) da Production;
- comportamento a configurazione in pausa (progetto Supabase Free in pausa): 503;
- conteggio delle query nella dashboard di Hyperdrive dopo un numero noto di richieste.

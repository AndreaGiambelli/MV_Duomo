# Backend — ambiente locale

Come riprodurre su un Mac l'ambiente di sviluppo del backend: Supabase locale reale,
runtime Cloudflare (Wrangler) e test. Verificato il 2 dicembre 2026.

## Macchina di riferimento

Apple M1 Pro (arm64), 10 core, 32 GB di RAM, macOS 26.5.2. Prima di questa fase non c'era
nessun runtime per container, né Homebrew.

## Strumenti e versioni (fissate)

| Strumento | Versione | Dove | Licenza | Come |
|---|---|---|---|---|
| Node.js | ≥ 20 (usato 26.13.1) | sistema | MIT | già presente |
| Wrangler (con workerd 1.20261129.1) | **4.170.0** | `devtools/node_modules` | MIT/Apache-2.0 | `npm ci --prefix devtools` |
| Supabase CLI | **3.4.0** | `devtools/node_modules` | MIT | idem |
| Colima | **0.10.3** | `.tools/bin` | MIT | `scripts/local-env/install-tools.sh` |
| Lima | **2.3.0** | `.tools/lima` | Apache-2.0 | idem |
| Docker CLI (solo client) | **29.10.1** | `.tools/bin` | Apache-2.0 | idem |
| Docker Engine (nella VM) | 29.5.2 | VM di Colima | Apache-2.0 | lo installa Colima |
| PostgreSQL locale | 17 (immagini Supabase) | container | PostgreSQL | lo scarica la Supabase CLI |

**Dove stanno gli strumenti:**
- **Versioni:** sono fissate in `devtools/package.json` + `package-lock.json`, e in
  `scripts/local-env/install-tools.sh`, che verifica gli hash SHA-256 (quelli pubblicati
  per Colima e Lima; per il client Docker, registrato al primo scaricamento perché
  download.docker.com non pubblica checksum).
- **Fuori dalla radice:** Wrangler e la Supabase CLI **non** sono dipendenze del frontend
  né della radice. La radice ha **una sola** dipendenza di produzione, `pg` 8.23.1 (con
  `package-lock.json`), che Cloudflare installa a ogni build per il bundle delle
  Functions. `npm ci` nella radice la installa anche in locale.
- **Script di installazione:** npm 11 chiede di approvarli. In `devtools/package.json`
  sono approvati solo `esbuild` e `workerd` (`allowScripts`), che scaricano i propri
  binari per la piattaforma.

### Perché Colima

| | Colima | OrbStack | Docker Desktop |
|---|---|---|---|
| Costo | gratuito, open source (MIT) | gratuito solo per uso personale non commerciale | gratuito per uso personale e piccole realtà, a pagamento oltre |
| Installazione | binari in una cartella utente, **senza amministratore** | app, componenti con permessi elevati | app, componenti con permessi elevati |
| Aggiornamenti | solo quando cambiamo la versione fissata | automatici | automatici |
| Peso | VM leggera (virtualizzazione di macOS, `vz`) | molto leggero | più pesante |
| Riproducibilità | versione e hash nel repository | versione dell'app | versione dell'app |

Colima soddisfa tutti i criteri (gratuito, stabile, riproducibile, nessun privilegio). Se
un giorno si preferisse OrbStack o Docker Desktop, basta che esponga un socket Docker:
`DOCKER_HOST` in `scripts/local-env/env.sh` va puntato lì.

## Installazione (una volta)

Nessun comando richiede `sudo` e nulla viene scritto nei file di configurazione della
shell.

```bash
npm ci --prefix devtools                  # Wrangler e Supabase CLI
scripts/local-env/install-tools.sh        # Colima, Lima, Docker CLI in .tools/ (verificati)
source scripts/local-env/env.sh           # in ogni shell che li usa: PATH e DOCKER_HOST
colima start mv-duomo --vm-type vz --cpu 4 --memory 6 --disk 40 --mount-type virtiofs
```

**Cosa resta fuori dal repository:**
- la VM e i dati di Colima/Lima in `~/.colima/mv-duomo` e `~/.lima`;
- le immagini dei container dentro la VM (circa 2–3 GB al primo `supabase start`).

## Uso quotidiano

```bash
source scripts/local-env/env.sh
colima start mv-duomo                 # se la VM è ferma
supabase start                        # Supabase locale (config: supabase/config.jsonc)
npm test                              # test unitari (non servono né VM né Supabase)
npm run test:local                    # test su Supabase locale e Wrangler
supabase stop                         # ferma i container (i dati locali restano)
colima stop mv-duomo                  # ferma la VM
```

- **`supabase db reset`:** ricrea il database locale da zero e applica
  `supabase/migrations/`. Lo fa anche `npm run test:local`, due volte, per verificare che
  il risultato sia riproducibile.
- **`supabase start` e le chiavi:** stampa URL e **chiavi locali di sviluppo**. Valgono solo
  per il database sul Mac, ma non vanno copiate nel repository, nei report o in chat. Il
  backend non le usa più.

### Ruoli dei moduli e Wrangler con Hyperdrive locale

Le migration creano i ruoli `mv_<modulo>_backend` **senza password**. Per usarli in
locale:

```bash
npm ci                                       # pg, nella radice
source scripts/local-env/env.sh
scripts/local-env/provision-local-roles.sh   # password casuali, solo nel container locale
source .env.hyperdrive.local                 # le tre stringhe di connessione locali
python3 scripts/build.py && devtools/node_modules/.bin/wrangler pages dev
```

- Lo script genera tre password casuali, le imposta nel solo container
  `supabase_db_mv-duomo` e scrive in `.env.hyperdrive.local` (ignorato da git, permessi
  600) le variabili `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_<MODULO>`.
  Non stampa le password. Va rieseguito dopo ogni `supabase db reset`.
- Wrangler associa ogni variabile al binding omonimo di `wrangler.toml` (gli id sono
  segnaposto). In locale Hyperdrive **non fa pooling né caching** e si collega
  direttamente al database; al Worker presenta un host `<id>.hyperdrive.local:5432`, come
  in remoto.
- `.dev.vars` contiene solo `MV_ENV` e `MV_FEATURES` (vedi `.dev.vars.example`): nessuna
  credenziale.
- `scripts/dev-api.mjs` (server Node senza Wrangler) non ha binding: i moduli vi restano
  spenti. Per il database serve `wrangler pages dev`.

### Compatibility date in locale

`wrangler.toml` dice 2026-12-01. Il runtime fissato (workerd 1.20261129.1, l'ultimo
disponibile con Wrangler 4.170.0) supporta date fino al **2026-11-29** e usa quella,
segnalandolo. Tra le due date non ci sono differenze che riguardino il nostro codice
(`nodejs_compat` è attivo dal 2026-08-04). `wrangler pages functions build` non legge la
data dal file: i test la passano esplicitamente.

## Configurazione locale di Supabase (`supabase/config.jsonc`)

Generata da `supabase init` (CLI 3.4.0). Modifiche rispetto al predefinito:

- `project_id`: `mv-duomo` (nomi dei container: `supabase_db_mv-duomo`, …);
- `api.schemas`: `["graphql_public"]`: **nessuno schema applicativo** esposto (il
  backend non usa il Data API); mai `public`;
- `api.extra_search_path`: solo `extensions`;
- `auth.enable_signup`: `false` (come sul progetto ospitato); accessi anonimi già spenti;
- spenti: `realtime`, `local_smtp`, `edge_runtime`, che non servono.

**Messaggi della CLI agli «agenti di codice».** La CLI stampa messaggi rivolti a loro
(«offer this to the user and ask before changing supabase/config.jsonc», e la proposta di
passare allo «stack sperimentale»).
- **Stack sperimentale:** non l'ho adottato.
- **`config.jsonc`:** le modifiche elencate sopra rientrano nella preparazione
  dell'ambiente locale autorizzata.

## Particolarità verificate

- **Password nel database locale:**
  - dal **loopback** del container (`127.0.0.1`) le connessioni sono `trust`: qualunque
    password viene accettata;
  - dalla **rete** del container (172.16/12, …) vale `scram-sha-256`, come sul progetto
    ospitato.

  I test di login con password si collegano quindi all'indirizzo di rete del container.
- **Dump:** `pg_dump` 17 aggiunge righe `\restrict` con un token casuale a ogni esecuzione.
  Il test di riproducibilità le esclude dal confronto.
- **Binding Hyperdrive locali:** l'host visto dal Worker non è `127.0.0.1` ma
  `<id>.hyperdrive.local` (proxy di Wrangler). Locale e remoto sono quindi
  indistinguibili dal codice (vedi [backend-security.md](backend-security.md)).
- **Login da Wrangler:** la connessione a `127.0.0.1:54322` passa dalla porta pubblicata
  del container e arriva dalla sua rete: la password è verificata (test con password
  errata).
- **`GRANT` senza grant option:** PostgreSQL emette solo un avviso («no privileges were
  granted») e termina senza errore; i test controllano il risultato, non il codice di
  uscita.

## Risorse e pulizia

- **Occupazione:** VM 4 CPU, 6 GB di RAM, disco fino a 40 GB (cresce solo con l'uso).
  `colima stop mv-duomo` libera CPU e RAM.
- **Rimuovere tutto:**

```bash
supabase stop --no-backup
colima delete mv-duomo
rm -rf .tools devtools/node_modules
```

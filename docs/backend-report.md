# Backend — Hyperdrive Integration & Backend Security: report (2 dicembre 2026)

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

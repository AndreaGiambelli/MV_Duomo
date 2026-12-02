# Backend — Security Review & Local Integration: report (2 dicembre 2026)

Commit **locali** su `duomo-2026`, **non pushati**. Nessun modulo applicativo
implementato.

La fase precedente (fondamenta) è descritta in
[backend-architecture.md](backend-architecture.md).

## 1. Strumenti locali ed eventuali interventi richiesti

**Macchina:** Apple M1 Pro (arm64), 10 core, 32 GB, 369 GB liberi, macOS 26.5.2. Prima di
questa fase non c'erano runtime per container né Homebrew.

| Strumento | Versione | Installato in |
|---|---|---|
| Wrangler (workerd 1.20261127.1) | 4.169.1 | `devtools/` (npm, dipendenza di sviluppo) |
| Supabase CLI | 3.4.0 | `devtools/` |
| Colima (runtime container) | 0.10.3 | `.tools/` (binari verificati SHA-256) |
| Lima | 2.3.0 | `.tools/` |
| Docker CLI | 29.10.1 | `.tools/` |
| Docker Engine nella VM | 29.5.2 | VM Colima `mv-duomo` (4 CPU, 6 GB) |

- **Scelta del runtime:** Colima. È gratuito e open source, non richiede privilegi né
  `sudo`, e le versioni sono fissate. Docker Desktop e OrbStack sono licenze o
  installazioni con componenti privilegiati.
- **Cosa non è stato installato:**
  - nulla globalmente, nessuna modifica privilegiata, nessun servizio a pagamento;
  - nessuna dipendenza aggiunta al frontend o alla radice.
- **Installazioni a carico tuo: nessuna.**
- **Riproduzione:** comandi in
  [backend-local-environment.md](backend-local-environment.md).

## 2. Confronto delle alternative di autenticazione backend → database

Il confronto completo è in [backend-security.md](backend-security.md). In sintesi:

| | Aggirabile da un visitatore? | Privilegi | Dipendenze | Giudizio |
|---|---|---|---|---|
| A. Publishable key + funzioni concesse ad `anon` (attuale) | **sì** (verificato) | quelli di `anon` | 0 | non accettabile |
| B. Secret key (`service_role`) | no | globali, `BYPASSRLS` | 0 | ultima risorsa |
| C. JWT con ruolo dedicato firmato dal backend | no | ma chi firma può firmare `service_role` | 0 | scartata |
| D. Ruolo Postgres dedicato via pooler | no | minimi, per modulo | driver Postgres, `nodejs_compat` | valida |
| **E. Come D, via Cloudflare Hyperdrive** | no | minimi, per modulo | come D, più binding | **raccomandata** |

## 3. Architettura raccomandata (da approvare)

- **Ruoli per modulo:**
  - uno schema privato per modulo, posseduto da un ruolo `NOLOGIN`;
  - funzioni SECURITY DEFINER possedute da quel ruolo, mai da `postgres` (che ha
    `BYPASSRLS`), con `search_path` vuoto;
  - un ruolo `LOGIN` del backend per modulo, con solo `USAGE` sullo schema ed `EXECUTE`
    sulle sue funzioni.
- **Connessioni:** tramite una configurazione Hyperdrive per modulo. Le credenziali stanno
  in Hyperdrive, non nelle variabili Pages né nel codice.
- **Nessuno schema applicativo esposto dal Data API.** La chiave publishable non serve al
  backend.
- **Storage:** probabilmente chiavi S3 con un unico bucket privato e URL firmati brevi,
  da decidere con i contributi.

**Perché:**
- è l'unica opzione con una credenziale segreta **e** a privilegi minimi;
- toglie di mezzo il Data API per i dati applicativi;
- isola i moduli anche nelle credenziali;
- è testabile per intero in locale.

Il prototipo dei privilegi è verificato su Supabase locale reale (fixture, test 4).

**Costi:**
- un driver come dipendenza di produzione;
- il flag `nodejs_compat`;
- il limite di Hyperdrive Free (100.000 query al giorno), da stimare sugli analytics.

**L'adapter non è stato modificato**, come richiesto; serve la tua approvazione.

## 4. Test effettivamente eseguiti

**`npm test` (unitari, Node): 36 superati, 0 falliti.** Coprono:
- configurazione fail-closed (15 casi incoerenti);
- database ammessi per ambiente;
- limiti, origine, errori fissi, validazione;
- API e log;
- adapter contro un finto Data API (compreso un redirect non seguito);
- moduli indipendenti;
- nessun segreto nei file tracciati;
- build statica senza file del backend.

**`npm run test:local` (Supabase locale reale + Wrangler): 15 superati, 0 falliti.**

| # | Verifica | Esito |
|---|---|---|
| 1 | Migration da database pulito, due volte, schema e privilegi predefiniti identici | ✔ |
| 2a | Nessun privilegio di `anon`/`authenticated`/`PUBLIC` su tabelle, viste, sequenze nostre | ✔ |
| 2b | Nessun `CREATE` su `api`/`public`; `USAGE` su `api` solo ad `anon` | ✔ |
| 2c | `anon` esegue solo `api.ping()`; `authenticated` e `PUBLIC` nulla | ✔ |
| 2d | Privilegi predefiniti: oggetti creati dopo da `postgres` chiusi ad `anon`, `authenticated`, `PUBLIC` | ✔ |
| 2e | Nessuna SECURITY DEFINER senza `search_path` in `api` | ✔ |
| 3a | Data API con publishable key e JWT `anon`: raggiungibile **solo** `api.ping()`. **È la prova che l'architettura A è aggirabile** | ✔ (vulnerabilità documentata) |
| 3b | Schemi non esposti (`public`, `auth`, `storage`, privati) rifiutati | ✔ |
| 3c | Iscrizione e accesso anonimo rifiutati | ✔ |
| 3d | Storage: nessun bucket visibile o creabile con la chiave pubblica | ✔ |
| 3e | GraphQL non rivela tabelle | ✔ |
| 4 | Ruolo backend dedicato: esegue solo la sua funzione. Negati: tabella, scrittura, `api.ping`, creare oggetti, `SET ROLE` (owner, anon, postgres), `auth.users`, `storage.objects`. Owner senza login; password sbagliata rifiutata; `anon` e `authenticated` (SQL e Data API) non raggiungono né funzione né dati | ✔ |
| W1 | Wrangler (workerd) + Supabase locale: `/api/health`, adapter end-to-end (`api.ping()` → `ok`), 404 JSON, sito statico; Wrangler non stampa la chiave | ✔ |
| W2 | Wrangler: secret key e `service_role` rifiutate → tutto spento, health invariato, chiavi non stampate | ✔ |
| W3 | Wrangler: `/api/health` invariato con il database irraggiungibile | ✔ |

**Altre verifiche:**
- **Bundle:** le Functions compilano con Wrangler (23,7 KB).
- **Credenziali:** nessuna delle 7 credenziali locali compare nei file del repository
  (controllo in memoria).

**Correzioni fatte grazie a questi test:**
1. **`redirect` dell'adapter.** Nel runtime Cloudflare `fetch(..., { redirect: "error" })`
   fa fallire ogni chiamata. Ora l'adapter usa `"manual"` e tratta ogni 3xx come errore;
   aggiunto un test.
2. **Database per ambiente nel codice:**
   - `development` solo locale;
   - `preview` solo staging, `production` solo produzione, con elenchi vuoti: oggi nessun
     database ospitato è raggiungibile da alcun ambiente.

## 5. Test non eseguiti e blocker

- **Hyperdrive e driver Postgres:** non provati. Richiedono l'approvazione della
  raccomandazione: una dipendenza nuova e un prototipo.
- **Runtime Cloudflare remoto:** deployment di anteprima e scheda Functions non verificati.
  Il blocker è il push, che non è autorizzato.
- **Comportamento di `wrangler.toml` su Pages** (campi in sola lettura, valori di
  Preview): da verificare al primo deployment.
- **Pooler di Supabase in modalità transazione:** non disponibile in locale nello stesso
  modo.
- **Cloudflare Access e rate limiting al bordo:** non configurati; il secondo richiede il
  dominio.
- **Turnstile:** non approvato.

## 6. Rischi residui

1. **Architettura attuale aggirabile.** Oggi solo `api.ping()`, innocua; ma nessun modulo
   va acceso su questa architettura (A).
2. **Anteprime pubbliche senza Access.** `/api/health` sarà visibile a chi conosce l'URL.
   Non rivela nulla e tutto è spento.
3. **Privilegi predefiniti della piattaforma in `public`** (oggetti di `supabase_admin`
   aperti ad `anon`/`authenticated`). Regola: nulla di nostro in `public`, e `public` non
   esposto.
4. **Limite giornaliero di Hyperdrive Free.** Se superato, le operazioni falliscono fino a
   mezzanotte UTC. Va stimato prima di instradare gli analytics.
5. **`wrangler.toml` come fonte di verità** cambia il comportamento della dashboard per le
   anteprime. Il branch `production` resta sulla dashboard: due fonti di verità finché il
   file non vi arriva.
6. **Server Node leggero** (`scripts/dev-api.mjs`): resta per i test unitari, ma non è il
   runtime Cloudflare. La verifica autorevole è Wrangler, ora disponibile.
7. **Hash del client Docker** registrato al primo download (download.docker.com non
   pubblica checksum).
8. **Versioni fissate degli strumenti** (Wrangler, Supabase CLI) da aggiornare di
   proposito. La CLI segnala già la 3.5.0.

## 7. Proposta tecnica per il sondaggio

Dettaglio in [backend-poll-proposal.md](backend-poll-proposal.md). In breve:

- **Deduplicazione:** un token casuale in un cookie strettamente funzionale (`HttpOnly`,
  `SameSite=Strict`, solo `/api/participation`, scade con il sondaggio). Nel database va
  solo un HMAC con un pepper segreto, mai il token in chiaro. Limite accettato: chi
  cancella i cookie può rivotare.
- **Esclusi:** IP, fingerprint, account.
- **Bot:** Turnstile sul voto, se approvato.
- **Rate limiting:** regola Cloudflare quando ci sarà il dominio; tetto di voti al minuto
  nel database, senza IP.
- **Integrità:** indice unico `(sondaggio, chiave)`, `on conflict do nothing`, conteggi
  aggregati nella stessa transazione.
- **Statistica:** campione spontaneo, non rappresentativo. Percentuali solo oltre una
  soglia minima, nessuna scomposizione.
- **Dati:** `votes(poll_id, choice, cast_on giorno, dedupe_key)`; risultati
  esclusivamente aggregati.

## 8. Operazioni manuali ancora necessarie

Dettaglio in [backend-manual-operations.md](backend-manual-operations.md).

**Cloudflare:**
- **Production:** compatibility date `2026-11-27` e `MV_ENV=production` nella dashboard,
  per il branch `production` che non ha `wrangler.toml`.
- **Cloudflare Access** sulle anteprime prima del push (raccomandato).
- **Dopo il push:** controlli su `/api/health` e sulla scheda Functions.

**Supabase:**
- nessuna modifica ora;
- esposizione degli schemi da decidere insieme all'autenticazione;
- leggere la nota di Supabase sui ripristini oltre 90 giorni.

**Decisioni da prendere:**
- autenticazione (E o D);
- sondaggio: deduplica, Turnstile, soglia;
- Access, Web Analytics;
- strategia di backup.

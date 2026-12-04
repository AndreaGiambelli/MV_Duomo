# Backend — sicurezza e privacy

Principio: **deny by default**. Aggiornato il 2 dicembre 2026: **direzione E adottata**
(ruoli PostgreSQL dedicati per modulo, Hyperdrive, nessuno schema applicativo esposto dal
Data API), implementata e verificata in locale. Nulla è ancora collegato in remoto.

## Requisito

Tutte le operazioni applicative riservate al backend passano obbligatoriamente dalle
Cloudflare Pages Functions. Un visitatore non deve poter aggirare validazione, rate
limiting, autorizzazioni e controlli antiabuso interrogando Supabase direttamente.

Non sono barriere di autenticazione:
- la chiave publishable;
- il fatto che l'URL di Supabase non sia pubblicato;
- CORS;
- l'header `Origin`.

## Cosa dice il database reale (Supabase locale, PostgreSQL 17)

Misurato da `npm run test:local` (`tests/local/supabase-local.test.js`), ripetibile:

1. **Migration:** si applicano da un database pulito; due reset danno lo stesso risultato
   (dump degli schemi dei moduli, attributi dei ruoli e privilegi predefiniti confrontati
   con un hash). Lo schema `api` non esiste più.
2. **Ruoli:** attributi, limiti di connessione e impostazioni esattamente come nella
   migration; gli owner non possono collegarsi; **prima del provisioning nessun ruolo ha
   una password** e nessun login riesce.
3. **Appartenenze:** i ruoli backend non sono membri di nulla; nessun ruolo della
   piattaforma (`anon`, `authenticated`, `service_role`, `authenticator`) raggiunge un
   ruolo `mv_*`. L'unico membro è `postgres`, che li ha creati (sotto).
4. **Schemi:** ognuno appartiene al suo owner; `USAGE` solo al backend del modulo, `CREATE`
   a nessuno, nulla a `PUBLIC`, ai ruoli della piattaforma e agli altri moduli.
5. **Funzioni:** ogni `ping()` è eseguibile solo dal backend del suo modulo; nessuna
   funzione dei moduli è SECURITY DEFINER o senza `search_path` fissato.
6. **Privilegi predefiniti:** ciò che gli owner (o `postgres`) creeranno non è accessibile
   a nessuno finché non è concesso esplicitamente (verificato con oggetti di prova in
   transazioni annullate).
7. **Login reali** (password verificata, connessione di rete del container come sul
   progetto ospitato), per ogni ruolo backend:
   - esegue il proprio `ping()`, non quello degli altri moduli;
   - non legge né scrive una tabella del proprio schema (tabella di prova);
   - non crea tabelle, funzioni, schemi o ruoli; non cambia owner;
   - `SET ROLE` e `SET SESSION AUTHORIZATION` verso owner, `postgres`, `service_role`,
     `authenticator` o un altro modulo: negati;
   - `auth.users`, `storage.objects`, `vault.decrypted_secrets`, `pg_read_file`, `COPY`:
     negati;
   - un nome non qualificato non viene trovato (`search_path` vuoto);
   - `GRANT` su ciò che può eseguire: PostgreSQL avvisa e non concede nulla;
   - password sbagliata: rifiutata.
8. **Adapter contro il database:** valori ostili (apici, `; drop table`, `$1`, commenti)
   arrivano come testo e tornano identici; la tabella resta intatta; un modulo che chiama
   una funzione di un altro schema riceve un errore fisso; password errata e database
   irraggiungibile danno 503.
9. **Data API**, con publishable key, chiave `anon`, chiave secret e `service_role`:
   nessuno schema dei moduli (né `api`, `public`, `auth`, `storage`) è raggiungibile;
   OpenAPI e GraphQL non li nominano. **JWT contraffatti** firmati con il segreto locale
   e con ruolo `mv_*_backend`, `mv_*_owner` o `postgres`: rifiutati (controllo: lo stesso
   token con ruolo `anon` è accettato, quindi il rifiuto dipende dal ruolo). Iscrizioni e
   accessi anonimi rifiutati; nessun bucket.

**Tre fatti della piattaforma che pesano sul disegno:**

- **`postgres` ha l'attributo `BYPASSRLS`.** Una funzione SECURITY DEFINER posseduta da
  `postgres` scavalca ogni RLS: le funzioni applicative devono appartenere a ruoli
  dedicati.
- **I privilegi predefiniti di `supabase_admin`** nello schema `public` concedono ancora
  tutto ad `anon` e `authenticated` per gli oggetti creati da `supabase_admin`, cioè dalla
  piattaforma (estensioni installate in `public`). La nostra revoca vale per gli oggetti
  creati da `postgres`.
  - **Regola:** nessun dato applicativo in `public`, estensioni nello schema
    `extensions`.
  - **Data API:** non espone `public`.
- **Per assegnare una funzione a un ruolo**, quel ruolo deve avere `CREATE` sullo schema
  della funzione. Per questo ogni modulo ha **il proprio schema**, posseduto dal suo
  owner, invece di uno schema `api` condiviso.
- **PostgreSQL 16+** dà a chi crea un ruolo l'opzione `ADMIN` su di esso: `postgres` è
  membro dei ruoli backend con `ADMIN`, senza `INHERIT` né `SET`. Può gestirli (password,
  limiti), non usarne i privilegi. Atteso, verificato dal test.

**Due fatti emersi in questa fase:**

- **Locale e remoto sono indistinguibili dal Worker.** Wrangler presenta il binding
  locale come quello remoto (`<id>.hyperdrive.local:5432`, facendo da proxy). Il controllo
  «solo host locali in sviluppo» previsto inizialmente non era realizzabile ed è stato
  sostituito: il codice verifica che sia un vero binding Hyperdrive, del ruolo giusto, e
  che le anteprime non ne abbiano; la separazione è nella configurazione.
- **Session pooler:** se servirà al posto della connessione diretta, l'utente è
  `mv_<modulo>_backend.<ref>`; il codice accetta solo questa forma in più.

## Alternative per l'autenticazione backend → database

| | A. Publishable key + funzioni concesse ad `anon` *(precedente, rimossa)* | B. Secret key (`service_role`) | C. JWT con un ruolo dedicato, firmato dal backend | D. Ruolo Postgres dedicato, connessione diretta al pooler | **E. Come D, tramite Cloudflare Hyperdrive** *(adottata)* |
|---|---|---|---|---|---|
| Un visitatore può aggirare il backend? | **Sì**: la chiave è pubblica per costruzione e mappa su `anon` | No (chiave segreta) | No (firma segreta) | No (password segreta, ruolo non raggiungibile dal Data API) | No |
| Privilegi della credenziale | quelli di `anon` (condivisi con tutti) | **globali**: `BYPASSRLS`, anche Auth e Storage | quelli del ruolo, **ma** chi firma può firmare anche `service_role` | **minimi**: le sole funzioni concesse, per modulo | **minimi** |
| Data API necessario | sì | sì | sì | **no**: si può non esporre nessuno schema applicativo | no |
| Dipendenze | nessuna | nessuna | nessuna (firma con WebCrypto) | un driver Postgres (`postgres` o `pg`) e il flag `nodejs_compat` | come D, più un binding Hyperdrive |
| Compatibilità con Pages Functions | sì | sì | sì | sì, con socket TCP (`nodejs_compat`) | sì: Pages supporta i binding Hyperdrive, con `nodejs_compat` |
| Latenza | una chiamata HTTP | idem | idem | connessione TCP+TLS al pooler a ogni richiesta | connessioni tenute aperte da Hyperdrive vicino ai dati |
| Costi | 0 | 0 | 0 | 0 | 0 nel piano gratuito: **100.000 query al giorno**, 10 configurazioni, ~20 connessioni verso l'origine |
| Rotazione della credenziale | facile (chiavi multiple) | facile: chiavi secret multiple, revocabili una per una | difficile: cambiare il segreto di firma invalida tutto | `ALTER ROLE … PASSWORD` più aggiornamento del secret | `ALTER ROLE … PASSWORD` più `wrangler hyperdrive update`; il backend non conosce la password |
| Test in locale | sì | sì | sì | sì (porta locale 54322) | sì: `localConnectionString` verso il Postgres locale |
| Giudizio | **non accettabile** come autenticazione del backend | solo come ultima risorsa: viola il minimo privilegio | **scartata**: il rischio è pari o superiore a B | **valida** | **raccomandata** |

**Note:**

- **Su A:** le funzioni potrebbero chiedere un segreto come parametro (una «chiave
  applicativa» confrontata in SQL). Ma `anon` resterebbe autorizzato a eseguirle: la
  protezione dipenderebbe dal codice di ogni funzione, non dai permessi. Scartato.
- **Su B:** Supabase consiglia una chiave secret per ogni componente, revocabile
  singolarmente. Resta il fatto che la chiave apre tutto il progetto.
- **Su C:** le chiavi legacy `anon` e `service_role` (JWT) sono in dismissione all'inizio
  del 2027, secondo la documentazione di Supabase.

## Architettura adottata: E

Approvata il 2 dicembre 2026; D resta la variante di riserva.

1. **Per ogni modulo:** schema privato posseduto da un owner `NOLOGIN`; un ruolo backend
   `LOGIN NOINHERIT NOBYPASSRLS` con `USAGE` sullo schema ed `EXECUTE` sulle sole
   funzioni concesse; `CONNECTION LIMIT`, timeout, `search_path` vuoto. Migration
   `20261202130000_module_roles.sql`.
2. **Tabelle** (quando arriveranno): RLS attiva e forzata, possedute dall'owner; il
   backend non ha privilegi su di esse.
3. **Funzioni:** `SECURITY INVOKER` per default; `SECURITY DEFINER` solo se necessario,
   possedute dall'owner (mai `postgres`), `search_path` fissato, riferimenti qualificati.
4. **Hyperdrive:** una configurazione per modulo, caching disattivato, la password solo
   lì. Binding in `wrangler.toml` (locali) e, quando approvato, nell'ambiente Production.
   Guida: [backend-hyperdrive-setup.md](backend-hyperdrive-setup.md).
5. **Data API:** nessuno schema applicativo esposto; la chiave publishable non serve al
   backend.
6. **Adapter:** `backend/shared/postgres.js`, funzioni dichiarate e parametri
   ([backend-architecture.md](backend-architecture.md)).
7. **Rotazione:** una password per ruolo, indipendente dalle altre (guida, passo 8).

**Costi accettati:** una dipendenza di produzione (`pg` 8.23.1, lockfile), il limite
condiviso di Hyperdrive Free (100.000 query al giorno), da tenere sotto controllo con gli
analytics.

### Implicazioni per Supabase Storage

Lo Storage non si raggiunge da Postgres: servono le sue API. Le opzioni per i futuri
upload dei contributi:

| Opzione | Privilegi | Nota |
|---|---|---|
| URL firmati creati con la chiave secret | globali (secret key) | la chiave secret nel backend solo per questo: da evitare se possibile |
| **Chiavi di accesso S3 dello Storage** | «accesso completo a tutte le operazioni S3 su tutti i bucket, scavalcando la RLS», ma solo lo Storage | il backend firma (SigV4) un URL di caricamento a tempo; con un solo bucket privato, `contributions`, è quasi il minimo privilegio, separato dal database |
| JWT con ruolo dedicato e policy su `storage.objects` | minimi | richiede di firmare JWT: stesso problema dell'opzione C |

Da decidere con il modulo Contributions. Inclinazione: chiavi S3, bucket unico e privato,
URL firmati di breve durata con tipo e dimensione dichiarati.

## Ambienti separati: codice e infrastruttura

| Ambiente | Database ammesso | Nel codice (`config.js`) | Nella configurazione |
|---|---|---|---|
| Local (`development`) | Supabase locale | binding Hyperdrive validi del ruolo giusto | id segnaposto in `wrangler.toml`; stringhe di connessione locali solo in variabili d'ambiente (`.env.hyperdrive.local`, ignorato da git) |
| Preview (altri branch) | **nessuno** | qualunque binding rende la configurazione non valida | il loro `wrangler.toml` senza binding; Cloudflare Access attivo |
| Staging (`duomo-2026`) | `mv-duomo-staging`, dati solo sintetici (login verificato dal database: `session_user`) | `MV_ENV=staging`, valido solo sull'host esatto `MV_STAGING_HOST`; marcatore `staging` nel database | `[env.preview]` con il solo binding di Participation; build solo da `duomo-2026`; Cloudflare Access; credenziali proprie |
| Production | `le-luci-in-duomo` | binding Hyperdrive validi del ruolo giusto | `[env.production] hyperdrive = []` finché non approvi; poi solo gli id remoti |

- **Fail-closed:** qualunque configurazione incompleta o incoerente spegne **tutte** le
  funzionalità (test su 13 casi: ambiente mancante, sconosciuto o in maiuscolo; modulo
  sconosciuto; binding mancante, stringa, incompleto, non Hyperdrive, di un altro ruolo o
  della piattaforma; binding in preview; vecchie variabili `SUPABASE_*` ancora presenti).
- **Il codice non distingue locale e remoto** (sopra): la garanzia è che le credenziali
  locali non esistono in un deployment e quelle remote non esistono sul Mac né in
  Preview.
- **Anteprime:** protette da **Cloudflare Access**, attivo e verificato da te (policy
  limitata al tuo indirizzo email, prova in finestra privata superata). Le funzionalità vi
  restano comunque spente: nessun binding e `MV_FEATURES` assente.

## Richieste

- **Validazione server-side** con schemi espliciti: campi sconosciuti rifiutati,
  lunghezze, liste chiuse, caratteri di controllo. Le funzioni SQL e i vincoli
  ricontrollano.
- **Limiti espliciti:**
  - JSON al massimo 16 KB, controllato sia prima sia durante la lettura;
  - `Content-Type` obbligatorio;
  - metodi consentiti per rotta;
  - timeout di 5 secondi verso il database;
  - nessun redirect seguito.
- **Nessun CORS:**
  - il preflight è rifiutato;
  - le scritture dalle pagine di altri siti sono rifiutate (`Origin`, `Sec-Fetch-Site`).

  È una protezione per i browser, **non** autenticazione.
- **Errori a messaggio fisso**, senza stack, eccezioni, errori di Supabase o
  configurazione.
- **Header di sicurezza** su ogni risposta.
- **Nessun endpoint diagnostico.** `/api/health` non tocca il database e risponde in modo
  identico con qualunque configurazione, anche con il database irraggiungibile (verificato
  in Wrangler).
- **Abusi:** predisposti il codice `rate_limited` e le opzioni descritte in
  [backend-poll-proposal.md](backend-poll-proposal.md).

## Log: quattro cose diverse

1. **Log applicativi (i nostri).** Una riga JSON per richiesta con campi fissi:
   `requestId`, `route`, `method`, `status`, `ms`, `code`; l'adapter aggiunge al più
   `feature` e `sqlstate` (cinque caratteri). Mai IP, user
   agent, query, corpo, header, configurazione o chiavi (test dedicato). Cloudflare li
   mostra nei log in tempo reale del deployment; noi non li conserviamo.
2. **Metadati infrastrutturali.** Cloudflare tratta comunque, per ogni richiesta, IP,
   header, TLS e orari, per consegnarla e proteggerla (rete, DDoS, WAF, Access), e
   Supabase le connessioni del backend (che arrivano da Hyperdrive, non dai visitatori). **Spegnere Workers Logs e Logpush non elimina
   questo trattamento**: decide solo se i log delle Functions restano conservati presso
   Cloudflare. Il browser non contatta mai Supabase, quindi Supabase vede gli indirizzi di
   Cloudflare, non quelli dei visitatori.
3. **Conservazione presso i fornitori:**
   - **Cloudflare:** Workers Logs e Logpush sono spenti; le statistiche aggregate della
     dashboard (richieste, errori, CPU) sono conservate secondo le sue condizioni.
   - **Supabase:** conserva i log di API e Postgres per una durata che dipende dal piano
     (da verificare nelle condizioni attuali del piano Free).

   Tutto va descritto nell'informativa.
4. **Metriche aggregate future.** Disponibilità, errori e latenza: dalle metriche
   aggregate di Pages Functions e da Cloudflare Web Analytics, se approvato. Al più,
   contatori nostri per codice d'errore e per giorno, senza dati personali.

## Privacy

- **Mai raccolti né conservati nei dati applicativi:**
  - IP, user agent;
  - fingerprint;
  - identificativi di visitatore o di sessione;
  - tracciamento tra siti;
  - collegamenti tra voti, contributi ed eventi.
- **Dati raccolti di proposito** (quando i moduli esisteranno):
  - per il sondaggio, scelte e giorno, ed eventualmente una chiave di deduplica non
    reversibile ([proposta](backend-poll-proposal.md));
  - il materiale e, a parte, i recapiti facoltativi dei contributori;
  - gli eventi della tassonomia 1.0.
- **Dati trattati dai fornitori:** i metadati infrastrutturali sopra, che non entrano nel
  nostro database.
- **Nessun servizio esterno aggiuntivo senza approvazione.** Hyperdrive è approvato (lato
  server, non visibile al browser); Turnstile e Web Analytics restano da approvare.
- **Banner-free by design:** solo cookie e memorizzazione strettamente necessari, nessun
  banner o CMP senza decisione esplicita, scheda obbligatoria per modulo:
  [backend-privacy-by-design.md](backend-privacy-by-design.md).

## Backup ed esportazione (strategia futura, indipendente dal fornitore)

**Database**
- **Schema:** è nel repository (`supabase/migrations/`); il database si ricrea da lì.
- **Dati:** esportazione logica periodica con `pg_dump`.
  - Va fatta da un ruolo di sola lettura dedicato al backup, non `postgres`, sugli schemi
    applicativi.
  - Formato custom o SQL, cifrato prima di uscire dal Mac (per esempio con `age`).
  - Conservazione in due posti indipendenti da Supabase.
- **Ripristino:** provato periodicamente sul Supabase locale (`supabase db reset` più
  import).
- **Piano Free:** non offre backup scaricabili né PITR. La responsabilità resta nostra.

**File dello Storage**
- **Esportazione separata** dal database, tramite il protocollo S3 dello Storage (per
  esempio con `rclone`) e chiavi di sola lettura se disponibili.
- **Manifesto con checksum**, cifrato come il database.

**Regole comuni**
- **Coerenza:** ogni esportazione del database riporta l'elenco degli oggetti Storage
  collegati, così si può verificare l'allineamento.
- **Conservazione dei backup:** coerente con quella dei dati. Una cancellazione richiesta
  da un contributore va propagata alle copie entro un periodo dichiarato
  nell'informativa.
- **Dati personali separati:** i recapiti, tenuti in una tabella a parte, permettono di
  esportare il materiale storico senza dati personali.

## Rischi residui

Sono nel [report](backend-report.md).

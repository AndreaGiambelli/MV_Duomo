# Backend — sicurezza e privacy

Principio: **deny by default**. Aggiornato il 2 dicembre 2026, dopo la verifica su un
Supabase locale reale. La raccomandazione sull'autenticazione è **in attesa di
approvazione**: l'adapter non è ancora stato cambiato.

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

Misurato da `npm run test:local`, ripetibile:

1. **Migration:** si applicano da un database pulito e il risultato è identico tra due
   esecuzioni (schema `api` e privilegi predefiniti confrontati con un hash).
2. **Tabelle, viste, sequenze:** `anon`, `authenticated` e `PUBLIC` non hanno alcun
   privilegio nei nostri schemi (`api`, `public`).
3. **Schemi:** nessuno può creare in `api` o `public`. `anon` ha `USAGE` su `api`,
   `authenticated` no. `PUBLIC` non ha nulla su `api`.
4. **Funzioni:** `anon` può eseguire **solo** `api.ping()`. `authenticated` e `PUBLIC`
   nulla.
5. **Privilegi predefiniti:** ciò che `postgres` crea in seguito (funzioni in `api` e
   `public`, tabelle e sequenze in `public`) non è accessibile ad `anon`, `authenticated`
   e `PUBLIC`. Verificato creando oggetti di prova in una transazione annullata.
6. **`search_path`:** nessuna funzione di `api` è SECURITY DEFINER senza `search_path`
   fissato; tutte lo fissano.
7. **Data API con le credenziali pubbliche** (publishable key e JWT `anon`):
   - **`api.ping()` risponde a chiunque abbia la chiave.** È il punto debole
     dell'architettura attuale: ciò che `anon` può eseguire, lo può eseguire un visitatore.
   - Gli schemi non esposti (`public`, `auth`, `storage`, …) sono rifiutati.
   - GraphQL non mostra tabelle.
   - Storage: nessun bucket da vedere né da creare.
   - Auth: iscrizioni e accessi anonimi rifiutati.
8. **Separazione dei privilegi con un ruolo dedicato** (fixture di test, rimossa dopo):
   - un ruolo `LOGIN` del backend esegue **solo** la sua funzione;
   - lo stesso ruolo non può leggere né scrivere la tabella, eseguire `api.ping()`,
     creare oggetti, diventare un altro ruolo, né leggere `auth.users` o
     `storage.objects`;
   - con le credenziali pubbliche né la funzione né la tabella sono raggiungibili;
   - con una password sbagliata non si entra.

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
  della funzione. Per questo ogni modulo avrà **il proprio schema**, posseduto dal suo
  ruolo, invece di uno schema `api` condiviso.

## Alternative per l'autenticazione backend → database

| | A. Publishable key + funzioni concesse ad `anon` *(attuale)* | B. Secret key (`service_role`) | C. JWT con un ruolo dedicato, firmato dal backend | D. Ruolo Postgres dedicato, connessione diretta al pooler | **E. Come D, tramite Cloudflare Hyperdrive** |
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

## Raccomandazione (da approvare)

**E: un ruolo PostgreSQL dedicato per ogni modulo, con le connessioni gestite da
Hyperdrive. D è la variante di riserva.**

1. **Per ogni modulo:**
   - uno schema privato (`participation`, `contributions`, `research_analytics`),
     posseduto da un ruolo `NOLOGIN` (`mv_participation_owner`, …);
   - tabelle con RLS forzata;
   - funzioni SECURITY DEFINER possedute da quel ruolo, con `search_path` vuoto.
2. **Per ogni modulo, un ruolo `LOGIN` del backend** (`mv_participation_backend`, …) con
   `USAGE` sul suo schema ed `EXECUTE` sulle sue funzioni. **Nessun privilegio su
   tabelle**, nessun ruolo ereditato (`NOINHERIT`), nessun `BYPASSRLS`. La fixture
   `tests/local/fixtures/privilege-separation.sql` ne è il prototipo verificato.
3. **Hyperdrive:**
   - una configurazione per modulo (3 delle 10 gratuite), che punta al pooler di Supabase
     con le credenziali di quel ruolo;
   - le credenziali stanno nella configurazione Hyperdrive, non nelle variabili del
     progetto Pages né nel codice;
   - binding in `wrangler.toml` (`[[env.production.hyperdrive]]`);
   - in Preview **nessun binding verso la produzione** (eventualmente verso uno staging);
   - in locale `localConnectionString` verso il Supabase locale.
4. **Data API:** nessuno schema applicativo esposto. La chiave publishable non serve al
   backend; restano esposti al massimo gli schemi della piattaforma che serviranno (oggi
   nessuno). Un visitatore che conoscesse URL e chiave publishable non troverebbe nulla
   da chiamare.
5. **Adapter:** al posto di `rpc()` via HTTP, una funzione `call(schema, fn, args)` su una
   connessione del driver, con la stessa allowlist per modulo, gli stessi errori fissi e
   lo stesso timeout. Va in `backend/shared/`; i moduli non cambiano.
6. **Rotazione:** una password per ruolo e per modulo. Cambiarla non tocca gli altri
   moduli.

**Motivi della scelta:**
- è l'unica opzione in cui la credenziale del backend è segreta **e** ha privilegi
  minimi;
- elimina la superficie del Data API per i dati applicativi;
- rende i moduli indipendenti anche nelle credenziali;
- si testa per intero in locale.

**Costi:**
- **Una dipendenza** di produzione: il driver, da fissare con lockfile. Le Functions la
  includono nel bundle.
- **Il flag `nodejs_compat`.**
- **Un limite di 100.000 query al giorno** nel piano gratuito. Superato il limite, le
  operazioni falliscono fino a mezzanotte UTC: va stimato con gli analytics, che sono il
  modulo più frequente (lotti di eventi), ed eventualmente gli analytics passeranno per D
  o per un'altra configurazione.

**Da verificare in un prototipo** (senza modificare l'adapter ufficiale finché non approvi):
- il driver dentro `wrangler pages dev`, con Hyperdrive in modalità locale;
- la modalità transazione del pooler di Supabase con le funzioni (nessuno statement
  preparato tra transazioni).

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

| Ambiente | Database ammesso | Nel codice (`config.js`) | Nell'infrastruttura |
|---|---|---|---|
| Local | solo Supabase locale | `development` accetta solo `http://127.0.0.1`/`localhost`; un progetto ospitato è rifiutato | `.dev.vars` sul Mac; chiavi locali |
| Preview | **nessuno** in questa fase | `preview` accetta solo progetti in `STAGING_SUPABASE_REFS`, che è **vuoto** | nessuna variabile o binding Supabase in Preview |
| Staging (futuro) | un progetto separato, dati sintetici | il suo ref andrebbe in `STAGING_SUPABASE_REFS` | credenziali proprie, solo in Preview |
| Production | `le-luci-in-duomo` | `production` accetta solo progetti in `PRODUCTION_SUPABASE_REFS`, **vuoto**: oggi nemmeno la produzione si collega | credenziali solo nell'ambiente Production |

- **Fail-closed:** qualunque configurazione incompleta o incoerente spegne **tutte** le
  funzionalità. I test lo verificano su 15 casi, tra cui:
  - funzionalità senza ambiente;
  - ambiente sconosciuto o scritto in maiuscolo;
  - funzionalità sconosciuta accanto a una nota;
  - URL senza chiave e chiave senza URL;
  - URL con percorso o host simile ma falso;
  - `http` verso un progetto ospitato;
  - chiavi `sb_secret_`, `service_role` o altri ruoli privilegiati;
  - chiave non riconosciuta.

  Un progetto elencato sia come staging sia come produzione blocca il caricamento del
  modulo.
- **Gli elenchi non bastano da soli.** Sono una protezione **in più**, non sostituiscono
  la separazione delle credenziali: le credenziali di produzione non devono esistere
  nell'ambiente Preview.
- **Le anteprime sono oggi pubbliche** (Access non è configurato) e le funzionalità
  applicative vi restano spente: `MV_FEATURES` è assente e nessun database è ammesso.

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
   `requestId`, `route`, `method`, `status`, `ms`, `code`, `upstreamStatus`. Mai IP, user
   agent, query, corpo, header, configurazione o chiavi (test dedicato). Cloudflare li
   mostra nei log in tempo reale del deployment; noi non li conserviamo.
2. **Metadati infrastrutturali.** Cloudflare tratta comunque, per ogni richiesta, IP,
   header, TLS e orari, per consegnarla e proteggerla (rete, DDoS, WAF, Access), e
   Supabase le connessioni del backend. **Spegnere Workers Logs e Logpush non elimina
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
- **Nessun servizio esterno aggiuntivo senza approvazione.** Turnstile, Web Analytics e
  Hyperdrive sono tutti da approvare.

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

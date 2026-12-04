# Contributions: proposta architetturale minima (da discutere, non implementata)

4 dicembre 2026, seconda versione. Sostituisce la prima, giudicata troppo ampia.

**Stato (4 dicembre 2026):** V1 implementata **in locale**:
- database: migration `20261204200000_contributions_core.sql`;
- rotte `POST /api/contributions/files` e `POST /api/contributions`;
- storage **Workers KV Free con giurisdizione `eu`** (deciso il 4 dicembre, al posto di
  R2, per evitare qualunque fatturazione a consumo: §§ 10–11);
- integrazione con il frontend esistente.

Niente in staging né in produzione. Dettagli nel § 9.

**Principio:** un form di contatto con allegati, fatto bene. Sicuro, veloce, rispettoso
della privacy, facile da mantenere. Non una piattaforma archivistica, né un DAM, né un
sistema di gestione dei diritti. Ogni componente qui sotto ha una riga «perché oggi»; se
non regge, è rimandato.

Nessuna riga di codice, nessuna migration, nessun servizio remoto finché non decidi.

## 1. Cosa resta e cosa no

| Resta | Rimandato o eliminato |
|---|---|
| frontend e testi esistenti (`#contribuisci`, informative) | flussi di moderazione |
| fotografie, documenti, ricordi, segnalazioni | gestione strutturata dei diritti (resta solo la risposta del form, come testo) |
| storage privato degli allegati | email automatiche ai visitatori, notifiche diverse da quella amministrativa (§ 8) |
| recapiti cancellabili senza toccare i materiali | account dei visitatori |
| idempotenza, validazione, antiabuso, limiti atomici | catalogazione, derivati (miniature, EXIF), ricerca |
| infrastruttura collaudata: Pages Functions, Access, Hyperdrive, PostgreSQL, marcatore, interruttore | ruolo e rotte della dashboard (punto 4 della roadmap) |

## 2. Storage degli allegati, rivalutato

Criteri: numero di servizi in più, costi, credenziali, semplicità operativa, accesso ai
file in attesa della dashboard. Fonti: documentazione Cloudflare e Supabase, 4 dicembre.

| | **R2** (binding) | **Workers KV** (binding) | Supabase Storage | File in PostgreSQL |
|---|---|---|---|---|
| Servizi in più | uno (R2) sullo stesso account Cloudflare | nessuno: incluso in Workers Free | nessuno: stesso progetto Supabase | nessuno |
| Credenziali nel Worker | **nessuna** (binding) | **nessuna** (binding) | **chiave segreta del progetto** (vale per tutto e scavalca RLS) | nessuna |
| Spazio gratuito | 10 GB al mese | **1 GB** per account | 1 GB | 500 MB per **tutto** il database |
| Limiti rilevanti | 1 M scritture al mese; nessun costo di uscita | **1.000 scritture al giorno**; valore massimo 25 MiB (il limite del form, 25 MB, ci sta) | file fino a 50 MB | memoria del Worker e del pool per file da 25 MB |
| Attivazione | **abbonamento R2 con checkout**: la documentazione non dice se serve un metodo di pagamento, ma il passaggio di checkout lo fa pensare. Da verificare | nessuna | nessuna | nessuna |
| Accesso ai file prima della dashboard | dalla dashboard Cloudflare (*R2 → bucket*), dietro il login dell'account | dalla dashboard Cloudflare (*KV*), meno comoda per i binari | dalla dashboard Supabase | da SQL, scomodo |
| Dati in UE | giurisdizione UE scelta alla creazione del bucket | nessuna garanzia di località documentata | regione del progetto (`eu-central-1`) | regione del progetto |
| Pulizia degli orfani | regole di ciclo di vita per prefisso ed età (solo da dashboard o con token) | scadenza per chiave, impostata alla scrittura | manuale | manuale |
| Adatto a file binari | sì, è fatto per questo | sì entro 25 MiB, ma non è il suo uso | sì | no |

**Proposta:**

1. **R2, se l'attivazione non comporta costi né impegni che non vuoi.** È il più adatto ai
   file, non richiede chiavi, tiene i dati in UE, offre 10 GB e una pulizia automatica
   per prefisso. Unico punto da chiarire: il checkout dell'abbonamento. Puoi guardarlo tu
   in dashboard, senza completarlo.
2. **Altrimenti Workers KV.** Zero servizi in più, zero attivazioni, binding come R2. I
   limiti sono accettabili per una raccolta piccola: 1 GB, cioè qualche centinaio di
   foto, e 1.000 scritture al giorno. Si passa a R2 più avanti cambiando solo l'adapter
   dello storage, senza toccare database e API.
3. **Scartati:**
   - Supabase Storage: richiede nel Worker una chiave che vale per tutto il progetto,
     proprio ciò che l'architettura attuale rifiuta;
   - file in PostgreSQL: lo spazio non basta.

In entrambi i casi l'oggetto si chiama con un UUID casuale, senza nome originale né dati
del visitatore nella chiave.

## 3. Architettura minima

```
pagina (#contribuisci, invariata)
  ├─ POST /api/contributions/files   un file per richiesta (≤ 25 MB) → { id }
  └─ POST /api/contributions         testo, scelte, recapiti, [id dei file] → { ok }
        │
   Pages Functions (middleware comune: Access in staging, host, ambiente, diagnostica)
        ├─ storage: R2 o KV (binding)          file, con chiave UUID
        └─ Hyperdrive mv-*-contributions → PostgreSQL, ruolo mv_contributions_backend
               funzioni: identità (session_user) → marcatore → interruttore → limiti → scrittura
```

| Componente | Perché oggi, non dopo |
|---|---|
| **Due rotte** (file, invio) | il frontend carica un file per volta con l'avanzamento; il limite del corpo delle richieste (100 MB) non permette 10 file da 25 MB in una sola richiesta |
| **Storage a oggetti** | i file non possono stare nel database (spazio) |
| **Schema `contributions` in PostgreSQL** | serve per ciò che lo storage non sa fare: idempotenza, limiti atomici, collegamento file-contributo, stato «esaminato» |
| **Hyperdrive e ruolo propri del modulo** | isolamento tra moduli e identità verificata dal database (lezione del collaudo). Costa una configurazione gratuita in più |
| **Marcatore d'ambiente e interruttore** | un endpoint che accetta file pubblici deve potersi spegnere subito; meccanismo già collaudato, si riusa |
| **Limiti atomici** (invii al minuto, byte caricati all'ora) | senza, chiunque riempie lo storage gratuito; la versione non atomica è già fallita una volta |
| **Controllo del tipo dal contenuto** (prime righe del file: JPEG, PNG, WebP, HEIC, PDF) | costa poche righe; evita di conservare file arbitrari dichiarati come immagini |
| **Idempotenza tramite `submission`** | il frontend riprova già con lo stesso identificativo; senza, un nuovo tentativo crea doppioni |

**Non servono oggi:**

| Componente | Perché si può rimandare |
|---|---|
| Pepper e HMAC | qui non c'è cookie da collegare: la `submission` è un identificativo casuale della pagina e si può conservare così com'è. **Nessun secret nuovo** |
| Tabella separata per i recapiti | basta poterli cancellare: nome ed email stanno nel contributo, e una funzione amministrativa li azzera senza toccare il resto |
| Turnstile | in staging c'è Access. Va deciso prima dell'apertura pubblica (hardening) |
| Regole di ciclo di vita e pulizia automatica | i file mai collegati a un invio si eliminano con un'operazione amministrativa periodica, finché sono pochi |
| Rimozione dei metadati EXIF | i file restano privati e non si pubblicano. Se ne riparla solo per una pubblicazione autorizzata |
| Ruolo e rotte della dashboard | punto 4 della roadmap. Fino ad allora, lettura dall'editor SQL e file dalla dashboard dello storage |
| Impronte (hash) dei file | non c'è deduplicazione né catalogazione |

## 4. Modello dati minimo

Schema `contributions`, stesso modello di Participation: owner NOLOGIN, ruolo backend che
può solo eseguire le funzioni, RLS forzata, `search_path` vuoto, dati sintetici per
costruzione in development e staging.

```
contributions.settings      singleton, environment, operations_enabled      (come participation)

contributions.submissions
  id             uuid  pk
  submission     text  unique         identificativo casuale della pagina (idempotenza)
  kind           text  materiale | ricordo
  mode           text  caricamento | segnalazione        (materiale)
  rights         text  autore | permesso | possesso | non-so   (materiale, solo come risposta)
  type           text  ricordo | testimonianza | correzione | commento | altro   (ricordo)
  text, period, author, link     text, con lunghezze massime
  name, email    text  facoltativi (email obbligatoria per i materiali), azzerabili
  consent_version text  obbligatoria (consenso privacy)
  received_on    date                                  solo il giorno
  reviewed_on    date  null                            «esaminato»
  synthetic      boolean                               imposto dal database

contributions.files
  id             uuid  pk                              anche chiave dell'oggetto nello storage
  submission     text                                  la pagina che l'ha caricato
  submission_id  uuid  null → submissions.id           collegato all'invio
  content_type   text  image/jpeg|png|webp|heic, application/pdf
  byte_size      integer ≤ 25.000.000
  uploaded_on    date
  synthetic      boolean

contributions.usage         window, kind (submit | bytes), n      contatori dei limiti atomici
```

Funzioni dell'API (SECURITY DEFINER; in ciascuna, prima di tutto, `session_user`, poi
marcatore e interruttore):

- `register_file(env, submission, content_type, byte_size)` → `{ id }` oppure `busy`:
  prende posto nel limite dei byte, al massimo 10 file per `submission`.
- `submit(env, submission, p jsonb)` → `{ status }`: idempotente, valida, prende posto nel
  limite degli invii e collega i file della stessa `submission`.

Funzioni amministrative (owner, per la dashboard o l'editor SQL):

- `mark_reviewed(id)`
- `clear_contacts(id)`
- `delete_submission(id)`, che restituisce le chiavi dei file da eliminare dallo storage
- `orphan_files(older_than)`

Ordine nella rotta dei file: prima `register_file` (limite e id), poi la scrittura dello
storage con quell'id. Se la scrittura fallisce, la riga resta orfana e la pulizia
periodica la toglie. Nessun file entra nello storage senza aver prima preso posto nel
limite.

## 5. Dashboard (punto 4 della roadmap, qui solo i requisiti)

Vedere i contributi ricevuti, leggerli, scaricare gli allegati in modo sicuro,
contrassegnarli come esaminati. Forma minima prevista:

- **Accesso:** stesse Pages Functions, rotte sotto `/admin/`, protette da Cloudflare
  Access con una regola che ammette solo il tuo account.
- **Database:** un ruolo proprio, `mv_contributions_admin`, con le sole funzioni
  amministrative.
- **Allegati:** passano dal Worker con `Content-Disposition: attachment`. Nessun URL
  pubblico, nessun link firmato da condividere.

## 6. Percorso di implementazione più breve, ragionevolmente sicuro

1. **Decisioni** (§ 8).
2. **Locale**, un commit per passo:
   1. migration dello schema minimo, con identità, marcatore, sintetici e limiti
      atomici; test del database (identità, `SET ROLE`, idempotenza, limiti concorrenti,
      10 file per invio, azzeramento dei recapiti);
   2. le due rotte con lo storage simulato da Wrangler in locale; test in workerd;
   3. l'adapter remoto dei contributi in `js/participation-service.js`, con
      `XMLHttpRequest` per l'avanzamento; test nel browser (form, errori, nuovi
      tentativi, telefono).
3. **Staging:**
   1. lo storage (bucket R2 o namespace KV);
   2. Hyperdrive `mv-staging-contributions`;
   3. `migrate.sh`, password del ruolo;
   4. push con il modulo spento e prova di connettività (`suspended`);
   5. `--enable`;
   6. collaudo in gruppi più corti di quelli del sondaggio: invio, file, limiti, kill
      switch, ripristino.
4. **Notifica email (§ 8):** dopo il collaudo di base e solo con il dominio sul DNS di
   Cloudflare. Comprende il Worker `mv-notify`, il service binding, l'indirizzo verificato
   e una prova in staging (una email per un contributo nuovo, nessuna per un nuovo
   tentativo).
5. Il resto (Turnstile, pulizia automatica, dashboard) segue la roadmap.

## 7. Privacy

- **Nessun cookie né storage nel browser, nessuna terza parte nuova.** Con R2 c'è un
  servizio Cloudflare in più, sullo stesso account.
- **Nessun IP, user agent né orario.** Si conserva solo il giorno.
- **Recapiti:** solo dove i testi già li chiedono, e azzerabili a parte.
- **Allegati:** privati, mai serviti pubblicamente, nomi casuali.
- **Da completare prima del codice:** la scheda privacy by design del modulo e i `.todo`
  delle informative (dove sono conservati i file, per quanto tempo, contatto).

## 8. Notifica email amministrativa (unica aggiunta alla V1)

Requisito: un'email a un solo destinatario fisso e verificato per ogni contributo
salvato. Nessun allegato e nessun dato personale; nessun doppione in caso di nuovo
tentativo; un errore dell'email non tocca il salvataggio; nessun nuovo fornitore né
piano a pagamento; niente code né nuovi tentativi automatici.

### 8.1 Cosa dice la documentazione Cloudflare (4 dicembre 2026)

| Punto | Fatto |
|---|---|
| Servizio | **Email Service**, invio in **beta**. Il vecchio «send email from Workers» di Email Routing è indicato come percorso precedente |
| Costo | Workers Free: **gratuito, solo verso indirizzi di destinazione verificati** nell'account. Altri destinatari richiedono Workers Paid. Gli invii a indirizzi verificati non consumano la quota giornaliera |
| Prerequisito | «You must be using Cloudflare **DNS**»: il dominio mittente deve avere il DNS su Cloudflare. L'attivazione aggiunge record MX, SPF, DKIM e DMARC su `cf-bounce.<dominio>` (DMARC solo se manca) |
| Uso da un Worker | binding `[[send_email]]`, `env.NOTIFY.send({ to, from, subject, text })`; può essere limitato a **un solo destinatario** (`destination_address`) e a mittenti precisi (`allowed_sender_addresses`) |
| Pages Functions | il binding email **non è supportato**: Pages ha solo un sottoinsieme di binding, e l'email non c'è. Rimedio documentato: un **Worker separato** con il binding email, chiamato da Pages tramite **service binding** (supportato, senza costi di richiesta aggiuntivi) |

Ne seguono due conseguenze:

1. serve un **piccolo Worker in più**, non un nuovo fornitore;
2. serve un **dominio con DNS su Cloudflare**. Oggi il progetto non ne usa nessuno: le
   anteprime stanno su `*.pages.dev`, e la decisione sul DNS è già aperta per il rate
   limiting al bordo (B4). Senza questo prerequisito la notifica non si può attivare.

### 8.2 Disegno minimo

```
POST /api/contributions (Pages Function)
   └─ submit() in PostgreSQL → { status: "created" | "duplicate" }   ← il salvataggio, già confermato
         solo se "created":
         context.waitUntil( env.NOTIFY.fetch(…{ kind, files, environment }) )   ← dopo la risposta, errori ignorati
                                     │ service binding (nessun URL pubblico)
                              Worker mv-notify (workers_dev = false, nessuna rotta)
                                     └─ env.EMAIL.send(…) verso l'unico indirizzo verificato
```

- **Nessun doppione:** l'email parte solo quando `submit()` ha appena creato il
  contributo. Un nuovo tentativo con la stessa `submission` riceve `duplicate` e non
  invia nulla. Lo garantisce il vincolo `unique` nel database, non lo stato del Worker.
- **Il salvataggio non dipende dall'email:**
  - la notifica parte dopo il commit, con `waitUntil`, quindi la risposta al visitatore
    non aspetta;
  - qualunque errore viene ignorato; nel log resta solo il codice chiuso
    `notify_failed`, senza valori;
  - niente nuovi tentativi.

  Se una notifica si perde, il contributo è comunque salvato e visibile dalla dashboard,
  che resta la fonte di verità.
- **Contenuto fisso, senza dati personali.**
  - Oggetto: «Nuovo contributo ricevuto».
  - Testo: tipo (materiale o ricordo), numero di allegati, ambiente (staging o
    produzione), giorno, e l'indicazione di dove leggerlo (dashboard, o editor SQL finché
    non c'è).
  - Mai nome, email, testo, link, nomi dei file o allegati.
- **Destinatario unico:** binding limitato al solo indirizzo verificato, e mittente
  limitato a un indirizzo del dominio (per esempio `contributi@<dominio>`).
  L'indirizzo personale **non va nel repository**. Si verifica in dashboard e si
  configura nel binding del Worker `mv-notify` dalla dashboard, oppure in un
  `wrangler.toml` di quel Worker tenuto fuori da git. Cloudflare impedisce comunque, sul
  piano gratuito, di scrivere a indirizzi non verificati.
- **Il Worker `mv-notify` non è raggiungibile dall'esterno:** niente `workers.dev`,
  niente rotte. Lo chiama solo Pages tramite il service binding. Sta nel repository
  (`workers/notify/`) e fa una sola cosa: compone il testo fisso e lo invia.
- **Staging e produzione:** il service binding solo dove il modulo è attivo. In staging
  il testo dice «staging», così non si confonde con un contributo vero.
- **In locale:** Wrangler simula l'invio (il messaggio finisce in un file locale) e il
  service binding verso il Worker in esecuzione accanto. I test verificano: una notifica
  per `created`, nessuna per `duplicate`, salvataggio riuscito anche con la notifica che
  fallisce, nessun dato personale nel testo.

### 8.3 Perché oggi, e cosa costa

| Elemento | Necessario perché | Costo |
|---|---|---|
| Worker `mv-notify` | Pages non ha il binding email | un deploy in più (Wrangler o editor della dashboard); nessun secret |
| Service binding | unico collegamento documentato da Pages a un Worker | nessuno |
| Dominio con DNS su Cloudflare | prerequisito di Email Service | decisione DNS (già necessaria per B4); piano Free della zona |
| Indirizzo verificato | sul piano gratuito si scrive solo a indirizzi verificati | una conferma via email |

Rischi:

- **Beta:** l'invio è in beta, quindi il servizio può cambiare; lo mitiga il fatto che la
  notifica è facoltativa per il funzionamento.
- **Quota prudente per gli account nuovi:** non riguarda gli invii a indirizzi
  verificati.

**Alternativa ancora più semplice, se il DNS non si sposta:** nessuna email. La V1
funziona lo stesso, e i contributi nuovi si vedono dalla dashboard (contatore dei non
esaminati). La notifica si aggiunge quando il dominio sarà su Cloudflare, senza toccare
database e API.

## 9. Implementazione V1 (locale)

### 9.1 Parametri (decisi il 4 dicembre) e dove valgono

| Parametro | Valore | Pagina (`js/participation.js`, `articolo.html`) | Worker (`routes.js`, `format.js`) | Database (`settings`, vincoli) |
|---|---|---|---|---|
| Allegati per contributo | 3 | `MAX_FILES = 3`, testo d'aiuto | schema: al massimo 3 `attachments` | `max_files_per_submission = 3` (atomico per pagina) |
| Dimensione per allegato | 10 MB (10 MiB, come i «25 MB» di prima) | `MAX_BYTES`, messaggio | `Content-Length` ≤ 10 MiB, letto esattamente | `byte_size ≤ 10485760` |
| Formati | JPG, PNG, HEIC, PDF | tipo dichiarato o estensione (HEIC può arrivare senza tipo); `accept` del campo | **dal contenuto** (firma del file); il tipo dichiarato è ignorato | vincolo sui 4 tipi |
| Totale applicativo | 5 GB (5 GiB) | — | — | `max_total_bytes`, contatore atomico `total` |
| Caricamenti all'ora | 100 MB (100 MiB) | — | `429`, `Retry-After: 600` | `max_upload_bytes_per_hour`, contatore atomico |
| Originali | intatti e privati | — | scritti byte per byte in R2, chiave `files/<uuid>`, nessuna elaborazione | — |

### 9.2 Coerenza tra storage e database

Ordine fisso:

1. **Lettura:** il Worker legge il file intero. Deve essere lungo esattamente quanto
   dichiarato e al massimo 10 MiB.
2. **Formato:** riconosciuto dalle prime righe del contenuto.
3. **Registrazione:** il database registra il file, prende posto nei limiti atomici e
   restituisce l'`id`.
4. **Scrittura:** l'oggetto va in R2 con quell'`id`.
5. **Invio:** prima di collegare gli allegati, il Worker verifica in R2 che ciascuno
   esista.

| Situazione | Cosa succede | Pulizia |
|---|---|---|
| Upload interrotto (connessione chiusa, corpo più corto) | `400`, **nulla** registrato né scritto | nessuna |
| Corpo più lungo del dichiarato o oltre 10 MiB | `413`, nulla registrato | nessuna |
| Formato non ammesso (anche se dichiarato come immagine) | `415 unsupported_file`, nulla registrato | nessuna |
| Limite orario o totale raggiunto | `429` o `507`, nulla registrato; se il totale passa ma l'ora no, il totale viene restituito | nessuna |
| R2 non disponibile dopo la registrazione | `503`; la riga resta **senza oggetto**, non collegata. Non si può collegare a un invio, perché l'invio verifica l'oggetto | riga orfana |
| Il visitatore rimuove un file, riprova un caricamento o abbandona il form | l'oggetto e la riga restano, non collegati | orfano |
| Nuovo tentativo di invio (stessa pagina) | `duplicate` con lo stesso `id`, niente scritto | nessuna |
| Invio con un `id` inventato o di un'altra pagina | `400`, niente scritto | nessuna |

Invariante: **ogni oggetto in R2 ha la sua riga; un allegato collegato ha sempre il suo
oggetto.** Solo una riga orfana può non averlo.

### 9.3 Pulizia degli orfani (manuale nella V1)

Nessun componente in più: un'operazione periodica, per esempio settimanale, che sarà un
pulsante della dashboard.

1. **Elenco**, nell'editor SQL, come owner:

   ```sql
   set role mv_contributions_owner; select * from contributions.orphan_files(1); reset role;
   ```

2. **Eliminazione da R2** degli oggetti `files/<id>` elencati (dashboard *R2 → bucket*).
   Se un oggetto non c'è, era una riga senza oggetto: va bene così.
3. **Eliminazione delle righe**, che restituisce anche lo spazio al totale:

   ```sql
   set role mv_contributions_owner; select contributions.delete_files(array['<id>', …]::uuid[]); reset role;
   ```

Stessa sequenza per un contributo intero: `delete_submission(id)` restituisce gli `id`
dei file da togliere da R2. Le regole di ciclo di vita di R2 non servono: gli orfani non
hanno un prefisso distinto, e la loro quantità è limitata dal totale e dal limite orario.

### 9.4 Configurazione

- **`wrangler.toml`:**
  - livello principale: `[[r2_buckets]] CONTRIBUTIONS_FILES` →
    `mv-contributions-local`, simulato da Wrangler su disco, solo in locale;
  - Preview e Production: `r2_buckets = []`, perché Contributions non è ancora in
    staging.
- **Configurazione condivisa** (`config.js`): con la funzionalità attiva il bucket è
  obbligatorio; è rifiutato dove non è ammesso un database e deve avere i metodi di un
  bucket. Codici chiusi: `contributions_storage_missing`, `_not_allowed`, `_invalid`.
- **Pagina:** in modalità live i form sono attivi. Se il server ha la funzionalità
  spenta risponde `disabled`, e la pagina mostra «L'invio non è ancora aperto.».

### 9.5 Test

| Livello | Test |
|---|---|
| Unitari (`tests/backend/contributions.test.js`) | riconoscimento dei formati (JPEG, PNG, HEIC, PDF sì; AVIF, WebP, GIF, HTML, SVG, ZIP no); upload salvato intatto con il tipo rilevato; rifiuti prima di qualunque scrittura (formato, dimensione, lunghezza, corpo interrotto); risposte del database; R2 non disponibile (orfano, mai collegabile); invio idempotente; validazione; configurazione del bucket |
| Database (`contributions-db.test.js`, K1–K10) | in più: 3 file, 10 MiB, 4 tipi; totale atomico sotto concorrenza, restituzione del totale quando l'ora è piena, spazio restituito dalle cancellazioni |
| workerd + R2 locale (`contributions-wrangler.test.js`, WC1–WC4) | upload e invio veri, ripetizione, allegato assente dal bucket, formato rifiutato, 3 file al massimo, 10 MiB, interruttore spento, log senza valori |
| Browser (B9) | il form reale: foto caricata con avanzamento, WebP rifiutato nella pagina, invio, ringraziamento, ricordo; nessun cookie, nessuno storage |

### 9.6 Prossimi passi (con autorizzazione)

1. Bucket R2 di staging (giurisdizione UE), Hyperdrive `mv-staging-contributions`,
   password del ruolo, marcatore `staging` con l'interruttore spento. Per quest'ultimo
   serve estendere `migrate.sh`, che oggi dichiara solo il marcatore di Participation.
2. Binding in `[env.preview]` e controllo del build aggiornato, poi push.
3. Prova di connettività con il modulo spento, poi `--enable` e collaudo in gruppi brevi.

## 10. Storage gratuito senza rischio di addebiti: Supabase Storage o Workers KV

Rivalutazione del 4 dicembre: nessun addebito imprevisto, volume atteso sotto 1 GB,
limite applicativo di **800 MB in tutto, ambienti di prova compresi**. R2 resta
implementato in locale ma non è più la scelta.

### 10.1 Cosa dice la documentazione (4 dicembre 2026)

**Supabase Storage**

- **Accesso con un utente tecnico e RLS:** è documentato. Con la chiave pubblica
  (publishable) e il JWT di un utente, le policy RLS su `storage.objects` limitano
  l'utente a un bucket. Per caricare basta `INSERT`; per cancellare servono `SELECT` e
  `DELETE`.
- **Senza chiavi di progetto, l'unica via semplice è un utente di Supabase Auth**
  creato dall'amministratore, con le iscrizioni chiuse. Il Worker conserva la sua
  password come secret, ottiene un token di durata breve (1 ora) e lo rinnova.
  - Le alternative passano tutte da una chiave che vale per l'intero progetto: le
    chiavi S3 («full access… across all buckets and bypass RLS»), la chiave di servizio
    e il segreto JWT legacy (con cui si firma anche `service_role`).
  - Importare una propria chiave di firma darebbe la possibilità di emettere token per
    **qualunque ruolo**.
  - Un emittente OIDC personalizzato richiede un URL di scoperta e un JWKS
    asimmetrico: troppo complesso.
- **Piano Free:** 1 GB di Storage; «you will not be charged while using the Free Plan».
  Al superamento arriva una notifica e un periodo di tolleranza (*fair use*).
- **Limiti per bucket** (dimensione massima, tipi MIME): applicati dal server.
- **Cancellazione:** via API è definitiva, senza versioni. Mai via SQL, che lascia
  l'oggetto orfano.
- **Regione degli oggetti:** la documentazione non la dichiara in modo esplicito.

**Workers KV**

- **Giurisdizione `eu`:** disponibile, scelta alla creazione del namespace
  (`--jurisdiction eu`) e non modificabile. La documentazione **non** dice che sia
  riservata ai piani a pagamento. Non dice nemmeno esplicitamente che funzioni come
  binding di Pages: va verificato con un deploy di staging.
- **Dove stanno i dati:** la giurisdizione fissa dove sono **conservati durevolmente**.
  I dati però «can be cached outside the jurisdiction location» quando un Worker li
  legge.
- **Consistenza eventuale:** una scrittura è di solito visibile subito dove è stata
  fatta, ma non è garantito. Altrove servono 60 secondi o più (`cacheTtl` minimo 30
  secondi). Anche l'assenza di una chiave viene messa in cache.
- **Piano Free:** 1 GB **per account**, 1.000 scritture e 1.000 cancellazioni al giorno,
  valori fino a 25 MiB. Oltre il limite «further operations… will fail with an error»:
  errori, nessun addebito.
- **Cancellazione:** `delete()`. La documentazione non dice dopo quanto i byte spariscono
  fisicamente; le copie in cache scadono in circa 60 secondi.

### 10.2 Confronto

| Criterio | **Supabase Storage** (utente tecnico + RLS) | **Workers KV** (`eu`, binding) |
|---|---|---|
| **Sicurezza** | un secret in più nel Worker, la password dell'utente tecnico. È limitata dalle RLS al solo bucket, ma il suo token è un JWT `authenticated` valido per tutto il progetto: vale per l'API dati e per ogni concessione fatta in futuro al ruolo `authenticated`. Bisogna anche **riattivare l'accesso con email e password** in Supabase Auth, oggi spento | **nessuna credenziale**: binding come Hyperdrive. Nessuna superficie nuova in Supabase |
| **GDPR e trattamento** | un solo fornitore già usato (Supabase); regione del progetto probabile ma non dichiarata per gli oggetti | conservazione nell'UE; **possibili copie in cache fuori dall'UE** durante una lettura. Le letture però le fa solo l'amministrazione, rare e dall'Italia. Cloudflare è già il fornitore della pagina e delle API |
| **Nessun addebito** | Free: nessun addebito dichiarato; oltre la quota, notifica e tolleranza | Workers Free: oltre la quota solo errori; nessun piano a pagamento coinvolto |
| **Implementazione** | login dell'utente tecnico, token in memoria con rinnovo, chiamate HTTP all'API Storage, policy SQL sullo schema `storage`, bucket con limiti, gestione degli errori di Auth (limiti sui login) | quasi identica a R2: il binding cambia, `put`, `get` e `delete` restano. Una sola modifica di principio (§ 10.3) |
| **Manutenzione** | rotazione della password, sessioni e token di rinnovo (usabili una sola volta), limiti di frequenza di Auth, impostazioni di Auth da non toccare | un namespace per ambiente, nient'altro |
| **Cancellazione effettiva** | definitiva via API, documentata | `delete()`; tempi fisici non documentati, cache di circa 60 secondi |
| **Isolamento dagli altri moduli** | stesso progetto Supabase; isolamento tramite bucket e RLS; un ruolo `authenticated` condiviso dal progetto | namespace proprio, legato al solo progetto Pages; nessun contatto con il database se non tramite il ruolo del modulo |
| **Limite di 800 MB** | dentro 1 GB; i progetti di staging e di produzione hanno ciascuno il proprio | 1 GB **per account**, condiviso da staging e produzione: 800 MB in tutto ci stanno, ripartiti tra gli ambienti |

### 10.3 Raccomandazione: Workers KV, con il database come fonte di verità

KV è la soluzione **più semplice e più sicura** fra le due gratuite:

- nessun secret;
- nessuna modifica a Supabase Auth;
- nessun token da rinnovare;
- il codice di R2 si riusa quasi tutto.

I suoi due limiti si gestiscono senza componenti in più.

1. **Consistenza eventuale:** il Worker non deve mai chiedere a KV se un file esiste. La
   prova la tiene il database. Il percorso diventa:
   1. `register_file`;
   2. `put` in KV;
   3. `confirm_file(id)`, che segna il file come salvato.

   L'invio collega solo file **confermati**. La lettura da KV dopo l'upload sparisce.
   Un file registrato ma mai confermato è un orfano, come oggi.
2. **Quota condivisa tra ambienti:**

   | Ambiente | `max_total_bytes` |
   |---|---|
   | produzione | 700 MB |
   | staging | 100 MB |
   | locale | simulato, non conta |

   I contatori atomici del database impediscono di raggiungere il tetto dell'account.
   In più, il limite di 1.000 scritture al giorno vale anche come freno naturale agli
   abusi.

**Cosa cambierebbe nel codice locale, poco:**

- binding `CONTRIBUTIONS_FILES` da R2 a KV, sia in `wrangler.toml` (un namespace locale
  simulato) sia nel controllo di `config.js`;
- in `routes.js`, `put` con il tipo nei metadati; la verifica di esistenza passa da R2
  al flag `stored`;
- nella migration 8, mai pubblicata: colonna `stored` e funzione `confirm_file`,
  `max_total_bytes` iniziale a 800 MB;
- test aggiornati.

**Restano da verificare in staging**, perché non documentati:

- il binding di un namespace `eu` dalle Pages Functions;
- i tempi fisici della cancellazione.

Se il binding non funzionasse, la via di riserva è Supabase Storage con l'utente
tecnico, già analizzata qui sopra.

## 11. Implementazione con Workers KV (locale, 4 dicembre)

Decisione definitiva: **Workers KV Free, giurisdizione `eu`**. Nessuna fatturazione a
consumo, nessuna credenziale, nessun componente in più. Sostituisce R2 nel § 9; i
parametri del § 9.1 restano, tranne il totale.

| Ambiente | `max_total_bytes` |
|---|---|
| produzione | 700 MB, da impostare al provisioning |
| staging | 100 MB, valore predefinito |
| margine | 200 MB |

Il vincolo del database non permette più di 900 MB per ambiente.

**Il database è la fonte di verità**, KV conserva solo i byte:

1. `register_file`: lo spazio si contabilizza **prima** di qualunque scrittura, e il
   database assegna un `id` nuovo;
2. `put` in KV sotto `files/<id>`: una chiave sempre nuova, quindi nessuna
   sovrascrittura possibile;
3. `confirm_file`: il file è segnato come salvato. Una sola volta, solo dalla pagina che
   l'ha registrato, solo prima dell'invio;
4. `submit` collega **solo file confermati**. Un vincolo nella tabella impedisce un file
   collegato e non salvato.

L'applicazione **non legge mai KV**: nessuna rotta restituisce un file, e non serve
verificarne l'esistenza, che è il punto debole della consistenza eventuale. Una riga
cancellata rende il file irraggiungibile per l'applicazione, anche se una cache KV ne
conserva una copia per qualche secondo. La dashboard futura leggerà solo dopo aver
trovato la riga collegata.

| Situazione | Esito | Verifica |
|---|---|---|
| Upload interrotto prima della registrazione | nulla registrato, nulla scritto | unitario 4 |
| Scrittura in KV fallita: KV giù, limite di 1.000 scritture al giorno, 1 GB pieno | `503`, file non confermato e mai collegabile; orfano | unitario 6 |
| Interruzione dopo la scrittura e prima di `confirm_file` | file non confermato, invio rifiutato | unitario 7, K11 |
| Nuovo tentativo di caricamento | un file nuovo con un `id` nuovo; il file confermato resta intatto; il browser non può scegliere la chiave | unitario 8 |
| Spazio totale esaurito | `507`, nulla scritto; anche i file non confermati occupano posto finché la pulizia non li elimina | K10, K12 |
| File cancellato | righe eliminate; nessuna rotta lo restituisce | unitario 9, WC5 |
| Staging e produzione | namespace distinti per ambiente; il namespace di staging si usa solo sull'alias e con il marcatore `staging`; le anteprime rifiutano qualunque namespace | unitario 15, K3, K13 |

**Pulizia degli orfani:** la procedura del § 9.3 vale identica, con KV al posto di R2
(oggetti `files/<id>` dalla dashboard di KV, poi `delete_files`). `orphan_files`
indica anche se il file era stato confermato.

**Limite da valutare all'audit privacy (B6):** copie temporanee in cache fuori dall'UE
durante le letture.

## 12. Decisioni

1. ~~Storage~~ R2 deciso il 4 dicembre, poi **rimesso in discussione** lo stesso giorno
   per evitare qualunque rischio di addebito: confronto tra Supabase Storage e Workers KV
   nel § 10. Raccomandazione: KV `eu`, con il database come fonte di verità.
2. **Durata dei recapiti:** per ora «fino a quando li cancelli tu, o su richiesta», senza
   automatismi? Oppure un periodo?
3. ~~Limiti iniziali~~ **Decisi il 4 dicembre:** 3 allegati da 10 MB, JPG, PNG, HEIC o
   PDF, 100 MB all'ora, 5 GB in totale; 10 invii al minuto (valore iniziale, modificabile
   in `settings`). Vedi § 9.1.
4. **Indirizzo di contatto** per le informative.
5. ~~Notifica email~~ **Deciso il 4 dicembre:** requisito della V1 pubblica, con il disegno
   minimo del § 8. Attivazione di Email Service e DNS rimandate alla preparazione al
   lancio (checklist B13). Il Worker dedicato per ora non si crea. Il backend lascia solo
   il punto in cui la notifica si aggancerà: `submit()` distingue `created` da
   `duplicate`.
6. **Mittente e destinatario della notifica:** un indirizzo mittente del dominio e il tuo
   indirizzo verificato, configurato fuori dal repository.

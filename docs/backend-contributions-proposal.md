# Contributions: proposta architetturale minima (da discutere, non implementata)

4 dicembre 2026, seconda versione. Sostituisce la prima, giudicata troppo ampia.

**Stato:** strato del database implementato in locale (migration
`20261204200000_contributions_core.sql`, test K1–K9). Rotte, storage e adapter del
frontend non ancora fatti; storage ancora da decidere.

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

## 9. Decisioni

1. **Storage:** R2 (dopo aver guardato tu il checkout dell'abbonamento) oppure KV per
   iniziare?
2. **Durata dei recapiti:** per ora «fino a quando li cancelli tu, o su richiesta», senza
   automatismi? Oppure un periodo?
3. **Limiti iniziali:** per esempio 10 invii al minuto e 500 MB caricati all'ora per
   tutto il modulo; massimo 10 file per invio, come dice il form.
4. **Indirizzo di contatto** per le informative.
5. ~~Notifica email~~ **Deciso il 4 dicembre:** requisito della V1 pubblica, con il disegno
   minimo del § 8. Attivazione di Email Service e DNS rimandate alla preparazione al
   lancio (checklist B13). Il Worker dedicato per ora non si crea. Il backend lascia solo
   il punto in cui la notifica si aggancerà: `submit()` distingue `created` da
   `duplicate`.
6. **Mittente e destinatario della notifica:** un indirizzo mittente del dominio e il tuo
   indirizzo verificato, configurato fuori dal repository.

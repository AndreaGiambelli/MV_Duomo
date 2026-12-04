# Contributions: proposta architetturale (da discutere, non implementata)

4 dicembre 2026. Punto 2 della roadmap
([participation-prelaunch-checklist.md](participation-prelaunch-checklist.md) § 3).
Nessuna riga di codice, nessuna migration e nessun servizio remoto finché non decidi.

Parte da ciò che esiste già: l'interfaccia del frontend
([partecipazione.md](partecipazione.md)), i testi della sezione `#contribuisci`, le due
informative in bozza (`informative/privacy.html`, `informative/materiali.html`), la bozza
di schema ([backend-schema-proposal.md](backend-schema-proposal.md),
`supabase/proposals/0001_modules_draft.sql`) e le lezioni del collaudo di Participation
([backend-lessons.md](backend-lessons.md)).

## 1. Cosa promettono già pagina e informative

Sono vincoli, non opzioni: il backend deve rispettarli o i testi vanno cambiati.

| Promessa nei testi | Conseguenza per il backend |
|---|---|
| «I contributi arrivano solo a me, in privato.» | nessuna lettura pubblica; nessuna terza parte oltre a hosting e archiviazione dichiarati; rilettura solo da uno strumento privato (la dashboard, punto 4 della roadmap) |
| «Inviarlo non ne autorizza la pubblicazione… ti chiederò prima un permesso a parte.» | nessun campo «autorizzo la pubblicazione»; la pubblicazione è un processo separato, fuori dal modulo |
| Diritti: autore / permesso / possesso / non so («Qualunque risposta va bene») | `rights` obbligatorio per i materiali, nessuna risposta è un rifiuto |
| «Lo segnalo soltanto» | un materiale senza file né link è valido (`mode = segnalazione`) |
| Email obbligatoria per i materiali, facoltativa per i ricordi; «senza un recapito, il tuo ricordo resta materiale di ricerca» | recapiti separati dal contenuto, con conservazione propria |
| «Non li cedo a nessuno e puoi chiederne la cancellazione in qualunque momento.» | cancellazione per contributo, dei recapiti senza toccare il materiale, e del materiale |
| Consenso privacy obbligatorio, con `version` | rifiuto senza consenso; `consent_version` conservata |
| Immagini o PDF, fino a 10 file da 25 MB | limiti applicati anche dal server, non solo dal browser |
| «Persone riconoscibili» (informativa materiali) | i file restano privati; nessuna elaborazione automatica dei volti |

Restano aperti nelle informative (`.todo`): indirizzo email, base giuridica, **dove sono
conservati i file**, **per quanto tempo**.

## 2. La decisione principale: dove vanno i file

Il resto dell'architettura segue Participation (§ 4). L'archiviazione dei file è l'unica
scelta davvero nuova.

| | A. Nessun caricamento al lancio | B. Cloudflare R2, bucket privato, binding | C. Supabase Storage, URL firmati | D. File nel database |
|---|---|---|---|---|
| Come | solo link e segnalazione; i file si chiedono dopo, via email, caso per caso | il Worker riceve il file e lo scrive nel bucket tramite il binding (nessuna chiave nel codice) | il Worker chiede a Supabase un URL di caricamento firmato; il browser carica direttamente | `bytea` in PostgreSQL |
| Credenziali nel Worker | nessuna | nessuna (binding, come Hyperdrive) | **chiave segreta di Supabase**: vale per tutto il progetto e scavalca RLS | nessuna |
| Coerenza con l'architettura attuale | totale | alta: stessa piattaforma, stesso modello a binding | bassa: torna una chiave dell'API dati, che oggi il codice rifiuta di proposito (`legacy_supabase_settings`) | alta, ma vedi limiti |
| Limiti del piano gratuito | — | 10 GB, operazioni mensili ampie, nessun costo di uscita; **va verificato se l'attivazione richiede un metodo di pagamento** | 1 GB di Storage nel Free | 500 MB per tutto il database: **non adatto** |
| Dati in UE | — | giurisdizione UE disponibile per il bucket | regione del progetto (`eu-central-1`) | regione del progetto |
| Superficie d'abuso | minima | caricamenti pubblici (Access in staging; in produzione Turnstile e limiti) | come B, ma con l'URL in mano al browser | come B |
| Complessità | minima | media | media, più una chiave da proteggere | bassa, ma insostenibile |

**Proposta: A per il primo collaudo, B come obiettivo.**

1. **Fase 2a:** contributi senza file, cioè ricordi, segnalazioni e link. Collaudo completo
   del modulo (identità, ambiente, limiti atomici, recapiti separati, cancellazione) senza
   il rischio dei file.
2. **Fase 2b:** file su R2 con binding, dopo la tua decisione e dopo aver verificato che
   R2 si possa attivare **senza servizi a pagamento**. Se non si può, i file restano
   fuori (A) fino all'hardening.

Scartate: C, per la chiave di progetto nel Worker; D, per i limiti di spazio.

## 3. Interfacce

Il frontend esiste già e non cambia forma (`js/participation-service.js`):

```
uploadAttachment(file, { onProgress, signal }) -> { id }
submitContribution(contribution)               -> { id }
```

API proposta (tutte `POST`, JSON, stesse regole di Participation: nessun CORS, origine
controllata, dimensione massima, codici d'errore chiusi):

| Rotta | Fase | Corpo | Risposta |
|---|---|---|---|
| `POST /api/contributions` | 2a | `{ kind, submission, mode?, rights?, type?, text?, period?, author?, link?, name?, email?, attachments?: [id], consent: { privacy, version }, verification? }` | `{ id }` (opaco, solo per la conferma), idempotente per `submission` |
| `POST /api/contributions/uploads` | 2b | file in streaming (`Content-Type` immagine o PDF, `Content-Length` ≤ 25 MB) + `submission` | `{ id }` dell'allegato, stato `pending` |

- **`submission`**: lo stesso meccanismo del sondaggio, un identificativo casuale per pagina
  che rende sicuro il nuovo tentativo. Un secondo invio identico restituisce lo stesso
  `id` e non scrive niente.
- **Nessun cookie, nessun identificativo nel browser:** un contributo non ha bisogno di
  riconoscere chi torna.
- **Allegati:** un `id` vale solo con la stessa `submission` che l'ha creato. Gli allegati
  `pending` non collegati entro un tempo breve (per esempio 24 ore) vengono eliminati da
  un'operazione amministrativa.
- **Avanzamento del caricamento:** `XMLHttpRequest` lato pagina; il backend non ne ha
  bisogno.
- **Errori:** `rejected` (dati non validi), `busy` (limite raggiunto, `Retry-After`),
  `disabled`, `unavailable`, `verification`, gli stessi codici che la pagina gestisce già.

## 4. Database (schema `contributions`, sulla bozza esistente)

Come Participation, con le lezioni applicate:

- **Ruoli:** `mv_contributions_owner` (NOLOGIN, possiede tutto) e
  `mv_contributions_backend` (LOGIN, `CONNECTION LIMIT 4`, `search_path` vuoto, solo
  `EXECUTE` sulle funzioni dell'API). Un ruolo separato per la futura dashboard, mai il
  backend pubblico.
- **Tabelle:** `submissions` (il contenuto, senza dati personali), `contacts` (nome ed
  email, a parte, con `delete_after`), `attachments` (metadati dei file: percorso, tipo,
  dimensione, stato, impronta SHA-256), `submit_rate` (contatore per minuto), `settings`
  (marcatore d'ambiente e interruttore del modulo, come `participation.settings`).
- **Funzioni applicative** (SECURITY DEFINER, `search_path = ''`):
  `submit(p_env, p_submission, p jsonb)` e, nella fase 2b, `register_upload(…)`. In
  ciascuna, nell'ordine:
  1. **`session_user = 'mv_contributions_backend'`**;
  2. marcatore d'ambiente;
  3. interruttore;
  4. validazione;
  5. **limite atomico** (upsert condizionato);
  6. scrittura.
- **Idempotenza:** chiave unica sull'HMAC di `submission` (con un pepper del modulo,
  diverso da quello del sondaggio).
- **Dati sintetici:** in development e staging ogni riga è sintetica per costruzione
  (trigger), come nel sondaggio.
- **Cancellazione:** funzioni amministrative separate, eseguite dall'owner. Cancellano i
  recapiti di un contributo, un contributo intero o i recapiti scaduti (`delete_after`).
- **Nessuna lettura** per il ruolo backend: l'API scrive e basta.

## 5. Privacy e diritti

- **Cookie e storage:** nessuno. **Terze parti:** nessuna oltre a Cloudflare e Supabase,
  più R2 nella fase 2b, già sulla stessa piattaforma.
- **Minimizzazione:** recapiti solo dove servono. Nome facoltativo, email obbligatoria
  solo per i materiali, come dicono già i testi. Nessun IP, user agent o orario preciso
  (si conserva il giorno).
- **Metadati dei file** (EXIF: posizione, dispositivo):
  - **originale intatto** nel bucket privato, perché per una ricerca storica conta
    l'originale;
  - nessuna copia pubblica;
  - eventuale rimozione dei metadati solo al momento di una pubblicazione autorizzata.

  In alternativa si rimuovono nel browser prima dell'invio, ma così si altera
  l'originale. **Da decidere.**
- **Conservazione:** il materiale resta nell'archivio della ricerca. I recapiti hanno una
  durata, da fissare (per esempio 24 mesi dalla gestione, o fino alla richiesta di
  cancellazione), applicata con `delete_after`.
- **Diritti sui materiali:** `rights` e `consent_version` conservati con il contributo;
  l'autorizzazione alla pubblicazione resta fuori dal modulo (processo manuale, poi
  registrato dalla dashboard).
- **Scheda privacy by design** da completare prima del codice
  ([backend-privacy-by-design.md](backend-privacy-by-design.md), sezione
  Contributions).

## 6. Antiabuso

- **In staging:** Cloudflare Access, quindi nessun pubblico.
- **Limiti atomici nel database:** contributi per minuto e, nella fase 2b, byte caricati
  per ora. Limiti per singolo invio: lunghezza dei testi, numero e dimensione dei file,
  tipi ammessi controllati sul contenuto (firma del file), non solo sul nome.
- **Turnstile:** già predisposto lato server per il sondaggio. Per i caricamenti pubblici
  è probabilmente necessario. Decisione nell'hardening (punto 5), ma **prima di aprire i
  caricamenti al pubblico**.
- **File:** nessuna elaborazione lato server oltre a controlli e impronta; nessuna
  anteprima pubblica.

## 7. Collaudo previsto (come Participation)

- **Locale:** test del database (identità, `SET ROLE`, ambiente, interruttore, limiti
  concorrenti, idempotenza, sintetici, cancellazioni), Worker in workerd, browser
  (moduli, errori, nuovi tentativi, telefono).
- **Staging:**
  - nuova migration e nuovo binding Hyperdrive (`mv-staging-contributions`, verify-full)
    con il ruolo del modulo;
  - prova di connettività con il modulo spento;
  - poi i gruppi funzionali e il kill switch;
  - fotografia e ripristino transazionale dei soli dati sintetici.

## 8. Decisioni che ti chiedo

1. **File:** A per la fase 2a e B (R2) come obiettivo? Oppure solo A fino all'hardening?
2. **R2:** posso verificare (senza attivare nulla) se richiede un metodo di pagamento?
3. **Metadati EXIF:** originale intatto e privato (proposta), oppure rimozione nel
   browser?
4. **Durata dei recapiti:** quale periodo?
5. **Email di conferma all'invio:** no (proposta: nessun servizio email, nessuna terza
   parte), oppure sì con un fornitore da scegliere?
6. **Indirizzo di contatto** per le richieste sui dati e sui materiali (oggi `.todo`).
7. **Ricordi senza recapito:** confermi che restano solo materiale di ricerca, mai
   citati?
8. **Limiti iniziali:** per esempio 10 contributi al minuto per l'intero modulo, e nella
   fase 2b 500 MB di caricamenti al giorno. Da tarare.

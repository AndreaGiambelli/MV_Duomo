# Dashboard amministrativa V1: proposta

11 dicembre 2026. **Rimandata a dopo il lancio** (decisione dell'utente, 11 dicembre). La
proposta, D1–D5, il perimetro (§ 1) e il piano (§ 9) sono approvati come riferimento
futuro; **l'implementazione non è autorizzata**. Fino ad allora valgono le procedure
manuali documentate, senza nuove interfacce né infrastrutture. Punto 4 della
roadmap ([checklist](participation-prelaunch-checklist.md) § 3). Riprende i requisiti già
scritti in [backend-contributions-proposal.md](backend-contributions-proposal.md) § 5.

**Che cos'è:** uno strumento operativo privato per **un solo amministratore**. Serve a
leggere e gestire i contributi, a scaricare i contatori di ricerca e a eseguire le pulizie
oggi fatte a mano nell'editor SQL.

**Che cosa non è:**
- non un pannello di analisi: niente grafici né visualizzazioni elaborate;
- non multiutente;
- nessun framework, nessun servizio nuovo, nessun costo.

## 1. Che cosa fa la V1

Perimetro confermato dall'utente l'11 dicembre:

| Area | Funzioni |
|---|---|
| **Contributi** | elenco (50 per pagina, i più recenti prima); dettaglio con testi, recapiti e file; **scaricamento sicuro** di un allegato; **segna come esaminato**; **azzera i recapiti**; **cancellazione protetta**, con la procedura esistente in due tempi (database, KV, rilascio) |
| **Ricerca** | visite giornaliere in una tabella, **filtro per intervallo di date**, **CSV** dei contatori aggregati (`research_analytics.export`) |
| **Sondaggio**, sola lettura | conteggi, percentuali, **CSV** |
| **Manutenzione** | elenco degli orfani e **pulizia protetta**, con la procedura esistente in due tempi |

Una sola pagina HTML, CSS e JS semplice. Niente grafici, design system, framework,
pagina di riepilogo o funzioni accessorie.

**Fuori dalla V1:**
- ricerca testuale, filtri complessi, modifica dei testi, esportazione dei contributi;
- grafici;
- la retention automatica pianificata (B8): Pages non ha attività pianificate e un
  Worker separato sarebbe una risorsa in più. Si decide a parte;
- la notifica e-mail (B13).

## 2. Architettura: nulla di nuovo oltre a una configurazione

```
browser dell'amministratore
   │  Cloudflare Access (solo il tuo account)
   ▼
/admin/                pagina statica: HTML e poco JavaScript, senza dati
/api/admin/*           stesse Pages Functions, modulo «admin»
   │  Hyperdrive «admin» (verify-full, caching off, limite 2)
   ▼
PostgreSQL             ruolo mv_admin: solo le funzioni amministrative elencate
   +
KV CONTRIBUTIONS_FILES binding già esistente: lettura ed eliminazione degli allegati
```

- **Stesso progetto Pages, stesso deployment.** Nessun Worker, dominio o servizio nuovo.
- **Un modulo `admin`** con la struttura dei tre esistenti (`manifest`, `routes`,
  `MV_FEATURES`, binding). È spento finché non viene aggiunto a `MV_FEATURES`.
- **L'unica risorsa nuova è una configurazione Hyperdrive** (`mv-staging-admin`, poi
  quella di produzione), gratuita come le altre tre. I limiti Free sono verificati nel
  § 9.1.
- **La pagina `/admin/`** è un file statico: una tabella, un modulo e i pulsanti, con lo
  stile della pagina esistente. Non contiene dati: li chiede alle API dopo l'accesso. Ha
  `noindex`. Non carica gli script dell'articolo né quelli degli analytics, e non
  conta visite.

## 3. Sicurezza

1. **Cloudflare Access sui percorsi `/admin/*` e `/api/admin/*`** di ogni host del
   progetto: dominio di produzione, alias e URL con hash. Una regola ammette soltanto il
   tuo indirizzo. In staging Access protegge già l'intero host. Si riusa il team Zero
   Trust esistente: nessuna nuova iscrizione o piano.
2. **Verifica del token di Access nel codice**, oltre alla regola. Ogni richiesta ad
   `/api/admin/*` deve portare l'intestazione `Cf-Access-Jwt-Assertion`, con la firma
   verificata sulle chiavi pubbliche del team, l'`aud` dell'applicazione e la scadenza.
   - Si fa con WebCrypto, senza librerie.
   - Se il token manca o non è valido, la risposta è 403, così un errore di copertura di
     Access non apre i dati.
   - **È consigliata:** è il controllo che Cloudflare stessa raccomanda dietro Access.
3. **Ruolo `mv_admin`:**
   - `LOGIN NOINHERIT NOBYPASSRLS`, limite di connessioni 2;
   - `EXECUTE` solo sulle funzioni amministrative, nessun privilegio sulle tabelle;
   - le funzioni verificano `session_user` e il marcatore d'ambiente, come le altre.
   - **Non controllano `operations_enabled`:** la dashboard deve funzionare anche a
     modulo spento, per esempio dopo un kill switch.
4. **Nessun privilegio nuovo ai ruoli pubblici.** I ruoli dei moduli restano «solo
   inserimento». La separazione resta nel database, non solo nel codice.
5. **Richieste:**
   - stessa origine, nessun CORS;
   - le azioni sono `POST` con JSON e controllo di `Origin`;
   - `Cache-Control: no-store`.
   - Gli allegati escono con `Content-Disposition: attachment`,
     `X-Content-Type-Options: nosniff` e il tipo registrato: nessun URL pubblico, nessun
     link firmato.
6. **Log:**
   - solo rotta, azione ed esito a codici chiusi;
   - mai testi, recapiti, nomi di file o contenuti;
   - l'identificativo di un contributo sì: è un UUID senza significato.
7. **Eliminazione:**
   - conferma esplicita nella pagina;
   - nel database con `delete_submission`, poi le chiavi KV, poi il rilascio;
   - se KV fallisce, il contributo resta «in eliminazione» e la manutenzione lo completa.

**Privacy:** la dashboard non raccoglie dati nuovi, ma legge i contributi e i recapiti.
- La lettura di un allegato da KV può lasciarne una copia in cache fuori dall'UE per
  circa 60 secondi: è il limite già annotato in B6, da riportare nell'informativa.
- Nessun cookie oltre a quello di Access, che è dell'amministratore.

## 4. Database: una migration

- ruolo `mv_admin`, marcatore e password come per gli altri ruoli (`migrate.sh`, modulo
  `admin`);
- **letture nuove**, owner e `security definer`:
  - `contributions.admin_list(before, limit)`: solo le colonne dell'elenco;
  - `contributions.admin_get(id)`: dettaglio e file;
  - `research_analytics.admin_export(from, to)` e `admin_visits(days)`;
  - `participation.admin_state(poll)`, che riusa `counts_of`;
- **funzioni già esistenti, ora concesse a `mv_admin`:** `mark_reviewed`,
  `clear_contacts`, `delete_submission`, `orphan_files`, `discard_files`,
  `pending_deletions`, `release_files`;
- nessuna tabella nuova; nessun registro delle azioni nel database, che sarebbe un dato in
  più da custodire. Per un solo amministratore bastano i log a codici chiusi.

## 5. Test e collaudo

- **Unitari:** rotte, verifica del token (valido, scaduto, firma o `aud` sbagliati,
  assente), codici chiusi nei log.
- **Database locale:** privilegi di `mv_admin`, identità, marcatore, nessun accesso dei
  ruoli pubblici alle funzioni amministrative, eliminazione in due tempi.
- **Wrangler locale:** scaricamento di un allegato da KV, intestazioni, `no-store`.
- **Browser:** la pagina con dati sintetici; nessuna richiesta verso altri domini.
- **Staging:**
  - Access su `/admin/*` e `/api/admin/*`;
  - 403 senza token;
  - contributi sintetici da leggere, scaricare ed eliminare;
  - CSV di ricerca;
  - pulizia degli orfani;
  - rollback togliendo `admin` da `MV_FEATURES`.

## 6. Costi e quote

- Poche decine di richieste al giorno, trascurabili sulle quote condivise (B15).
- Letture KV: poche, nel limite Free.
- Nessun servizio a consumo.

## 7. Decisioni da prendere

| # | Domanda | Proposta |
|---|---|---|
| D1 | Un solo ruolo `mv_admin` o uno per modulo (la proposta Contributions diceva `mv_contributions_admin`) | **uno solo**: un amministratore, una configurazione Hyperdrive, privilegi comunque funzione per funzione |
| D2 | Verifica del token di Access nel codice | **sì**: 403 senza token valido |
| D3 | Aree della V1 | **Contributi** indispensabile; **Ricerca**, **Sondaggio** in sola lettura e **Manutenzione** consigliate. Ognuna si può togliere |
| D4 | Eliminazione definitiva dalla dashboard | **sì**, con conferma, nella procedura in due tempi |
| D5 | Indirizzo ammesso da Access | il tuo, impostato da te nella regola di Access; mai nel repository |

## 8. Percorso

1. Decisioni D1–D5.
2. **Locale**, un commit per passo: migration e test del database; modulo `admin` e verifica
   del token; pagina `/admin/` e test nel browser.
3. **Staging**, ogni passo remoto con la tua autorizzazione:
   - migration, ruolo, password;
   - Hyperdrive `mv-staging-admin`;
   - regola di Access sui percorsi;
   - push a modulo spento, poi collaudo con dati sintetici e pulizia.
4. **Produzione** insieme agli altri moduli (B9–B12).

## 9. Limiti verificati e piano d'implementazione (11 dicembre 2026)

### 9.1 Limiti del piano Free (documentazione Cloudflare, lettura dell'11 dicembre)

- **Hyperdrive** ([limits](https://developers.cloudflare.com/hyperdrive/platform/limits/),
  [pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)):
  - incluso nel piano Workers Free;
  - **10 configurazioni per account**. Oggi ne esistono 3 (staging); con `admin` saranno
    4 in staging e 4 in produzione, quindi **8 su 10**;
  - circa 20 connessioni d'origine per configurazione: per `admin` se ne useranno 2;
  - 100.000 query al giorno, azzerate alle 00:00 UTC;
  - oltre un limite, «further operations of that type will fail with an error»: le
    operazioni falliscono. Nessun addebito o passaggio automatico al piano Paid: i limiti
    cambiano solo con un abbonamento Paid sottoscritto.
- **Workers / Pages Functions:** stessa logica, 100.000 richieste al giorno condivise
  (B15). Oltre il limite le richieste falliscono, senza addebiti.
- **Access (Zero Trust):** si riusa il team esistente
  (`mv-duomo-pages.cloudflareaccess.com`). Il numero di utenti del piano Free non
  risulta dalle pagine lette: per un solo utente non conta, ma va confermato nella
  dashboard Zero Trust se si aggiungono persone.
- **Verifica del token**
  ([validating-json](https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/)):
  - intestazione `Cf-Access-Jwt-Assertion`, consigliata rispetto al cookie;
  - firma RS256 con le chiavi di `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`,
    scelta per `kid`. Le chiavi ruotano ogni 6 settimane, quindi si scaricano e non si
    scrivono nel codice;
  - controlli: `iss` uguale al team, `aud` contenente il tag dell'applicazione, `exp`
    futuro, `nbf` non futuro.
- **Copertura di Access**
  ([app paths](https://developers.cloudflare.com/cloudflare-one/policies/access/app-paths/),
  [preview deployments](https://developers.cloudflare.com/pages/configuration/preview-deployments/)):
  - un'applicazione può proteggere un percorso con caratteri jolly, ma `/admin/*` non
    copre `/admin` senza barra: la pagina vive solo in `/admin/`;
  - l'«access policy» delle anteprime di Pages, quella attiva in staging, copre le
    anteprime ma **non** il dominio `*.pages.dev` di produzione né un dominio
    personalizzato.

  **In produzione serve quindi un'applicazione Access dedicata ai percorsi di admin**,
  sul dominio definitivo. Dipende dalla decisione sul dominio, la stessa di B4.

### 9.2 Il controllo che conta è sulle API

La pagina `/admin/` non contiene dati, quindi la vera barriera sono le API:
- ogni `/api/admin/*` risponde **403 senza un token valido**, anche se Access fosse
  configurato male o mancasse su un host;
- in staging e produzione `iss` e `aud` sono obbligatori e diversi per ambiente;
- un'`aud` mancante o errata nella configurazione dà `config_invalid`, con risposta
  chiusa;
- in sviluppo locale le chiavi vengono dai test, mai accettate fuori da `development`.

**Isolamento fra ambienti:** valgono gli stessi controlli dei tre moduli. Host esatto
dello staging, marcatore nel database, `session_user`, Hyperdrive per ambiente, build
consentito solo da `duomo-2026`. In più, l'`aud` del token è diverso per ambiente.

**Nessuna esposizione dalle API pubbliche:**
- le rotte pubbliche non cambiano;
- i ruoli pubblici non ricevono privilegi;
- un test verifica che non possano eseguire le funzioni di admin;
- gli allegati escono solo da `/api/admin/*`.

**Nessuna cache:** `Cache-Control: no-store, private` su ogni risposta di admin, CSV e
allegati compresi; `noindex` sulla pagina.

**Esclusa da Research Analytics:** la pagina `/admin/` non carica `analytics.js` né i
binding. Un test lo verifica.

### 9.3 Piano: tre passi

1. **Locale, commit 1: database.**
   - migration con il ruolo `mv_admin` (limite di connessioni 2) e le letture
     amministrative (§ 4);
   - permessi sulle funzioni esistenti di eliminazione e pulizia, riusate senza
     duplicarle;
   - modulo `admin` in `migrate.sh` e nel provisioning locale;
   - test del database.
2. **Locale, commit 2: rotte e pagina.**
   - modulo `backend/modules/admin/`: verifica del token, rotte, CSV, allegati, log a
     codici chiusi;
   - `functions/api/admin/[[path]].js`;
   - una pagina `admin/index.html` con un solo file JS e un solo file CSS, aggiunti al
     build;
   - test unitari, Wrangler e browser, compresi «403 senza token», `no-store`,
     «nessun analytics» e «ruoli pubblici esclusi»;
   - documentazione.
3. **Staging, ogni passo remoto con la tua autorizzazione:**
   - **tu:** migration, password di `mv_admin`, Hyperdrive `mv-staging-admin` (limite 2),
     tag `aud` dell'«access policy» delle anteprime già attiva. Nessuna nuova
     applicazione Access in staging;
   - **io:** un commit di configurazione Preview (binding, `admin` in `MV_FEATURES`, team
     e `aud`), poi push;
   - **collaudo con dati sintetici:**
     - 403 senza token, dall'URL con hash e con `curl`;
     - lettura, scaricamento, «esaminato», azzeramento dei recapiti, eliminazione e
       pulizia degli orfani;
     - CSV, `no-store`;
     - rollback togliendo `admin` da `MV_FEATURES`;
     - pulizia finale.
   - I contributi sintetici si creano con Contributions acceso per la sola durata della
     prova, con un'autorizzazione separata.

**Produzione:** con B9–B12, dopo la decisione sul dominio: applicazione Access sui
percorsi di admin, la sua `aud`, Hyperdrive `admin` di produzione.

**Dimensione attesa:**
- circa 300 righe di backend, sul modello dei moduli esistenti;
- una pagina con poco JS e CSS;
- una migration;
- test proporzionati.

Nessuna dipendenza nuova: la firma si verifica con WebCrypto.


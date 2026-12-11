# Participation: checklist prima del lancio pubblico

Aggiornata il 4 dicembre 2026, dopo il collaudo in staging
([participation-staging-report.md](participation-staging-report.md)), e il 6 dicembre dopo
quello di Contributions ([contributions-staging-report.md](contributions-staging-report.md)), e l'11 dicembre dopo quello di
Research Analytics ([research-analytics-staging-plan.md](research-analytics-staging-plan.md) § 7). Sostituisce come
riferimento l'elenco della [guida staging](backend-staging-guide.md) («Requisiti
obbligatori»): nessun requisito di quell'elenco è stato tolto.

- **Bloccante:** senza, il sondaggio non va attivato in produzione.
- **Facoltativo:** migliora o semplifica, ma non impedisce il lancio.

## 1. Bloccanti

| # | Requisito | Origine | Stato | Note |
|---|---|---|---|---|
| B1 | Collaudo completo in staging, desktop e telefono | elenco originale (10) | **fatto** il 4 dicembre | 5 gruppi superati |
| B2 | Distinguere `poll_not_open` da `poll_closed` (API e testo della pagina) | collaudo, gruppo 2 | **fatto** il 6 dicembre: pubblicato (`9263b25`) e superato in staging | API `409 poll_not_open`; pagina «Il sondaggio aprirà a breve.», anche dopo il ricaricamento; nessun cookie né scrittura; test unitari e browser B8. Registro: [piano Contributions](backend-contributions-staging-plan.md) § 4.3. La riga dell'invocazione non è stata recuperata dai Real-time logs; verificato dal browser e dal database |
| B3 | Turnstile: configurazione, prova, valutazione privacy, **o** decisione motivata di non usarlo | elenco originale (2) | predisposto lato server, spento | serve la tua decisione; se attivo, nuova chiave e prova in staging |
| B4 | Rate limiting al bordo su `/api/participation/*` | elenco originale (3) | da fare | richiede la decisione sulla zona Cloudflare (dominio); il limite nel database è già atomico |
| B5 | Testi definitivi | elenco originale (4) | approvati con le modifiche del 4 dicembre; il 6 dicembre approvati «L'invio non è disponibile in questo momento.» (modulo spento o kill switch) e «Questo file non è in un formato accettato: JPG, PNG, HEIC o PDF.» | conferma finale, anche del testo di B2 |
| B6 | Audit tecnico e normativo: cookie, informativa, banner-free | elenco originale (5) | da fare | includere `NEL` / `Report-To` di Cloudflare (collaudo, gruppo 1); **Contributions: Workers KV con giurisdizione `eu` conserva gli allegati nell'UE, ma la documentazione dice che i dati «can be cached outside the jurisdiction location» quando un Worker li legge: copie temporanee fuori dall'UE, per la durata della cache (circa 60 secondi, minimo 30). La V1 non legge mai KV; la futura dashboard lo farà solo per l'amministrazione. Da valutare nell'audit e da indicare nell'informativa (dove sono conservati i file), insieme all'eventuale uso di Regional Services** |
| B7 | Backup ed esportazione dei dati di produzione | elenco originale (6) | esportazioni periodiche di database e allegati **provate in staging l'11 dicembre** ([operazioni-amministrative.md](operazioni-amministrative.md) §§ 9–10, 14) | il piano Free non ha backup automatici. **Aperto, pre-lancio:** le esportazioni non sono ancora un backup ripristinabile; serve una **prova minima di ripristino in locale** da quei file (database e allegati), da definire e fare più avanti, senza nuovi strumenti. Aperti anche: limite di righe dell'editor con esportazioni grandi |
| B8 | Retention automatica giornaliera, con esito registrato | elenco originale (1) | **manuale** per il lancio (decisione dell'11 dicembre): procedure in [operazioni-amministrative.md](operazioni-amministrative.md) § 11. Sondaggio (`aggregate_expired`, con controllo d'ambiente) **provato in staging l'11 dicembre**, `results_unchanged: true` | **Aperto:** gli **orfani** di Contributions (§ 11.2, lista esplicita, scarto, KV, rilascio) provati solo in locale; da provare in staging con file vecchi di almeno un giorno, senza forzare le date. Durate di conservazione da decidere con l'informativa (B6). L'automazione resta dopo il lancio |
| B9 | Produzione: le migration (oggi 10) con `migrate.sh` esteso a production, marcatore `production`, password del ruolo con `\password`, Hyperdrive verify-full con la CA del progetto, caching off, limite 5, pepper di produzione diverso | elenco originale (7) | da fare | `migrate.sh` oggi rifiuta production di proposito |
| B10 | Produzione: `nodejs_compat` e configurazione versionata | elenco originale (8) | da fare | se `wrangler.toml` va sul branch `production`, togliere prima la configurazione di staging da `[env.preview]` (il build la rifiuterebbe) |
| B11 | Monitoraggio delle quote Workers e Hyperdrive | elenco originale (9) | da definire | almeno un controllo periodico manuale; con Research Analytics, la procedura di B15 |
| B12 | Prova di connettività in produzione con il sondaggio spento (`suspended`), poi kill switch e ripristino come in staging | collaudo | da fare dopo B9–B10 | stessa procedura della fase 1 |
| B13 | **Contributions: notifica email amministrativa** a ogni contributo salvato (requisito della V1 pubblica, deciso il 4 dicembre) | proposta Contributions § 8 | da fare in preparazione al lancio | dominio con DNS su Cloudflare (decisione condivisa con B4); Email Service; Worker `mv-notify` con binding email, raggiungibile solo tramite service binding; un solo destinatario verificato, fuori dal repository; testo fisso senza dati personali; nessuna coda né nuovo tentativo; il salvataggio non dipende dalla notifica. **Collaudo:** una email per un contributo nuovo, nessuna per un nuovo tentativo con la stessa `submission`, salvataggio riuscito con la notifica che fallisce, testo senza dati personali |
| B14 | **Contributions dal telefono, con file veri:** una **vera fotografia HEIC scattata con iPhone**, caricata da Safari su iPhone (anche con «Formato più compatibile» disattivato), poi una foto JPG da Chrome su Android e un PDF | collaudo Contributions, 6 dicembre | da fare in staging | l'HEIC del collaudo era sintetico: intestazione reale, non una foto. Verificare: tipo dichiarato dal telefono (anche vuoto), riconoscimento `image/heic` dal contenuto, dimensione esatta in PostgreSQL e in KV, file intatto byte per byte (impronta calcolata prima e dopo), foto sopra i 3–4 MB, barra di avanzamento, rete mobile; poi la pulizia in due tempi |
| B15 | **Protezione delle quote condivise** (Workers / Pages Functions 100.000 richieste al giorno, Hyperdrive 100.000 query al giorno, per tutti i moduli insieme) | Research Analytics, 7 dicembre | da preparare prima di accendere Research Analytics in produzione | Research Analytics è il modulo sacrificabile. Il solo kill switch SQL non ferma né le richieste né le query. **Procedura semplice:** (1) prima del lancio, un deployment di riserva identico ma senza `MV_ANALYTICS_MODE`, da usare con il **Rollback** di Pages: vale subito per le pagine caricate da quel momento, mentre le pagine già aperte possono ancora fare i loro 2 invii finché restano aperte; (2) nei primi 14 giorni e nei giorni di picco (stampa, social), controllo quotidiano di richieste e query nel pannello Cloudflare; (3) **oltre il 60%** di una quota a metà giornata: rollback al deployment senza analytics, poi `research_analytics` fuori da `MV_FEATURES` al rilascio successivo, perché gli invii delle pagine ancora aperte ricevano 503 senza consumare query; (4) nota nel registro. Il calo delle richieste è quindi graduale, non istantaneo: per questo la soglia è prudente. Stima: al massimo 2 richieste e 2 query per visita con analytics. **Riferimento dallo staging (11 dicembre, finestra di 6 ore, non un test di carico):** 30 richieste delle Functions, 19 query Hyperdrive di Research Analytics, 0 errori, connessioni al massimo 5 (il limite d'origine), nessun client in attesa: [piano di staging](research-analytics-staging-plan.md) § 3.8 |
| B16 | **Research Analytics: provenienze ampliate per la diffusione pubblica** (elenchi UTM e referrer, `chatgpt.com` → `chatgpt`) e **una proprietà facoltativa non valida non fa perdere la `page_view`** | Research Analytics, collaudo dell'11 dicembre (decisione dell'utente) | **implementato in locale** l'11 dicembre (`f280b49`); **rilascio in staging: 11 dicembre 2026**, deployment `12ca49a8` (push `d8ff3ca..a02d62b` alle 08:09 UTC), **verificato in staging** lo stesso giorno: 16 righe di contatori esattamente attese ([operazioni-amministrative.md](operazioni-amministrative.md) § 14); **rilascio pubblico (produzione): data da registrare**. Le classificazioni valgono dal rilascio in ciascun ambiente; i contatori precedenti non vengono riclassificati | dettaglio sotto. Architettura invariata: solo gli elenchi di `sources.js` e la regola delle proprietà facoltative; nessun valore arbitrario conservato, nessuna nuova dimensione, nessun servizio esterno. I contatori già registrati restano come classificati allora |

### B16 in dettaglio (proposta dell'11 dicembre, implementata in locale lo stesso giorno)

**UTM**, in `backend/modules/research-analytics/sources.js`. Un valore fuori elenco resta `other`.

| Parametro | Oggi | Da aggiungere |
|---|---|---|
| `utm_source` | `newsletter`, `email`, `instagram`, `facebook`, `linkedin`, `x`, `threads`, `bluesky`, `whatsapp`, `telegram`, `qr`, `milanovisibile` | `chatgpt`, `perplexity`, `claude`, `gemini`, `copilot`, `google`, `bing`, `reddit`, `youtube`, `tiktok`, `pinterest`, `mastodon`, `substack`, `stampa`, `corriere`, `repubblica`, `ilpost`, `event`, `partner`; **alias** `chatgpt.com` → `chatgpt` (lo aggiunge ChatGPT ai link: visto nel collaudo iPhone) |
| `utm_medium` | `social`, `email`, `newsletter`, `qr`, `print`, `referral` | `organic`, `ai`, `press`, `event`, `messaging`, `cpc` |
| `utm_campaign` | nessuno | `launch` (le campagne future solo quando pianificate) |
| `utm_content`, `utm_term` | nessuno | invariati |

L'alias è una tabella fissa sul server (`chatgpt.com` → `chatgpt`): nel database arriva
solo l'etichetta.

**Referrer.** La regola resta: un host corrisponde a un dominio se è uguale o ne è un
sottodominio, e vince la **prima** etichetta in elenco. Le etichette specifiche vanno
quindi **prima** di quelle generiche. Etichette nuove, in quest'ordine:

| Etichetta | Domini | Posizione |
|---|---|---|
| `gmail` | `mail.google.com` | **prima di `google`** |
| `google_news` | `news.google.com` | **prima di `google`** |
| `gemini` | `gemini.google.com` | **prima di `google`** |
| `copilot` | `copilot.microsoft.com`, `copilot.cloud.microsoft` | prima di `bing` (domini diversi; Copilot dentro `bing.com` resta `bing`) |
| `brave` | `search.brave.com` | con i motori di ricerca |
| `outlook` | `outlook.live.com`, `outlook.office.com`, `outlook.office365.com`, `safelinks.protection.outlook.com` | con la posta |
| `substack` | `substack.com` (i sottodomini delle newsletter) | con i social; una newsletter su dominio proprio resta `other` |
| `flipboard` | `flipboard.com`, `flip.it` | con i social |
| `corriere` | `corriere.it` (anche `milano.corriere.it`) | testate |
| `repubblica` | `repubblica.it` (anche `milano.repubblica.it`) | testate |
| `ilpost` | `ilpost.it` | testate |
| `sole24ore` | `ilsole24ore.com` | testate |
| `ansa` | `ansa.it` | testate |
| `domus` | `domusweb.it` | riviste |
| `abitare` | `abitare.it` | riviste |
| `artribune` | `artribune.com` | riviste |
| `zero` | `zero.eu` | riviste |
| `urbanfile` | `urbanfile.org` | blog |
| `yesmilano` | `yesmilano.it` | istituzioni |
| `comune_milano` | `comune.milano.it` | istituzioni |
| `polimi` | `polimi.it` | istituzioni |

Note sui domini:
- Gmail e Outlook spesso passano i link da un proprio reindirizzamento
  (`www.google.com/url`, Safe Links). Un clic da Gmail può quindi arrivare come `google`,
  e da Outlook come `outlook` grazie a `safelinks.protection.outlook.com`. Molte app di
  posta non mandano referrer: `none`.
- Da confermare con un clic reale in staging prima del rilascio: Gmail, Outlook, Google
  News, Copilot e Flipboard, dove il referrer dipende dall'app.
- Tutte le etichette rispettano il formato delle chiavi
  (`^[a-z0-9_=;./+-]*$`).
- **Test da aggiungere:** nessun dominio di un'etichetta può coincidere con un dominio
  di un'etichetta precedente, o esserne un sottodominio (che verrebbe catturato prima). Il
  test garantisce l'ordine «specifico prima del generico» a ogni modifica futura.

**Proprietà facoltativa non valida.** Oggi, nella pagina (`track` in `js/analytics.js`) e
sul server (`cleanEvent` in `taxonomy.js`), un valore non valido scarta l'intero evento.
Per `page_view` le proprietà facoltative sono `referrer_host` e i cinque `utm_*`:
- un host oltre 80 caratteri o con caratteri fuori dall'elenco, per esempio un IPv6
  `[::1]`, fa perdere la visita.

**Correzione minima proposta**, nei due punti e solo per le proprietà in `OPTIONAL`: un
valore non valido viene trattato come **assente** (omesso), non come motivo di scarto.
- la visita è contata, con `referrer=none` o senza la riga `utm_*`;
- il valore non valido non viene mai conservato né inviato;
- le proprietà obbligatorie non valide e le proprietà sconosciute scartano ancora
  l'intero evento. La validazione non si indebolisce: cambia solo cosa si perde.

**Test:** un `page_view` con `referrer_host` non valido conta la visita come
`referrer=none`; un `utm_source` non valido non produce righe `utm_source`; un `path`
non valido o una proprietà sconosciuta scartano ancora l'evento; il confronto
pagina/server (RA1) resta allineato.

**Rilascio:** con B16 la tassonomia non cambia versione: gli eventi e le proprietà
sono gli stessi, cambia solo la classificazione sul server e un caso di scarto.

### Decisioni pre-lancio (utente, 11 dicembre 2026)

| Tema | Decisione |
|---|---|
| Dashboard amministrativa | **dopo il lancio**; prima, procedure manuali documentate e provate ([proposta](admin-dashboard-proposal.md)) |
| Dominio | orientamento favorevole al **DNS su Cloudflare**, con la registrazione di `milanovisibile.com` che resta su Aruba. Migrazione DNS e configurazione di produzione **rimandate** a quando il sito sarà vicino alla versione definitiva |
| B4, rate limiting al bordo | **prima del lancio** (richiede il DNS su Cloudflare) |
| B3, Turnstile | **non all'inizio**; da rivalutare in caso di abusi |
| B13, notifica e-mail dei contributi | **dopo il lancio** |
| Moduli al lancio | **tutti e tre**: Participation, Contributions, Research Analytics |
| B16 | **prima del lancio** |
| B7 e B8, backup e retention | **manuali** all'inizio, con procedure documentate |
| Durate di conservazione | da definire nella revisione dell'informativa (B6); nessuna decisione definitiva ora |
| Data di lancio e apertura del sondaggio | nessuna per ora |

## 2. Facoltativi

| # | Proposta | Note |
|---|---|---|
| F1 | Eliminare le anteprime vecchie di `duomo-2026` | non raggiungono il database (controllo dell'host); solo pulizia |
| F2 | `GET /results` solo a sondaggio aperto o chiuso | oggi pubblico anche a sondaggio non ancora aperto; in produzione non ci sono voti prima dell'apertura |
| F3 | Retry automatico lato pagina dopo `rate_limited` (`Retry-After: 60`) | oggi messaggio e nuovo clic manuale |
| F4 | Pausa del progetto Supabase Free: un controllo prima del lancio | il progetto si sospende dopo una settimana di inattività |
| F5 | Allineare Wrangler locale (4.170) e Cloudflare (3.114.17) | oggi entrambi verificati; Wrangler 3 è segnalato come vecchio |
| F6 | Controllo d'identità per `contributions.ping()` e `research_analytics.ping()` | **fatto**: migration 8 (Contributions) e `20261207090000` (Research Analytics) |

## 3. Roadmap decisa (4 dicembre 2026)

Ordine scelto dall'utente. Nessuna configurazione di produzione prima del punto 6.
Tutti i requisiti di questa checklist restano validi.

1. **Consolidamento di Participation e correzione B2.** Push dei commit del collaudo
   fatto (`5909421`, deployment `f1c81843`); B2 preparato in locale (codice
   `poll_not_open`, test B8).
2. **Contributions: implementazione e collaudo.** **Collaudo in staging superato** il 6
   dicembre ([report](contributions-staging-report.md)); B2 superato in staging lo stesso
   giorno; resta la prova dal telefono (B14). V1 con KV `eu`;
   piano di staging in [backend-contributions-staging-plan.md](backend-contributions-staging-plan.md). Prima una proposta architetturale da
   discutere ([backend-contributions-proposal.md](backend-contributions-proposal.md)),
   nessuna implementazione prima della decisione.
3. **Research Analytics: implementazione e collaudo.** Proposta minima approvata il 7
   dicembre ([research-analytics-proposal.md](research-analytics-proposal.md)); V1
   implementata in locale ([research-analytics.md](research-analytics.md)); **collaudo
   in staging superato e chiuso l'11 dicembre**
   ([research-analytics-staging-plan.md](research-analytics-staging-plan.md) § 7). Prima
   del lancio: B16 e B15.
4. **Dashboard amministrativa: rimandata a dopo il lancio** (11 dicembre). Proposta
   approvata come riferimento futuro, implementazione non autorizzata
   ([admin-dashboard-proposal.md](admin-dashboard-proposal.md)). Prima del lancio bastano
   procedure manuali documentate e provate per: risultati del sondaggio, contributi e
   allegati, cancellazioni e richieste privacy, esportazione dei contatori. **Scritte e
   provate in staging l'11 dicembre**
   ([operazioni-amministrative.md](operazioni-amministrative.md), esito nel § 14);
   restano aperti gli orfani in staging e la prova di ripristino (B7, B8).
5. **Hardening trasversale dei tre moduli:** Turnstile (B3), rate limiting al bordo (B4),
   privacy e audit (B6), backup (B7), retention automatica (B8), monitoraggio (B11).
6. **Configurazione e collaudo di produzione** (B9, B10, B12).
7. **Pubblicazione.**

Ogni passo con effetti remoti richiede un'autorizzazione separata. Ogni modulo nuovo
segue la checklist di [backend-lessons.md](backend-lessons.md) § 7 e lo stesso metodo di
collaudo in staging.

# Participation: checklist prima del lancio pubblico

Aggiornata il 4 dicembre 2026, dopo il collaudo in staging
([participation-staging-report.md](participation-staging-report.md)). Sostituisce come
riferimento l'elenco della [guida staging](backend-staging-guide.md) («Requisiti
obbligatori»): nessun requisito di quell'elenco è stato tolto.

- **Bloccante:** senza, il sondaggio non va attivato in produzione.
- **Facoltativo:** migliora o semplifica, ma non impedisce il lancio.

## 1. Bloccanti

| # | Requisito | Origine | Stato | Note |
|---|---|---|---|---|
| B1 | Collaudo completo in staging, desktop e telefono | elenco originale (10) | **fatto** il 4 dicembre | 5 gruppi superati |
| B2 | Distinguere `poll_not_open` da `poll_closed` (API e testo della pagina) | collaudo, gruppo 2 | **preparato in locale** il 4 dicembre | API `409 poll_not_open`; pagina «Il sondaggio aprirà a breve.»; test unitari e browser B8 (pagina aperta, poi stato cambiato); da pubblicare e provare in staging |
| B3 | Turnstile: configurazione, prova, valutazione privacy, **o** decisione motivata di non usarlo | elenco originale (2) | predisposto lato server, spento | serve la tua decisione; se attivo, nuova chiave e prova in staging |
| B4 | Rate limiting al bordo su `/api/participation/*` | elenco originale (3) | da fare | richiede la decisione sulla zona Cloudflare (dominio); il limite nel database è già atomico |
| B5 | Testi definitivi | elenco originale (4) | approvati con le modifiche del 4 dicembre | conferma finale, anche del nuovo testo di B2 |
| B6 | Audit tecnico e normativo: cookie, informativa, banner-free | elenco originale (5) | da fare | includere `NEL` / `Report-To` di Cloudflare (collaudo, gruppo 1); **Contributions: Workers KV con giurisdizione `eu` conserva gli allegati nell'UE, ma la documentazione dice che i dati «can be cached outside the jurisdiction location» quando un Worker li legge: copie temporanee fuori dall'UE, per la durata della cache (circa 60 secondi, minimo 30). La V1 non legge mai KV; la futura dashboard lo farà solo per l'amministrazione. Da valutare nell'audit e da indicare nell'informativa (dove sono conservati i file), insieme all'eventuale uso di Regional Services** |
| B7 | Backup ed esportazione dei dati di produzione | elenco originale (6) | strategia scritta | il piano Free non ha backup automatici |
| B8 | Retention automatica giornaliera, con esito registrato | elenco originale (1) | operazione pronta e collaudata (gruppo 4) | da decidere come pianificarla |
| B9 | Produzione: 7 migration con `migrate.sh` esteso a production, marcatore `production`, password del ruolo con `\password`, Hyperdrive verify-full con la CA del progetto, caching off, limite 5, pepper di produzione diverso | elenco originale (7) | da fare | `migrate.sh` oggi rifiuta production di proposito |
| B10 | Produzione: `nodejs_compat` e configurazione versionata | elenco originale (8) | da fare | se `wrangler.toml` va sul branch `production`, togliere prima la configurazione di staging da `[env.preview]` (il build la rifiuterebbe) |
| B11 | Monitoraggio delle quote Workers e Hyperdrive | elenco originale (9) | da definire | almeno un controllo periodico manuale |
| B12 | Prova di connettività in produzione con il sondaggio spento (`suspended`), poi kill switch e ripristino come in staging | collaudo | da fare dopo B9–B10 | stessa procedura della fase 1 |
| B13 | **Contributions: notifica email amministrativa** a ogni contributo salvato (requisito della V1 pubblica, deciso il 4 dicembre) | proposta Contributions § 8 | da fare in preparazione al lancio | dominio con DNS su Cloudflare (decisione condivisa con B4); Email Service; Worker `mv-notify` con binding email, raggiungibile solo tramite service binding; un solo destinatario verificato, fuori dal repository; testo fisso senza dati personali; nessuna coda né nuovo tentativo; il salvataggio non dipende dalla notifica. **Collaudo:** una email per un contributo nuovo, nessuna per un nuovo tentativo con la stessa `submission`, salvataggio riuscito con la notifica che fallisce, testo senza dati personali |

## 2. Facoltativi

| # | Proposta | Note |
|---|---|---|
| F1 | Eliminare le anteprime vecchie di `duomo-2026` | non raggiungono il database (controllo dell'host); solo pulizia |
| F2 | `GET /results` solo a sondaggio aperto o chiuso | oggi pubblico anche a sondaggio non ancora aperto; in produzione non ci sono voti prima dell'apertura |
| F3 | Retry automatico lato pagina dopo `rate_limited` (`Retry-After: 60`) | oggi messaggio e nuovo clic manuale |
| F4 | Pausa del progetto Supabase Free: un controllo prima del lancio | il progetto si sospende dopo una settimana di inattività |
| F5 | Allineare Wrangler locale (4.170) e Cloudflare (3.114.17) | oggi entrambi verificati; Wrangler 3 è segnalato come vecchio |
| F6 | Controllo d'identità per `contributions.ping()` e `research_analytics.ping()` | obbligatorio alla prima migration applicativa di quei moduli, non prima |

## 3. Roadmap decisa (4 dicembre 2026)

Ordine scelto dall'utente. Nessuna configurazione di produzione prima del punto 6.
Tutti i requisiti di questa checklist restano validi.

1. **Consolidamento di Participation e correzione B2.** Push dei commit del collaudo
   fatto (`5909421`, deployment `f1c81843`); B2 preparato in locale (codice
   `poll_not_open`, test B8).
2. **Contributions: implementazione e collaudo.** V1 implementata in locale (KV `eu`);
   piano di staging in [backend-contributions-staging-plan.md](backend-contributions-staging-plan.md). Prima una proposta architetturale da
   discutere ([backend-contributions-proposal.md](backend-contributions-proposal.md)),
   nessuna implementazione prima della decisione.
3. **Research Analytics: implementazione e collaudo.**
4. **Dashboard amministrativa.**
5. **Hardening trasversale dei tre moduli:** Turnstile (B3), rate limiting al bordo (B4),
   privacy e audit (B6), backup (B7), retention automatica (B8), monitoraggio (B11).
6. **Configurazione e collaudo di produzione** (B9, B10, B12).
7. **Pubblicazione.**

Ogni passo con effetti remoti richiede un'autorizzazione separata. Ogni modulo nuovo
segue la checklist di [backend-lessons.md](backend-lessons.md) § 7 e lo stesso metodo di
collaudo in staging.

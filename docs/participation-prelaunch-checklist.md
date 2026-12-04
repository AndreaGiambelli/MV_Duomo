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
| B2 | Distinguere `poll_not_open` da `poll_closed` (API e testo della pagina) | collaudo, gruppo 2 | da fare | piccola modifica a `routes.js`, `participation-service.js`, `participation.js` e ai test |
| B3 | Turnstile: configurazione, prova, valutazione privacy, **o** decisione motivata di non usarlo | elenco originale (2) | predisposto lato server, spento | serve la tua decisione; se attivo, nuova chiave e prova in staging |
| B4 | Rate limiting al bordo su `/api/participation/*` | elenco originale (3) | da fare | richiede la decisione sulla zona Cloudflare (dominio); il limite nel database è già atomico |
| B5 | Testi definitivi | elenco originale (4) | approvati con le modifiche del 4 dicembre | conferma finale, anche del nuovo testo di B2 |
| B6 | Audit tecnico e normativo: cookie, informativa, banner-free | elenco originale (5) | da fare | includere `NEL` / `Report-To` di Cloudflare (collaudo, gruppo 1) |
| B7 | Backup ed esportazione dei dati di produzione | elenco originale (6) | strategia scritta | il piano Free non ha backup automatici |
| B8 | Retention automatica giornaliera, con esito registrato | elenco originale (1) | operazione pronta e collaudata (gruppo 4) | da decidere come pianificarla |
| B9 | Produzione: 7 migration con `migrate.sh` esteso a production, marcatore `production`, password del ruolo con `\password`, Hyperdrive verify-full con la CA del progetto, caching off, limite 5, pepper di produzione diverso | elenco originale (7) | da fare | `migrate.sh` oggi rifiuta production di proposito |
| B10 | Produzione: `nodejs_compat` e configurazione versionata | elenco originale (8) | da fare | se `wrangler.toml` va sul branch `production`, togliere prima la configurazione di staging da `[env.preview]` (il build la rifiuterebbe) |
| B11 | Monitoraggio delle quote Workers e Hyperdrive | elenco originale (9) | da definire | almeno un controllo periodico manuale |
| B12 | Prova di connettività in produzione con il sondaggio spento (`suspended`), poi kill switch e ripristino come in staging | collaudo | da fare dopo B9–B10 | stessa procedura della fase 1 |

## 2. Facoltativi

| # | Proposta | Note |
|---|---|---|
| F1 | Eliminare le anteprime vecchie di `duomo-2026` | non raggiungono il database (controllo dell'host); solo pulizia |
| F2 | `GET /results` solo a sondaggio aperto o chiuso | oggi pubblico anche a sondaggio non ancora aperto; in produzione non ci sono voti prima dell'apertura |
| F3 | Retry automatico lato pagina dopo `rate_limited` (`Retry-After: 60`) | oggi messaggio e nuovo clic manuale |
| F4 | Pausa del progetto Supabase Free: un controllo prima del lancio | il progetto si sospende dopo una settimana di inattività |
| F5 | Allineare Wrangler locale (4.170) e Cloudflare (3.114.17) | oggi entrambi verificati; Wrangler 3 è segnalato come vecchio |
| F6 | Controllo d'identità per `contributions.ping()` e `research_analytics.ping()` | obbligatorio alla prima migration applicativa di quei moduli, non prima |

## 3. Piano della prossima fase del backend

In ordine, ogni passo con autorizzazione separata:

1. **Pubblicare i commit locali** di `duomo-2026`: la migration 7 è già sullo staging ma
   non su `origin`. Il deploy che ne risulta cambia solo la documentazione e i test: il
   codice del Worker resta quello di `7dfcda2`.
2. **B2** (`poll_not_open`): modifica locale con test, poi push e verifica in staging
   (`--enable` breve, stato «non ancora aperto», `--disable`, pulizia).
3. **Decisioni:** B3 (Turnstile) e B4 (rate limiting al bordo, dominio). Determinano se
   servono altre modifiche al codice.
4. **B6–B8:** audit, backup, retention pianificata. Sono documenti e procedure, pochi
   cambiamenti al codice.
5. **Produzione (B9–B12):**
   - progetto e Hyperdrive di produzione;
   - `migrate.sh` esteso a production, con le stesse protezioni (identità del
     bersaglio, conferma, verify-full);
   - configurazione di produzione versionata;
   - prova di connettività con il sondaggio spento.

   L'attivazione pubblica è una decisione a parte.
6. **Contributions** (non prima di aver chiuso 1–5, salvo tua diversa decisione): privacy
   by design, poi schema e migration con la checklist di
   [backend-lessons.md](backend-lessons.md) § 7, poi collaudo in staging con lo stesso
   metodo.

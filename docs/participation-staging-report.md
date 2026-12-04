# Participation: report conclusivo del collaudo in staging

Periodo: 3–4 dicembre 2026. Modulo: Participation (sondaggio «Riaccendere le insegne»).
Ambiente: staging `mv-duomo-staging` (Supabase, `eu-central-1`) dietro Cloudflare Access,
anteprima `duomo-2026` di Pages. Produzione mai toccata.

Dettaglio passo per passo: [backend-staging-guide.md](backend-staging-guide.md) § 12–13.
Requisiti prima del lancio:
[participation-prelaunch-checklist.md](participation-prelaunch-checklist.md). Lezioni
riutilizzabili: [backend-lessons.md](backend-lessons.md).

## 1. Esito in breve

Il sondaggio funziona da capo a fondo nello staging, con dati solo sintetici: lettura,
voto, deduplicazione, soglia, stati, limite di scrittura, retention, kill switch e
ripristino. Tutti i 5 gruppi di collaudo sono superati. Il collaudo ha trovato **due
difetti reali**, invisibili ai test locali, entrambi corretti e verificati in remoto:

1. **identità del login dietro Hyperdrive** (commit B, migration 6);
2. **limite di scrittura non atomico** (migration 7).

Lo staging è tornato esattamente allo stato iniziale, con l'interruttore spento.

## 2. Architettura collaudata

```
browser (Access) → Pages duomo-2026 (Functions, Worker)
   → controlli: Access · host esatto MV_STAGING_HOST · MV_ENV=staging · binding Hyperdrive
   → Hyperdrive mv-staging-participation (caching off, max 5, TLS verify-full, CA del progetto)
   → PostgreSQL db.<ref>.supabase.co, login mv_participation_backend
   → funzioni SECURITY DEFINER: identità (session_user) → marcatore staging → interruttore → dati
```

| Componente | Stato finale |
|---|---|
| Supabase staging | 7 migration; marcatore `staging`; `operations_enabled = false`; nessun dato; SSL enforcement |
| Hyperdrive | invariato dalla creazione: verify-full, caching off, 5 connessioni |
| Pages | `duomo-2026` a `7dfcda2` (deployment `396e8415`), pagina in modalità live, sondaggio spento dal database; branch control: `duomo-2026`, `lab-facciata` |
| Secret | solo `PARTICIPATION_PEPPER` in Preview |
| Access | attivo su alias e URL con hash, pagine, asset e API |
| Produzione | invariata (nessun binding, nessuna feature, nessun secret Participation) |

## 3. Cronologia

| Data e ora | Passo | Esito |
|---|---|---|
| 3–4 dic | correzioni a `migrate.sh` (sola lettura, argomenti Docker/psql, verify-full, host del pooler, password fuori dall'ambiente) | test M1–M8, R1–R7 |
| 4 dic mattina | progetto staging, 5 migration, Hyperdrive verify-full, CA caricata | utente |
| 4 dic | commit A: binding Preview, controllo dell'host e del branch nel build | deploy `707ae1f1` |
| 4 dic | **fase 1, primo tentativo:** `participation_binding_wrong_role` | fallito senza effetti |
| 4 dic | commit B + migration 6 (identità in PostgreSQL) | deploy `409d9ea7` |
| 4 dic 12:39 | **fase 1, secondo tentativo:** `suspended` dal database, 29 ms | superato |
| 4 dic | commit C (pagina live solo da `duomo-2026`) | deploy `396e8415`, `poll: live` |
| 4 dic | `--enable`, primo voto remoto | superato |
| 4 dic | gruppi 1–3; test 7 trova il limite non atomico | 7 su 5 accettati |
| 4 dic | migration 7, retest | 5 accettati, 5 rifiutati (429) |
| 4 dic | gruppi 4–5, `--disable`, pulizia | stato iniziale ripristinato |

## 4. Risultati per gruppo

| Gruppo | Verifiche | Esito |
|---|---|---|
| Fase 1 | catena Worker → Hyperdrive → TLS → login → marcatore; isolamento dell'URL con hash; forma del binding remoto | superato: utente **opaco**, host `<32 hex>.hyperdrive.local` |
| 1. Cookie, storage, privacy | nessun cookie prima del voto; `mv_poll` HttpOnly, Secure, SameSite=Strict, Path `/api/participation`, 90 giorni; storage vuoti; nessuna terza parte; Safari su iPhone | superato |
| 2. Soglia e stati | 20 risposte → risultati (30/30/20/20); chiuso (409, risultati visibili); non ancora aperto (testo giusto, 409) | superato, con un'osservazione (§ 6) |
| 3. Invio e concorrenza | doppio clic; rete lenta e assente; risposta persa con la stessa `submission`; deduplicazione tramite cookie; 10 voti paralleli (+10); 10 copie dello stesso invio (+1); 5 connessioni TLS 1.3; limite di scrittura | superato dopo la migration 7 |
| 4. Retention | 50 voti scaduti aggregati, conteggi invariati, 0 chiavi scadute, aggregati sintetici, seconda esecuzione senza effetti; pagina 31/27/22/20 (resti maggiori) | superato |
| 5. Kill switch e ripristino | blocco immediato della pagina già aperta e del pool; nessuna scrittura; pulizia transazionale; fotografia finale = iniziale | superato |

Dati di collaudo: al massimo 98 voti, **tutti sintetici** (classificazione del database),
**0 reali** in ogni verifica. Tutti cancellati alla fine.

## 5. Anomalie trovate e risolte

| # | Anomalia | Causa | Correzione | Verifica |
|---|---|---|---|---|
| 1 | `migrate.sh --check` scriveva DDL prima della conferma; argomenti di `psql` passati a Docker; TLS solo `require`; host del pooler composto; password nell'ambiente del container; `--enable` a zero righe dava successo | script scritto senza un bersaglio remoto reale | sola lettura vera, argomenti separati, verify-full, host dalla dashboard, password su stdin, controllo delle righe | test con Docker simulato; poi uso reale |
| 2 | binding rifiutato in remoto (`participation_binding_wrong_role`) | dietro Hyperdrive `user`/`host` del binding sono del **proxy**, non dell'origine; in locale Wrangler passa i valori reali | identità verificata da PostgreSQL (`session_user`, migration 6); Worker stretto solo in development; diagnostica `binding_shape` | fase 1 superata; test I1–I7 |
| 3 | limite di scrittura superato (7 su 5) | lettura del contatore, scrittura e aumento in tre passi non atomici | migration 7: un solo upsert condizionato; senza posto, voto cancellato nella stessa transazione | C1 fallisce prima e passa dopo (20 round); retest remoto 5/5 |
| 4 | test 4.1: inserimento eseguito due volte | operazione manuale | attese ricalcolate (50 voti scaduti) | conti verificati |
| 5 | test 5: un voto in più del previsto (25 invece di 24) | probabile invio aggiuntivo durante i test di rete | nessuna (comportamento corretto: ogni pagina senza cookie è un votante nuovo) | conteggi verificati dall'utente |

## 6. Questioni aperte

| Questione | Dove | Proposta |
|---|---|---|
| `poll_not_open` restituito come `poll_closed` | API e pagina | **bloccante**: codice distinto e testo «Il sondaggio aprirà a breve.» |
| intestazioni `NEL` / `Report-To` aggiunte da Cloudflare | privacy | da valutare nell'audit (requisito 5) |
| `GET /results` pubblico anche a sondaggio non ancora aperto | API | coerente col disegno; da confermare |
| Turnstile spento | antiabuso | decisione e valutazione privacy (requisito 2) |
| rate limiting al bordo | antiabuso | decisione sulla zona Cloudflare (requisito 3) |
| ruoli `ping` di Contributions e Research Analytics senza controllo d'identità | moduli futuri | alla loro prima migration applicativa |
| anteprime vecchie di `duomo-2026` | Pages | non raggiungono il database (controllo dell'host); eliminazione facoltativa |
| `fix/svg-rendering-compatibility`, `lab-facciata` | branch | non vanno fusi con `duomo-2026` senza rimuovere la configurazione di staging (il build lo rifiuterebbe) |
| commit del collaudo | repository | pubblicati il 4 dicembre (`5909421`) |

## 7. Cosa non è stato collaudato

- La produzione: nessun progetto, binding o secret di produzione.
- Turnstile e rate limiting al bordo: spenti per decisione.
- Carico oltre la concorrenza moderata (piano gratuito).
- Retention automatica: solo l'operazione manuale.
- Pausa del progetto Supabase Free dopo una settimana di inattività.

## 8. Prossima fase

Roadmap decisa il 4 dicembre: [participation-prelaunch-checklist.md](participation-prelaunch-checklist.md)
§ 3. Prima il consolidamento di Participation (B2), poi Contributions, Research
Analytics, dashboard amministrativa, hardening, produzione, pubblicazione.

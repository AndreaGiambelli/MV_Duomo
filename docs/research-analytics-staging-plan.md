# Research Analytics: piano di staging

## Stato (11 dicembre 2026): collaudo chiuso

**Collaudo di Research Analytics in staging superato e chiuso l'11 dicembre 2026**
(deployment `f7a81aa2`). Contatori di prova cancellati; tutti e tre i moduli spenti
(`staging false`); limite di chiavi 3000. Riepilogo, limiti e punti aperti nel § 7.


| Passo | Stato |
|---|---|
| R1–R4 | **fatti** (utente): 10 migration applicate, nessuna in sospeso; i tre moduli `staging (disabled)`; password di `mv_research_analytics_backend` impostata; Hyperdrive `mv-staging-research-analytics`, id `0cad4c495af343ce9df16363b6e67a62` (verify-full con `mv-supabase-staging-ca`, caching off, limite d'origine 5) |
| § 2 configurazione | commit di `[env.preview]` in `wrangler.toml`: terzo binding, `MV_FEATURES` con `research_analytics`, `MV_ANALYTICS_MODE = "server"`; `[env.production]` invariato |
| § 3.1 connettività a interruttore spento, primo tentativo | **non superato** il 10 dicembre (deployment `21a91d26`): `config_invalid` con `*_binding_not_hyperdrive` per tutti e tre i moduli, `hostShape: other`, nessuna query. Causa: il formato non documentato dell'host Hyperdrive è cambiato (non più `*.hyperdrive.local`); il nostro codice era invariato. Correzione `ba3251a`: il controllo usa l'interfaccia ufficiale del binding (`connect()` e i campi) |
| § 3.1 connettività a interruttore spento | **superata** il 10 dicembre (deployment `27c669cd`). Dall'alias, alle 07:23:39 UTC: Participation, Contributions e Research Analytics → 503, con `*_blocked` / **`suspended`** nei log (121, 71 e 119 ms: la catena Worker → Hyperdrive → login → marcatore fino al database); nessun `config_invalid`. URL con hash: `staging_host_mismatch`, 0 ms, nessuna query. SQL (utente): moduli `staging false`, nessuna scrittura, privilegi corretti, `wrong_identity` da `postgres`, TLS sulle connessioni dei ruoli. Diagnostica temporanea `hostForm` (tutti e tre i binding): `labels=3;local=n;internal=n;hyperdrive=n;hex32=y;ip240=n`, poi rimossa |
| smoke test dopo `02207a3` | deployment `f7a81aa2`, 10 dicembre 07:37:06 UTC: i tre moduli → 503 in 241, 99 e 108 ms, a interruttori spenti |
| § 3.2 accensione | **fatta** l'11 dicembre (utente), dopo aver verificato i tre moduli spenti e i contatori a zero. Participation e Contributions restano spenti |
| § 3.3 visita da desktop | **superata** l'11 dicembre su `f7a81aa2` (dettagli sotto la tabella) |
| § 3.4 visita da iPhone | **superata** l'11 dicembre su `f7a81aa2`, con due caricamenti della pagina (dettagli sotto) |
| § 3.4b e § 3.5 contributi, rifiuti, riduzioni (via API) | **superati** l'11 dicembre su `f7a81aa2` (dettagli sotto) |
| § 3.6 limite di chiavi | **superato** l'11 dicembre: limite abbassato a 33 con 30 righe; 7 lotti di una chiave ciascuno (06:42:42–43 UTC), tutti 204. Risultato: `ra-test-1`–`3` righe nuove (31–33); `ra-test-4` e `ra-test-5` in `sign_inspect` / `overflow` = 2 (riga 34, il margine morbido di una riga `overflow` per nome d'evento); `ra-test-1` già visto → 2, non `overflow`; `section_view` copertina esistente 2 → 3. Nessuna riga per `ra-test-4`/`5`. Limite ripristinato: `staging true 3000` (utente) |
| § 3.7 kill switch a pagina aperta | **superato** l'11 dicembre, **senza la verifica dei log** (dettagli sotto) |
| § 3.8 quote | **superato** l'11 dicembre (dettagli sotto); numeri di riferimento per B15 |
| § 4 pulizia | **fatta** l'11 dicembre (utente), dopo aver confermato i controlli preliminari: blocco del § 4 eseguito, risultato `0 \| staging false 3000` (nessuna riga, marcatore staging, interruttore spento, limite 3000). Research Analytics resta **spento**; Participation e Contributions spenti. Collaudo di staging concluso |

**Esito del § 3.3 (11 dicembre 2026, browser integrato dell'app Claude, alias `duomo-2026`):**
- **Preparazione.** La scheda caricata prima dell'accensione aveva ancora i suoi invii:
  vi è stato disattivato `sendBeacon` prima di ricaricarla, così la sua uscita non ha
  contato. Pagina nuova caricata da zero, build `?v=26f9cc9847`, modalità `server`.
- **Invii.** Due, entrambi **204**:
  - 06:06:36 UTC, 239 ms, con `page_view`;
  - 06:07:05 UTC, 105 ms, con `v: "1.1"`, solo `v` ed `events`, 4 eventi (`section_view`
    e `section_time` di copertina e introduzione).

  Nessun invio durante 30 s di lettura. Altri due nascondimenti dopo poesia e facciata:
  nessun invio (limite di 2).
- **Privacy.** Nessun cookie; `localStorage`, `sessionStorage`, IndexedDB e Cache Storage
  vuoti; nessuna richiesta verso altri domini; nessun registro di eventi nella pagina;
  nessun errore di script da questa build.
- **Contatori (utente), 9 righe, `day` = 2026-12-11:**
  - `page_view`: chiave vuota, `device=tablet`, `path=/le-luci-in-duomo/`,
    `reduced_motion=false`, `referrer=none`, tutte a 1;
  - `section_view` copertina 1, introduzione 1;
  - `section_time` copertina n=1, 11 s; introduzione n=1, 19 s.

  Nessuna duplicazione, nessun altro evento.
- **`device=tablet` invece di `desktop`.** È corretto per la regola: `innerWidth` era 722 px,
  nella fascia 720–1099. Il riquadro del browser integrato è una colonna stretta (schermo
  1512 px, puntatore fine, nessun tocco). Nessuna modifica al codice; il limite è
  descritto in [research-analytics.md](research-analytics.md) § 5.
- **Limiti del browser integrato:**
  - cambiare scheda non nasconde la pagina (`visibilityState` resta `visible`). Il secondo
    nascondimento è stato quindi simulato come nel test locale BA1, forzando
    `visibilityState` e lanciando `visibilitychange`: il codice di invio è quello reale,
    non lo è l'evento del sistema;
  - il primo invio è nato da un nascondimento reale: la pagina era stata caricata a
    riquadro nascosto, poi mostrato. Il suo corpo non è stato osservato: era già partito
    prima che si potesse leggerlo. Il suo contenuto risulta dai contatori;
  - la console conserva anche la storia delle pagine precedenti. L'unico `Uncaught`
    (`file is not defined`) viene dalla build vecchia `?v=52bcdac68b`, già corretta in
    `104c6c4`.

  Il nascondimento reale del sistema si prova sull'iPhone (§ 3.4).

**Esito del § 3.4 (11 dicembre 2026, Safari su iPhone reale, dietro Access):**
- **Preparazione.** Vecchie schede del sito chiuse prima della prova; contatori invariati
  (le 9 righe del § 3.3).
- **Svolgimento.** Dopo la prima parte della visita (copertina, introduzione) Safari è
  stato **chiuso del tutto** invece di passare a un'altra app, poi riaperto: Safari ha
  ripristinato la scheda **ricaricando la pagina** alla posizione salvata
  (introduzione). Poi foto iniziali, poesia, chiusura della scheda.
- **Invii (Real-time logs, utente).** Entrambi **204**; l'intestazione `referer`
  dell'invio portava l'indirizzo della pagina con `?utm_source=chatgpt.com`: il link era
  stato aperto da lì.
- **Contatori, differenza dall'iPhone:**
  - `page_view` +2: chiave vuota, `path`, `reduced_motion=false`, `device=phone` (riga nuova);
  - `referrer=other` 2, nuova: il ritorno dal login di Access, conservato da Safari nel
    ripristino;
  - `utm_source=other` 2, nuova: `chatgpt.com` non era in elenco, quindi `other` è
    corretto (B16 lo aggiunge come alias di `chatgpt`);
  - `section_view`: copertina +1, introduzione +2, foto iniziali 1, poesia 1;
  - `section_time`: copertina +1 pezzo (43 s), introduzione +2 pezzi (19 s), foto iniziali
    1 (2 s), poesia 1 (29 s).
- **Lettura.** Due caricamenti, quindi due visite, come da definizione (§ 5 della
  [guida](research-analytics.md)). **Nessuna duplicazione:**
  - un lotto contato due volte avrebbe dato copertina +2 e `section_time` copertina con
    n=3, invece di n=2;
  - la pagina ripristinata, aperta sull'introduzione, non ha rivisto la copertina.

  Prova di `sendBeacon` su iOS: superata, per l'uscita dall'app e per la chiusura della
  scheda.
- **Nessuna modifica al codice.** Le provenienze ampliate e la regola delle proprietà
  facoltative sono registrate come B16 nella
  [checklist pre-lancio](participation-prelaunch-checklist.md).

**Esito dei §§ 3.4b e 3.5 (11 dicembre 2026, via API dalla scheda dell'alias):**
- **Rifiutati prima del database, senza cookie:**
  - 400: `v: "1.0"`, `v` assente, 101 eventi, campo in più (`visitor`), corpo non JSON,
    `events` non array;
  - 415: tipo di modulo HTML; 413: oltre 16 KB; 405: `GET`.

  Nota senza correzione: il testo del 415 dice «must be application/json» anche se qui è
  accettato `text/plain` (testo comune di `readJson`).
- **Lotto di soli eventi da scartare → 204 in 16 ms, nessuna chiamata al database.**
  Conteneva:
  - `contrib_submit` con `2-5`, `contrib_file` con un nome di file, con `corrupt` e senza
    `outcome`;
  - un evento inventato;
  - `page_view` con un campo `email`, `page_view` con `utm_source` simile a un indirizzo
    (caso di B16: oggi si perde la visita);
  - `section_time` di 90.000 s, `poll_result` sconosciuto.
- **Contributi (§ 3.4b) → 204.** 6 eventi validi, 2 scartati:
  - `contrib_file|outcome=ok` 2, `contrib_file|outcome=unsupported` 1;
  - `contrib_submit|files=2;mode=caricamento;path=materiale` 1;
  - `contrib_open|path=materiale` 1, `contrib_result|outcome=ok;path=materiale` 1.
- **Provenienze → 204.** Un `page_view` con valori sconosciuti
  (`www.example-news.org`, `chatgpt.com`, `banana`, `launch`, `abc`, `xyz`): tutti
  `other`, nessuno conservato. Uno con valori in elenco: `referrer=instagram`,
  `utm_source=newsletter`, `utm_medium=email`.
- **Contatori (utente):** la tabella completa corrisponde riga per riga, 30 righe;
  `30 | 6 | 5 | 9 | 5 | 0` (righe, eventi dei contributi, visite, righe UTM, righe
  referrer, righe di altro giorno o versione). Nessun valore arbitrario conservato.
- **Correzione per la prossima volta:** la query di controllo delle «perdite» usava
  `foto` e avrebbe preso anche la riga legittima `section=foto-iniziali`. Va usato
  `foto\.|foto-mario`, oppure va verificata la tabella intera, come è stato fatto.

**Esito del § 3.7 (11 dicembre 2026):**
- **Preparazione.** Pagina dell'alias caricata da zero alle 06:47:43 UTC, a modulo acceso,
  con lettura fino all'introduzione e nessun invio.

  Prima c'erano stati invii accettati, tutti **prima** dello spegnimento:
  - la chiusura accidentale del browser integrato;
  - una riapertura a riquadro nascosto, con un invio reale alle 06:47:34, 204.

  Per questo la fotografia di riferimento è stata presa dopo lo spegnimento.
- **Spegnimento (utente):** `--disable --module research_analytics`. Fotografia:
  `staging false 3000 | 34 | 7 | 79 | 205` (marcatore, righe, visite, somma di `n`,
  somma dei secondi).
- **Nascondimenti della pagina già aperta**, simulati come nel § 3.3:
  - 1°, 06:50:02 UTC → **503** (50 ms);
  - 2°, 06:50:10 UTC → **503** (111 ms);
  - 3° → **nessuna richiesta**: i 2 invii erano esauriti, nessun nuovo tentativo dopo i 503;
  - nessun cookie né storage.
- **Contatori dopo (utente):** `staging false 3000 | 34 | 7 | 79 | 205`, identici.
- **Non verificato:** i Real-time logs non erano aperti, quindi non c'è evidenza diretta
  di `research_analytics_blocked` con `code: suspended` per questi due invii. Il test è
  considerato superato per le due risposte 503, l'assenza del terzo invio e i contatori
  invariati. Un 503, da solo, non distingue `suspended` da altre cause (configurazione non
  valida, database non raggiungibile). Lo rendono però molto probabile: lo stesso
  deployment aveva appena registrato e rifiutato correttamente (§§ 3.3–3.6), e la catena
  fino a `suspended` era stata osservata nei log nel § 3.1. Il test non viene ripetuto.
- Research Analytics resta **spento**.

**Esito del § 3.8 (11 dicembre 2026, pannello Cloudflare, letto dall'utente alle 07:58–08:00
italiane, finestra «ultime 6 ore»):**

| Risorsa | Valori |
|---|---|
| Pages Functions, ambiente Preview | 30 richieste, 19 subrequest, 0 errori di runtime, 0 superamenti di CPU e memoria |
| Hyperdrive `mv-staging-research-analytics` | 19 query, tutte con cache disabilitata; latenza query 31 ms, connessione 5 ms; 2 kB di risultati; 0 errori; connessioni aperte in media 3,3, massimo 5 (il limite d'origine); 0 client in attesa |
| Hyperdrive di Participation | 0 query |
| Hyperdrive di Contributions | 0 query |

Lettura:
- **19 query** corrispondono alle richieste arrivate al database nei §§ 3.3–3.7: lotti
  registrati e rifiuti `suspended`. I 400, 413, 415 e il lotto di soli scarti non
  consumano query.
- **0 query** per Participation: in questa build il sondaggio non è in modalità live,
  quindi la pagina non lo interroga.
- **Il massimo di 5 connessioni** coincide con il limite d'origine. Hyperdrive tiene
  aperte le connessioni fra una richiesta e l'altra, e nessun client ha atteso.

**Limiti di questa lettura:**
- la finestra è di **sei ore**, non l'intera giornata UTC su cui si azzerano le quote;
- **non è un test di carico** né una verifica complessiva dei consumi dell'account: un
  solo ambiente, senza gli altri progetti;
- vale come ordine di grandezza per B15: circa 1–2 richieste e 1–2 query per visita, più
  i rifiuti.

7 dicembre 2026, aggiornato alla **tassonomia 1.1** (23 eventi, `contrib_file`). Riusa le
procedure già collaudate con Participation e Contributions:
- [backend-staging-guide.md](backend-staging-guide.md);
- [backend-contributions-staging-plan.md](backend-contributions-staging-plan.md).

Stesso progetto Supabase `mv-duomo-staging`, stesso progetto Pages, stesso Access.
Proporzionato: si verifica solo ciò che Research Analytics aggiunge.

**Chi fa cosa:**
- **io:** modifiche e test locali, lettura dei risultati, push e prove dal browser
  integrato, ciascuno dopo la tua autorizzazione;
- **tu:** dashboard, password, login, `--apply`, `--enable` / `--disable`, scritture
  SQL.

Participation e Contributions restano spenti; production intatta; solo piani Free.

## 1. Risorse remote (tu)

| Passo | Cosa | Atteso |
|---|---|---|
| R1 | `scripts/remote/migrate.sh staging --check` | in sospeso solo `20261207090000_research_analytics_core.sql`; marcatori di Participation e Contributions `staging (disabled)`; Research Analytics `none` |
| R2 | `scripts/remote/migrate.sh staging --apply` | migration applicata; `environment marker declared [research_analytics]: staging (operations disabled …)` |
| R3 | `scripts/remote/migrate.sh staging --set-backend-password --module research_analytics` | password del solo ruolo, inserita da te, mai in chat |
| R4 | Hyperdrive `mv-staging-research-analytics` | origine come gli altri due (`db.pyfjaexoqxlwbxgkomlg.supabase.co:5432`, database `postgres`), utente `mv_research_analytics_backend`; SSL **verify-full** con la CA `mv-supabase-staging-ca`; caching **off**; limite d'origine **5**, sotto il ruolo (6). L'id va comunicato a me |

**R5: verifiche in sola lettura** (editor SQL):

```sql
select (select environment || ' ' || operations_enabled from participation.settings) as p, (select environment || ' ' || operations_enabled from contributions.settings) as c, (select environment || ' ' || operations_enabled || ' ' || max_keys_per_day from research_analytics.settings) as ra, research_analytics.ping() as ping;
```

Atteso: `staging false | staging false | staging false 3000 | wrong_identity`.

```sql
select string_agg(p.proname, ',' order by p.proname) filter (where has_function_privilege('mv_research_analytics_backend', p.oid, 'execute')) as backend_can_execute, (select rolconnlimit from pg_roles where rolname = 'mv_research_analytics_backend') as conn_limit, has_schema_privilege('anon', 'research_analytics', 'usage') as anon, has_schema_privilege('mv_participation_backend', 'research_analytics', 'usage') as p_into_ra, (select count(*) from information_schema.role_table_grants where table_schema = 'research_analytics' and grantee in ('mv_research_analytics_backend', 'anon', 'authenticated', 'service_role')) as table_grants from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'research_analytics';
```

Atteso: `ping,record | 6 | f | f | 0`.

## 2. Configurazione (io, in locale, poi push su autorizzazione)

Un commit che cambia soltanto `wrangler.toml`, in `[env.preview]`:
- terzo binding Hyperdrive `HYPERDRIVE_RESEARCH_ANALYTICS` con l'id di R4;
- `MV_FEATURES = "participation,contributions,research_analytics"`;
- `MV_ANALYTICS_MODE = "server"`. Le variabili di `wrangler.toml` arrivano al build, come
  già verificato per `MV_POLL_MODE`. Il build lo accetta solo da `duomo-2026`.

`[env.production]` non cambia. Test locali completi prima del push. Dopo il push,
nel log di build deve comparire `analytics: server (daily counters)`.

## 3. Collaudo

Con Access attivo e i Real-time logs aperti sul nuovo deployment.

**3.1 Connettività con l'interruttore spento** (io):
- l'alias è caricato e la pagina è in modalità `server`;
- `POST /api/analytics/events` riceve un lotto valido.

Atteso:
- **503**, con `research_analytics_blocked` / `suspended` nei log. È la catena completa
  Worker → Hyperdrive → login → marcatore;
- `select count(*) from research_analytics.daily_counts` vale 0 (tu);
- Participation e Contributions rispondono ancora 503 come prima.

**3.2 Accensione** (tu): `scripts/remote/migrate.sh staging --enable --module research_analytics`.

**3.3 Una visita da desktop** (io, browser integrato):
- caricamento della pagina, lettura di qualche sezione, poi pagina nascosta, ancora
  lettura, pagina nascosta di nuovo;
- atteso: **2** richieste `/api/analytics/events`, entrambe 204, nessuna durante la
  lettura, nessun cookie, nessuno storage, nessun errore di script.

Poi tu esegui:

```sql
set role mv_research_analytics_owner; select day, name, key, n, seconds from research_analytics.daily_counts order by name, key; reset role;
```

Atteso:
- `page_view` con chiave vuota = 1, `device=desktop`, `referrer=none`;
- le sezioni lette in `section_view`, i secondi in `section_time`;
- `day` = oggi a Roma.

**3.4 Una visita da telefono** (tu, Safari su iPhone, dietro Access):
- lettura, poi passaggio a un'altra app, ritorno, chiusura della scheda;
- atteso: `device=phone` (+1) e i passi della visita. È la prova di `sendBeacon` su iOS,
  che i test locali non possono dare.

**3.4b Contributi e allegati** (io, browser integrato), solo se Contributions è acceso
per la prova, con la tua autorizzazione separata. Altrimenti si verifica in locale
(B9–B11) e qui solo via API:
- un lotto con `contrib_file` (`ok`, `unsupported`) e `contrib_submit` con `files=2`;
- atteso: righe `contrib_file|outcome=ok`, `contrib_file|outcome=unsupported`,
  `contrib_submit|files=2;mode=…;path=…`.

**3.5 Rifiuti e riduzione** (io, via API), tutti senza scritture:
- versione sbagliata (anche `1.0`), oltre 100 eventi, campo in più, corpo non JSON → 400;
- `contrib_submit` con le vecchie bande (`2-5`) o `contrib_file` con un nome di file → scartati;
- eventi fuori tassonomia scartati, gli altri contati;
- `utm_campaign` sconosciuta → `utm_campaign=other`; referrer sconosciuto → `other`.

**3.6 Limite di chiavi** (tu e io):
1. tu abbassi il limite:
   `set role mv_research_analytics_owner; update research_analytics.settings set max_keys_per_day = <righe di oggi + 3>; reset role;`
2. io invio 5 chiavi nuove, **una per lotto, in sequenza**. Atteso: 3 righe nuove,
   poi `overflow`. Il limite si legge una volta all'inizio di ogni lotto: un solo lotto
   con 5 chiavi nuove le creerebbe tutte e 5, perché il limite è morbido (§ 2 della
   migration). Un'altra chiave già vista oggi continua a contare anche oltre il limite;
3. tu ripristini 3000.

**3.7 Kill switch a pagina aperta:**
1. tu esegui `--disable --module research_analytics`;
2. io nascondo la pagina, che fa un nuovo invio. Atteso: 503, `suspended` nei log,
   contatori invariati.

Questo passo mostra anche il limite noto: una pagina già aperta continua a provare i
suoi invii, al massimo 2. Interruttore, `MV_FEATURES` e rollback fermano le scritture
o le query, non le richieste di pagine già caricate.

**3.8 Quote** (tu): nel pannello Cloudflare, richieste Functions e query Hyperdrive del
giorno coerenti con le prove (poche decine). Si annotano come riferimento per B15.

## 4. Pulizia (tu)

Con l'interruttore spento:

```sql
begin;
set local role mv_research_analytics_owner;
do $$
declare s research_analytics.settings;
begin
  select * into s from research_analytics.settings where singleton for update;
  if not found or s.environment <> 'staging' or s.operations_enabled then
    raise exception 'not staging with operations disabled: nothing changed';
  end if;
end
$$;
delete from research_analytics.daily_counts;
select (select count(*) from research_analytics.daily_counts) as rows, (select environment || ' ' || operations_enabled || ' ' || max_keys_per_day from research_analytics.settings) as marker;
commit;
```

Atteso: `0 | staging false 3000`. In staging sono dati di prova per costruzione: il
database è separato dalla produzione e il marcatore lo garantisce.

## 5. Rollback

1. `--disable --module research_analytics`: nessuna scrittura, subito.
2. Rollback di Pages al deployment precedente, oppure revert del commit di configurazione
   (§ 2) e push:
   - le pagine **caricate da quel momento** non inviano più nulla;
   - quelle **già aperte** possono ancora fare i loro invii (al massimo 2 ciascuna)
     finché restano aperte. Ricevono 404 o 503: richieste delle Functions sì, query
     no, se il deployment attivo non ha `research_analytics` in `MV_FEATURES`.
3. Pulizia (§ 4).
4. L'Hyperdrive `mv-staging-research-analytics` si può eliminare: è indipendente dagli
   altri moduli.

## 6. Autorizzazioni, in ordine

1. R1–R5 (tu), poi la consegna dell'id Hyperdrive.
2. Il commit di configurazione (§ 2) in locale, poi il push.
3. § 3.1, poi l'accensione (3.2) e §§ 3.3–3.8.
4. Pulizia e `--disable`.

## 7. Chiusura del collaudo (11 dicembre 2026)

**Pulizia (§ 4), dettaglio:** transazione protetta dell'utente, con controlli su marcatore
`staging` spento, 34 righe, 7 visite, `max_keys_per_day` 3000, `total_n` 79,
`total_s` 205 e unico giorno 2026-12-11; poi cancellazione. Verifica finale:
`staging false | staging false | staging false 3000 | 0`.

**Verificato in staging:**
- catena Worker → Hyperdrive → login del ruolo → marcatore (§ 3.1);
- visita da desktop e da iPhone reale: al massimo 2 invii, nulla durante la lettura,
  `sendBeacon` su iOS sia all'uscita dall'app sia alla chiusura della scheda;
- nessun cookie né storage, nessuna richiesta verso altri domini;
- eventi dei contributi della tassonomia 1.1 (`contrib_file`, bande `0`–`3`);
- rifiuti 400/405/413/415 senza scritture; eventi non validi scartati; valori sconosciuti
  ridotti a `other`, nessun valore arbitrario conservato;
- corrispondenza esatta fra eventi validi e contatori; nessuna duplicazione;
- limite di chiavi con `overflow`; le chiavi già viste continuano a contare;
- kill switch con una pagina già aperta: 503 e contatori invariati;
- consumi: 30 richieste e 19 query in sei ore di prove.

**Limiti e verifiche non fatte:**
- il browser integrato non nasconde davvero la pagina: un nascondimento è stato simulato
  (§ 3.3); quello reale è stato provato sull'iPhone;
- nel § 3.7 i Real-time logs non erano aperti: il codice `suspended` non è stato visto per
  quei due invii;
- `device` è una classe di larghezza: il browser integrato (722 px) è stato contato
  `tablet`;
- nessun test di carico; le quote sono state lette su una finestra di 6 ore;
- un solo iPhone e un solo browser desktop; Android non provato.

**Stato lasciato:**
- tutti e tre i moduli `staging false`; `daily_counts` vuota; limite 3000;
- configurazione Preview invariata: `MV_FEATURES` con `research_analytics`,
  `MV_ANALYTICS_MODE = "server"`, tre binding Hyperdrive. Le pagine di staging inviano,
  il database rifiuta (503) finché il modulo è spento;
- production intatta.

**Aperto per il lancio:**
- B16: provenienze ampliate e proprietà facoltative non valide;
- B15: protezione delle quote;
- i requisiti trasversali della [checklist](participation-prelaunch-checklist.md).


# Research Analytics: proposta V1 (approvata il 7 dicembre 2026)

6 dicembre 2026, seconda versione; **approvata il 7 dicembre** con queste decisioni:
- giorno nel fuso Europe/Rome;
- proprietà di `page_view` contate separatamente;
- referrer e UTM limitati a categorie e valori ammessi, il resto `other`;
- conservazione a lungo termine degli aggregati, subordinatamente all'audit;
- soglia di 10 nelle viste condivise, nessuna nella consultazione privata;
- al massimo **due** invii per visita.

Implementazione: [research-analytics.md](research-analytics.md).

Questa versione sostituisce la prima (commit `34bd5c2`). La scelta di fondo resta la
stessa, cioè **contatori giornalieri**. Il disegno però è ridotto al minimo, con un solo
criterio: entra nella V1 solo ciò che serve a ottenere dati utili, abbastanza
affidabili, rispettosi della privacy e quasi senza manutenzione. Il resto è in § 7, con
il motivo per cui aspetta.

## 1. In sintesi

| | V1 |
|---|---|
| Cosa si raccoglie | gli eventi della **tassonomia 1.0 così com'è**: nessun evento, proprietà o dimensione nuova |
| Come arriva | **un solo endpoint**, `POST /api/analytics/events`; al massimo **2 invii per visita**, con `sendBeacon` all'uscita |
| Cosa si conserva | **una tabella di contatori** per giorno; nessun evento grezzo, nessuna riga per visita |
| Quando si aggrega | subito, nella stessa istruzione che riceve il lotto |
| Identificativi | nessuno: niente cookie, storage o id di visita |
| Servizi nuovi | nessuno: lo schema, il ruolo e il binding esistono già |
| Esportazione | una vista SQL, scaricata come CSV dall'editor di Supabase |
| Manutenzione | nessun job pianificato e nessuna retention da far girare |
| Costi | zero: Workers, Hyperdrive e Supabase sui piani Free già in uso |

## 2. Cosa ci serve sapere

Le domande di ricerca, divise in due gruppi. Tutte si ricavano da eventi che la
tassonomia 1.0 già produce.

### Indispensabili per la V1

| # | Domanda | Dati |
|---|---|---|
| 1 | Quante visite, e da dove arrivano? | `page_view`: totale, `referrer_host`, `utm_*` |
| 2 | Fin dove si legge? La curva di abbandono lungo le 20 sezioni | `section_view` per `section` / `page_view` |
| 3 | Dove ci si ferma? Tempo attivo per sezione | somma di `section_time.active_s` per `section` |
| 4 | Il sondaggio funziona? Il funnel | `section_view: sondaggio` → `poll_answer_select` → `poll_submit` → `poll_result` per `outcome` |
| 5 | I contributi funzionano? Il funnel e gli attriti | `contrib_open` → `contrib_submit` → `contrib_result` per `path` e `outcome`; `contrib_invalid` per `field` |
| 6 | La pagina si rompe da qualche parte? | `error` per `kind`, `code`, `origin` |

### Interessanti, raccolte senza costo aggiuntivo

Questi eventi esistono già e la pagina li produce: escluderli richiederebbe codice in
più. Si raccolgono, ma non orientano le scelte della V1.

| # | Domanda | Dati |
|---|---|---|
| 7 | Telefono o desktop? | `page_view.device` |
| 8 | Quanto si esplora: anni, insegne, foto, video? | `year_select`, `sign_inspect`, `photo_open`, `video_*` |
| 9 | Come ci si muove nella pagina, dove si esce? | `nav_click`, `outbound_click`, `notice_open`, `contrib_close` |
| 10 | Si condivide dopo il voto? | `share` |
| 11 | Quanti chiedono meno animazioni? | `page_view.reduced_motion` |

### Escluse di proposito

- lettori diversi o di ritorno;
- percorsi individuali;
- incroci tra domande (per esempio la lettura di chi vota);
- la risposta al sondaggio;
- l'ora;
- il luogo.

## 3. Il disegno

### 3.1 Nella pagina

- **Un adapter `server`** accanto a quello di sviluppo, in `js/analytics.js`:
  - accumula in memoria gli eventi già validati della visita;
  - li invia con `navigator.sendBeacon` alla **prima** uscita (`visibilitychange:
    hidden` o `pagehide`) e a una **seconda**, se c'è;
  - oltre la seconda, gli eventi si scartano;
  - ogni invio porta solo gli eventi nuovi, quindi gli invii si sommano senza doppi
    conteggi;
  - lotto massimo di 100 eventi;
  - nessun nuovo tentativo e nessuna coda.
- **Modalità.** `auto` resta `off` online, salvo una variabile di build come
  `MV_POLL_MODE`, che accende `server` solo dove deciso. Nessun parametro
  dell'indirizzo la accende. Spegnerla è anche il freno d'emergenza per il budget delle
  richieste (§ 5).
- **Niente di nuovo da salvare nel browser:** le deduplicazioni restano quelle di oggi,
  in memoria.

### 3.2 Nel Worker

- La rotta passa per il middleware esistente: controllo dell'host, `MV_ENV`,
  interruttore `research_analytics` in `MV_FEATURES`.
- **Una sola tassonomia.** `EVENTS` esce da `js/analytics.js` e va in un file proprio,
  caricato dalla pagina e importato dal Worker. Così non possono divergere.
- Ogni evento viene rivalidato: quelli non validi si scartano. Un corpo malformato
  riceve 400.
- La risposta è `204`, senza corpo né cookie.
- Log a codici chiusi; mai le proprietà degli eventi, l'IP o lo user agent.

### 3.3 Nel database

**Una tabella:**

```
research_analytics.daily_counts
  day      date     -- giorno di Roma, deciso dal database
  v        text     -- versione della tassonomia
  name     text     -- l'evento
  key      text     -- i valori delle proprietà, in forma canonica (vedi sotto)
  n        bigint   -- quante volte
  seconds  bigint   -- solo section_time: somma di active_s (0 altrove)
  primary key (day, v, name, key)
```

**Le chiavi:**
- **Una regola generale:** la chiave è la combinazione di tutte le proprietà dell'evento,
  ordinate, per esempio `path=materiale;outcome=ok`. Per `section_time` i secondi vanno
  nelle somme e la chiave è solo la sezione.
- **Una sola eccezione, `page_view`:** è l'unico evento con molte proprietà indipendenti
  e con valori aperti. Si conta una volta come totale, più una volta per ciascuna delle
  sue proprietà presa da sola (`device=phone`, `utm_source=newsletter`, …). Così non
  nascono incroci tra provenienza e dispositivo, e le righe restano poche.
- **Valori aperti** (`referrer_host`, `utm_*`): oltre 100 valori distinti nello stesso
  giorno, i nuovi si contano come `other`. È l'unica protezione dello spazio contro un
  abuso, perché ogni altro valore viene da una lista chiusa o pubblica.

**Una funzione applicativa**, `research_analytics.record(p_env, p_batch)`:
- prima l'identità (`session_user`), poi il marcatore d'ambiente, poi l'interruttore:
  le protezioni già collaudate;
- poi un **upsert additivo** (`on conflict … do update set n = n + excluded.n, seconds =
  seconds + excluded.seconds`), atomico per costruzione e senza letture preventive.

**Una vista per l'esportazione**, `research_analytics.export`: giorno, versione, evento,
chiave, `n`, secondi. L'owner la scarica come CSV dall'editor SQL di Supabase, per un
periodo qualsiasi. Le analisi della § 2 sono rapporti di somme su queste righe, in un
foglio di calcolo o in SQL.

**Dimensioni:** qualche centinaio di righe al giorno con traffico normale, qualche
migliaio nei giorni di picco. Ordine di grandezza: pochi MB l'anno sui 500 MB di
Supabase Free. Nessuna retention necessaria.

## 4. Cosa si riusa e cosa no

| Protezione | V1 |
|---|---|
| Access sullo staging, controllo dell'host, `MV_ENV`, build per branch | **riusata** così com'è |
| Ruolo del modulo, owner NOLOGIN, SECURITY DEFINER, `search_path` vuoto, RLS | **riusata**; lo schema, i ruoli e il binding esistono già |
| Identità `session_user` prima di tutto, marcatore d'ambiente, interruttore | **riusata** |
| Hyperdrive verify-full, caching off, limite 5, sotto il ruolo | **riusata**: il ruolo passa da 4 a 6 connessioni con una migration di una riga, come per gli altri moduli |
| Validazione con `backend/shared/validate.js`, log a codici chiusi | **riusata** |
| Atomicità | **implicita** nell'upsert additivo; nessun contatore di limite da gestire |
| Classificazione `synthetic` per riga | **non serve**: lo staging ha un database separato e il marcatore impedisce di scrivere nell'ambiente sbagliato. Dopo il collaudo, la pulizia è una sola `delete` |
| Limiti per minuto o per ora, idempotenza, cookie di deduplicazione | **non servono**: un lotto ripetuto conta due volte, un errore trascurabile per statistiche aggregate |
| Turnstile, cancellazione in due tempi, storage esterno | **non servono** |
| Retention con job pianificato | **non serve**: solo aggregati |

## 5. Budget e costi

- **Workers Free:** 100.000 richieste al giorno per l'account, condivise con il sondaggio
  e i contributi; gli asset statici non contano.
  - Con al massimo 2 invii per visita bastano per circa 40.000 visite al giorno, con
    margine per gli altri moduli.
  - Oltre il limite le Functions falliscono senza costi, ma si bloccano anche voti e
    contributi.
  - Se un picco si avvicina al limite, si spegne la modalità `server` con un rilascio:
    gli analytics si sacrificano per primi. Da scrivere nel monitoraggio (B11).
- **Hyperdrive Free:** una query per invio. Il limite giornaliero di query va verificato
  sulla documentazione prima dell'implementazione.
- **Supabase Free:** spazio e scritture trascurabili.

Nessun servizio nuovo e nessun costo a consumo.

## 6. Privacy e banner-free

| Voce | V1 |
|---|---|
| Cookie, storage, identificativi | nessuno |
| Dati letti dal dispositivo | quelli della tassonomia di oggi: larghezza della finestra (ridotta a `device`), preferenza di movimento, dominio di provenienza, `utm_*` ripuliti |
| Dati conservati | solo contatori per giorno, senza orario |
| IP, user agent | arrivano al Worker per il trasporto; mai letti, registrati o conservati dal codice |
| Terze parti nuove | nessuna |
| Incroci con il sondaggio o i contributi | nessuno |

**Da compilare prima dell'implementazione:** la scheda in
[backend-privacy-by-design.md](backend-privacy-by-design.md).

**Da verificare all'audit (B6):**
- l'esenzione dal consenso, per l'invio di dati letti dal browser senza archiviare nulla
  (art. 122 del Codice privacy, art. 5(3) ePrivacy, linee guida EDPB 2/2023; linee guida
  del Garante 2021 sugli strumenti statistici);
- la sezione «Statistiche di visita» dell'informativa.

**Regola d'uso, non di codice:** nelle viste condivise fuori dal gruppo di lavoro non si
mostrano conteggi giornalieri sotto 10.

Il banner-free resta subordinato all'audit.

## 7. Non nella V1, e perché

| Idea | Perché aspetta |
|---|---|
| Riepilogo della visita (sezione più lontana, chi vota quanto ha letto) | serve un evento nuovo e apre la porta agli incroci. Si rivaluta solo davanti a una domanda di ricerca precisa |
| `device` o provenienza su tutti gli eventi | moltiplica le righe e crea incroci; oggi basta la composizione delle visite da `page_view` |
| Campionamento | il freno d'emergenza è spegnere la modalità; il campionamento serve solo con traffico stabilmente vicino al limite |
| Limite giornaliero di eventi | i conteggi gonfiati non occupano spazio; lo spazio è già protetto dal limite sui valori aperti |
| Bande di `section_time` (`bucket`) | servivano per i provider che non sommano; qui si sommano i secondi |
| Somma di `visible_s` | una seconda colonna serve solo a capire se il limite di inattività di 60 secondi va rivisto; si aggiunge se quella domanda diventa concreta. La V1 somma solo `active_s` |
| Dashboard | punto 4 della roadmap; per ora, vista e CSV |
| Rate limiting al bordo | B4, trasversale, con il dominio |

## 8. Affidabilità: cosa aspettarsi

- Si contano **visite di browser con JavaScript**, non persone. I bot che eseguono
  JavaScript sono inclusi.
- **Perdite:** un invio non partito (chiusura brusca, rete) è perso, quindi i passi
  finali sono leggermente sottostimati, come con ogni strumento basato su `sendBeacon`.
- **Invii falsificati:** possono gonfiare i numeri e non si possono escludere senza
  identificativi. Si contengono con la validazione e con il limite sui valori aperti; un
  giorno anomalo si riconosce nei dati, per esempio molti `section_time` senza
  `page_view`.
- **Versioni:** ogni riga porta `v`.

Sono dati adatti a capire tendenze e proporzioni della lettura, non a misure esatte.

## 9. Lavoro previsto, dopo la decisione

1. La tassonomia in un file condiviso, senza cambiarne la versione.
2. Una migration con la tabella, la funzione, la vista e il ruolo a 6 connessioni, con i
   test:
   - identità;
   - marcatore e interruttore;
   - upsert sotto concorrenza reale;
   - limite sui valori aperti;
   - nessun privilegio sulle tabelle.
3. La rotta e l'adapter, con i test:
   - unitari;
   - nel browser: 2 invii al massimo, nessun cookie o storage, nessun invio in modalità
     `off`;
   - `pagehide` su Safari iOS, con un telefono vero.
4. La scheda privacy.
5. Il collaudo in staging con fotografia e pulizia. Hyperdrive dello staging (limite 5).

Nessuna configurazione di produzione prima del punto 6 della roadmap.

## 10. Decisioni da prendere

1. Le domande indispensabili della § 2: sono queste?
2. L'eccezione per `page_view`, con le proprietà contate una per una.
3. Il giorno secondo il fuso di Roma.
4. La conservazione dei contatori: senza scadenza, o fino alla fine del progetto con
   un'esportazione finale.
5. La soglia di 10 per le viste condivise.

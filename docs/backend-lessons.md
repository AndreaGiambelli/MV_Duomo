# Backend: lezioni dal collaudo di Participation

Regole nate dal collaudo in staging del 3–4 dicembre 2026
([participation-staging-report.md](participation-staging-report.md)). Valgono per ogni
modulo: Participation oggi, Contributions e Research Analytics quando nasceranno. In
fondo, la checklist per un modulo nuovo.

## 1. Identità del login: la verifica il database, non il Worker

**Cosa è successo.** Il backend verificava il ruolo leggendo `env.HYPERDRIVE_*.user`. In
locale funzionava, ma in remoto il binding è stato rifiutato: dietro Hyperdrive `user`,
`password` e `host` del binding sono quelli del **proxy** (forma osservata: utente opaco,
host `<32 hex>.hyperdrive.local`), non del database di origine. La documentazione
Cloudflare non descrive questi campi.

**Regole.**

- Le proprietà del binding non sono identità. Nel Worker si verificano in modo stretto
  solo in development, dove sono reali; in staging e produzione si rifiutano solo valori
  riconoscibili come sbagliati (un altro `mv_*`, un owner, un ruolo di piattaforma, un
  host Supabase diretto o `localhost`) e si richiede un binding con l'interfaccia
  ufficiale (`connect()` e i campi). Non si dipende dalla forma dell'host: anche il
  suffisso `*.hyperdrive.local`, richiesto fino al 10 dicembre, è cambiato
  (§ 3, «Nessun dettaglio non garantito dal provider»).
- Ogni entry point applicativo del modulo, `ping` compreso, controlla **per primo**
  `session_user = '<ruolo backend del modulo>'`:
  - il ruolo è scritto nel codice SQL, mai passato dal chiamante;
  - si usa `session_user`, non `current_user`: dentro SECURITY DEFINER `current_user` è
    l'owner, e `SET ROLE` non cambia `session_user`;
  - il controllo viene prima del marcatore e dell'interruttore, così un login sbagliato
    non scopre nemmeno `suspended`.
- I percorsi amministrativi (retention, manutenzione) restano separati e li esegue
  l'owner.
- Test da avere: login corretto; `postgres`; `SET ROLE` (anche dopo un `GRANT … WITH SET
  TRUE` annullato); altri ruoli; identità sbagliata a interruttore spento; un binding con
  credenziali proxy opache e la stringa di connessione reale.

Riferimenti: migration `20261204150000_participation_identity.sql`, test I1–I7,
`backend/shared/config.js` (`bindingShape`).

## 2. Contatori e limiti: una sola istruzione atomica

**Cosa è successo.** `max_votes_per_minute` era applicato in tre passi (lettura del
contatore, scrittura, aumento). Con 10 richieste parallele e limite 5 ne sono passate 7.
Il test locale inviava le richieste una alla volta e non poteva vederlo.

**Regole.**

- Un limite si applica **nella stessa istruzione** che consuma la risorsa:

  ```sql
  insert into <counter> as r (key, window, n) values (…, 1)
  on conflict (key, window) do update set n = r.n + 1 where r.n < <limit>
  returning r.n into v_slot;   -- null: nessun posto
  ```

  La riga in conflitto viene bloccata e la condizione valutata sull'ultima versione
  confermata: i concorrenti prendono i posti uno alla volta.
- Se un'operazione e il suo contatore vanno insieme, la si scrive e poi si prende il
  posto. Senza posto, si annulla l'operazione **nella stessa transazione**. Così niente
  oltre il limite viene mai confermato.
- Una ripetizione idempotente (stessa chiave) non deve consumare posti: va lasciata
  scontrare sull'indice unico prima del contatore.
- Una lettura del contatore prima di scrivere va bene solo come rifiuto anticipato, mai
  come controllo.
- Test da avere: **concorrenza reale**, con lo stesso numero di connessioni del pool
  (Participation: 6), più round, e verifica per finestra (contatore ≤ limite, righe =
  accettati = contatore). Il test deve fallire con la versione non atomica.

Riferimenti: migration `20261204180000_participation_rate_atomic.sql`, test C1–C3.

## 3. Cosa i test locali non possono dire

- **In locale Wrangler non usa Hyperdrive:** niente pool, cache né proxy, e il binding
  porta i valori reali. Proprietà del proxy, TLS verso l'origine, comportamento del pool
  e limiti delle connessioni si verificano solo in remoto.
- **Pages:**
  - le variabili di `wrangler.toml` arrivano al comando di build (verificato:
    `MV_POLL_MODE`);
  - le Functions non conoscono il branch, che va quindi controllato nel build;
  - c'è un solo ambiente Preview per tutti i branch, secret compresi.
- **Per ogni verifica remota serve un segnale univoco:** un codice di log che può nascere
  solo dal percorso completo (per esempio `suspended` solo da una query riuscita) e una
  diagnostica a tassonomia chiusa (`config_invalid`, `binding_shape`) che spiega un
  rifiuto senza mostrare valori.

### Un formato per ogni ramo del codice

Collaudo di Contributions, 6 dicembre: `renderFile` usava una variabile inesistente solo
nel ramo dei file **senza anteprima** (PDF, HEIC). I test nel browser caricavano solo
JPEG, quindi quel ramo non veniva mai eseguito; il difetto è emerso nello staging, al
primo PDF. Regola:

- ogni formato accettato, e ogni caso particolare (HEIC senza tipo dichiarato), va
  attraversato da almeno un test nel browser;
- i test nel browser devono fallire anche per un errore di script nella pagina
  (`pageerror`), non solo per un esito sbagliato.

Test aggiunto: B10.

### Nessun dettaglio non garantito dal provider come invariante di sicurezza

Collaudo di Research Analytics, 10 dicembre: tutti e tre i binding Hyperdrive sono stati
rifiutati con `binding_not_hyperdrive`, prima di raggiungere il database (`ms: 0`).

- Il controllo dello staging richiedeva un host `*.hyperdrive.local`. Era la forma
  **osservata** fino al 6 dicembre (`<32 hex>.hyperdrive.local`).
- Cloudflare la descrive soltanto come «a randomly generated hostname», e tra il 6 e il
  10 dicembre è cambiata.
- Il nostro codice era identico a quello del deployment che funzionava; il changelog non
  annunciava nulla.

**Regole.**

- Un controllo di sicurezza si appoggia solo su ciò che il provider **documenta**:
  l'interfaccia ufficiale (qui: il metodo `connect()` e i campi del binding), non la
  forma dei valori generati (nomi di host, utenti, lunghezze).
- Un dettaglio osservato ma non documentato serve solo come **categoria nei log**, mai
  come condizione per accettare o rifiutare.
- Un valore **riconoscibile come sbagliato** si rifiuta comunque: un ruolo di un altro
  modulo, un host Supabase diretto, `localhost`. È un elenco di casi noti, non una
  forma richiesta.
- Il controllo nel Worker resta un controllo di configurazione, non una prova
  d'identità. Quello autorevole resta nel database: `session_user`, marcatore, privilegi,
  interruttore.
- Quando un controllo rifiuta un valore sconosciuto, la diagnostica descrive la sua
  **struttura** a categorie chiuse, mai il valore. Qui: `hostForm`, temporanea.
  - Forma osservata il 10 dicembre: tre etichette, la prima di 32 esadecimali, senza
    `.local`, `.internal` né la parola `hyperdrive`.
  - Il campo `ip` non era nell'intervallo 240.0.0.0/4 indicato dai tipi.
  - Tolta dopo il collaudo: un dettaglio non garantito non serve nemmeno da conservare.
- Collaudo dopo la correzione (deployment `27c669cd`): i tre moduli arrivano al database
  e ricevono `suspended`; l'URL con hash resta rifiutato.

Riferimenti: `backend/shared/config.js` (`isHyperdriveBinding`), test in
`tests/backend/config.test.js`. Verifica sul runtime locale vero (workerd, Wrangler
4.170): il binding ha `connect()` sul prototipo e il campo `ip` in 240.0.0.0/4.

## 4. Isolamento dello staging

Difese contro gli incidenti, non un confine di sicurezza (il confine vero: Access,
credenziali del solo ruolo, privilegi minimi):

- il build rifiuta la configurazione di staging fuori dal branch di staging, e la pagina
  live fuori dallo stesso branch;
- il backend funziona solo sull'host esatto dell'alias, letto dall'URL della richiesta e
  mai dagli header;
- il database risponde solo all'ambiente dichiarato nel suo marcatore protetto, e solo a
  interruttore acceso;
- in staging e development i dati sono sintetici per costruzione: li classifica il
  database, non la richiesta.

## 5. Operazioni amministrative sui dati

- Prima: una fotografia in sola lettura e i comandi esatti di ripristino.
- Le scritture di prova si fanno come owner del modulo, solo dove il trigger le rende
  sintetiche.
- La pulizia avviene in **una transazione** che:
  1. blocca la riga del marcatore (`FOR UPDATE`);
  2. verifica ambiente e interruttore spento;
  3. si annulla se trova un solo dato reale;
  4. cancella solo righe sintetiche, limitate all'oggetto in prova.
- Dopo: la fotografia di nuovo, che deve essere identica a quella iniziale.
- **Con un archivio esterno (KV), la pulizia ha due tempi** (Contributions, 6 dicembre):
  1. scarto nel database, con lo spazio ancora contato;
  2. confronto esatto delle chiavi tra il database e KV, poi cancellazione in KV fino a
     un elenco vuoto;
  3. solo allora il rilascio, che deve riportare il totale esattamente a zero.

  Ogni passo del database confronta lo stato con i valori attesi della verifica
  precedente e si annulla se non coincidono. La procedura si prova prima in locale su uno
  stato identico, compresi i casi che deve rifiutare.

## 6. Metodo di collaudo che ha funzionato

- Un passo alla volta, con l'esito atteso scritto prima e le autorizzazioni separate per
  ogni effetto remoto.
- Log in tempo reale aperti solo durante le prove: nessun log persistente.
- «Risposta persa dopo la registrazione», riprodotta in modo deterministico: invio, corpo
  scartato senza leggerlo, cookie cancellato, poi nuovo invio con la stessa `submission`
  e una risposta diversa. Deve tornare la risposta originale.
- La concorrenza parte dal browser autenticato (Access), senza token di servizio: un
  browser senza cookie per ogni prova.
- Le richieste parallele per un limite al minuto partono all'inizio del minuto.

## 7. Checklist per un modulo nuovo (Contributions, Research Analytics)

- [ ] Schema proprio, owner NOLOGIN, ruolo backend LOGIN con `CONNECTION LIMIT`,
      `search_path` vuoto, nessun privilegio sulle tabelle.
- [ ] Funzioni SECURITY DEFINER dell'owner, `search_path = ''`, `EXECUTE` solo al ruolo
      backend.
- [ ] **Primo controllo in ogni funzione applicativa: `session_user`** (§ 1), poi
      marcatore d'ambiente e interruttore del modulo.
- [ ] Classificazione sintetica dei dati decisa dal database.
- [ ] Ogni limite o contatore **atomico** (§ 2), con test concorrenti reali.
- [ ] Binding Hyperdrive proprio, verify-full, caching off, limite di connessioni sotto
      quello del ruolo.
- [ ] Diagnostica a codici chiusi, nessun valore nei log.
- [ ] Privacy by design documentata prima di implementare (cookie, storage, terze parti).
- [ ] Collaudo in staging con fotografia, ripristino transazionale, kill switch a pagina
      aperta.

# Operazioni amministrative manuali

**11 dicembre 2026: provate in staging**, su dati sintetici, tutte le procedure tranne
gli orfani (§ 11.2). Esito e punti ancora aperti nel § 14.
- Le query SQL sono state eseguite anche sul database locale: tutte valide.
- I controlli d'ambiente fermano ogni scrittura con l'ambiente sbagliato o senza
  marcatore (verificato in locale).

Fino alla dashboard, che è rimandata a dopo il lancio
([admin-dashboard-proposal.md](admin-dashboard-proposal.md)), queste sono le procedure
per gestire *Le luci in Duomo*. Non richiedono nuovi strumenti: solo l'**editor SQL di
Supabase** e, per gli allegati, **Wrangler**, già installato nel repository.

Ogni procedura indica:
- l'ambiente;
- i prerequisiti;
- i comandi da copiare;
- il risultato atteso;
- le precauzioni, se modifica qualcosa.

Le parti segnate **«da provare»** non sono ancora state verificate in un ambiente reale.

---

## 0. Prima di cominciare (vale per tutto il documento)

### 0.1 Gli ambienti

| | Staging | Produzione |
|---|---|---|
| Progetto Supabase | `mv-duomo-staging`, configurato | **esiste** (ref `pzqadowoudygltmtstaa`), **non ancora configurato** (B9) |
| Namespace KV degli allegati | `mv-staging-contributions`, id `abaa2388e2b3481b848d4a6e06484e28` | *da creare* |
| Valore del marcatore | `staging` | `production` |

Nei comandi:
- `<AMBIENTE>` è `staging` o `production`;
- `<NAMESPACE>` è l'id del namespace KV;
- `ID` è l'identificativo di un contributo;
- `LISTA` è un elenco di file, come `{id1,id2}`, copiato da un risultato.

### 0.2 Le regole d'oro

1. **Controlla sempre l'ambiente prima di tutto** (§ 0.4). Staging e produzione hanno
   editor SQL identici.
2. **Le letture non cambiano nulla.** Ogni operazione che modifica:
   - è segnata con ⚠️;
   - gira in una transazione con un **controllo d'ambiente che si ferma anche se il
     marcatore manca**;
   - si annulla da sola se qualcosa non torna.
3. **I dati dei contributi e dei recapiti vanno trattati come dati potenzialmente
   personali**, in attesa dell'audit privacy (B6):
   - non incollarli in chat, ticket, e-mail o assistenti;
   - i file esportati vanno salvati solo nell'immagine cifrata (§ 0.5);
   - vanno cancellati quando non servono più.
4. **Gli allegati si cancellano in tre tempi** (database, KV, rilascio), sempre con la
   **stessa lista esplicita** di file, e **si rilascia solo ciò di cui è verificata la
   cancellazione**. Se ti fermi a metà non si rompe nulla: riprendi dal passo dove eri
   (§ 13).
5. **Un comando è riuscito solo se lo dice il risultato atteso.** Un errore, o un numero
   diverso, è un fallimento.
6. **Annota ogni operazione** nel registro (§ 12): data, operazione, esito. Senza dati
   personali.

### 0.3 Come entrare negli strumenti

**Editor SQL di Supabase:**
1. dashboard Supabase → il progetto dell'ambiente → **SQL Editor** → *New query*;
2. si lavora come `postgres`. Le query qui sotto entrano nel ruolo giusto con `set role`
   e ne escono con `reset role`;
3. l'editor esegue in un colpo solo tutto il testo incollato e mostra il risultato
   **dell'ultima istruzione**: le query sono scritte per questo;
4. per un CSV: dopo l'esecuzione, **Export → Download CSV** sopra il risultato. *Da
   provare:* il nome preciso del pulsante e l'eventuale limite di righe esportate.

**Wrangler**, solo per gli allegati, dal Terminale del Mac:
```bash
cd ~/Documents/gitProjects/MV_Duomo && source scripts/local-env/env.sh
```
```bash
wrangler login
```
Il login apre il browser per l'autorizzazione OAuth. Il login è temporaneo: **alla fine
esegui sempre**:
```bash
wrangler logout
```

### 0.4 Controllo dell'ambiente (sempre per primo)

```sql
select (select environment || ' ' || operations_enabled from participation.settings) as sondaggio, (select environment || ' ' || operations_enabled from contributions.settings) as contributi, (select environment || ' ' || operations_enabled from research_analytics.settings) as ricerca;
```

**Atteso:** tutte e tre le colonne cominciano con l'ambiente in cui credi di essere
(`production …` o `staging …`). `true` significa modulo acceso. Se l'ambiente non è
quello giusto o una colonna è vuota, **fermati**.

### 0.5 Dove salvare i file

1. **Un'immagine disco cifrata sul Mac**, fuori dal repository. La crei una volta con
   Utility Disco → Archivio → Nuova immagine → Immagine vuota, cifratura AES-256 e una
   password robusta, conservata nel portachiavi o in un gestore di password. Per esempio
   `~/MV-amministrazione.dmg`, montata come `/Volumes/MV-amministrazione`. I comandi qui
   sotto usano questo percorso.
2. **Montala solo quando serve** (doppio clic sul file) e **smontala subito dopo**:
   ```bash
   hdiutil detach /Volumes/MV-amministrazione
   ```
3. **Una seconda copia cifrata, separata dal Mac.** Dopo ogni backup (§§ 9–10), a
   immagine smontata, copia `~/MV-amministrazione.dmg` su un disco esterno cifrato
   conservato altrove. L'immagine resta cifrata anche nella copia.

---

## 1. Sondaggio: risultati e CSV

**Ambiente:** produzione, o staging per prova. **Modifica:** no.

**1.1 I sondaggi e il loro stato:**
```sql
set role mv_participation_owner; select p.id, participation.state_of(p) as stato, p.opens_at, p.closes_at, p.closed, p.choices from participation.polls p order by p.id; reset role;
```
**Atteso:** una riga per sondaggio (oggi `riaccendere-2026`), con lo stato
(`open`, `closed`, …).

**1.2 Conteggi e percentuali.** Sostituisci `riaccendere-2026` se serve, in **due**
punti:
```sql
set role mv_participation_owner; with scelte as (select unnest(choices) as choice from participation.polls where id = 'riaccendere-2026'), conti as (select key as choice, value::bigint as voti from jsonb_each_text(participation.counts_of('riaccendere-2026'))) select s.choice as risposta, coalesce(c.voti, 0) as voti, round(100.0 * coalesce(c.voti, 0) / nullif(sum(coalesce(c.voti, 0)) over (), 0), 1) as percentuale from scelte s left join conti c using (choice) order by voti desc, risposta; reset role;
```
**Atteso:** una riga per ogni risposta possibile, anche quelle a 0 voti.
- I conteggi comprendono i voti recenti e quelli già aggregati dalla retention (§ 11.1),
  quindi non cambiano dopo la retention.
- Le percentuali sono arrotondate a un decimale e possono sommare a 99,9 o 100,1. La
  pagina pubblica usa un arrotondamento che somma sempre a 100.

**1.3 CSV:** esegui 1.2 e scarica il risultato come CSV (§ 0.3) in
`/Volumes/MV-amministrazione/sondaggio/`. Nel nome metti la data, per esempio
`risultati-2027-03-01.csv`.

---

## 2. Contributi: elenco e dettaglio

**Ambiente:** produzione. **Modifica:** no. **Contiene dati potenzialmente personali.**

**2.1 Elenco, i più recenti prima (50 alla volta):**
```sql
set role mv_contributions_owner; select s.id, s.received_on as ricevuto, s.kind as percorso, coalesce(s.mode, s.type) as tipo, s.reviewed_on as esaminato, (s.name is not null or s.email is not null) as recapiti, count(f.id) as file from contributions.submissions s left join contributions.files f on f.submission_id = s.id group by s.id order by s.received_on desc, s.id limit 50; reset role;
```
**Atteso:**
- una riga per contributo;
- `esaminato` vuoto se non ancora visto;
- `id` è l'identificativo da usare in tutte le altre procedure (formato
  `xxxxxxxx-xxxx-…`).

**Solo i non ancora esaminati:** aggiungi `where s.reviewed_on is null` prima di
`group by`.

**2.2 Il dettaglio di un contributo** (sostituisci `ID`):
```sql
set role mv_contributions_owner; select * from contributions.submissions where id = 'ID'; reset role;
```

**2.3 I suoi file**, in una seconda esecuzione:
```sql
set role mv_contributions_owner; select f.id, f.content_type, f.byte_size, f.uploaded_on, 'files/' || f.id as chiave_kv from contributions.files f where f.submission_id = 'ID' order by f.id; reset role;
```
**Atteso:** zero, una o più righe. `chiave_kv` serve al § 3; `byte_size` è la dimensione
esatta che il file scaricato deve avere.

---

## 3. Scaricare un allegato

**Ambiente:** produzione. **Modifica:** no.

**Prerequisiti:** Wrangler (§ 0.3); l'immagine cifrata montata; dal § 2.3 l'id del file
(`ID_FILE`), il `content_type` e `byte_size`.

*Provato in staging l'11 dicembre:* Wrangler scrive il file intatto; dimensione esatta e
file leggibili, JPG e PDF. *Da provare:*
- la dashboard KV come alternativa per i file binari;
- il comportamento con una chiave inesistente. La verifica della dimensione resta
  comunque la garanzia.

Estensione secondo il `content_type`:

| `content_type` | Estensione |
|---|---|
| `image/jpeg` | `.jpg` |
| `image/png` | `.png` |
| `image/heic` | `.heic` |
| `application/pdf` | `.pdf` |

Sostituisci `ID_FILE`, l'estensione e `DIMENSIONE` (il `byte_size`):
```bash
mkdir -p /Volumes/MV-amministrazione/allegati && f=/Volumes/MV-amministrazione/allegati/ID_FILE.jpg && if wrangler kv key get "files/ID_FILE" --namespace-id <NAMESPACE> --remote > "$f"; then if [ "$(stat -f %z "$f")" = "DIMENSIONE" ]; then echo "OK"; else echo "ERRORE: dimensione diversa"; rm -f "$f"; fi; else echo "ERRORE: comando fallito"; rm -f "$f"; fi
```
**Atteso:** `OK`. Con `ERRORE` il file non c'è (viene tolto): non usare nulla e
ripeti.

**Precauzioni:**
- apri gli allegati solo dall'immagine cifrata;
- un file ricevuto da sconosciuti si apre con Anteprima, non con programmi che eseguono
  contenuti;
- alla fine `wrangler logout` e smonta l'immagine (§ 0.5).

---

## 4. Segnare come esaminato · azzerare i recapiti

**Ambiente:** produzione. **Prerequisito:** il dettaglio (§ 2.2), per essere sicuro
dell'`ID`.

**4.1 ⚠️ Segna come esaminato** (modifica reversibile):
```sql
begin; set local role mv_contributions_owner; do $$ begin if (select environment from contributions.settings where singleton) is distinct from '<AMBIENTE>' then raise exception 'ambiente sbagliato o marcatore assente: nulla è cambiato'; end if; if not exists (select 1 from contributions.submissions where id = 'ID') then raise exception 'contributo inesistente: nulla è cambiato'; end if; end $$; select contributions.mark_reviewed('ID') as fatto; commit;
```
**Atteso:** `true`.

**4.2 ⚠️ Azzerare i recapiti** (nome ed e-mail; testi e file restano). **Irreversibile:**
i recapiti non sono salvati altrove, salvo un'esportazione (§ 9).
```sql
begin; set local role mv_contributions_owner; do $$ begin if (select environment from contributions.settings where singleton) is distinct from '<AMBIENTE>' then raise exception 'ambiente sbagliato o marcatore assente: nulla è cambiato'; end if; if not exists (select 1 from contributions.submissions where id = 'ID') then raise exception 'contributo inesistente: nulla è cambiato'; end if; end $$; select contributions.clear_contacts('ID') as fatto; commit;
```
**Atteso:** `true`. Con l'ambiente sbagliato o un `ID` inesistente: errore, e nulla
cambiato.

---

## 5. ⚠️ Cancellare un contributo con i suoi allegati

**Ambiente:** produzione. **Irreversibile.**

**Prerequisiti:**
- Wrangler (§ 0.3);
- l'`ID` verificato con il dettaglio (§ 2.2);
- se vuoi conservarne una copia, prima l'esportazione (§§ 9–10).

È la procedura in tre tempi già collaudata in staging il 6 dicembre: database, KV,
rilascio. **Si lavora sempre con la stessa lista di file, `LISTA`**, quella restituita dal
primo passo: è la stessa per la cancellazione in KV, per la verifica e per il rilascio.

**5.1 Database: il contributo sparisce subito, i suoi file restano «da cancellare»:**
```sql
begin; set local role mv_contributions_owner; do $$ begin if (select environment from contributions.settings where singleton) is distinct from '<AMBIENTE>' then raise exception 'ambiente sbagliato o marcatore assente: nulla è cambiato'; end if; if not exists (select 1 from contributions.submissions where id = 'ID') then raise exception 'contributo inesistente: nulla è cambiato'; end if; end $$; select contributions.delete_submission('ID') as lista; commit;
```
**Atteso:** la `LISTA` dei suoi file, come `{3eb9…,4093…}`, oppure `{}` se non ne aveva.
- Testi e recapiti sono già cancellati.
- **Copia la `LISTA`** nel registro (§ 12): sono id tecnici, non dati personali. Servirà
  nei tre passi successivi.
- Se è `{}`, hai finito.

**5.2 Le chiavi KV della `LISTA`** (incolla la `LISTA` al posto di `LISTA`):
```sql
select json_agg('files/' || x order by x) as chiavi from unnest('LISTA'::uuid[]) x;
```
**Atteso:** un array come `["files/3eb9…","files/4093…"]`, con tanti elementi quanti
sono gli id della `LISTA`. Copia la cella, poi nel Terminale:
```bash
pbpaste > /Volumes/MV-amministrazione/kv-da-cancellare.json && cat /Volumes/MV-amministrazione/kv-da-cancellare.json
```

**5.3 KV: cancellazione, poi verifica chiave per chiave.**
```bash
wrangler kv bulk delete /Volumes/MV-amministrazione/kv-da-cancellare.json --namespace-id <NAMESPACE> --remote && echo "COMANDO RIUSCITO" || echo "COMANDO FALLITO"
```
Wrangler chiede conferma: rispondi `y`. **Atteso:** `COMANDO RIUSCITO`. Altrimenti
ripeti il comando.

Poi la verifica, che legge le chiavi dallo stesso file:
```bash
tutte=1; for k in $(tr -d '[]" \n' < /Volumes/MV-amministrazione/kv-da-cancellare.json | tr ',' ' '); do if out=$(wrangler kv key list --namespace-id <NAMESPACE> --remote --prefix "$k"); then if printf '%s' "$out" | grep -q "\"$k\""; then echo "ANCORA PRESENTE $k"; tutte=0; else echo "cancellata $k"; fi; else echo "ERRORE comando $k"; tutte=0; fi; done; [ $tutte = 1 ] && echo "TUTTE CANCELLATE: si può rilasciare" || echo "NON RILASCIARE"
```
**Atteso:** una riga `cancellata` per chiave e alla fine `TUTTE CANCELLATE`.
- KV può impiegare circa un minuto. Con `ANCORA PRESENTE`, riprova la verifica dopo un
  minuto; se persiste, ripeti la cancellazione.
- Con `NON RILASCIARE` **non andare avanti**.

*Provato in staging l'11 dicembre:* cancellazione e verifica delle due chiavi, poi
rilascio della stessa `LISTA`.

**5.4 Rilascio, solo dopo `TUTTE CANCELLATE`, con la stessa `LISTA`**, incollata in
**due** punti:
```sql
begin; set local role mv_contributions_owner; do $$ declare v_ids uuid[] := 'LISTA'; v_n integer; begin if (select environment from contributions.settings where singleton) is distinct from '<AMBIENTE>' then raise exception 'ambiente sbagliato o marcatore assente: nulla è cambiato'; end if; if cardinality(v_ids) = 0 or (select count(*) from contributions.files where id = any (v_ids) and discarded) <> cardinality(v_ids) then raise exception 'la lista non corrisponde a file in cancellazione: nulla è cambiato'; end if; v_n := contributions.release_files(v_ids); if v_n <> cardinality(v_ids) then raise exception 'rilasciati % su %: nulla è cambiato', v_n, cardinality(v_ids); end if; end $$; select count(*) as ancora_presenti from contributions.files where id = any ('LISTA'::uuid[]); commit;
```
**Atteso:** `ancora_presenti` = `0`. Lo spazio occupato torna disponibile. Vengono
rilasciati **solo** i file della `LISTA`, mai altri.

Alla fine:
- `wrangler logout`;
- cancella `kv-da-cancellare.json`;
- smonta l'immagine;
- nota nel registro.

---

## 6. Richieste sui dati (accesso, rettifica, cancellazione)

**Ambiente:** produzione.

La qualificazione dei dati, i tempi di risposta, le modalità di verifica dell'identità e
i casi particolari si definiscono nell'**audit privacy (B6)** e nell'informativa. Questa
è solo la parte operativa, **provvisoria**.

**6.0 Prima di tutto: chi chiede?** Prima di comunicare, correggere o cancellare dati
serve una verifica **proporzionata** che la richiesta venga da chi ha inviato il
contributo. In via provvisoria:
- **la richiesta arriva dall'indirizzo e-mail registrato nel contributo** (§ 6.1):
  rispondi **a quell'indirizzo**, chiedendo di confermare la richiesta;
- **arriva da un altro indirizzo, o il contributo non ha recapiti:** chiedi elementi che
  solo l'autore conosce (data approssimativa, contenuto, file inviati) e confrontali con
  il dettaglio (§ 2.2), senza rivelarli per primo;
- **nel dubbio non comunicare né modificare nulla**, e annota la richiesta nel registro
  (data, tipo, esito), senza i dati della persona.

**6.1 Trovare i contributi di una persona.** Con l'indirizzo e-mail (sostituisci
`INDIRIZZO`):
```sql
set role mv_contributions_owner; select id, received_on, kind, name is not null as ha_nome from contributions.submissions where lower(email) = lower('INDIRIZZO') order by received_on; reset role;
```
- **Senza risultati:** il contributo potrebbe non avere recapiti, o averli già azzerati.
  Chiedi alla persona data e argomento e cerca nell'elenco (§ 2.1).
- **Non cercare nei testi** con parole generiche, per non leggere contributi di altri più
  del necessario.

**6.2 Accesso**, dopo la verifica (§ 6.0):
1. esegui il dettaglio (§ 2.2) e i file (§ 2.3);
2. salvali come CSV nell'immagine cifrata;
3. scarica gli allegati (§ 3);
4. invia tutto alla persona all'indirizzo verificato.

**6.3 ⚠️ Rettifica di un campo**, dopo la verifica (§ 6.0). Per esempio il nome:
```sql
begin; set local role mv_contributions_owner; do $$ begin if (select environment from contributions.settings where singleton) is distinct from '<AMBIENTE>' then raise exception 'ambiente sbagliato o marcatore assente: nulla è cambiato'; end if; if not exists (select 1 from contributions.submissions where id = 'ID') then raise exception 'contributo inesistente: nulla è cambiato'; end if; end $$; update contributions.submissions set name = 'NUOVO VALORE' where id = 'ID'; select id, name from contributions.submissions where id = 'ID'; commit;
```
**Atteso:** una sola riga, con il nuovo valore.
- Per l'e-mail: `email` al posto di `name`, nei due punti.
- I campi hanno vincoli di lunghezza e formato: se l'aggiornamento viene rifiutato,
  nulla cambia.

**6.4 ⚠️ Cancellazione**, dopo la verifica (§ 6.0): solo dei recapiti (§ 4.2), oppure
dell'intero contributo con i file (§ 5).

**6.5 Sondaggio e statistiche di visita.**
- I voti sono registrati con una chiave derivata dal cookie del browser e da un valore
  segreto del server, senza nome né indirizzo. Gli strumenti attuali non permettono di
  trovare il voto di una persona.
- I contatori di Research Analytics sono somme giornaliere, senza righe per singolo
  visitatore.
- Come rispondere a una richiesta su questi dati si decide nell'audit (B6).

---

## 7. Esportare i contatori di Research Analytics

**Ambiente:** produzione. **Modifica:** no.

Riferimento completo: [research-analytics.md](research-analytics.md) § 4 (colonne,
metriche, soglie).

**Un intervallo di giorni** (sostituisci le date):
```sql
set role mv_research_analytics_owner; select * from research_analytics.export where day between '2027-01-01' and '2027-01-31' order by day, event, key; reset role;
```
**Atteso:** colonne `day`, `taxonomy_version`, `event`, `key`, `count`,
`active_seconds`. Scarica il CSV (§ 0.3) in `/Volumes/MV-amministrazione/ricerca/`.

**Visite per giorno:**
```sql
set role mv_research_analytics_owner; select day, count as visite from research_analytics.export where event = 'page_view' and key = '' order by day desc limit 60; reset role;
```

**Precauzioni:**
- le classificazioni delle provenienze ampliate da B16 valgono **dal giorno del loro
  rilascio** (data registrata nella checklist, B16). I contatori precedenti non vengono
  riclassificati;
- nelle viste condivise fuori dal gruppo di lavoro, niente valori sotto 10.

---

## 8. Controllo dei nuovi contributi (sostituisce la notifica e-mail, B13)

**Frequenza:** ogni giorno nelle prime due settimane, poi ogni settimana.

1. L'elenco dei non esaminati: § 2.1 con `where s.reviewed_on is null`.
2. Per ciascuno: leggi il dettaglio (§ 2.2) e gli eventuali allegati (§ 3).
3. Poi segnalo come esaminato (§ 4.1).

---

## 9. Esportazione periodica dei dati (CSV)

**Ambiente:** produzione. **Modifica:** no. **Frequenza:** una volta al mese, e prima di
ogni operazione straordinaria.

**Che cosa è, e che cosa non è:**
- è un'**esportazione periodica dei dati**: permette di consultarli e, se servisse, di
  ricostruirli a mano;
- **non è ancora un backup ripristinabile.** Un ripristino non è mai stato provato. La
  **prova minima di ripristino in locale** è un requisito pre-lancio (checklist, B7), da
  definire e fare più avanti;
- il piano Free di Supabase non offre backup automatici utilizzabili;
- tabelle, funzioni e ruoli non sono esportati: stanno nelle migration del repository.

**9.1 Le esportazioni.** Ogni query va eseguita da sola, e il suo risultato si scarica
come CSV (§ 0.3) in `/Volumes/MV-amministrazione/backup-AAAA-MM-GG/`. Ogni riga porta la
colonna `righe_totali`, che serve alla verifica del § 9.2.

| File | Query |
|---|---|
| `contributi.csv` | `set role mv_contributions_owner; select *, count(*) over () as righe_totali from contributions.submissions order by received_on, id; reset role;` |
| `file.csv` | `set role mv_contributions_owner; select *, count(*) over () as righe_totali from contributions.files order by uploaded_on, id; reset role;` |
| `sondaggi.csv` | `set role mv_participation_owner; select *, count(*) over () as righe_totali from participation.polls; reset role;` |
| `voti-per-giorno.csv` | `set role mv_participation_owner; select poll_id, day, choice, sum(n) as voti, count(*) over () as righe_totali from (select poll_id, cast_on as day, choice, count(*) as n from participation.votes group by 1, 2, 3 union all select poll_id, day, choice, votes from participation.daily_totals) x group by 1, 2, 3 order by 1, 2, 3; reset role;` |
| `ricerca.csv` | `set role mv_research_analytics_owner; select *, count(*) over () as righe_totali from research_analytics.export order by day, event, key; reset role;` |
| `impostazioni.csv` | `select 'sondaggio' as modulo, environment, operations_enabled from participation.settings union all select 'contributi', environment, operations_enabled from contributions.settings union all select 'ricerca', environment, operations_enabled from research_analytics.settings;` |

**9.2 Verifica della completezza.** L'editor potrebbe limitare le righe esportate. Per
ogni file, conta le righe del CSV; il comando gestisce anche i testi che vanno a capo:
```bash
cd /Volumes/MV-amministrazione/backup-AAAA-MM-GG && for f in *.csv; do echo "$f: $(python3 -c 'import csv,sys; print(sum(1 for _ in csv.reader(open(sys.argv[1], newline="", encoding="utf-8"))) - 1)' "$f") righe"; done
```
**Atteso:** per ogni file, lo stesso numero della colonna `righe_totali`. Per
`impostazioni.csv` le righe sono 3.

Se un file ha meno righe:
- l'esportazione è stata tagliata e **non va considerata completa**;
- riesportala a blocchi, per esempio aggiungendo `where received_on < '…'` e poi
  `>= '…'`;
- *da provare* con più righe di quante l'editor ne mostri. In staging le esportazioni
  avevano poche righe.

**Che cosa non c'è, per scelta:**
- le chiavi dei singoli voti, perché i voti si salvano già aggregati per giorno. Un
  ripristino da questi file conserva i risultati, non la protezione dal voto doppio di
  chi aveva già votato. Va confermato nell'audit;
- i limiti di frequenza (`usage`, `vote_rate`): dati tecnici che si rigenerano.

**Precauzioni:**
- questi file contengono testi e recapiti: vanno solo nell'immagine cifrata, poi nella
  seconda copia (§ 0.5);
- quante esportazioni tenere si decide con le durate di conservazione (B6).

---

## 10. Esportazione degli allegati (KV)

**Ambiente:** produzione. **Modifica:** no. **Frequenza:** insieme al § 9, nella stessa
cartella. *Provato in staging l'11 dicembre:* 2 allegati su 2, dimensioni esatte.

**10.1 L'elenco degli allegati collegati a un contributo**, con estensione e dimensione:
```sql
set role mv_contributions_owner; select count(*) as allegati, string_agg('files/' || id || ' ' || case content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/heic' then 'heic' else 'pdf' end || ' ' || byte_size, E'\n' order by id) as elenco from contributions.files where submission_id is not null and not discarded; reset role;
```
Annota il numero `allegati` e copia la cella `elenco`, poi:
```bash
B=/Volumes/MV-amministrazione/backup-AAAA-MM-GG/allegati && mkdir -p "$B" && pbpaste > "$B/elenco.txt" && grep -c . "$B/elenco.txt"
```
**Atteso:** lo stesso numero di `allegati`.

**10.2 Scaricamento**, uno per riga, con il controllo dell'esito di Wrangler e della
dimensione:
```bash
ok=0; err=0; while read -r chiave est dim; do [ -n "$chiave" ] || continue; f="$B/${chiave#files/}.$est"; if wrangler kv key get "$chiave" --namespace-id <NAMESPACE> --remote > "$f" && [ "$(stat -f %z "$f")" = "$dim" ]; then echo "ok $chiave"; ok=$((ok+1)); else echo "ERRORE $chiave"; rm -f "$f"; err=$((err+1)); fi; done < <(cat "$B/elenco.txt"; echo); echo "scaricati: $ok, errori: $err"
```
**Atteso:** `errori: 0` e `scaricati` uguale ad `allegati`. Per ogni `ERRORE` ripeti lo
scaricamento di quel file (§ 3).

**10.3 Coerenza fra database e allegati:**
- `allegati` (§ 10.1) è uguale alle righe di `file.csv` (§ 9) con `submission_id`
  valorizzato e `discarded` falso;
- `scaricati` è uguale ad `allegati`, e ogni file ha la dimensione registrata.

Se i numeri non tornano, l'esportazione **non è completa**: annotalo e ripeti.

Alla fine:
- `wrangler logout`;
- smonta l'immagine e aggiorna la seconda copia (§ 0.5).

**Nota:** ogni lettura da KV conta nelle quote gratuite (100.000 letture al giorno) e può
lasciare una copia temporanea in cache fuori dall'UE per circa 60 secondi. È il limite
annotato in B6.

---

## 11. Retention manuale

Le durate di conservazione si decidono con l'informativa (B6). Fino ad allora valgono
soltanto i meccanismi tecnici già previsti.

**11.1 ⚠️ Sondaggio: aggregazione dei voti vecchi.** **Frequenza:** una volta al mese.
- **Effetto:** le chiavi dei voti con più di 92 giorni diventano totali giornalieri. I
  risultati non cambiano: la funzione lo verifica e altrimenti annulla.
- **Perché 92 giorni:** il cookie di voto dura 90 giorni; dopo, la chiave non serve più
  a impedire il voto doppio.
```sql
begin; set local role mv_participation_owner; do $$ begin if (select environment from participation.settings where singleton) is distinct from '<AMBIENTE>' then raise exception 'ambiente sbagliato o marcatore assente: nulla è cambiato'; end if; end $$; select participation.aggregate_expired('riaccendere-2026') as esito; commit;
```
**Atteso:** un risultato con `"results_unchanged": true` e il numero di voti aggregati,
anche `0`. Un errore significa che non è cambiato nulla.

**11.2 ⚠️ Contributi: file orfani.** Sono file caricati ma mai collegati a un invio,
cioè moduli abbandonati. **Frequenza:** una volta alla settimana.

1. **La `LISTA` degli orfani** più vecchi di 7 giorni:
   ```sql
   set role mv_contributions_owner; select count(*) as orfani, coalesce(array_agg(id order by id), '{}') as lista from contributions.orphan_files(7); reset role;
   ```
   Se `orfani` è `0`, hai finito. Altrimenti copia la `LISTA` nel registro.
2. **Scarto nel database, con quella `LISTA`**:
   ```sql
   begin; set local role mv_contributions_owner; do $$ declare v_ids uuid[] := 'LISTA'; v_n integer; begin if (select environment from contributions.settings where singleton) is distinct from '<AMBIENTE>' then raise exception 'ambiente sbagliato o marcatore assente: nulla è cambiato'; end if; v_n := contributions.discard_files(v_ids); if v_n <> cardinality(v_ids) then raise exception 'scartati % su %: nulla è cambiato', v_n, cardinality(v_ids); end if; end $$; select 'scartati' as esito; commit;
   ```
   **Atteso:** `scartati`. Con un errore non è cambiato nulla: rifai il passo 1.
3. **KV e rilascio, con la stessa `LISTA`:** §§ 5.2, 5.3 e 5.4.

**11.3 Contributi, recapiti e contatori di ricerca:** nessuna cancellazione periodica
finché le durate non sono decise (B6). Quando lo saranno, si aggiungerà qui la procedura,
con le funzioni esistenti (§§ 4.2 e 5).

---

## 12. Calendario e registro

| Quando | Che cosa | § |
|---|---|---|
| ogni giorno nelle prime 2 settimane, poi ogni settimana | nuovi contributi | 8 |
| ogni giorno nelle prime 2 settimane e nei giorni di picco | quote Cloudflare (richieste Functions, query Hyperdrive) | checklist B15 |
| ogni settimana | file orfani | 11.2 |
| ogni mese | esportazione dei dati e degli allegati, seconda copia | 9, 10, 0.5 |
| ogni mese | aggregazione dei voti | 11.1 |
| su richiesta | richieste sui dati | 6 |

**Registro:** un file di testo nell'immagine cifrata, per esempio `registro.txt`.
- Una riga per operazione: data, procedura, ambiente, esito, numeri.
- Per le cancellazioni, anche la `LISTA` dei file: sono id tecnici.
- Mai nomi, indirizzi o testi.

Per esempio:
```
2027-03-01  § 11.1 retention sondaggio  production  ok, 132 voti aggregati
2027-03-01  § 9-10 esportazione         production  ok, 6 CSV completi, 14/14 allegati
2027-03-02  § 5 cancellazione           production  ok, LISTA {3eb9…,4093…} rilasciata
```

## 13. Se qualcosa va storto

- **Un comando SQL dà errore:** nelle procedure con `begin … commit` non è cambiato
  nulla. Rileggi l'ambiente (§ 0.4), l'`ID` e la `LISTA`.
- **Una cancellazione in tre tempi si è fermata.** Riprendi con la `LISTA` annotata nel
  registro, dal passo successivo all'ultimo riuscito:
  - dopo il 5.1: dal 5.2;
  - dopo la cancellazione in KV: dalla verifica del 5.3.

  Se la `LISTA` è andata persa, questi sono i file ancora in attesa di cancellazione:
  ```sql
  set role mv_contributions_owner; select count(*) as in_attesa, coalesce(array_agg(id order by id), '{}') as lista from contributions.pending_deletions(); reset role;
  ```
  Usala come `LISTA` dal 5.2.
- **Un modulo va fermato subito**, per abusi o errori:
  ```bash
  scripts/remote/migrate.sh <AMBIENTE> --disable --module contributions
  ```
  oppure `participation` o `research_analytics`.
  - Le scritture si fermano subito; le pagine già aperte ricevono «non disponibile».
  - In produzione `migrate.sh` funzionerà dopo B9: oggi rifiuta `production` di
    proposito.
- **Dubbi:** non improvvisare cancellazioni. Fai prima un'esportazione (§§ 9–10).

---

## 14. Collaudo in staging (11 dicembre 2026)

Deployment `12ca49a8` (push `d8ff3ca..a02d62b`); Research Analytics e Contributions accesi
solo per la prova, Participation spento; tutti dati sintetici.

**Osservato direttamente** (dal browser integrato e da GitHub/Cloudflare):
- deployment riuscito; Access attivo: 302 senza sessione su pagina e API;
- pagina in modalità `server`, tassonomia 1.1, con la regola B16 nel codice servito;
- connettività a moduli spenti: 503 in 169–211 ms per tutti e tre (08:15 UTC);
- beacon automatici della pagina di prova disattivati prima della prova, così i
  contatori contengono solo gli invii voluti;
- lotto B16 di 5 `page_view` → 204 (08:20:15 UTC);
- contributo sintetico dal modulo vero della pagina, «materiale», caricamento con una JPG
  reale (6.479 byte) e un PDF minimo (193 byte), recapiti di prova: i due caricamenti →
  200 e l'invio → 200 (08:20:36 UTC).

**Confermato dall'utente** (editor SQL, Terminale, Real-time logs):
- controllo dell'ambiente (§ 0.4) prima e dopo l'accensione; Real-time logs aperti;
- B16: 16 righe di contatori, esattamente quelle attese:
  - `gmail`, `corriere`, `google`, `outlook`, `none`;
  - l'alias `chatgpt`, `launch`, `utm_medium=other`;
  - nessun valore non valido conservato;
- § 1: stato, conteggi ed esportazione del sondaggio;
- § 2: elenco, dettaglio e metadati del contributo (2 file, 193 e 6.479 byte);
- § 3 e § 10: scaricamento singolo e multiplo con Wrangler, `scaricati: 2, errori: 0`,
  file leggibili;
- §§ 4.1, 6.1, 6.3, 4.2: «esaminato», ricerca per e-mail, rettifica e azzeramento dei
  recapiti;
- § 7: vista `export` con le 16 righe;
- § 9: esportazioni CSV;
- § 5: cancellazione protetta del contributo; verifica delle due chiavi in KV; rilascio
  della stessa `LISTA` (`{34f2208e…,3a8dc5ac…}`);
- § 11.1: retention del sondaggio, `results_unchanged: true`;
- spegnimento dei tre moduli;
- pulizia protetta: 3 righe di `contributions.usage` e 16 contatori, risultato `0 | 0`.

**Scostamenti accettati per la prova:** con soli dati sintetici, i file sono stati
salvati in `~/Downloads/MV-test-staging` invece che nell'immagine cifrata, e l'elenco del
§ 10 è stato scritto a mano invece che con `pbpaste`. In produzione valgono §§ 0.5 e 10.1.

**Non provato in staging, ancora aperto:**
- **orfani (§ 11.2):** un file diventa orfano solo dopo almeno un giorno, e la data non
  è stata forzata. Verificato in locale; resta da provare in staging;
- **ripristino da un'esportazione:** requisito pre-lancio (B7);
- limite di righe dell'editor con esportazioni grandi; nome esatto del pulsante CSV;
- dashboard KV come alternativa a Wrangler.

**Chiusura (confermata dall'utente):** `wrangler logout` eseguito; materiali temporanei
di collaudo, compresa `~/Downloads/MV-test-staging`, rimossi.


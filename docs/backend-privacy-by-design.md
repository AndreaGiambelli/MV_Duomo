# Banner-free by design — cookie, memorizzazione, identificativi

Requisito architetturale (2 dicembre 2026): Milano Visibile deve essere, **per quanto
giuridicamente possibile**, utilizzabile senza cookie banner. Si usano solo cookie e
strumenti di memorizzazione **strettamente necessari** a un servizio richiesto dal lettore,
e strumenti analytics compatibili con le condizioni di esenzione dal consenso preventivo.

Questo documento è tecnico, non un parere legale. Prima del lancio è previsto un **audit
tecnico e normativo** dell'intero sistema; ciò che segue ne è il materiale di partenza.

## Regole

1. **L'assenza di cookie non è una prova di conformità.** La regola sull'accesso al
   terminale (art. 122 del Codice privacy, che recepisce l'art. 5(3) della direttiva
   ePrivacy) riguarda **qualunque** informazione memorizzata o letta nel dispositivo:
   cookie, `localStorage`, `sessionStorage`, IndexedDB, cache, identificativi calcolati
   (fingerprinting). Le Linee guida EDPB 2/2023 includono anche tecniche come pixel,
   parametri di tracciamento negli URL e invii di dati del dispositivo a terzi. Per ogni
   modulo si guarda quindi **tutto** ciò che legge, scrive o trasmette, non solo i cookie.
2. **Ogni modulo, prima dell'implementazione,** compila la scheda qui sotto e la fa
   approvare. Un modulo senza scheda approvata non si accende (`MV_FEATURES`).
3. **Il cookie anti-voto multiplo** si crea **solo quando serve alla partecipazione**:
   nella risposta al voto, non all'apertura del sito né alla lettura del sondaggio.
4. **Nessun cookie banner e nessuna consent management platform** senza una decisione
   esplicita. Se una funzione richiedesse il consenso, la prima risposta è cambiare la
   funzione, non aggiungere il banner.
5. **Nessuna richiesta a terze parti dal browser** (font, script, mappe, video, widget,
   pixel) senza scheda e approvazione. I font e gli script sono già serviti dal sito.
6. **Statistiche aggregate prima di tutto.** Se una domanda di ricerca si può rispondere
   con contatori aggregati, non si raccolgono eventi individuali.
7. **Il backend non riceve ciò che non usa.** I log applicativi non contengono IP, user
   agent, query, corpo o header (verificato da test).

## Stato attuale del sito (verificato il 2 dicembre 2026 sulla build `dist/`)

| Voce | Esito |
|---|---|
| Cookie impostati dal sito | **nessuno** online. In locale, con il sondaggio attivo, solo `mv_poll` dopo un voto (scheda sotto). Nessun `document.cookie` nel codice |
| `localStorage`, `sessionStorage`, IndexedDB, Cache API, service worker | **nessuno** (ricerca nel codice pubblicato) |
| Richieste del browser a terze parti | **nessuna**: font, D3 e asset sono serviti da `milanovisibile`/Pages. Gli host esterni nel codice sono solo link cliccabili (LinkedIn, Instagram, Garante privacy, crediti) e namespace (`w3.org`) |
| Identificativi temporanei o persistenti | **nessuno**. Gli analytics in modalità `dev` tengono un registro **in memoria**, solo in locale. Online sono spenti, salvo la modalità `server` di Research Analytics, che non usa identificativi (scheda sotto) |
| Cookie di infrastruttura | **Cloudflare Access** sulle anteprime imposta `CF_AppSession` già alla prima richiesta (osservato il 3 dicembre 2026, `Secure; HttpOnly`, un giorno) e `CF_Authorization` dopo l'accesso **solo sulle anteprime protette**, per l'accesso dell'autore: non riguarda i lettori del sito pubblicato. Cloudflare può impostare cookie tecnici di sicurezza (es. `__cf_bm` del bot management) **solo se** tali funzioni vengono attivate su una zona: oggi nessuna zona Cloudflare per il dominio |
| Da verificare all'audit | le intestazioni reali delle risposte di produzione (nessun `Set-Cookie`), il comportamento di Cloudflare Web Analytics se attivato, Turnstile se adottato |

## Scheda per modulo (da compilare prima dell'implementazione)

Ogni modulo risponde a queste domande, in questo documento:

1. **Cookie:** nome, finalità, durata, attributi, **momento di creazione**, chi lo legge.
2. **Memorizzazione locale:** `localStorage`, `sessionStorage`, IndexedDB, cache o altri
   meccanismi di identificazione (incluse tecniche calcolate).
3. **Richieste a terze parti:** quali host, quando, con quali dati.
4. **Dati raccolti e trasmessi:** campo per campo, dal browser al backend e dal backend
   al database.
5. **Identificativi:** temporanei o persistenti; dove vivono; per quanto.
6. **Ricostruzione di comportamenti individuali:** è possibile collegare più azioni della
   stessa persona? Con quali dati, da parte di chi (noi, fornitori)?
7. **Alternative aggregate:** si può ottenere lo stesso risultato con contatori aggregati?
8. **Base dell'esenzione:** perché lo strumento è strettamente necessario al servizio
   richiesto, o perché rientra nelle condizioni di esenzione per gli analytics.

### Participation (sondaggio) — implementato in locale, spento online, permanente

Scheda tecnica, da validare all'audit. Non modifica il testo legale definitivo
(`informative/privacy.html` resta in bozza).

| Voce | Situazione |
|---|---|
| Cookie | **`mv_poll`**. Valore: token casuale da 128 bit (22 caratteri). Attributi: `HttpOnly; SameSite=Strict; Path=/api/participation; Max-Age=…`, `Secure` su HTTPS e sempre in produzione, nessun `Domain` (host-only) |
| Momento di creazione | **solo nella risposta a un voto accettato** (`POST /api/participation/vote`) quando il browser non lo aveva. Mai all'apertura dell'articolo, durante lo scroll, alla lettura del sondaggio o dei risultati (verificato nel browser e via HTTP) |
| Durata | **al massimo 90 giorni** dal voto (più breve solo se il sondaggio ha una data di chiusura più vicina; oggi non ne ha: è permanente). Dopo la scadenza lo stesso browser può rispondere di nuovo: il sondaggio conta risposte raccolte, non persone |
| Finalità | unica: riconoscere che quel browser ha già votato, per non contare due volte lo stesso voto e mostrargli «Hai già risposto». **Non** usato per analytics, personalizzazione o altro |
| Chi lo legge | solo il backend del sondaggio (il percorso lo limita a `/api/participation`; `HttpOnly` lo nasconde agli script della pagina) |
| Cancellazione | scade da solo; il visitatore può cancellarlo dalle impostazioni del browser (i cookie di `milanovisibile.com` o dell'anteprima). Cancellarlo permette di votare di nuovo |
| Natura del token | trattato **prudenzialmente come identificativo pseudonimo**: identifica un browser (non una persona) per la durata del cookie. Non è collegato ad altri dati, ma non lo definiamo anonimo |
| Memorizzazione locale | nessuna. Nessun `localStorage`, `sessionStorage`, IndexedDB. L'identificativo della richiesta (`submission`, 128 bit) vive solo in memoria nella pagina aperta e serve solo all'idempotenza |
| Terze parti | nessuna richiesta dal browser. Turnstile predisposto, **non attivo**, nessuno script nella pagina |
| Dati trasmessi | browser → backend: la risposta, la `submission`, il cookie se esiste. Backend → database: sondaggio, risposta, `dedupe_key` = HMAC-SHA256(pepper, token) |
| Dati conservati | per voto, **solo per il periodo della deduplica** (fino al giorno del voto + 91, aggregati dal 92°): sondaggio, risposta, giorno (UTC), `dedupe_key`. Poi **solo aggregati**: numero di risposte per giorno e per risposta (`daily_totals`), senza chiave né identificativo. Mai IP, user agent, ora, fingerprint, email, identificativo analytics, token in chiaro |
| Ricostruzione di comportamenti individuali | no: un voto per chiave, nessun orario, nessun collegamento con analytics o contributi; senza il pepper la chiave non si ricollega a un token. Con il pepper e il cookie di un browser si può sapere **come ha votato quel browser** finché la riga esiste (al più ~92 giorni): è il caso d'uso di «Hai già espresso la tua opinione» e resta nel perimetro del titolare. Dopo l'aggregazione non resta nulla di individuale |
| Alternative aggregate | i risultati esposti sono solo aggregati, con soglia di 20 voti. L'alternativa senza cookie (nessuna deduplica) resta possibile se l'audit la preferisce |
| Ambienti | in sviluppo e staging ogni risposta è classificata **sintetica** dal database (non dalla richiesta); in produzione le righe sintetiche sono rifiutate. I dati di prova non possono finire tra i dati reali |
| Log | una riga per richiesta: percorso, metodo, stato, durata, codice. Mai la risposta, il cookie, la submission, IP o user agent (test) |
| Conservazione | direzione approvata: cookie ≤ 90 giorni; righe individuali e chiavi solo per la deduplica; poi totali per risposta e conteggi per risposta e giorno. Operazione amministrativa atomica, idempotente e verificabile (`aggregate_expired`), lanciata a mano, nessuna procedura automatica remota attiva. Dettagli in [backend-poll-proposal.md](backend-poll-proposal.md) |
| Esenzione dal consenso | cookie tecnico strettamente necessario a un servizio richiesto (votare una volta), creato solo quando il visitatore lo usa: da confermare all'audit, durata compresa |

Nessun nuovo cookie, identificativo persistente o servizio esterno è stato introdotto con
il sondaggio permanente e la conservazione. La classificazione giuridica del cookie e
l'informativa definitiva restano all'audit pre-lancio.

Dettagli: [backend-poll-api.md](backend-poll-api.md), [backend-poll-proposal.md](backend-poll-proposal.md).

### Research Analytics (V1, 7 dicembre 2026) — collaudato in staging l'11 dicembre, spento

Scheda tecnica, da validare all'audit. Disegno e operazioni:
[research-analytics.md](research-analytics.md). Il testo legale non cambia
(`informative/privacy.html` resta in bozza).

**Cosa tratta la nostra applicazione:**

| Voce | Situazione |
|---|---|
| Cookie | **nessuno**: la rotta risponde senza `Set-Cookie` (test RA7, WA1, BA1) |
| Memorizzazione locale | **nessuna**: niente `localStorage`, `sessionStorage` o IndexedDB. Gli eventi della visita restano in memoria nella pagina aperta fino all'invio, poi spariscono. Nessun registro degli eventi fuori dalla modalità di sviluppo |
| Identificativi | **nessuno**, nemmeno temporaneo o di visita: le deduplicazioni «una volta per visita» sono insiemi in memoria nella pagina |
| Dati letti dal browser | quelli della tassonomia 1.1: sezioni, anni, insegne, foto, video, clic di navigazione, esiti a codici chiusi (per un allegato solo l'esito del tentativo, mai nome, dimensione, contenuto o identificativo); larghezza della finestra ridotta a `phone` / `tablet` / `desktop`; `prefers-reduced-motion`; dominio di provenienza; i cinque `utm_*` ripuliti. Mai testo libero, risposte al sondaggio, contenuti o recapiti dei contributi, posizione dello scroll, movimenti, messaggi d'errore |
| Dati trasmessi | browser → backend, al massimo 2 volte per visita (`sendBeacon`): `{ v, events }`. Backend → database: righe (evento, chiave, conteggio, secondi) |
| Riduzione lato server | il dominio di provenienza diventa una categoria (`google`, `instagram`, …, `other`, `none`); gli `utm_*` restano solo se sono tra i valori ammessi, altrimenti `other`. Un evento fuori tassonomia si scarta |
| Dati conservati | **solo contatori per giorno** (fuso di Roma): giorno, versione, evento, chiave, conteggio, somma dei secondi attivi. Nessun evento grezzo, nessuna riga per visita, nessun orario, nessun identificativo |
| Mai conservati | identificativi di visitatori, IP, user agent, fingerprint, cookie, cronologie individuali, orari esatti, risposte al sondaggio, contenuti dei contributi, recapiti |
| Collegamenti | **nessuno** con voti o contributi individuali: schema, ruolo e connessione propri. La risposta al sondaggio non entra mai negli eventi |
| Ricostruzione di comportamenti individuali | no: un contatore somma tutte le visite del giorno. Con pochissime visite un conteggio giornaliero può riguardare una sola persona: per questo nelle viste condivise vale la soglia di 10 |
| Conservazione | gli aggregati effettivamente anonimi a lungo termine, subordinatamente all'audit. Nessun processo di cancellazione necessario |
| Log | una riga per richiesta: percorso, metodo, stato, durata, codice. Mai eventi, proprietà, sorgenti, IP o user agent (test RA11) |
| Ambienti | il marcatore d'ambiente del database tiene separati sviluppo, staging e produzione; lo staging si svuota dopo il collaudo |
| Terze parti | nessuna oltre all'infrastruttura già in uso; nessuno script esterno nella pagina |

**Cosa tratta l'infrastruttura (Cloudflare), indipendentemente dal nostro codice:**
- per trasportare ogni richiesta, comprese le due di analytics, Cloudflare riceve
  l'indirizzo IP, lo user agent e le intestazioni HTTP;
- li tratta come fornitore, secondo le proprie condizioni: protezione, instradamento,
  eventuali metriche aggregate del proprio pannello;
- il nostro Worker non li legge, non li registra e non li conserva;
- i Real-time logs mostrano solo le righe che scriviamo noi, e solo mentre qualcuno li
  guarda;
- intestazioni `NEL` / `Report-To`: già annotate nell'audit (B6);
- Hyperdrive e Supabase vedono la connessione del Worker, non il browser.

L'informativa dovrà distinguere i dati raccolti dall'applicazione (questa scheda) dai
metadati trattati dal fornitore.

**Esenzione dal consenso (da verificare all'audit, B6):**
- **Il disegno:** nessuna informazione archiviata sul dispositivo; solo statistiche
  aggregate; nessun incrocio, nessuna profilazione, nessuna terza parte nuova.
- **Il punto da valutare:** l'invio di informazioni lette dal browser (larghezza della
  finestra, preferenza di movimento, provenienza, eventi). Va valutato rispetto all'art.
  122 del Codice privacy e all'art. 5(3) ePrivacy, come li interpretano le linee guida
  EDPB 2/2023 sull'ambito tecnico, e rispetto alle linee guida del Garante del 2021
  sugli strumenti statistici.
- L'obiettivo resta banner-free by design, subordinatamente all'audit.

### Contributions (V1, 4 dicembre 2026)

Disegno: [backend-contributions-proposal.md](backend-contributions-proposal.md), versione
minima. Database: migration `20261204200000_contributions_core.sql`.

| Voce | V1 |
|---|---|
| Cookie | **nessuno** |
| `localStorage` / `sessionStorage` / IndexedDB | **nessuno**. L'identificativo dell'invio (`submission`) vive in memoria, per la pagina, solo per rendere sicuro un nuovo tentativo |
| Terze parti | nessuna oltre a Cloudflare (Pages, Access, Hyperdrive, **Workers KV** per gli allegati) e Supabase (database, `eu-central-1`). La notifica email del lancio (checklist B13) passerà da Cloudflare Email Service, senza dati personali |
| Dati del contributo | le risposte del form: tipo, modalità, risposta sui diritti, tipo di ricordo, testo, periodo, autore o provenienza, link; la versione del consenso; il **giorno** di ricezione; lo stato «esaminato» |
| Dati personali | **nome** (facoltativo) ed **email** (obbligatoria per i materiali, facoltativa per i ricordi), come chiede il form. Azzerabili senza toccare il materiale (`clear_contacts`) |
| Allegati | JPG, PNG, HEIC o PDF, al massimo 3 da 10 MB, riconosciuti dal contenuto; privati, chiave casuale (UUID), senza nome originale; nessun derivato, nessuna elaborazione. I metadati EXIF restano nell'originale privato: se ne riparla solo per una pubblicazione autorizzata |
| Dove stanno gli allegati | **Workers KV, namespace con giurisdizione `eu`**: conservazione durevole nell'UE. **Limite noto:** una lettura può lasciare copie in cache fuori dall'UE per circa 60 secondi. La V1 non legge mai KV (nessuna rotta restituisce un file); la futura dashboard leggerà solo per l'amministrazione. Da valutare all'audit (checklist B6) |
| Cancellazione degli allegati | il database è la fonte di verità: cancellata la riga, l'applicazione non può più servire il file nemmeno se una cache KV ne avesse ancora una copia; l'oggetto si elimina da KV nella stessa procedura |
| Non raccolti | IP, user agent, ora del giorno, impronte del browser, account, identificativi persistenti |
| Ricostruzione di comportamenti | no: nessun collegamento tra contributi, né con il sondaggio o con le statistiche |
| Conservazione | materiale: archivio della ricerca. Recapiti: fino alla cancellazione (tua o su richiesta), senza automatismi nella V1 (decisione aperta). Allegati mai collegati a un invio: eliminabili in due tempi (`discard_files`, cancellazione da KV, `release_files`), senza mai perdere la traccia di un file |
| Diritti degli interessati | cancellazione dei recapiti o dell'intero contributo con le funzioni amministrative (dall'editor SQL oggi, dalla dashboard poi) |

## Cosa non è coperto da questo documento

- I **metadati infrastrutturali** (IP, header) trattati da Cloudflare e Supabase per
  consegnare e proteggere il servizio: non sono memorizzazione nel terminale, ma vanno
  nell'informativa ([backend-security.md](backend-security.md), «Log»).
- La **base giuridica** dei trattamenti nel database e l'informativa: all'audit.

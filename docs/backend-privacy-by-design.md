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
| Cookie impostati dal sito | **nessuno** (nessun `Set-Cookie` nelle Functions; nessun `document.cookie` nel codice) |
| `localStorage`, `sessionStorage`, IndexedDB, Cache API, service worker | **nessuno** (ricerca nel codice pubblicato) |
| Richieste del browser a terze parti | **nessuna**: font, D3 e asset sono serviti da `milanovisibile`/Pages. Gli host esterni nel codice sono solo link cliccabili (LinkedIn, Instagram, Garante privacy, crediti) e namespace (`w3.org`) |
| Identificativi temporanei o persistenti | **nessuno**. Gli analytics in modalità `dev` tengono un registro **in memoria**, solo in locale; online sono spenti |
| Cookie di infrastruttura | **Cloudflare Access** sulle anteprime imposta `CF_Authorization` (e cookie del flusso di login) **solo sulle anteprime protette**, per l'accesso dell'autore: non riguarda i lettori del sito pubblicato. Cloudflare può impostare cookie tecnici di sicurezza (es. `__cf_bm` del bot management) **solo se** tali funzioni vengono attivate su una zona: oggi nessuna zona Cloudflare per il dominio |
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

### Participation (sondaggio) — proposta, non implementato

| Voce | Proposta |
|---|---|
| Cookie | `mv_poll`: token casuale da 128 bit. **Creato solo nella risposta al voto** (`POST /api/participation/vote`), mai all'apertura del sito o alla `GET` del sondaggio. `HttpOnly; SameSite=Strict; Path=/api/participation; Secure` in produzione; `Max-Age` fino alla chiusura del sondaggio (al massimo 90 giorni, da confermare). Lo legge solo il backend |
| Finalità | impedire che lo stesso browser voti due volte: è parte del servizio richiesto (votare una volta). Senza voto, nessun cookie |
| Memorizzazione locale | nessuna. Lo script della pagina non può leggere il cookie (`HttpOnly`) |
| Terze parti | nessuna. Turnstile solo se approvato (vedi sotto): sarebbe una richiesta a Cloudflare con segnali del browser |
| Dati trasmessi | la scelta; il cookie, se c'è già. Al database: scelta, giorno, `HMAC(pepper, sondaggio ‖ token)` |
| Identificativi | il token: persistente fino alla scadenza del cookie, solo nel browser. Nel database solo l'HMAC, non reversibile senza il pepper |
| Ricostruzione individuale | no: un voto per token, nessun orario preciso, nessun collegamento con analytics o contributi; l'HMAC non è collegabile ad altro |
| Alternativa aggregata | i risultati sono già solo aggregati. L'alternativa senza cookie è **nessuna deduplica**: da valutare se l'audit la preferisce |
| Esenzione | cookie tecnico strettamente necessario al servizio richiesto (provvedimento del Garante dell'8 maggio 2014 e Linee guida cookie del 10 giugno 2021): da confermare all'audit, in particolare per la durata |

Dettagli tecnici: [backend-poll-proposal.md](backend-poll-proposal.md).

### Research Analytics — da compilare prima dell'implementazione

Direzione attuale ([analytics.md](analytics.md)): **nessun cookie, nessun `localStorage`,
nessun identificativo di visitatore o di sessione**, deduplicazioni solo per la visita in
corso in memoria, eventi di una tassonomia chiusa con valori a bande.

Da decidere e documentare prima di accenderlo:
- se gli eventi individuali (anche anonimi) servono davvero, o se bastano **contatori
  aggregati per giorno** calcolati dal backend (alternativa preferita per l'esenzione);
- l'esenzione per gli analytics (Linee guida del Garante 2021: finalità solo statistiche,
  dati aggregati, nessun incrocio, nessuna profilazione; per strumenti di terzi, anche
  minimizzazione dell'IP e nessun arricchimento): va verificata sul disegno finale;
- Cloudflare Web Analytics, se proposto: senza cookie per dichiarazione del fornitore,
  ma con uno script di terza parte (`static.cloudflareinsights.com`) e un beacon: richiede
  una scheda propria.

### Contributions — da compilare prima dell'implementazione

Nessun cookie previsto. Upload tramite URL firmati di breve durata: nessuna
memorizzazione nel browser. Da documentare: dati del modulo, recapiti facoltativi (separati
dal materiale), eventuali metadati dei file (EXIF: posizione, dispositivo) da rimuovere.

## Cosa non è coperto da questo documento

- I **metadati infrastrutturali** (IP, header) trattati da Cloudflare e Supabase per
  consegnare e proteggere il servizio: non sono memorizzazione nel terminale, ma vanno
  nell'informativa ([backend-security.md](backend-security.md), «Log»).
- La **base giuridica** dei trattamenti nel database e l'informativa: all'audit.

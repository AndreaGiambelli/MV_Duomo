# Contributions: report conclusivo del collaudo in staging

Data: 6 dicembre 2026. Modulo: Contributions V1 («Contribuisci»: materiale e ricordi,
con allegati). Ambiente: staging `mv-duomo-staging` (Supabase, `eu-central-1`) e Workers
KV `mv-staging-contributions` (giurisdizione `eu`), dietro Cloudflare Access, anteprima
`duomo-2026` di Pages. Participation spento per tutto il collaudo. Produzione mai
toccata. Solo piani Free.

Piano e registro passo per passo:
[backend-contributions-staging-plan.md](backend-contributions-staging-plan.md). Requisiti
prima del lancio: [participation-prelaunch-checklist.md](participation-prelaunch-checklist.md).
Lezioni: [backend-lessons.md](backend-lessons.md).

## 1. Esito in breve

Contributions funziona da capo a fondo nello staging, con materiali solo sintetici. Sono
stati provati:
- invii e caricamenti nei quattro formati;
- rifiuti e validazione;
- idempotenza;
- limite totale dello spazio;
- kill switch a pagina aperta;
- pulizia in due tempi tra il database e KV.

Il collaudo ha trovato **un difetto reale**, nel frontend: PDF e HEIC bloccavano l'elenco
dei file. È stato corretto, pubblicato e riprovato. Ha lasciato tre piccoli
miglioramenti, preparati in locale (§ 6).

Lo staging è tornato allo stato iniziale:
- database `0 | 0 | 0`, limite totale 100.000.000 byte;
- KV vuoto;
- marcatore `staging`, interruttore spento.

## 2. Architettura collaudata

```
browser (Access) → Pages duomo-2026 (Functions)
   → controlli: Access · host esatto MV_STAGING_HOST · MV_ENV=staging · binding
   → formato dal contenuto (JPEG, PNG, HEIC, PDF), dimensione esatta ≤ 10 MiB
   → Hyperdrive mv-staging-contributions (caching off, 5) → login mv_contributions_backend (limite 6)
   → register_file: identità → marcatore → interruttore → spazio contato PRIMA della scrittura
   → KV put files/<id> (eu)   → confirm_file   → submit (solo file confermati)
```

| Componente | Stato finale |
|---|---|
| Supabase staging | 9 migration; marcatore Contributions `staging`, interruttore spento; nessuna riga in `submissions`, `files`, `usage`; `max_total_bytes` 100.000.000 |
| Workers KV | `mv-staging-contributions` (`abaa2388…`), giurisdizione `eu`, vuoto |
| Hyperdrive | `mv-staging-contributions` (`6be44a48…`): verify-full, caching off, 5 connessioni; invariato |
| Pages | `duomo-2026` a `104c6c4` (deployment `fd246f07`) |
| Participation | spento per tutto il collaudo; nessun dato |
| Access | attivo su pagine, asset e API |

## 3. Prove e risultati

| Gruppo | Prova | Risultato |
|---|---|---|
| Connettività | entrambi i moduli spenti: 503 e `suspended` nei log; URL con hash rifiutato (`staging_host_mismatch`); TLSv1.3 | superata |
| Invii | materiale con JPG; PDF + PNG; HEIC con tipo vuoto (come lo manda Chrome); segnalazione senza file; ricordo | superata dopo la correzione di `104c6c4` |
| Corrispondenza | righe PostgreSQL e chiavi KV una a una, dimensioni comprese (61.421 byte per i 4 file) | superata |
| Rifiuti | WebP dichiarato JPEG → 415, via API e dalla pagina; quarto file → 400 `files`; 10 MiB + 1 → 413; la pagina blocca da sé il quarto file e quelli oltre 10 MB | superata; nessuna riga né chiave per i rifiutati |
| Validazione | 7 invii non validi (consenso, email, `javascript:`, lunghezza, campo sconosciuto, nessun file né link, file di un'altra pagina) → 400 con il campo giusto | superata |
| Idempotenza | la stessa pagina invia tre volte, anche con un testo diverso: `created`, poi due `duplicate` con lo stesso `id` | superata |
| Limite totale | limite abbassato a 63.000 byte con 62.396 occupati: 512 byte accettati (62.908), altri 512 → 507 `storage_full`, nessuna riga né chiave; ripristino a 100.000.000 | superata |
| Kill switch | `--disable --module contributions` con la pagina aperta: invio e caricamento dalla pagina e via API → 503 `disabled`; 4 eventi `contributions_blocked` / `suspended`; nessuna scrittura (`6 \| 11 \| 7 \| 0 \| 62908`, 11 chiavi) | superata |
| Pulizia | scarto (spazio ancora contato) → confronto esatto delle 11 chiavi PostgreSQL/KV → cancellazione KV, due elenchi `[]` → rilascio (totale esattamente 0) → fotografia finale | superata |

In tutta la sessione: nessun errore di script nella pagina, nessun cookie, nessuno
storage nel browser, richieste solo verso l'alias.

La pulizia (procedura nel piano, § 4.6) è stata provata prima in locale, su uno stato
identico e dentro transazioni annullate. In locale passa il percorso normale, mentre
cinque casi anomali vengono rifiutati senza modifiche:
- interruttore acceso;
- un dato reale;
- uno stato diverso da quello atteso;
- il rilascio prima dello scarto;
- la ripetizione di un passo già riuscito.

Nell'esecuzione in staging, l'utente ha aggiunto al passo di rilascio anche il controllo
sull'assenza di file non sintetici.

## 4. Difetto trovato

**Elenco dei file bloccato da PDF e HEIC.** `renderFile` usava una variabile
inesistente nel solo ramo dei file senza anteprima. Il file non veniva mostrato né
caricato e il form restava in attesa.
- Nessuna scrittura sul server: la richiesta non partiva.
- I test nel browser caricavano solo JPEG, quindi quel ramo non veniva mai eseguito.
- Corretto in `104c6c4`, con il test B10 (PDF e HEIC senza tipo; fallisce anche per un
  errore di script). Riprovato in staging: superato.
- Lezione: [backend-lessons.md](backend-lessons.md) § 3, «Un formato per ogni ramo del
  codice».

## 5. Osservazioni

- **Metadati in KV.** Il codice salvava `contentType` anche come metadato KV. In locale il
  metadato compariva; nell'elenco remoto di Wrangler no. Non è stato necessario capire
  perché: il formato è già nel database (`files.content_type`, ricavato dal contenuto),
  che è la fonte di verità. Il metadato è stato tolto (§ 6).
- **Messaggio per il formato non accettato.** Un file mascherato (WebP chiamato `.jpg`)
  passava la pagina, che controlla nome e tipo dichiarato, e il server lo rifiutava. La
  pagina mostrava il testo generico «Qualcosa non va nei dati inviati» con un «Riprova»
  inutile. Ora ha un testo proprio, senza «Riprova» (§ 6).
- **Kill switch.** La pagina diceva «L'invio non è ancora aperto.», un testo sbagliato per
  un servizio sospeso dopo l'apertura. Ora ha un testo neutro (§ 6).
- **HEIC sintetico.** Il file di prova ha l'intestazione reale del formato, che è ciò che
  il server controlla, ma non è una foto. La prova con una vera foto da iPhone, da Safari
  su iPhone, è nella checklist pre-lancio (B14).
- **KV e consistenza eventuale.** Gli elenchi dopo la cancellazione sono risultati vuoti
  subito; la procedura prevede comunque di ripeterli dopo un minuto se serve.

## 6. Modifiche dopo il collaudo (approvate il 6 dicembre, in locale)

1. **Niente metadati in KV:** `store.put(files/<id>, bytes)`, senza opzioni. Una scrittura
   più semplice e nessun dato doppio che possa divergere.
2. **Formato non accettato:** codice di pagina `unsupported` per `415 unsupported_file`,
   testo «Questo file non è in un formato accettato: JPG, PNG, HEIC o PDF.», niente
   «Riprova» per quel file.
3. **Servizio disabilitato:** «L'invio non è disponibile in questo momento.» al posto di
   «L'invio non è ancora aperto.». Vale per il modulo non ancora attivo e per il kill
   switch. Il sondaggio in stato non aperto mantiene il suo «Il sondaggio aprirà a breve.»
   (B2).

Test: unitario aggiornato (nessun metadato in KV) e nuovo test nel browser B11 (file
mascherato e kill switch a pagina aperta, con i testi nuovi e nessuna scrittura).

## 7. Cosa non è stato provato in staging

- Telefono: Safari su iPhone con una vera foto HEIC e Chrome su Android (B14).
- Notifica email amministrativa: non ancora attiva (B13).
- Turnstile e rate limiting al bordo (B3, B4).
- Pulizia automatica degli orfani: oggi è manuale, con la procedura in due tempi (B8).
- Concorrenza sul limite totale con più connessioni: coperta dai test locali (conteggio
  atomico nella stessa istruzione), non ripetuta in remoto.

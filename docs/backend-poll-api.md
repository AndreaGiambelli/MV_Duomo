# API del sondaggio — contratto

Modulo `participation` (`backend/modules/participation/`), rotte in
`functions/api/participation/[[path]].js`. Stato: **implementato e verificato in
locale**; spento online (nessun `MV_FEATURES`, nessun binding). Sondaggio permanente:
nessuna data di chiusura obbligatoria.

Tre endpoint, tutti same-origin, JSON, con l'involucro comune
`{ ok: true, data }` / `{ ok: false, error: { code, message } }` e gli header di
sicurezza del middleware (`Cache-Control: no-store`, `X-Content-Type-Options`, CSP,
nessun CORS). Ogni richiesta fa **una sola** chiamata al database (una query Hyperdrive).

## `GET /api/participation/poll`

Stato del sondaggio e, se il browser ha il cookie `mv_poll`, la sua partecipazione.
**Non crea mai un cookie.**

```json
{ "ok": true, "data": {
  "poll": { "state": "open", "choices": ["permanente", "occasioni", "no", "indeciso"] },
  "participation": { "voted": false, "vote": null },
  "results": null
} }
```

- `state`: `open` | `closed` | `not_open`.
- `participation.vote`: la risposta registrata con questo cookie, oppure `null`.
- `results`: presenti solo se il browser ha già votato o se il sondaggio è chiuso;
  altrimenti `null` (così chi non ha votato non paga una seconda query, e la pagina non
  mostra risultati prima del voto).

## `POST /api/participation/vote`

```json
{ "choice": "occasioni", "submission": "Kq3h0Z7uW1nR4cB9xT2pLg", "verification": "…" }
```

| Campo | Regola |
|---|---|
| `choice` | uno di `permanente`, `occasioni`, `no`, `indeciso` |
| `submission` | 22 caratteri base64url (128 bit casuali), generato dalla pagina **in memoria**, uguale per tutti i tentativi dello stesso voto |
| `verification` | facoltativo, ≤ 2048 caratteri: il token della verifica anti-bot, se attiva |

Limiti: `Content-Type: application/json`, corpo ≤ 4 KB, campi sconosciuti rifiutati.

Risposta `200`:

```json
{ "ok": true, "data": {
  "outcome": "accepted",
  "poll": { "state": "open" },
  "participation": { "voted": true, "vote": "occasioni" },
  "results": { "available": false, "threshold": 20 }
} }
```

- `outcome: "accepted"`: il voto è registrato. Vale anche per un **ritentativo** della stessa
  `submission` (doppio clic, risposta persa): è lo stesso voto, contato una volta, e
  `vote` riporta la risposta registrata la prima volta.
- `outcome: "already_voted"`: il browser aveva già il cookie e aveva già votato; il voto
  nuovo **non** è contato, `vote` è quello di allora. Nessuna modifica del voto è possibile.
- **Cookie:** se la richiesta non aveva un cookie valido, la risposta lo crea:
  `Set-Cookie: mv_poll=<token>; Path=/api/participation; Max-Age=<s>; HttpOnly; SameSite=Strict[; Secure]`
  (`Secure` su HTTPS e sempre con `MV_ENV=production`; nessun `Domain`: host-only).
  Con un cookie valido, nessun `Set-Cookie`.

## `GET /api/participation/results`

```json
{ "ok": true, "data": { "poll": { "state": "open" },
  "results": { "available": true, "threshold": 20, "total": 27,
               "counts": { "permanente": 6, "occasioni": 8, "no": 7, "indeciso": 6 } } } }
```

**Comportamento dichiarato:** i risultati aggregati sono **pubblici**. L'endpoint risponde
allo stesso modo con o senza cookie; mostrarli solo dopo il voto è una scelta
dell'interfaccia, **non** una garanzia di segretezza (chiunque può chiamare l'endpoint, e
il cookie si può falsificare). Il frontend non lo usa nel percorso normale (i risultati
arrivano già con il voto o con `/poll`); serve come lettura esplicita e di riserva.

## Risultati

- I conteggi sommano i voti recenti (ancora individuali) e quelli già aggregati per giorno
  (`daily_totals`): l'aggregazione non cambia i risultati.
- Sotto le **20 risposte** valide: solo `{ "available": false, "threshold": 20 }`. Né
  conteggi né totale.
- Da 20 in su: `total` e `counts` per ogni risposta (anche quelle a zero). Sono **risposte
  raccolte**, non persone.
- **Percentuali:** non arrivano dall'API. Le calcola la pagina, intere, con il metodo dei
  maggiori resti (`Participation.percentages`): la somma è sempre 100 (0 senza risposte);
  a parità di resto prima la risposta con più voti, poi l'ordine delle risposte. Solo
  presentazione: i conteggi restano quelli del database.
- Mai: voti singoli, chiavi, date, flag, identificativi, dettagli del database.

## Errori

| HTTP | `code` | Quando |
|---|---|---|
| 400 | `bad_request` (+ `field`) | JSON non valido, campo mancante o sconosciuto, risposta non valida |
| 403 | `forbidden_origin` | richiesta da un altro sito |
| 403 | `verification_failed` | verifica anti-bot attiva e non superata |
| 404 | `not_found` | percorso inesistente, sondaggio inesistente |
| 405 | `method_not_allowed` | metodo sbagliato (header `Allow`) |
| 409 | `poll_closed` | sondaggio chiuso |
| 409 | `poll_not_open` | sondaggio non ancora aperto (`opens_at` nel futuro); la pagina mostra «Il sondaggio aprirà a breve.» (requisito pre-lancio B2, 4 dicembre 2026) |
| 413 | `payload_too_large` | corpo oltre 4 KB |
| 415 | `unsupported_media_type` | `Content-Type` non JSON |
| 429 | `rate_limited` (+ `Retry-After: 60`) | tetto globale di voti al minuto raggiunto (60, configurabile). La pagina lascia selezionata la risposta e permette di riprovare con la stessa `submission` |
| 502/503 | `upstream_unavailable` | database irraggiungibile o in errore |
| 503 | `disabled` | funzionalità spenta, binding assente o impostazioni del modulo non valide |

Nessun errore restituisce testo del database, stack o configurazione.

## Cache

Tutte le risposte hanno `Cache-Control: no-store` (impostato dal middleware per ogni
API): `/poll` e `/vote` dipendono dal cookie e non devono finire in nessuna cache
condivisa. `/results` non dipende dal cookie, ma resta `no-store` in questa versione:
una cache al bordo richiederebbe la Cache API e un dominio proprio, e cambierebbe poco
ai volumi previsti (analisi dei consumi in
[backend-poll-proposal.md](backend-poll-proposal.md)).

## Configurazione del modulo

| Variabile | Dove | Valori |
|---|---|---|
| `MV_FEATURES` | contiene `participation` | interruttore |
| `HYPERDRIVE_PARTICIPATION` | binding | ruolo `mv_participation_backend` |
| `PARTICIPATION_PEPPER` | **secret**, 64–128 caratteri esadecimali | chiave HMAC |
| `PARTICIPATION_POLL_ID` | facoltativa | predefinito `riaccendere-2026` |
| `PARTICIPATION_BOT_CHECK` | facoltativa | `off` (predefinito), `dev` (solo `development`), `turnstile` |
| `TURNSTILE_SECRET_KEY` | **secret**, solo con `turnstile` | — |

Qualunque valore mancante o incoerente: il solo modulo risponde `disabled`; nei log solo
`participation_misconfigured` e il codice del problema.

## Frontend

`js/participation-service.js`, `createRemoteAdapter()`: le stesse cinque operazioni degli
altri adapter. Si attiva solo con `PARTICIPATION_CONFIG.mode = "live"`, che scrive il
**build** (`MV_POLL_MODE=live python3 scripts/build.py`; rifiutato sul branch
`production`). Nessun parametro URL lo attiva (`?poll=live` non esiste più). La verifica
anti-bot chiede un token nuovo a ogni tentativo (`getVerification`), come servirà con
Turnstile.

## Ambiente e interruttore

Ogni chiamata al database porta `MV_ENV` come primo argomento; la funzione SQL lo
confronta con il marcatore protetto del database (`participation.settings`) prima di
leggere o scrivere qualunque dato. Se manca, è diverso, o l'interruttore amministrativo
è spento, l'API risponde `503 disabled` (nei log `participation_blocked` con il codice
`environment_missing`, `environment_mismatch` o `suspended`), senza cookie né risultati.
Dettagli: [backend-staging-guide.md](backend-staging-guide.md), § 3.

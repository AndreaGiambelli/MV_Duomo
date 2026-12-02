# Operazioni manuali nelle dashboard

Cosa fare a mano in Cloudflare e in Supabase. Aggiornato il 2 dicembre 2026. I nomi dei
menu possono cambiare: se non corrispondono, cerca la voce tra parentesi.

**Mai incollare chiavi o password in chat, nel repository o nei messaggi di commit.**

## Completato e confermato da te (2 dicembre 2026)

| Operazione | Stato |
|---|---|
| `MV_ENV` in Production (`production`) e Preview (`preview`) | ✔ fatto |
| Compatibility date **2026-12-01** in Production e Preview, nessun flag | ✔ fatto |
| **Cloudflare Access** sulle anteprime, policy limitata al tuo indirizzo email | ✔ attivo |
| Prova di autenticazione in finestra privata | ✔ superata |
| Iscrizioni pubbliche Supabase disattivate | ✔ fatto |
| `MV_FEATURES` assente | ✔ |
| Nessuna credenziale Supabase remota in Cloudflare, nessun DNS, nessun piano a pagamento | ✔ |
| Supabase: accessi anonimi e provider esterni disattivati; automatic API grants disattivato, automatic RLS attivo | ✔ (fase precedente) |

## Cloudflare (progetto Pages `mv-duomo`)

### 1. `wrangler.toml` e dashboard

- **Deployment da un branch che contiene il file** (`duomo-2026` e le sue anteprime):
  compatibility date, variabili, binding e cartella di output vengono dal file; la
  dashboard li mostra in **sola lettura**.
- **Branch `production`** (senza file): usa la dashboard, dove hai impostato gli stessi
  valori (MV_ENV, 2026-12-01).
- **Sempre in dashboard:** comando di build (`python3 scripts/build.py`), cartella di
  output (`dist`), secret.
- **Nuovo con questa fase:** la radice ha una dipendenza (`pg`). Il build di Cloudflare
  esegue `npm install`/`npm ci` nella radice e la include nel bundle delle Functions:
  nessuna impostazione da cambiare.

### 2. Dopo il push (quando lo autorizzerai)

1. L'anteprima chiede l'accesso tramite Access (atteso).
2. Dopo l'accesso: `/api/health` → `{"ok":true,"data":{"status":"ok"}}`; `/api/qualcosa`
   → 404 JSON `not_found`.
3. Scheda **Functions** del deployment: rotte `/api/_middleware`, `/api/health`,
   `/api/[[path]]`; build senza errori (il bundle include `pg`).
4. *Settings → Runtime*: per le anteprime 2026-12-01 in sola lettura.
5. Il sito si comporta come prima.

### 3. Hyperdrive: non ora

Tutti i passi (migration remote, verifica dei permessi della piattaforma, password con
`\password`, connessione diretta o session pooler, tre configurazioni con caching
disattivato, binding in Production, rotazione) sono in
[backend-hyperdrive-setup.md](backend-hyperdrive-setup.md). **Da eseguire solo dopo la
tua approvazione.**

### 4. Da lasciare com'è

- Workers Logs e Logpush spenti.
- Web Analytics spento (eventuale attivazione: scheda in
  [backend-privacy-by-design.md](backend-privacy-by-design.md) e informativa).
- Nessun dominio personalizzato e nessun DNS (dominio su Aruba).
- `production` e `master` invariati.
- Nessun piano a pagamento.
- **Nessun cookie banner e nessuna CMP** senza decisione esplicita.

## Supabase (progetto `le-luci-in-duomo`)

### 1. Da ricontrollare dopo ogni modifica

- **Auth:** iscrizioni disattivate (confermato), accessi anonimi disattivati, nessun
  provider esterno.
- **Data API:** automatic API grants disattivato, automatic RLS attivo.
- **Storage:** nessun bucket.

### 2. Data API ed esposizione degli schemi

*Project Settings → Data API → Exposed schemas*: **nessuno schema applicativo** va
esposto, né ora né dopo (`participation`, `contributions`, `research_analytics` mai;
`public` mai). Il backend non usa il Data API. Si può lasciare l'impostazione attuale
finché non si applicano le migration; poi verificarla (guida Hyperdrive, passo 2).

### 3. Chiavi

- **Non copiarle:** il backend non usa né la chiave publishable né quella secret.
- Le chiavi legacy JWT (`anon`, `service_role`) sono in dismissione all'inizio del 2027,
  secondo la documentazione di Supabase.

### 4. Pausa del piano Free

- Dopo un periodo di inattività il progetto viene messo in pausa; si ripristina da Studio
  entro un anno. Con il progetto in pausa i moduli rispondono 503, il sito statico no.
- Backup indipendente: [backend-security.md](backend-security.md).

### 5. Da non fare senza decisione esplicita

- `supabase link`, `supabase db push`, migration remote.
- Personal access token.
- Add-on (es. IPv4 dedicato) o piani a pagamento.

## Sul Mac: nessuna installazione richiesta a te

Wrangler e Supabase CLI in `devtools/`; Colima, Lima e il client Docker in `.tools/`; la
VM in `~/.colima/mv-duomo`. Dettagli in
[backend-local-environment.md](backend-local-environment.md).

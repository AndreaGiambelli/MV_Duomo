# Operazioni manuali nelle dashboard

Cosa fare a mano in Cloudflare e in Supabase. Aggiornato il 2 dicembre 2026. I nomi dei
menu possono cambiare: se non corrispondono, cerca la voce tra parentesi.

**Mai incollare chiavi o password in chat, nel repository o nei messaggi di commit.**

## Completato e confermato da te (2 dicembre 2026)

| Operazione | Stato |
|---|---|
| `MV_ENV` in Production (`production`) e Preview (`preview`) | ✔ fatto |
| Compatibility date **2026-12-01** in Production e Preview | ✔ fatto. Il flag `nodejs_compat` è ora in `wrangler.toml` (anteprime); in Production (dashboard) andrà aggiunto quando il branch `production` riceverà le Functions |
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

### 2. Collaudo del deployment Preview (dopo il push)

1. **Build** (*Deployments → l'ultimo di `duomo-2026` → Build log*): installazione delle
   dipendenze (`pg`), `python3 scripts/build.py` con la riga «checks: …», «Compiled
   Worker successfully», nessun errore sui binding Hyperdrive.
2. **Functions** (scheda del deployment): rotte `/api/_middleware`, `/api/health`,
   `/api/[[path]]`; nessun binding Hyperdrive elencato; variabile `MV_ENV = preview`.
3. **Access:** in una finestra privata l'URL dell'anteprima mostra la schermata di Access,
   non il sito. Dopo il codice via email, il sito.
4. **Sito:** `/le-luci-in-duomo/` identico a prima (articolo, mappa, audio, video, treemap).
5. **API:** `/api/health` → `{"ok":true,"data":{"status":"ok"}}`; `/api/qualcosa` e
   `/api/participation/poll` → 404 JSON `not_found`.
6. **Cookie** (strumenti per sviluppatori → Application → Cookies): solo quelli di Access
   (`CF_Authorization`) sul dominio dell'anteprima; nessun cookie del sito; *Local
   Storage* e *Session Storage* vuoti.
7. **Rete** (scheda Network, ricaricando la pagina): nessuna richiesta a domini diversi
   dall'anteprima.
8. **Runtime** (*Settings → Runtime*): compatibility date 2026-12-01 in sola lettura per
   le anteprime.
9. **Produzione:** invariata (nessun nuovo deployment del branch `production`).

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

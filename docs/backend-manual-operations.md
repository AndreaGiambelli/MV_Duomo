# Operazioni manuali nelle dashboard

Cosa fare a mano in Cloudflare e in Supabase, in ordine. Aggiornato il 2 dicembre 2026. I
nomi dei menu possono cambiare: se non corrispondono, cerca la voce tra parentesi.

**Mai incollare chiavi o password in chat, nel repository o nei messaggi di commit.**

## Già confermato da te

- `MV_ENV` distinto tra Production e Preview.
- `MV_FEATURES` assente.
- Nessuna credenziale Supabase remota in Cloudflare.
- Nessuna modifica DNS.
- Nessun piano a pagamento.
- Su Supabase: iscrizioni pubbliche, accessi anonimi e provider esterni disattivati;
  automatic API grants disattivato, automatic RLS attivo.

## Cloudflare (progetto Pages `mv-duomo`)

### 1. `wrangler.toml`: cosa cambia nella dashboard

Il branch `duomo-2026` contiene ora `wrangler.toml`.

- **Dal primo deployment che lo include** (dopo il push), per i deployment di quel
  branch, cioè le anteprime, Pages prende dal file:
  - `compatibility_date` (2026-11-27);
  - le variabili (`MV_ENV = "preview"` per le anteprime);
  - la cartella di output.

  La dashboard li mostra in **sola lettura**.
- **Branch `production`** (il placeholder): non ha il file, quindi usa ancora la
  dashboard.
- **Restano nella dashboard:** il comando di build (`python3 scripts/build.py`), la
  cartella di output (`dist`, deve coincidere con il file) e i **secret**.

**Cosa fare:**

| Dove | Impostazione | Valore |
|---|---|---|
| *Settings → Variables and Secrets*, Production | `MV_ENV` | `production` (testo), per il branch `production`, che non ha il file |
| *Settings → Runtime*, Production | Compatibility date | **`2026-11-27`**, la stessa del file, nessun flag |
| Preview | — | niente da impostare: dopo il push valgono i valori del file. Se in Preview c'è già `MV_ENV`, non serve toglierla, ma non conta più |

Se in futuro si toglie il file, l'ultimo deployment ne conserva i valori, che tornano
modificabili dalla dashboard (documentazione di Cloudflare).

### 2. Proteggere le anteprime con Cloudflare Access (raccomandato prima del push)

*mv-duomo → Settings → General → Access policy* (le anteprime, non la produzione)

1. Attiva la policy: Cloudflare crea un'applicazione Access per `*.mv-duomo.pages.dev`.
2. Se richiesto, crea l'account Zero Trust con il piano **Free**. Non inserire metodi di
   pagamento.
3. Metodo di accesso: «One-time PIN» via email. Policy «Allow», regola «Emails»: solo il
   tuo indirizzo e quelli di eventuali collaboratori.
4. Verifica: in una finestra privata l'URL di un'anteprima deve mostrare Access, non il
   sito.

**Senza Access** le anteprime restano pubbliche. Le funzionalità applicative restano
comunque spente: `MV_FEATURES` è assente e nessun database è ammesso.

### 3. Dopo il push (quando lo autorizzerai)

1. Nel deployment di anteprima, scheda **Functions**: rotte `/api/_middleware`,
   `/api/health`, `/api/[[path]]`.
2. `https://<anteprima>.mv-duomo.pages.dev/api/health` → `{"ok":true,"data":{"status":"ok"}}`.
   `/api/qualcosa` → 404 JSON `not_found`.
3. Il sito (`/le-luci-in-duomo/`) deve comportarsi come prima.
4. *Settings → Runtime*: per le anteprime la compatibility date risulta 2026-11-27, in
   sola lettura.
5. Log in tempo reale (facoltativo): una riga JSON per richiesta, senza IP né user agent.

### 4. Da lasciare com'è

- Workers Logs e Logpush spenti. Cloudflare tratta comunque i metadati di rete per
  consegnare e proteggere il sito (vedi [backend-security.md](backend-security.md), «Log»).
- Web Analytics: solo dopo approvazione e aggiornamento dell'informativa.
- Nessun dominio personalizzato e nessun DNS (dominio su Aruba).
- `production` e `master` invariati.
- Nessun piano a pagamento.

### 5. Più avanti, solo se approverai la raccomandazione

Hyperdrive, una configurazione per modulo. Si crea con le credenziali del ruolo `LOGIN`
dedicato verso il pooler di Supabase e si collega in `wrangler.toml` solo all'ambiente
Production. **Non ora.**

## Supabase (progetto `le-luci-in-duomo`)

### 1. Già fatto, da ricontrollare dopo ogni modifica

- **Auth:** iscrizioni disattivate, accessi anonimi disattivati, nessun provider
  esterno.
- **Data API:** automatic API grants disattivato, automatic RLS attivo.
- **Storage:** nessun bucket pubblico (oggi nessun bucket).

### 2. Data API ed esposizione degli schemi: non ancora

*Project Settings → Data API* («Exposed schemas»): **nessuna modifica per ora.**

- **Raccomandazione** (da approvare): nessuno schema applicativo esposto, perché il
  backend userebbe ruoli dedicati via Hyperdrive e non il Data API.
- **Da non fare:** esporre `public`. Sul progetto ospitato `public` non contiene nulla di
  nostro, ma i privilegi predefiniti della piattaforma in `public` concedono ad
  `anon`/`authenticated` gli oggetti che crea `supabase_admin` (vedi sicurezza).

### 3. Chiavi

*Project Settings → API Keys*

- **Non copiarle.** In questa fase nessuna chiave remota serve a niente.
- **Chiave secret / `service_role`:** se esiste e non è usata, lasciala inutilizzata.
  Supabase consiglia una chiave secret per componente, revocabile singolarmente.
- **Chiavi legacy JWT** (`anon`, `service_role`): sono in dismissione all'inizio del 2027,
  secondo la documentazione di Supabase.

### 4. Project ref

È il sottodominio di `https://<ref>.supabase.co`, non un segreto. Andrà in
`PRODUCTION_SUPABASE_REFS` solo quando la produzione dovrà davvero collegarsi. Oggi
l'elenco vuoto impedisce a ogni ambiente di raggiungerlo.

### 5. Pausa del piano Free (corretto)

- **Quando:** dopo un periodo di inattività il progetto Free viene messo in pausa.
- **I dati restano:** il progetto si può ripristinare con un clic da Studio entro **un
  anno** dalla pausa.
- **Dopo un anno:** il ripristino dalla piattaforma non è più disponibile, ma dalla
  dashboard si possono scaricare il **backup del database e gli oggetti Storage**.
- **Ripristino:** il progetto passa all'ultima versione minore di Postgres.
- **Per non dipendere da questi limiti:** la strategia di backup indipendente in
  [backend-security.md](backend-security.md).
- **Da verificare:** Supabase ha anche una nota «oltre 90 giorni» sui ripristini. Va letta
  prima di contare su un numero preciso.

### 6. Da non fare

- Nessuna `supabase link`.
- Nessuna migration remota.
- Nessun personal access token.
- Nessun add-on o piano a pagamento.

## Sul Mac: nessuna installazione richiesta a te

Tutto l'ambiente locale è stato installato senza `sudo` e senza modifiche di sistema:
- Wrangler e la Supabase CLI in `devtools/`;
- Colima, Lima e il client Docker in `.tools/`;
- la VM in `~/.colima/mv-duomo`.

Se preferissi Docker Desktop o OrbStack invece di Colima, li installeresti tu (sono app
con componenti privilegiati); basta poi puntare `DOCKER_HOST` al loro socket. Dettagli in
[backend-local-environment.md](backend-local-environment.md).

# Operazioni manuali nelle dashboard

Cosa fare a mano in Cloudflare e in Supabase per questa fase, in ordine. I nomi dei menu
sono quelli attuali delle dashboard e possono cambiare: se non corrispondono, cercare la
voce indicata tra parentesi.

**Mai incollare chiavi o password in chat, nei file del repository o nei messaggi di
commit.**

## Cloudflare (progetto Pages `mv-duomo`)

### 1. Variabili d'ambiente — da fare prima del push di `duomo-2026`

*Workers & Pages → mv-duomo → Settings → Variables and Secrets* («Environment variables»)

| Ambiente | Variabile | Valore | Tipo |
|---|---|---|---|
| Production | `MV_ENV` | `production` | testo |
| Preview | `MV_ENV` | `preview` | testo |

- **`MV_FEATURES`:** lasciala assente (o vuota) in entrambi: tutte le funzionalità
  restano spente.
- **`SUPABASE_URL` e `SUPABASE_KEY`:** **non** aggiungerle ancora.
- **Senza `MV_ENV`:** l'API funziona lo stesso (`/api/health` risponde) e tutto resta
  spento: la configurazione risulta «unconfigured».

### 2. Compatibility date delle Functions

*mv-duomo → Settings → Runtime* («Functions», «Compatibility date»)

- Imposta una data recente, la stessa per Production e Preview, per esempio quella del
  giorno.
- Nessun compatibility flag: il codice usa solo Web API, niente API di Node.

### 3. Proteggere le anteprime con Cloudflare Access — raccomandato prima del push

*mv-duomo → Settings → General → Access policy* («Enable access policy» per i preview
deployment)

1. **Attiva** la policy per le anteprime. Cloudflare crea un'applicazione Access per
   `*.mv-duomo.pages.dev`; la produzione (`mv-duomo.pages.dev`) resta esclusa.
2. **Zero Trust:** se richiesto, crea l'account Zero Trust con il piano **Free** (fino a
   50 utenti). Non inserire metodi di pagamento.
3. **Metodo di accesso:** «One-time PIN» via email.
4. **Policy:** «Allow», regola «Emails», solo il tuo indirizzo (ed eventuali
   collaboratori).
5. **Verifica:** apri l'URL di un'anteprima in una finestra privata. Deve comparire la
   schermata di Access, non il sito. Proteggere l'anteprima protegge anche il suo `/api/`.

### 4. Dopo il push di `duomo-2026` (quando lo approverai)

1. Nella pagina del deployment di anteprima, scheda **Functions**, devono comparire le
   rotte `/api/_middleware`, `/api/health` e `/api/[[path]]`.
2. Apri `https://<anteprima>.mv-duomo.pages.dev/api/health`, superando Access se attivo.
   Risposta attesa, e nient'altro: `{"ok":true,"data":{"status":"ok"}}`.
3. Apri `/api/qualcosa`: atteso un 404 in JSON `not_found`.
4. Le pagine del sito (`/le-luci-in-duomo/`) devono comportarsi come prima.
5. **Log (facoltativo):** *Deployment → Functions → Real-time logs*. Ogni richiesta
   produce una riga JSON con `route`, `status`, `ms`, senza IP né user agent.

### 5. Da lasciare com'è, per ora

- **Workers Logs / Logpush:** spenti (nessuna conservazione dei log).
- **Web Analytics:** da attivare solo dopo l'approvazione e l'aggiornamento
  dell'informativa.
- **Dominio personalizzato e DNS:** nessuna modifica (dominio ancora su Aruba).
- **Branch `production` e `master`:** invariati.
- **Piani a pagamento e add-on:** nessuno.

## Supabase (progetto `le-luci-in-duomo`)

### 1. Niente account per i visitatori

*Authentication → Sign In / Providers* («Auth settings», «User Signups»)

- Disattiva **«Allow new users to sign up»**.
- Lascia disattivati **Anonymous sign-ins** e i provider esterni.

Motivo: la chiave publishable non è segreta per costruzione. Con le iscrizioni aperte
chiunque potrebbe crearsi un utente `authenticated`. Le nostre migration non gli
concedono nulla, ma è superficie inutile.

### 2. Chiavi: solo da guardare, non copiare

*Project Settings → API Keys*

- Il backend userà la chiave **publishable** (`sb_publishable_…`). In alternativa, per i
  progetti con chiavi legacy, la `anon`.
- La chiave **secret** / `service_role` non va mai usata dal backend: `config.js` la
  rifiuta.
- **Non copiarle ora.** Andranno nelle variabili di Cloudflare solo quando un modulo verrà
  acceso, come secret, mai in chat.

### 3. Project ref

È il sottodominio di `https://<ref>.supabase.co`, visibile in *Project Settings →
General*. Non è un segreto. Quando il progetto riceverà dati reali, il ref andrà in
`PRODUCTION_SUPABASE_REFS` (`backend/shared/config.js`), così sviluppo e anteprime non
potranno mai usarlo. Me lo puoi scrivere in chat senza problemi.

### 4. Data API: più avanti, non ora

*Project Settings → Data API* («Exposed schemas»)

- **Oggi:** lascia com'è. Lo schema `api` non esiste ancora sul progetto remoto, perché
  nessuna migration è applicata.
- **Quando la migration sarà applicata:** esporre solo `api` e togliere `public`.
- **«Automatic API grants»:** resta disattivato.
- **«Automatic RLS»:** resta attivo.

### 5. Storage

Nessun bucket per ora. Quando servirà, il bucket `contributions` sarà **privato**. Nessun
bucket pubblico.

### 6. Da sapere

- **Pausa del piano Free:** dopo un periodo di inattività il progetto viene messo in pausa
  e si riattiva dalla dashboard. Non conserva dati, quindi oggi non è un problema.
- **Security Advisor** (*Advisors*): vale la pena aprirlo dopo ogni migration applicata.
- **Non fare ora:**
  - nessuna migration remota;
  - nessuna `supabase link`;
  - nessun personal access token;
  - nessun add-on a pagamento.

## Supabase in locale (quando lo approverai)

Serve per eseguire davvero le migration e il test `supabase-local.test.js`. Va installato
sul Mac e ciascun punto richiede la tua approvazione:

1. un motore di container, cioè **Docker Desktop** oppure un'alternativa leggera
   (OrbStack, colima);
2. la **Supabase CLI** (per esempio con Homebrew, che oggi non è installato, o con il
   pacchetto npm `supabase` come dipendenza di sviluppo).

Poi, dalla radice del repository:

```bash
supabase init          # crea supabase/config.toml; le migration esistenti restano
supabase start         # avvia il Supabase locale e stampa URL e chiavi locali (solo di sviluppo)
supabase db reset      # applica supabase/migrations/ al database locale
SUPABASE_LOCAL_URL=http://127.0.0.1:54321 SUPABASE_LOCAL_KEY=<chiave publishable/anon locale> npm test
```

Le chiavi stampate da `supabase start` valgono solo per il database locale. Vanno comunque
nel terminale o in `.dev.vars`, mai nel repository.

**Alternativa più leggera da valutare:** PGlite, cioè PostgreSQL in WebAssembly come
dipendenza npm di sviluppo. Permette solo di eseguire le migration e verificare grant e
RLS nei test, senza Docker.

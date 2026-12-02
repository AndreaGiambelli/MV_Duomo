# Proposta di schema dei dati (preliminare, non applicata)

La bozza SQL è in `supabase/proposals/0001_modules_draft.sql`.

**Non è una migration:** non è stata eseguita su nessun database e nessuno strumento la
applica. Serve a discutere la struttura. Ogni modulo diventerà una migration propria dopo
l'approvazione delle decisioni segnate come **DECISIONE**.

## Aggiornamento del 2 dicembre 2026 (verifiche su Supabase locale)

Se verrà approvata l'architettura raccomandata ([backend-security.md](backend-security.md)),
la bozza va rivista su tre punti, prima di diventare una migration:

1. **Le funzioni stanno nello schema del modulo**, non in `api`. Perché un ruolo possieda
   una funzione deve avere `CREATE` sul suo schema, e ogni modulo ha il proprio schema,
   posseduto dal proprio ruolo `NOLOGIN`.
2. **Il backend si collega con un ruolo `LOGIN` per modulo**, che ha solo `USAGE` sullo
   schema ed `EXECUTE` sulle funzioni. Nessun `grant … to anon`: il Data API non espone
   nulla di applicativo.
3. **Nessuna funzione è posseduta da `postgres`**, che ha `BYPASSRLS`.

Il prototipo verificato di questo schema di privilegi è
`tests/local/fixtures/privilege-separation.sql`. Per il sondaggio vedi anche
[backend-poll-proposal.md](backend-poll-proposal.md).

## Regole comuni

- **Schemi:** uno privato per modulo (`participation`, `contributions`,
  `research_analytics`), mai esposto dal Data API.
- **RLS:** abilitata e **forzata** su ogni tabella, nessuna policy per `anon` o
  `authenticated`.
- **Accesso:** il backend passa solo da funzioni `api.<modulo>_…`, che sono:
  - `security definer`, con `search_path` vuoto;
  - possedute da un ruolo `NOLOGIN` del modulo (`mv_participation_api`,
    `mv_contributions_api`, `mv_analytics_api`), che ha solo i privilegi necessari su
    quelle tabelle;
  - eseguibili da `anon` una per una.
- **Dati esclusi:** nessun IP, user agent, fingerprint, identificativo di visitatore o di
  sessione. Date grossolane: il giorno per voti e contributi, il minuto per gli eventi.
- **Moduli scollegati:** nessuna chiave in comune tra i moduli.

## Participation

| Tabella | Campi | Note |
|---|---|---|
| `polls` | `id` (es. `riaccendere-2026`), `choices`, `opens_at`, `closes_at` | un sondaggio |
| `votes` | `poll_id`, `choice`, `cast_on` (giorno), `dedupe_key` | **DECISIONE**: `dedupe_key` (HMAC di un token casuale del browser, solo per quel sondaggio) oppure nessuna deduplica |

**Funzioni:**
- `api.participation_results(poll)`: solo conteggi aggregati, mai un voto singolo;
- `api.participation_vote(poll, choice, dedupe)`: controlla che il sondaggio sia aperto e
  che la scelta sia valida; un voto ripetuto con la stessa chiave non viene contato.

Corrisponde alle operazioni `getPollStatus`, `submitVote` e `getPollResults` del
frontend. `hasVoted` richiederà la chiave di deduplica.

## Contributions

| Tabella | Campi | Note |
|---|---|---|
| `submissions` | `kind`, `mode`, `rights`, `memory_type`, `description`, `period`, `provenance`, `link`, `consent_privacy` (deve essere vero), `consent_version`, `status`, `received_on` | il materiale; nessun dato di contatto |
| `contacts` | `submission_id`, `name`, `email`, `delete_after` | **dati personali a parte**; **DECISIONE**: conservazione |
| `attachments` | `object_path` (`incoming/<uuid>`), `mime_type` (immagini, PDF), `byte_size` (≤ 25 MB), `status` | file nel bucket privato `contributions` |

**Funzioni:**
- `api.contributions_submit(p)`: inserisce il contributo, gli eventuali recapiti e
  collega i file caricati;
- la funzione per preparare un upload dipende dalla **DECISIONE** sul meccanismo
  (URL firmati oppure policy Storage).

L'API può solo inserire: rileggere contributi e recapiti si farà da uno strumento privato
(la futura dashboard), con un ruolo diverso.

Corrisponde a `uploadAttachment` e `submitContribution`; i campi sono quelli di
[partecipazione.md](partecipazione.md).

## Research Analytics

| Tabella | Campi | Note |
|---|---|---|
| `events` | `received_at` (al minuto), `taxonomy_version`, `name`, `props` (jsonb, ≤ 2 KB) | **DECISIONE**: conservazione, per esempio 13 mesi |

**Funzioni:**
- `api.analytics_record(events)`: un lotto di al massimo 25 eventi già validati dal
  backend contro la tassonomia 1.0; solo inserimento.

Le metriche di [analytics.md](analytics.md) si calcolano con query aggregate dalla futura
dashboard privata.

## Prossimi passi per ogni modulo

1. approvare le DECISIONI;
2. trasformare la sezione della bozza in una migration;
3. eseguirla su un database locale (Supabase CLI o PGlite), con test di grant e RLS;
4. scrivere le rotte con validazione e test;
5. solo dopo, decidere quando applicarla al progetto remoto.

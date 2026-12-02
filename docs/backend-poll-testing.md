# Sondaggio — collaudo manuale in locale

Il sondaggio vero, sul Mac: articolo → Pages Functions (Wrangler) → Hyperdrive locale →
Supabase locale. Niente di remoto.

## Avvio

In un terminale:

```bash
npm run db:start
```

VM e Supabase locale, password locali dei ruoli (circa 30 s).

```bash
npm run poll:dev
```

Costruisce il sito e avvia il backend su `127.0.0.1:8788`. Resta in primo piano:
**Ctrl+C** lo ferma. Al primo avvio crea `.dev.vars` (valori di sviluppo, pepper casuale,
ignorato da git).

## Indirizzi

| Che cosa | URL |
|---|---|
| **Articolo con il sondaggio vero** | http://127.0.0.1:8788/le-luci-in-duomo/?poll=live#riaccendere |
| Articolo in modalità demo (simulata, come prima) | http://127.0.0.1:8788/le-luci-in-duomo/ |
| Verifica anti-bot simulata, esito positivo | http://127.0.0.1:8788/le-luci-in-duomo/?poll=live&bot=dev (richiede `PARTICIPATION_BOT_CHECK=dev` in `.dev.vars`) |
| Stesso, esito negativo | `…?poll=live&bot=fail` |
| Da telefono sulla rete di casa | `http://<IP del Mac>:8788/…` non funziona: `poll:dev` ascolta solo su 127.0.0.1. Per il telefono usare la vista mobile del browser |

`?poll=live` e `?bot=` funzionano solo su indirizzi locali: online sono ignorati.

## Dati di prova

```bash
npm run poll:seed -- 25    # 25 voti sintetici (synthetic = true) nel sondaggio locale
npm run poll:status        # quanti voti, quanti sintetici
npm run poll:reset         # cancella TUTTI i voti del sondaggio locale (sintetici e dal browser)
```

`poll:reset` tocca solo voti e contatori di `riaccendere-2026` nel container locale:
nessun'altra tabella, schema o modulo. Dopo il reset il cookie del browser non
corrisponde più a nessun voto: si può votare di nuovo. Per ripartire da un browser
«nuovo», cancellare il cookie `mv_poll` (strumenti per sviluppatori → Application →
Cookies → 127.0.0.1) o usare una finestra privata.

## Percorso consigliato

1. `npm run poll:reset`, poi apri l'articolo con `?poll=live` e scorri fino al sondaggio.
   - Strumenti per sviluppatori, scheda **Network**: nessuna richiesta a `/api/…` finché
     non ti avvicini alla sezione; poi una sola `GET /api/participation/poll`.
   - **Application → Cookies**: nessun cookie.
2. Scegli una risposta e invia: «Invio in corso…», poi **«Grazie per aver risposto.»**,
   il messaggio neutro («La raccolta delle risposte è iniziata…») e «La tua risposta: …».
   Nessuna percentuale.
   - Ora c'è il cookie `mv_poll`: HttpOnly, SameSite Strict, percorso `/api/participation`,
     scadenza a 90 giorni.
3. Ricarica: **«Hai già risposto a questo sondaggio.»**
4. `npm run poll:seed -- 25`, finestra privata, vota: percentuali, barre, «Hanno risposto
   N persone.», «La tua risposta» sulla riga giusta.
5. **Vista mobile** (strumenti per sviluppatori, modalità dispositivo, ~390 px): stessi
   passi, nessuno scorrimento orizzontale.
6. **Errori**:
   - spegni il database con `npm run db:stop` e ricarica: «Il servizio non è disponibile in
     questo momento. Riprova più tardi.» (riaccendi con `npm run db:start`, poi riavvia
     `poll:dev`: le password locali cambiano a ogni avvio);
   - con il form aperto, ferma `poll:dev` (Ctrl+C) e invia: «Non è stato possibile
     inviare. Controlla la connessione e riprova.»; riavvialo e riprova: il voto passa una
     volta sola;
   - **sondaggio chiuso**: `docker exec -i supabase_db_mv-duomo psql -U postgres -c "update participation.polls set closed = true where id = 'riaccendere-2026';"` (dopo `source scripts/local-env/env.sh`), ricarica: «Il sondaggio è chiuso.» con i risultati se ci sono; riaprilo con `closed = false`;
   - **funzionalità spenta**: in `.dev.vars` togli `participation` da `MV_FEATURES`,
     riavvia `poll:dev`: «Il sondaggio aprirà a breve.»
7. Modalità demo (senza `?poll=live`): scenari come prima (`?scenario=gia-votato`, …), con
   il badge «Prototipo»; nessuna richiesta all'API.

## Spegnimento

```bash
# nel terminale di poll:dev
Ctrl+C
```

```bash
npm run db:stop
```

Spegne Supabase e la VM, libera CPU e RAM; i dati locali restano.

## Testi nuovi da approvare

Aggiunti in `js/participation.js` per stati che prima non esistevano (marcati nel codice):

| Stato | Testo |
|---|---|
| Sotto soglia | «La raccolta delle risposte è iniziata. I risultati saranno visibili quando avranno risposto almeno 20 persone.» |
| Conferma sotto soglia | «La tua risposta: <risposta>» |
| Errore temporaneo / troppe richieste | «Non è stato possibile registrare la risposta in questo momento. Riprova tra qualche istante.» |
| Sondaggio chiuso | «Il sondaggio è chiuso.» |
| Verifica anti-bot fallita | «Non è stato possibile verificare l’invio. Ricarica la pagina e riprova.» |

Gli altri testi («Grazie per aver risposto.», «Hai già risposto a questo sondaggio.»,
«Il sondaggio aprirà a breve.», errori di rete e servizio) sono quelli già approvati.

## Test automatici

```bash
npm test                # unitari (56), nessuna VM
npm run test:local      # database e Wrangler (41): richiede db:start
npm run test:browser    # Chrome, desktop e telefono (6): richiede db:start
```

I test usano sondaggi propri (`mv-test-*`), creati e rimossi da loro: il sondaggio
`riaccendere-2026` usato nel collaudo manuale non viene toccato, tranne dal test 1 di
`test:local`, che ricrea il database da zero (`supabase db reset`): dopo, rieseguire
`npm run poll:dev`.

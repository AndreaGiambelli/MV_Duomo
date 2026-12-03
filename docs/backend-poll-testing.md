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
| **Articolo con il sondaggio vero** (build live di `poll:dev`) | http://127.0.0.1:8788/le-luci-in-duomo/#riaccendere |
| Articolo in modalità demo (simulata, come prima) | http://127.0.0.1:8788/le-luci-in-duomo/ |
| Verifica anti-bot simulata, esito positivo | http://127.0.0.1:8788/le-luci-in-duomo/?bot=dev (richiede `PARTICIPATION_BOT_CHECK=dev` in `.dev.vars`) |
| Stesso, esito negativo | `…/?bot=fail` |
| Fallisce una volta, poi riesce (prova del nuovo tentativo) | `…/?bot=flaky` |
| Modalità demo (simulata) | un altro server, sui sorgenti (nessun build, `dist/` di `poll:dev` resta live): `python3 serve.py`, poi http://127.0.0.1:8743/articolo.html |
| Da telefono sulla rete di casa | `http://<IP del Mac>:8788/…` non funziona: `poll:dev` ascolta solo su 127.0.0.1. Per il telefono usare la vista mobile del browser |

La modalità live la decide il build (`MV_POLL_MODE=live`, impostato da `poll:dev`), non
l'URL. `?bot=` funziona solo su indirizzi locali: online è ignorato.

## Dati di prova

```bash
npm run poll:seed -- 25    # 25 voti sintetici (synthetic = true) nel sondaggio locale
npm run poll:status        # quanti voti, quanti sintetici
npm run poll:reset         # cancella TUTTI i voti del sondaggio locale (sintetici, dal browser, aggregati)
npm run poll:aggregate     # l'operazione di conservazione: voti oltre i 92 giorni -> totali per giorno
```

I voti sintetici non vengono mai aggregati: `poll:aggregate` su dati di soli seed non
sposta nulla (è il comportamento atteso).

`poll:reset` tocca solo voti, aggregati e contatori di `riaccendere-2026` nel container locale:
nessun'altra tabella, schema o modulo. Dopo il reset il cookie del browser non
corrisponde più a nessun voto: si può votare di nuovo. Per ripartire da un browser
«nuovo», cancellare il cookie `mv_poll` (strumenti per sviluppatori → Application →
Cookies → 127.0.0.1) o usare una finestra privata.

## Percorso consigliato

1. `npm run poll:reset`, poi apri l'articolo e scorri fino al sondaggio.
   - Strumenti per sviluppatori, scheda **Network**: nessuna richiesta a `/api/…` finché
     non ti avvicini alla sezione; poi una sola `GET /api/participation/poll`.
   - **Application → Cookies**: nessun cookie.
2. Scegli una risposta e invia: «Invio in corso…», poi **«Grazie per aver risposto.»**,
   il messaggio neutro («La raccolta delle risposte è iniziata…») e «La tua risposta: …».
   Nessuna percentuale.
   - Ora c'è il cookie `mv_poll`: HttpOnly, SameSite Strict, percorso `/api/participation`,
     scadenza a 90 giorni.
3. Ricarica: **«Hai già espresso la tua opinione.»**
4. `npm run poll:seed -- 25`, finestra privata, vota: percentuali (la somma è sempre
   100), barre, «N risposte raccolte.», «La tua risposta» sulla riga giusta.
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
7. Modalità demo (build normale, server separato): scenari come prima (`?scenario=gia-votato`, …), con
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

## Testi da approvare prima della pubblicazione

Tutti i testi del sondaggio scritti per il backend reale (`js/participation.js`). Titolo,
introduzione, domanda, risposte, pulsanti, nota e design sono invariati.

| Stato | Testo | Novità |
|---|---|---|
| Conferma del voto (titolo) | «Grazie per aver risposto.» | esistente |
| Conferma sotto soglia | «La tua risposta: <risposta>» | nuovo |
| Risultati sotto soglia | «La raccolta delle risposte è iniziata. I risultati saranno visibili dopo aver raccolto almeno 20 risposte.» | **modificato il 4 dicembre** (mantenuta la prima frase) |
| Già partecipato (titolo) | «Hai già espresso la tua opinione.» | **modificato** (era «Hai già risposto a questo sondaggio.») |
| Totale | «N risposte raccolte.» / «1 risposta raccolta.» | **modificato** (era «Hanno risposto N persone.») |
| Errore temporaneo | «Non è stato possibile registrare la risposta in questo momento. Riprova tra qualche istante.» | nuovo |
| Saturazione (rate limiting) | «Stiamo ricevendo molte risposte. Riprova tra un minuto.» | **modificato il 4 dicembre** |
| Sondaggio chiuso | «Il sondaggio è chiuso.» | nuovo |
| Verifica fallita | «Non è stato possibile verificare l’invio. Riprova.» (il form resta com'era; il nuovo tentativo chiede un token nuovo) | **modificato il 4 dicembre** |
| Non ancora aperto / spento | «Il sondaggio aprirà a breve.» | esistente |
| Servizio non disponibile | «Il servizio non è disponibile in questo momento. Riprova più tardi.» | esistente |
| Rete | «Non è stato possibile inviare. Controlla la connessione e riprova.» | esistente |

## Test automatici

```bash
npm test                # unitari e frontend (62), nessuna VM
npm run test:local      # database e Wrangler (48): richiede db:start
npm run test:browser    # Chrome, desktop e telefono (7): richiede db:start
```

I test usano sondaggi propri (`mv-test-*`), creati e rimossi da loro: il sondaggio
`riaccendere-2026` usato nel collaudo manuale non viene toccato, tranne dal test 1 di
`test:local`, che ricrea il database da zero (`supabase db reset`): dopo, rieseguire
`npm run poll:dev`.

# Partecipazione — fase 1 (solo frontend)

Due sezioni nuove in `articolo.html`, più la voce «Partecipa» nella barra in alto.
Niente backend: tutto ciò che sembra un invio è simulato o disattivato.

## Dove sono

| Sezione | Ancora | Posizione | Sfondo |
|---|---|---|---|
| Sondaggio «E se tornassero ad accendersi?» | `#riaccendere` | dopo l'Epilogo, prima del catalogo | facciata del 1975 spenta (`data-backdrop="dark"`, come il buio del 1973) |
| Contributi «Questa storia non è ancora finita.» | `#contribuisci` | dopo l'archivio fotografico, prima del video | nessuna facciata (`data-backdrop="off"`) |

La voce «Partecipa» apre un piccolo menu con i due link. Su telefono è l'unica voce
della barra: le altre restano nascoste come prima.

## File

- `js/participation-config.js`: la modalità (vedi sotto).
- `js/participation-service.js`: lo strato di servizio; gli adapter mock e disabilitato.
- `js/participation.js`: solo interfaccia e interazione; parla solo con il servizio.
  Riporta anche le tappe di sondaggio e contributi all'analytics, mai risposte o contenuti
  (`docs/analytics.md`).
- `css/participation.css`: gli stili, costruiti sulle variabili di `css/article.css`.
- `informative/privacy.html`, `informative/materiali.html` (con `informative.css`): le
  informative complete, in bozza (vedi sotto).

Nessuna libreria nuova. I percorsi sono tutti relativi, quindi la pagina funziona anche
sotto un sottopercorso (per esempio `milanovisibile.com/le-luci-in-duomo/`).

## Modalità

`window.PARTICIPATION_CONFIG.mode` in `js/participation-config.js`:

- `"auto"` (predefinita): `demo` in locale, `disabled` su ogni pagina pubblicata
  (anteprime di Cloudflare comprese). Così un prototipo pubblicato per sbaglio mostra
  sezioni chiuse, mai voti finti.
- `"demo"`: **solo in locale**. Tutto simulato nel browser: etichette «Prototipo» ben
  visibili, risultati marcati «Dati dimostrativi», conferma dei contributi con «non è
  stato trasmesso». `?scenario=...` cambia scenario; con `demoBar: true` compare anche
  una barra in basso a sinistra per sceglierlo (spenta di default). Su una pagina
  pubblicata `demo` è ignorato e diventa `disabled`.
- `"disabled"`: pagina pubblica senza backend. Si vedono domanda e testi; invii
  disattivati («aprirà a breve»); nessun risultato.
- `"live"`: il sondaggio vero (`createRemoteAdapter()`, API `/api/participation`,
  [backend-poll-api.md](backend-poll-api.md)). Non impostato: online la pagina resta
  `disabled` finché il sondaggio non viene acceso. I contributi restano disattivati anche
  in `live`. `live` lo scrive solo il **build** (`MV_POLL_MODE=live`, rifiutato sul branch
  `production`); nessun parametro URL lo attiva. In locale: `npm run poll:dev` (collaudo:
  [backend-poll-testing.md](backend-poll-testing.md)).

**Locale o pubblicato** (`js/environment.js`). Sono locali una pagina `file://`,
`localhost` e `*.localhost`, `127.0.0.1`, `[::1]` e gli indirizzi di rete privata
(`10.x`, `172.16–31.x`, `192.168.x`: lo stesso Mac visto da un telefono di casa). Tutto il
resto è pubblicato, comprese le anteprime di Cloudflare Pages (`*.pages.dev`) e
`milanovisibile.com`. 

**Online i parametri non contano.** `?demo`, `?scenario` e `?bot` (quest'ultimo solo con la build live) funzionano solo in locale: una
pagina pubblicata li ignora, e nessun indirizzo può accendere la simulazione. Verificato
da `render/check-modes.mjs`.

### Scenari demo (`?scenario=`)

`normale`, `nessuno` (nessun voto), `pochi`, `molti`, `gia-votato`, `errore-invio`
(voto e contributi falliscono), `non-disponibile` (servizio giù), `upload-difficili`
(un file su due fallisce al primo tentativo, poi «Riprova» funziona).

Il mock non conserva niente: voti, contributi e file restano solo in memoria e spariscono
ricaricando la pagina. Le anteprime delle immagini sono `blob:` locali, rilasciate quando
il file viene rimosso o il contributo inviato. Nessun file lascia la pagina.

## L'interfaccia del servizio (da collegare al backend)

Tutte le operazioni restituiscono una Promise. In caso di errore rifiutano con
`ParticipationError`, il cui `code` è uno di: `network` (si può riprovare),
`unavailable` (servizio giù), `disabled` (invii spenti), `rejected` (dati non validi),
`aborted` (caricamento annullato).

```js
getPollStatus()
  // -> { state: "open" | "disabled" | "unavailable", hasVoted: boolean, vote: choice | null }

submitVote(choice)          // choice: "permanente" | "occasioni" | "no" | "indeciso"
  // -> { total, counts: { permanente, occasioni, no, indeciso }, vote, demo: boolean }

getPollResults()
  // -> come submitVote

uploadAttachment(file, { onProgress, signal })
  // onProgress(0..1); signal: AbortSignal (il visitatore rimuove il file)
  // -> { id }   id da passare in contribution.attachments

submitContribution(contribution)
  // -> { id }
```

Il contributo:

```js
// percorso A: fotografie e documenti
{ kind: "materiale", mode, rights, name, email, period, author, text, link,
  attachments: [id], consent }
// mode: "caricamento" (file o link) | "segnalazione" (solo descrizione, nessun file)
// rights: "autore" | "permesso" | "possesso" | "non-so"
// percorso B: ricordi e commenti
{ kind: "ricordo", type, text, period, name, email, consent }
// type: "ricordo" | "testimonianza" | "correzione" | "commento" | "altro" | null
// consent: { privacy: true, version }   version = PARTICIPATION_CONFIG.legal.version
// i campi facoltativi lasciati vuoti arrivano come null
```

Il mock rifiuta (`rejected`) un contributo senza `consent.privacy`; il backend dovrà
fare lo stesso e conservare `version`, per sapere quale testo aveva davanti chi ha inviato.

Per collegare il backend basta scrivere `createRemoteAdapter(config)` in
`js/participation-service.js` con queste cinque operazioni e mettere `mode: "live"` (più
`endpoint`, se serve). `js/participation.js` non va toccato. Da decidere con il backend:
come riconoscere chi ha già votato (`hasVoted`), i limiti reali dei file (dal 4 dicembre
2026: 3 file da 10 MB, JPG, PNG, HEIC o PDF, controllati nel browser e di nuovo dal server
sul contenuto) e se `demo` deve restare `false` nei
risultati veri.

## Informative e consenso

Tre cose tenute distinte, nei testi e nei dati:

1. **Privacy**: come vengono trattati i dati personali (`informative/privacy.html`).
2. **Ricezione dei materiali per la ricerca**: inviare un materiale lo mette a
   disposizione della ricerca, niente di più (`informative/materiali.html`).
3. **Autorizzazione alla pubblicazione**: non si raccoglie nei moduli. Si chiede dopo, a
   parte, caso per caso, contattando chi ha inviato (e se serve chi detiene i diritti).

Nella pagina ci sono solo le **informative brevi** (sotto ciascun modulo e sotto il
sondaggio) con i link a quelle complete, che si aprono in una nuova scheda.

- **Sondaggio**: nessun consenso. La nota dice che non richiede registrazione, nome o
  email e che i risultati sono mostrati in forma aggregata. Non lo definisce anonimo.
- **Materiali**: casella di consenso obbligatoria; scelta obbligatoria su che cosa si sa
  dei diritti (possedere una foto non è averne i diritti; «Non lo so» va bene); possibilità
  di **segnalare** un materiale senza caricarlo («Lo segnalo soltanto»: basta descriverlo e
  dire dove si trova). L'email resta obbligatoria: è l'unico modo per chiedere poi il
  permesso di pubblicare.
- **Ricordi**: casella di consenso obbligatoria; senza recapito un ricordo resta
  materiale di ricerca e non viene citato.

### Dove stanno le informative complete

Documenti a sé in `informative/`, fuori dall'HTML dell'articolo, aggiornabili senza
toccarlo. L'informativa privacy ha una parte generale (titolare, principi, diritti) e una
sezione per progetto («Le luci in Duomo»), così può diventare quella di tutto
milanovisibile.com: basterà spostarla (per esempio in `/informative/privacy.html` alla
radice del sito), aggiungere le sezioni degli altri progetti e cambiare gli indirizzi in
`PARTICIPATION_CONFIG.legal`. I link nella pagina prendono l'indirizzo da lì.

Entrambe sono **bozze**, segnate come tali in testa, con `noindex`. I punti ancora aperti
sono marcati `.todo` e restano visibili.

### Da decidere con il backend, prima del lancio

- Indirizzo email di contatto per le richieste sui dati e sui materiali.
- Hosting, backend e archiviazione dei file, con paese ed eventuali trasferimenti fuori UE.
- Come riconoscere chi ha già votato (identificativo nel browser? altro?) e il sistema
  anti-spam: vanno descritti nella sezione del sondaggio.
- Statistiche di visita ed eventuali cookie.
- Base giuridica (oggi: consenso, da confermare).
- Conservazione: tempi distinti per i **dati personali** (recapiti, da cancellare o
  separare dopo la gestione del contributo) e per i **materiali storici** (che possono
  restare nell'archivio della ricerca senza recapiti). Nessuna durata è fissata per ora.
- Poi: togliere il riquadro «Versione provvisoria», aggiornare la data e
  `PARTICIPATION_CONFIG.legal.version`.

## Interventi sul resto della pagina

- Barra in alto: aggiunta «Partecipa»; sotto i 720px la barra mostra ora quella voce
  (prima era vuota).
- Nessun testo, visualizzazione o animazione esistente è stato cambiato. Le due sezioni
  usano i sistemi già presenti: facciata di sfondo (`data-backdrop`, `data-year`),
  navigazione attiva, indicatore di lettura.

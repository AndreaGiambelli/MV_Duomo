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
- `css/participation.css`: gli stili, costruiti sulle variabili di `css/article.css`.

Nessuna libreria nuova. I percorsi sono tutti relativi, quindi la pagina funziona anche
sotto un sottopercorso (per esempio `milanovisibile.com/le-luci-in-duomo/`).

## Modalità

`window.PARTICIPATION_CONFIG.mode` in `js/participation-config.js`:

- `"auto"` (predefinita): `demo` in locale (`localhost`, `127.0.0.1`, `file://`) o con
  `?demo` nell'URL; `disabled` ovunque altrove. Così un prototipo pubblicato per sbaglio
  mostra sezioni chiuse, mai voti finti.
- `"demo"`: tutto simulato nel browser. Etichette «Prototipo» ben visibili, risultati
  marcati «Dati dimostrativi», conferma dei contributi con «non è stato trasmesso».
  `?scenario=...` cambia scenario; con `demoBar: true` compare anche una barra in
  basso a sinistra per sceglierlo (spenta di default).
- `"disabled"`: pagina pubblica senza backend. Si vedono domanda e testi; invii
  disattivati («aprirà a breve»); nessun risultato.
- `"live"`: per il backend reale. Finché `createRemoteAdapter()` restituisce `null`,
  ricade su `disabled`.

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
{ kind: "materiale", name, email, period, author, text, link, attachments: [id] }
// percorso B: ricordi e commenti
{ kind: "ricordo", type, text, period, name, email }
// type: "ricordo" | "testimonianza" | "correzione" | "commento" | "altro" | null
// i campi facoltativi lasciati vuoti arrivano come null
```

Per collegare il backend basta scrivere `createRemoteAdapter(config)` in
`js/participation-service.js` con queste cinque operazioni e mettere `mode: "live"` (più
`endpoint`, se serve). `js/participation.js` non va toccato. Da decidere con il backend:
come riconoscere chi ha già votato (`hasVoted`), i limiti reali dei file (oggi 10 file da
25 MB, immagini o PDF, controllati nel browser) e se `demo` deve restare `false` nei
risultati veri.

## Ancora da scrivere (segnaposti visibili nei moduli)

- Informativa sulla privacy.
- Indicazioni sulla provenienza e sui diritti dei materiali inviati.

Nei moduli c'è già la frase «I contributi arrivano solo a me, in privato, e non vengono
pubblicati automaticamente.»

## Interventi sul resto della pagina

- Barra in alto: aggiunta «Partecipa»; sotto i 720px la barra mostra ora quella voce
  (prima era vuota).
- Nessun testo, visualizzazione o animazione esistente è stato cambiato. Le due sezioni
  usano i sistemi già presenti: facciata di sfondo (`data-backdrop`, `data-year`),
  navigazione attiva, indicatore di lettura.

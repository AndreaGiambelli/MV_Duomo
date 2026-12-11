# Le luci in Duomo — regole di sviluppo

## Research Analytics è una componente trasversale

Research Analytics (V1, tassonomia 1.1) non è un modulo a parte: va considerata in
**ogni** modifica funzionale, frontend o UX, anche quando la richiesta non la nomina.
La regola vale su tutti i branch, compresi quelli sperimentali: in particolare
`lab-facciata` e la futura esperienza immersiva mobile.

Riferimenti: [docs/research-analytics.md](docs/research-analytics.md) (architettura,
qualità dei dati, operazioni, test), [docs/analytics.md](docs/analytics.md)
(tassonomia), [docs/research-analytics-proposal.md](docs/research-analytics-proposal.md)
(proposta approvata), [docs/backend-privacy-by-design.md](docs/backend-privacy-by-design.md)
(scheda «Research Analytics»).

**Implementazione di riferimento: branch `duomo-2026`.** Gli altri branch possono non
essere ancora allineati: per esempio `lab-facciata` ha la tassonomia 1.0, solo l'adapter
di sviluppo, e nessun backend, test o documento di Research Analytics. Su un branch così:
- i file citati qui che mancano si leggono da `duomo-2026` (`git show duomo-2026:<file>`),
  senza copiarli né fare merge per questo;
- le nuove interazioni si valutano rispetto alla tassonomia di riferimento (1.1), non a
  quella locale;
- le eventuali proposte di nuovi eventi si annotano e si fanno approvare come sotto; si
  implementano dove esiste la catena completa (pagina, backend, test), cioè quando il
  branch viene allineato a `duomo-2026` o vi confluisce.

### Per ogni modifica rilevante

1. **Impatto.** Valutare l'effetto sugli eventi e sui contatori esistenti: sezioni,
   ancore e selettori osservati da `js/analytics-bindings.js`, tempi per sezione,
   completamenti, flussi del sondaggio e dei contributi, condivisioni, errori. Un
   elemento rinominato, spostato o rimosso può far sparire o falsare un contatore senza
   errori visibili.
2. **Non regressione.** La raccolta dati non deve peggiorare. Aggiornare i test quando
   serve (unitari RA, build, database locale, Wrangler, browser BA e B9–B11: elenco in
   § 7 di `docs/research-analytics.md`) e dire nel resoconto quali sono stati eseguiti.
3. **Nuove domande.** Chiedersi se le nuove interazioni aprono domande di ricerca o di
   valutazione dell'esperienza a cui sarebbe utile rispondere con nuovi eventi.
4. **Proporre prima di implementare.** Ogni estensione della tassonomia (nuovo evento,
   nuova chiave, nuovo valore, nuova banda) si propone all'utente con la domanda a cui
   risponde, e si implementa solo dopo l'approvazione. Una nuova versione della
   tassonomia è una decisione, non un dettaglio di implementazione.
5. **Principi approvati, non negoziabili:**
   - tassonomia chiusa: si registra solo ciò che è elencato;
   - minimizzazione: il dato minimo che risponde alla domanda;
   - aggregazione: contatori giornalieri, nessun evento individuale conservato;
   - nessun identificativo del visitatore, nessun identificativo o collegamento
     persistente che consenta di ricostruire il percorso individuale di un visitatore;
   - nessun cookie analytics e nulla salvato nel browser;
   - al massimo **due invii per caricamento della pagina**, nessuna richiesta durante
     la lettura;
   - nessuno script o servizio di terze parti.
6. **Tutto sincronizzato.** Una modifica alla tassonomia tocca insieme, nello stesso
   cambiamento:
   - frontend: `EVENTS` in `js/analytics.js` e i binding in `js/analytics-bindings.js`;
   - validazione backend: `backend/modules/research-analytics/taxonomy.js` (specchio
     verificato valore per valore da RA1) e, se serve, `sources.js`;
   - versione della tassonomia (`taxonomy_version`) e compatibilità con le righe già
     registrate;
   - test;
   - documentazione: `docs/analytics.md`, `docs/research-analytics.md` e, se cambia il
     dato raccolto, la scheda privacy.

### Che cosa non significa

Non significa tracciare automaticamente ogni nuova interazione. Ogni nuovo dato deve
rispondere a una domanda concreta di ricerca o di valutazione dell'esperienza; se la
domanda non c'è, il dato non si raccoglie. Spesso la risposta corretta è «nessun nuovo
evento»: va detto esplicitamente, insieme all'esito della verifica dei punti 1 e 2.

### Che cosa guardare nei cambi d'interfaccia (esperienza immersiva mobile compresa)

Ciò che il collaudo in staging dell'11 dicembre 2026 ha confermato, e che un cambio di
interfaccia può alterare senza errori visibili:
- **Sezioni.** `section_view` e `section_time` dipendono dagli elementi
  `data-analytics-section` e dalla loro posizione nella finestra. Una vista che
  sostituisce lo scorrimento, per esempio a schermo intero o guidata dal giroscopio, deve
  continuare a produrli oppure va decisa esplicitamente un'alternativa.
- **Tempo attivo.** Si ferma dopo 60 secondi senza scroll, puntatore, tasti o tocchi. Il
  movimento del telefono non è un gesto: un'esperienza guidata dall'orientamento
  sottostimerebbe il tempo. Va valutato e proposto, non cambiato in silenzio.
- **`device`** è una classe di larghezza letta al caricamento (`phone` sotto 720 px,
  `tablet` sotto 1100 px), non il tipo di dispositivo. Ruotare il telefono non la cambia.
- **Invii e visite.** Al massimo 2 invii per caricamento. Un nuovo caricamento è una
  visita nuova: un'esperienza su pagina separata conta un'altra `page_view`, e anche un
  ripristino della scheda da parte del browser.
- **Provenienze.** Le classificazioni di referrer e UTM stanno solo in
  `backend/modules/research-analytics/sources.js`. L'ampliamento per il lancio è B16
  nella [checklist](docs/participation-prelaunch-checklist.md).

**Verifica.** I test automatici (§ 7 di `docs/research-analytics.md`) non bastano per
l'invio reale su telefono. Il browser integrato dell'app non nasconde davvero la pagina e
ha una larghezza da `tablet`. Una modifica che tocca la navigazione su mobile va provata
anche su un telefono reale, come nel § 3.4 del
[piano di staging](docs/research-analytics-staging-plan.md).

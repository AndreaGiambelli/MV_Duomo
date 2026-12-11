# Laboratorio — la facciata immersiva su mobile

Il laboratorio P0 dell'esperienza immersiva: una pagina isolata dall'articolo
(`lab-facciata.html`, `lab/`) che mostra la facciata vera a grande scala sotto una camera,
per provare sul telefono scala, giroscopio, prospettiva, bagliore e prestazioni. Branch
`lab-facciata`, mai unito all'articolo. Aggiornato l'11 dicembre 2026: **P0 concluso**
(sezione «Conclusione di P0»).

**Anteprima su iPhone** (protetta da Cloudflare Access, non indicizzabile):
https://lab-facciata.mv-duomo.pages.dev/le-luci-in-duomo/lab-facciata

## Come è fatto

- **Renderer.** Lo stesso dell'articolo: `js/duomoLights.js` disegna la facciata in `#map`,
  con gli stessi anni, sequenze luminose e bagliore. `lab/facciata.js` aggiunge solo una
  camera (traslazione a ogni frame; lo zoom viene ridisegnato quando si ferma, così resta
  nitido) e il pannello.
- **Varianti.** A: dito. B: dito più giroscopio. C: come B, con una rotazione prospettica
  del piano della facciata geometricamente esatta (una camera che ruota davanti a un piano a
  35 cm).
- **Giroscopio.** Direzione del retro del telefono ricavata dalla matrice di rotazione, non
  dagli angoli di Eulero, che saltano col telefono in verticale; riferimento relativo,
  ricentrabile; filtro One Euro; dito e giroscopio si sommano senza salti. Si attiva solo
  con un tocco: iOS lo richiede.
- **Nessun dato raccolto.** La pagina non carica analytics, non salva né invia i valori
  dei sensori.

## Valori di partenza e perché

| Parametro | Valore | Perché |
|---|---|---|
| Variante | B | preferita nelle prove su iPhone |
| Altezza della facciata | 80% | valore iniziale del P0, non cambiato |
| Sensibilità del giroscopio | ×1 | finestra reale: bastano circa ±16° per tutta la facciata |
| Smoothing / reattività | 0,10 Hz / β 0,003 | immagine stabile da fermi, preferita alle prove |
| Giroscopio in verticale | sì | preferito |
| Al bordo col giroscopio | si ferma | tornando indietro la facciata si muove subito |
| Inerzia / elasticità | 700 ms / 50% | preferiti |
| Bagliore | precalcolato pieno | l'unico usabile a questa scala; più bello del leggero |
| Risoluzione di disegno | 50% | non si nota; dimezza i pixel da ridisegnare |
| Sfondo | video | il più veloce dei tre sfondi misurati |
| Sfarfallio | attivo, tecnica CSS | quella dell'articolo: la più semplice, e con l'opzione sotto arriva a 58–60 FPS |
| Solo insegne accese e visibili | sì | il fattore decisivo per le prestazioni (sotto) |

## Bagliore

Sei modalità a confronto, una sola attiva alla volta: SVG pieno (quello dell'articolo),
SVG al 75% e al 50% del raggio, precalcolato pieno (i 4 livelli della facciata) e leggero
(i 2 del catalogo), nessuno. Il precalcolato: 409 aloni generati da
`render/bake-halos.mjs` al raggio dell'articolo, disegnati tutti in **un solo canvas**
che a ogni frame segue anno, sfarfallio e sequenze. Va rigenerato quando cambiano
`svg/facade/facade.svg` o le sequenze luminose.

## Sfarfallio

L'articolo fa sfarfallare le 342 parti luminose con un'animazione CSS (`neon-flicker`,
9 s: opacità 1 per il 92% del ciclo, due cali di circa 360 ms a 0,6 e 0,45, sfasati per
insegna). Su WebKit l'opacità di un elemento dentro un SVG non passa alla scheda grafica:
ogni cambio ridisegna l'SVG, e l'animazione in corso ricalcola lo stile di tutte le 342
parti a ogni frame.

Nel laboratorio (pannello → «Tecnica dello sfarfallio», «Solo insegne accese e visibili»):

- **CSS (riferimento).** L'animazione dell'articolo.
- **JavaScript a scatti.** Stessa curva, stessi cali, stesso sfasamento di ogni parte (letto
  dall'animazione CSS prima di fermarla); l'opacità si scrive solo quando cambia di almeno
  0,02, quindi mai durante il 92% a 1. Verificato in Chrome su 12 s e tutte le parti: cali
  negli stessi istanti del CSS, nessuno mancante, minimo 0,46 (0,45 arrotondato).
- **Solo insegne accese e visibili.** Ferma lo sfarfallio delle insegne spente nell'anno o
  fuori dall'inquadratura (CSS: animazione in pausa; JavaScript: non calcolate). Nell'
  inquadratura iniziale restano attive circa 29 parti su 340.
- **Eccezione.** Due parti, `ristorante` e `varieta` (insegne annidate in Hermes), ricevono
  l'opacità dell'anno sullo stesso elemento dello sfarfallio: restano sempre in CSS, come
  nel riferimento.

## Misurazioni su iPhone

Variante B, anno 1975, salvo dove indicato.

**Bagliore** (4 dicembre 2026, altezza 80%):

| | FPS |
|---|---|
| SVG pieno (articolo) | ~2 — inusabile a questa scala |
| precalcolato, versione con un livello animato per parte (342 livelli) | 4–11 |
| nessun bagliore | 7–46 |
| precalcolato in un canvas | come nessun bagliore (10–45) |
| risoluzione 50% | non si nota a occhio |

**Sfarfallio e sfondo** (11 dicembre 2026, precalcolato pieno, risoluzione 50%):

| Sfondo | Sfarfallio sì | Sfarfallio no |
|---|---|---|
| Video | 18–37 | 58–60 |
| Foto | 8–40 | 53–58 |
| Nessuno | 7–35 | 39–43 |

- Lo sfarfallio CSS è il collo di bottiglia principale.
- Con qualcosa sotto la facciata (video o foto) va meglio che senza sfondo; il video aiuta
  ancora un po'. Ipotesi, non verificate: la composizione dei livelli (la facciata su un
  livello proprio sopra lo sfondo) e, per il video, il ritmo costante che tiene attivo il
  telefono.
- **Variante C:** 60 FPS stabili con video e sfarfallio spento. La prospettiva resta nel
  laboratorio; la sua valutazione progettuale è sospesa.

**Tecnica dello sfarfallio** (11 dicembre 2026, precalcolato pieno, risoluzione 50%,
sfondo video):

| Tecnica | Tutte le insegne | Solo accese e visibili |
|---|---|---|
| CSS | 18–43 | 58–60 |
| JavaScript a scatti | 14–43 | 60 |

- Il fattore decisivo è limitare lo sfarfallio alle insegne accese e visibili, non la
  tecnica: con tutte le insegne CSS e JavaScript si equivalgono.
- Superato anche il test qualitativo di esplorazione e cambio d'anno.

## Decisione

**CSS + solo insegne accese e visibili**, per la semplicità: la tecnica è quella
dell'articolo, l'ottimizzazione si limita a mettere in pausa l'animazione delle insegne
spente o fuori dall'inquadratura. JavaScript a scatti dà un risultato equivalente (60 FPS)
ma aggiunge un meccanismo da mantenere; resta nel pannello come alternativa sperimentale,
come la variante C e le altre modalità del bagliore.

## Conclusione di P0

L'esperimento rispondeva a una domanda: la facciata a grande scala sul telefono dà presenza
ed è sostenibile? Sì, su iPhone, con questa configurazione:

- variante B (dito e giroscopio, finestra reale ×1), facciata all'80% dell'altezza;
- bagliore precalcolato pieno, al raggio dell'articolo, in un unico canvas;
- risoluzione di disegno al 50%;
- sfondo video;
- sfarfallio CSS solo sulle insegne accese e visibili;

per 58–60 FPS con esplorazione e cambio d'anno fluidi. Il bagliore SVG dell'articolo,
corretto per l'articolo, non è adatto a questa scala (circa 2 FPS): l'esperienza immersiva
dovrà usare il precalcolato.

Non fa parte di P0 e non è iniziato: P1 (la passeggiata con la camera nell'articolo).

## Problemi aperti

- Sottile bordo scuro attorno alle lettere degli aloni precalcolati (generati a 2 pixel per
  unità della facciata).
- **`ristorante` e `varieta`.** Possibile problema anche nell'articolo: l'animazione CSS
  dello sfarfallio prevale sull'opacità dell'anno scritta sullo stesso elemento, quindi
  potrebbero comparire anche negli anni in cui sono spente. Da verificare.
- **Altri dispositivi.** Tutte le misure sono di un solo iPhone: da verificare su iPhone
  meno recenti e su Android.
- **Prospettiva (variante C).** Raggiunge 60 FPS con video e sfarfallio spento; resta nel
  laboratorio, la valutazione progettuale è sospesa.
- Il ridisegno della facciata resta il costo di fondo; la soluzione strutturale (un livello
  per insegna) cambierebbe il renderer condiviso ed è rimandata.

## Research Analytics (CLAUDE.md)

Il laboratorio è una pagina separata che non carica analytics: nessun evento, nessun invio.
Le modifiche toccano solo `lab-facciata.html`, `lab/` e questo documento; il renderer
condiviso, l'articolo, `js/analytics*.js` e il backend sono invariati (verificato col diff).
Nessun nuovo evento proposto. Quando l'esperienza immersiva entrerà nell'articolo andranno
valutati: `section_view` e `section_time` con una vista che sostituisce lo scorrimento, il
tempo attivo con il giroscopio (il movimento del telefono non è un gesto), e il conteggio
delle visite se l'esperienza resta su una pagina separata.

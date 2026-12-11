"use strict";

// Laboratorio P0 (lab-facciata.html). js/duomoLights.js draws the real
// facade into #map, as in the article; this file puts a camera over it.
//
// One camera for every input: { x, y } is the facade point (in the facade
// SVG's own units, viewBox 0 0 1129 600) shown at the screen's anchor
// (horizontal centre, vertical position from the panel), and `scale` is CSS
// px per unit. The finger moves the camera's base; the gyroscope adds an
// offset to it; variant C draws the same camera as a turn of the head
// instead of a slide. Nothing about the sensors is stored, sent or logged.

(() => {
  /// The facade's geometry, in its SVG units (measured on the real file) ///

  const VB_W = 1129; // the crop js/duomoLights.js uses
  const VB_H = 600;
  const SIGNS_LEFT = 119; // union of every sign of every year
  const SIGNS_RIGHT = 1035;
  const SIGNS_TOP = 54; // aperolGrande, the highest sign
  const STREET = 455; // where the building meets the pavement
  const SPAN_H = STREET - SIGNS_TOP; // what "facade height" means here
  const BUILDING_LEFT = 164;
  const BUILDING_RIGHT = 965;
  const CENTER_X = (BUILDING_LEFT + BUILDING_RIGHT) / 2; // straight ahead
  const CENTER_Y = (SIGNS_TOP + STREET) / 2;

  // A 1:1 window: the facade turns with the phone exactly as a real object
  // far away would. A phone held at 35 cm, with about 0.0159 cm per CSS px
  // (163 CSS px per inch, iPhone-like), sees 1 radian as this many CSS px.
  const VIEW_DISTANCE_CM = 35;
  const CM_PER_CSS_PX = 2.54 / 160;
  const FOCAL_PX = VIEW_DISTANCE_CM / CM_PER_CSS_PX; // ~2200

  /// Parameters (the panel) ///

  const PARAMS = [
    { key: "year", label: "Anno", min: 1945, max: 1999, step: 1, def: 1975, fmt: (v) => String(v) },
    {
      key: "height", label: "Altezza della facciata", min: 0.4, max: 1.2, step: 0.01, def: 0.8,
      fmt: (v) => Math.round(v * 100) + "% dello schermo",
      hint: "Dalla cima dell'insegna più alta al marciapiede.",
    },
    {
      key: "vpos", label: "Posizione verticale", min: 0.2, max: 0.8, step: 0.01, def: 0.5,
      fmt: (v) => Math.round(v * 100) + "%", hint: "Dove sta il centro della facciata: 50% = metà schermo.",
    },
    {
      key: "margin", label: "Margine oltre le insegne", min: 0, max: 200, step: 5, def: 40,
      fmt: (v) => v + " unità", hint: "Quanto si può guardare oltre l'ultima insegna, ai lati.",
    },
    {
      key: "gain", label: "Sensibilità del giroscopio", min: 1, max: 5, step: 0.05, def: 1, gyro: true,
      fmt: (v) => "×" + v.toFixed(1),
      hint: "×1 = finestra reale (telefono a 35 cm). Più alto: meno rotazione per percorrere la facciata.",
    },
    {
      key: "smoothing", label: "Smoothing a riposo", min: 0, max: 1, step: 0.01, def: 1, gyro: true,
      fmt: (v) => minCutoff(v).toFixed(2) + " Hz",
      hint: "Più alto = immagine più ferma quando il telefono è fermo, ma più lenta a partire.",
    },
    {
      key: "response", label: "Reattività nel movimento", min: 0, max: 1, step: 0.01, def: 0.18, gyro: true,
      fmt: (v) => "β " + beta(v).toFixed(3),
      hint: "Più alto = meno ritardo quando giri il telefono velocemente.",
    },
    {
      key: "vertical", label: "Giroscopio anche in verticale", type: "choice", def: "on", gyro: true,
      choices: [["on", "Sì"], ["off", "No"]],
      hint: "Alzare e abbassare il telefono sposta lo sguardo in su e in giù (se c'è spazio sopra o sotto).",
    },
    {
      key: "gyroEdge", label: "Al bordo, col giroscopio", type: "choice", def: "slide", gyro: true,
      choices: [["slide", "Si ferma"], ["hold", "Elastico"]],
      hint: "Si ferma: girando oltre il bordo il riferimento scivola, e tornando indietro la facciata si muove subito. Elastico: finestra rigida, oltre il bordo c'è una zona morta.",
    },
    {
      key: "perspective", label: "Intensità prospettica", min: 0, max: 3, step: 0.05, def: 1, only: "C",
      fmt: (v) => (v === 0 ? "nessuna" : "×" + v.toFixed(2)),
      hint: "×1 = la deformazione reale di un piano guardato da 35 cm. 0 = come A.",
    },
    {
      key: "elasticity", label: "Elasticità ai bordi", min: 0, max: 1, step: 0.01, def: 0.5,
      fmt: (v) => (v === 0 ? "bordo rigido" : Math.round(v * 100) + "%"),
    },
    {
      key: "inertia", label: "Inerzia del trascinamento", min: 0, max: 1, step: 0.01, def: 1,
      fmt: (v) => (v === 0 ? "nessuna" : Math.round(v * 700) + " ms"),
    },
    {
      key: "glow", label: "Bagliore delle insegne", type: "choice", def: "pre-full",
      choices: [
        ["svg100", "SVG pieno (articolo)"],
        ["svg75", "SVG 75%"],
        ["svg50", "SVG 50%"],
        ["pre-full", "Precalcolato pieno"],
        ["pre-light", "Precalcolato leggero"],
        ["none", "Nessuno"],
      ],
      hint: "Precalcolato pieno è il default della vista immersiva: SVG pieno (il bagliore dell'articolo) qui scende a 2 fps su iPhone. 75% e 50% riducono il raggio, non l'intensità. Precalcolato: lo stesso bagliore pieno (4 livelli) o quello del catalogo (2), al raggio dell'articolo, calcolato una volta in immagini.",
    },
    { key: "flicker", label: "Sfarfallio", type: "choice", def: "on", choices: [["on", "Sì"], ["off", "No"]] },
    {
      key: "flickerTech", label: "Tecnica dello sfarfallio", type: "choice", def: "css",
      choices: [["css", "CSS (riferimento)"], ["js", "JavaScript a scatti"]],
      hint: "CSS: l'animazione dell'articolo, ricalcolata a ogni frame su tutte le 342 parti. JavaScript: stessi tempi, cali e sfasamenti, ma l'opacità si scrive solo durante i cali, quando cambia.",
    },
    {
      key: "flickerVisible", label: "Solo insegne accese e visibili", type: "choice", def: "off",
      choices: [["off", "No"], ["on", "Sì"]],
      hint: "Ferma lo sfarfallio delle insegne spente in quell'anno o fuori dall'inquadratura.",
    },
    {
      key: "resolution", label: "Risoluzione di disegno", type: "choice", def: "0.5",
      choices: [["1", "100%"], ["0.75", "75%"], ["0.5", "50%"]],
      hint: "Disegna la facciata a una risoluzione minore e la ingrandisce: meno pixel da ridisegnare, immagine meno nitida. Misura quanto pesa la scala.",
    },
    {
      key: "background", label: "Sfondo della piazza", type: "choice", def: "video",
      choices: [["video", "Video"], ["photo", "Foto"], ["none", "Nessuno"]],
      hint: "Immagine e video sono larghi 1376 px: a questa scala vengono ingranditi.",
    },
  ];
  const params = Object.fromEntries(PARAMS.map((p) => [p.key, p.def]));

  function minCutoff(s) {
    // 5 Hz (light) .. 0.1 Hz (heavy), on a log scale
    return Math.exp(Math.log(5) + (Math.log(0.1) - Math.log(5)) * s);
  }
  function beta(r) {
    return Math.exp(Math.log(0.001) + (Math.log(0.5) - Math.log(0.001)) * r);
  }

  /// Elements ///

  const stage = document.getElementById("stage");
  const plane = document.getElementById("plane");
  const map = document.getElementById("map");
  const hud = document.getElementById("hud");
  const panel = document.getElementById("panel");
  const gyroButton = document.getElementById("gyro");
  const wholeButton = document.getElementById("whole");

  /// State ///

  // the user's preferred set-up (iPhone, 2026-12-04): B, the gyroscope
  let variant = "B";
  let vw = 0;
  let vh = 0;
  let layoutScale = 0; // the scale #map is laid out at (sharp)
  let scaleShown = 0; // the scale on screen (layoutScale x CSS scale while zooming)
  let lastScaleChange = 0;

  // the camera: base (finger, inertia, springs) + gyro offset, in units
  const cam = { baseX: CENTER_X, baseY: CENTER_Y, gyroX: 0, gyroY: 0, vx: 0, vy: 0 };
  let dragging = null;
  let anim = null; // a timed move: { from, to, start, dur, onEnd }
  let whole = null; // { scale } while the whole facade is shown

  /// Scale and bounds ///

  function wantedScale() {
    if (whole) return whole.scale;
    return (params.height * vh) / SPAN_H;
  }

  function wholeScale() {
    return (vw * 0.94) / (SIGNS_RIGHT - SIGNS_LEFT);
  }

  // the camera's limits at a given scale: { x0, x1, y0, y1 } (equal ends
  // when the facade fits and the axis is locked)
  function bounds(scale) {
    const halfW = vw / 2 / scale;
    let x0 = SIGNS_LEFT - params.margin + halfW;
    let x1 = SIGNS_RIGHT + params.margin - halfW;
    if (x0 > x1) x0 = x1 = (SIGNS_LEFT + SIGNS_RIGHT) / 2;
    // vertically the plate covers the whole crop (0..600)
    let y0 = (params.vpos * vh) / scale;
    let y1 = VB_H - ((1 - params.vpos) * vh) / scale;
    if (y0 > y1) y0 = y1 = CENTER_Y;
    else {
      // keep the facade's centre reachable, nothing more is needed
      y0 = Math.min(y0, CENTER_Y);
      y1 = Math.max(y1, CENTER_Y);
    }
    return { x0, x1, y0, y1 };
  }

  // iOS-like rubber band: beyond a limit, the content moves less and less
  function rubber(value, lo, hi, dim) {
    if (params.elasticity === 0 || dim <= 0) return Math.min(hi, Math.max(lo, value));
    const d = dim * params.elasticity;
    const band = (over) => (1 - 1 / ((over * 0.55) / d + 1)) * d;
    if (value < lo) return lo - band(lo - value);
    if (value > hi) return hi + band(value - hi);
    return value;
  }

  /// Layout ///

  function measure() {
    const r = stage.getBoundingClientRect();
    vw = r.width;
    vh = r.height;
  }

  // #map laid out at this scale: the vectors are drawn at their real size
  function commitLayout(scale) {
    layoutScale = scale;
    map.style.width = VB_W * scale + "px";
    map.style.height = VB_H * scale + "px";
  }

  /// Gyroscope ///

  const gyro = {
    state: "DeviceOrientationEvent" in window ? "spento" : "non supportato",
    on: false,
    wanted: false, // switched on once: B and C turn it back on by themselves
    listening: false,
    samples: 0,
    hz: 0,
    hzCount: 0,
    hzFrom: performance.now(),
    raw: null, // { yaw (unwrapped), pitch, beta, gamma, alpha }
    lastYaw: null,
    yawU: 0,
    flat: false,
    yaw: new OneEuro(),
    pitch: new OneEuro(),
    yawF: 0,
    pitchF: 0,
    yaw0: 0,
    pitch0: 0,
    needBaseline: true,
    noDataTimer: 0,
  };

  // One Euro filter (Casiez, Roussel, Vogel 2012): heavy smoothing when
  // still, little lag when moving
  function OneEuro() {
    this.x = null;
    this.dx = 0;
    this.t = 0;
  }
  OneEuro.prototype.filter = function (v, t, minCut, b) {
    if (this.x === null) {
      this.x = v;
      this.t = t;
      return v;
    }
    const dt = Math.max(0.001, (t - this.t) / 1000);
    this.t = t;
    const alpha = (cut) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
    const dv = (v - this.x) / dt;
    this.dx += alpha(1) * (dv - this.dx);
    this.x += alpha(minCut + b * Math.abs(this.dx)) * (v - this.x);
    return this.x;
  };
  OneEuro.prototype.reset = function () {
    this.x = null;
    this.dx = 0;
  };

  const RAD = Math.PI / 180;

  // Where the back of the phone points, from the Euler angles: never the
  // angles themselves, which jump with the phone upright (beta near 90°,
  // gimbal lock). R = Rz(alpha) Rx(beta) Ry(gamma) (W3C), applied to the
  // device's -Z axis; the result is in the earth frame (x east, y north,
  // z up), whatever the screen's own orientation.
  function lookDirection(a, b, g) {
    const ca = Math.cos(a * RAD), sa = Math.sin(a * RAD);
    const cb = Math.cos(b * RAD), sb = Math.sin(b * RAD);
    const cg = Math.cos(g * RAD), sg = Math.sin(g * RAD);
    return {
      x: -ca * sg - sa * sb * cg,
      y: -sa * sg + ca * sb * cg,
      z: -cb * cg,
    };
  }

  function onOrientation(e) {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const t = e.timeStamp || performance.now();
    const f = lookDirection(e.alpha, e.beta, e.gamma);
    const pitch = Math.asin(Math.max(-1, Math.min(1, f.z))) / RAD;
    // pointing at the floor or the sky (within ~14°), the heading means
    // nothing: hold the last one instead of letting it spin
    gyro.flat = Math.abs(f.z) > 0.97;
    if (!gyro.flat) {
      const yaw = Math.atan2(f.x, f.y) / RAD; // clockwise from north
      if (gyro.lastYaw !== null) {
        let d = yaw - gyro.lastYaw;
        d = ((d + 540) % 360) - 180;
        gyro.yawU += d;
      }
      gyro.lastYaw = yaw;
    }
    const mc = minCutoff(params.smoothing);
    const b = beta(params.response);
    gyro.yawF = gyro.yaw.filter(gyro.yawU, t, mc, b);
    gyro.pitchF = gyro.pitch.filter(pitch, t, mc, b);
    gyro.raw = { alpha: e.alpha, beta: e.beta, gamma: e.gamma, pitch };
    gyro.samples++;
    gyro.hzCount++;
    if (gyro.state !== "attivo") {
      gyro.state = "attivo";
      clearTimeout(gyro.noDataTimer);
    }
  }

  function listen(on) {
    if (on === gyro.listening) return;
    gyro.listening = on;
    if (on) {
      gyro.lastYaw = null;
      gyro.yaw.reset();
      gyro.pitch.reset();
      gyro.needBaseline = true;
      addEventListener("deviceorientation", onOrientation);
      clearTimeout(gyro.noDataTimer);
      gyro.noDataTimer = setTimeout(() => {
        if (gyro.on && !gyro.samples) gyro.state = "nessun dato dal sensore";
        updateGyroButton();
      }, 1500);
    } else {
      removeEventListener("deviceorientation", onOrientation);
      clearTimeout(gyro.noDataTimer);
    }
  }

  // the gyro's current offset joins the base: whatever happens to the
  // gyro next, the picture doesn't move
  function foldGyro() {
    cam.baseX += cam.gyroX;
    cam.baseY += cam.gyroY;
    cam.gyroX = cam.gyroY = 0;
  }

  function rebaseline() {
    foldGyro();
    gyro.needBaseline = true;
  }

  async function switchGyroOn() {
    if (!("DeviceOrientationEvent" in window)) {
      gyro.state = "non supportato";
      updateGyroButton();
      return;
    }
    // iOS: the request must come straight from this tap
    if (typeof DeviceOrientationEvent.requestPermission === "function") {
      gyro.state = "richiesta del permesso…";
      updateGyroButton();
      let answer;
      try {
        answer = await DeviceOrientationEvent.requestPermission();
      } catch (err) {
        answer = "errore: " + (err && err.message ? err.message : err);
      }
      if (answer !== "granted") {
        gyro.state = answer === "denied" ? "permesso negato" : answer;
        gyro.on = false;
        updateGyroButton();
        return;
      }
    }
    gyro.on = true;
    gyro.wanted = true;
    gyro.samples = 0;
    gyro.state = "in attesa di dati…";
    listen(true);
    updateGyroButton();
  }

  function switchGyroOff() {
    foldGyro();
    gyro.on = false;
    gyro.wanted = false;
    gyro.state = "spento";
    listen(false);
    updateGyroButton();
  }

  function updateGyroButton() {
    const usable = variant !== "A";
    gyroButton.disabled = !usable || gyro.state === "non supportato";
    gyroButton.classList.toggle("is-on", gyro.on && usable);
    gyroButton.textContent = !usable
      ? "Giroscopio (solo B e C)"
      : gyro.on
        ? "Giroscopio attivo"
        : gyro.state === "permesso negato"
          ? "Permesso negato"
          : "Attiva giroscopio";
  }

  // never listening while the page is hidden; back with a fresh baseline
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      foldGyro();
      listen(false);
    } else if (gyro.on && variant !== "A") listen(true);
  });
  addEventListener("orientationchange", () => rebaseline());

  /// Finger ///

  const samples = []; // recent pointer positions, for the release velocity
  let lastTap = 0;

  stage.addEventListener("pointerdown", (e) => {
    if (dragging) return;
    stage.setPointerCapture(e.pointerId);
    // the finger takes over and grabs what is on screen (band included):
    // the gyro's offset becomes the base, the gyro pauses, and resumes
    // from wherever the finger leaves things
    cam.baseX = shown.x;
    cam.baseY = shown.y;
    cam.gyroX = cam.gyroY = 0;
    anim = null;
    cam.vx = cam.vy = 0;
    dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: e.timeStamp };
    samples.length = 0;
    samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    stage.classList.add("is-dragging");
  });

  stage.addEventListener("pointermove", (e) => {
    if (!dragging || e.pointerId !== dragging.id) return;
    const s = scaleShown || wantedScale();
    const b = bounds(s);
    const dx = e.clientX - dragging.x;
    const dy = e.clientY - dragging.y;
    dragging.x = e.clientX;
    dragging.y = e.clientY;
    // past a limit the finger drags less (the band), unless it's rigid
    const resist = (v, lo, hi) => (v < lo || v > hi ? (params.elasticity === 0 ? 0 : 0.35) : 1);
    cam.baseX -= (dx / s) * resist(cam.baseX, b.x0, b.x1);
    if (b.y0 !== b.y1) cam.baseY -= (dy / s) * resist(cam.baseY, b.y0, b.y1);
    if (params.elasticity === 0) clampBase(b);
    samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    while (samples.length > 2 && e.timeStamp - samples[0].t > 100) samples.shift();
  });

  function endDrag(e) {
    if (!dragging || e.pointerId !== dragging.id) return;
    const s = scaleShown || wantedScale();
    const moved = Math.hypot(e.clientX - dragging.x0, e.clientY - dragging.y0);
    const quick = e.timeStamp - dragging.t0 < 250;
    if (moved < 8 && quick) {
      // a double tap recentres (works with the panel hidden too)
      if (e.timeStamp - lastTap < 320) {
        lastTap = 0;
        recenter();
      } else lastTap = e.timeStamp;
    } else if (samples.length > 1 && params.inertia > 0) {
      const a = samples[0];
      const z = samples[samples.length - 1];
      const dt = Math.max(16, z.t - a.t);
      cam.vx = -(z.x - a.x) / dt / s; // units per ms
      cam.vy = -(z.y - a.y) / dt / s;
      if (e.timeStamp - z.t > 60) cam.vx = cam.vy = 0; // held still before lifting
    }
    dragging = null;
    stage.classList.remove("is-dragging");
    gyro.needBaseline = true; // the gyro resumes from here, no jump
  }
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  function clampBase(b) {
    cam.baseX = Math.min(b.x1, Math.max(b.x0, cam.baseX));
    cam.baseY = Math.min(b.y1, Math.max(b.y0, cam.baseY));
  }

  /// Timed moves (recentre, whole facade) ///

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function moveTo(x, y, dur = 450) {
    foldGyro();
    cam.vx = cam.vy = 0;
    anim = { fromX: cam.baseX, fromY: cam.baseY, toX: x, toY: y, start: performance.now(), dur };
  }

  function recenter() {
    gyro.needBaseline = true;
    moveTo(CENTER_X, CENTER_Y);
  }

  let zoomAnim = null; // { from, to, start, dur }

  function setWhole(on) {
    const from = scaleShown || wantedScale();
    whole = on ? { scale: wholeScale() } : null;
    zoomAnim = { from, start: performance.now(), dur: 550 };
    wholeButton.textContent = on ? "Torna alla scala scelta" : "Facciata intera";
    wholeButton.classList.toggle("is-on", on);
    if (on) moveTo((SIGNS_LEFT + SIGNS_RIGHT) / 2, CENTER_Y, 550);
  }

  /// The frame ///

  let fpsFrames = 0;
  let fpsFrom = performance.now();
  let fps = 0;
  let worst = 0;
  let worstShown = 0;
  let lastFrame = performance.now();
  let lastTransform = "";
  let lastPerspective = "";
  let shown = { x: CENTER_X, y: CENTER_Y, psi: 0 };

  function frame(now) {
    const dt = Math.min(64, now - lastFrame);
    lastFrame = now;
    worst = Math.max(worst, dt);
    fpsFrames++;
    if (now - fpsFrom >= 500) {
      fps = (fpsFrames * 1000) / (now - fpsFrom);
      worstShown = worst;
      worst = 0;
      fpsFrames = 0;
      fpsFrom = now;
      gyro.hz = (gyro.hzCount * 1000) / (now - gyro.hzFrom);
      gyro.hzCount = 0;
      gyro.hzFrom = now;
    }

    // scale: what the panel asks for, eased while zooming
    let target = wantedScale();
    let scale = target;
    if (zoomAnim) {
      const t = Math.min(1, (now - zoomAnim.start) / zoomAnim.dur);
      scale = zoomAnim.from * Math.pow(target / zoomAnim.from, ease(t)); // even in log space
      if (t >= 1) zoomAnim = null;
    }
    if (Math.abs(scale - scaleShown) > 1e-6) lastScaleChange = now;
    scaleShown = scale;
    // laid out again (sharp) once the scale has been still for a moment
    const drawScale = scale * +params.resolution;
    if (!zoomAnim && Math.abs(layoutScale - drawScale) / drawScale > 0.001 && now - lastScaleChange > 180) {
      commitLayout(drawScale);
    }

    const b = bounds(scale);

    // timed move
    if (anim) {
      const t = Math.min(1, (now - anim.start) / anim.dur);
      const k = ease(t);
      cam.baseX = anim.fromX + (anim.toX - anim.fromX) * k;
      cam.baseY = anim.fromY + (anim.toY - anim.fromY) * k;
      if (t >= 1) anim = null;
    }

    // inertia, then the spring back inside the limits (finger only: with
    // the gyro on, its offset is absolute and the band just holds it)
    if (!dragging && !anim) {
      const tau = params.inertia * 700;
      if (tau > 0 && (cam.vx || cam.vy)) {
        cam.baseX += cam.vx * dt;
        cam.baseY += b.y0 !== b.y1 ? cam.vy * dt : 0;
        const out = cam.baseX < b.x0 || cam.baseX > b.x1;
        const decay = Math.exp(-dt / (out ? tau / 6 : tau));
        cam.vx *= decay;
        cam.vy *= decay;
        if (Math.abs(cam.vx) < 0.0005 && Math.abs(cam.vy) < 0.0005) cam.vx = cam.vy = 0;
      } else cam.vx = cam.vy = 0;
      // the spring acts on what is shown (base + gyro) by moving the base:
      // with the gyro on and "si ferma", turning past an edge slides the
      // reference, so turning back moves the facade at once
      const gyroOn = gyro.listening && variant !== "A";
      if (!gyroOn || params.gyroEdge === "slide") {
        const k = 1 - Math.exp(-dt / 70);
        const rx = cam.baseX + cam.gyroX;
        const ry = cam.baseY + cam.gyroY;
        const cx = Math.min(b.x1, Math.max(b.x0, rx));
        const cy = Math.min(b.y1, Math.max(b.y0, ry));
        if (!cam.vx) cam.baseX += (cx - rx) * k;
        if (!cam.vy) cam.baseY += (cy - ry) * k;
      }
      if (params.elasticity === 0) clampBase(b);
    }
    if (b.y0 === b.y1 && !anim) cam.baseY = b.y0;

    // gyro offset
    if (gyro.listening && gyro.samples && variant !== "A" && !dragging && !anim) {
      if (gyro.needBaseline) {
        foldGyro();
        gyro.yaw0 = gyro.yawF;
        gyro.pitch0 = gyro.pitchF;
        gyro.needBaseline = false;
      }
      const lim = 70 * RAD;
      const dyaw = Math.max(-lim, Math.min(lim, (gyro.yawF - gyro.yaw0) * RAD));
      const dpitch = Math.max(-lim, Math.min(lim, (gyro.pitchF - gyro.pitch0) * RAD));
      const pxPerUnit = scale;
      cam.gyroX = (params.gain * FOCAL_PX * Math.tan(dyaw)) / pxPerUnit;
      cam.gyroY = params.vertical === "on" && b.y0 !== b.y1 ? -(params.gain * FOCAL_PX * Math.tan(dpitch)) / pxPerUnit : 0;
    }

    // what is shown: the band applied to base + gyro
    const bandW = vw / scale / 2;
    const bandH = vh / scale / 2;
    const x = rubber(cam.baseX + cam.gyroX, b.x0, b.x1, bandW);
    const y = b.y0 === b.y1 ? b.y0 : rubber(cam.baseY + cam.gyroY, b.y0, b.y1, bandH);

    // to screen
    const k = scale / layoutScale; // CSS scale, 1 at rest
    const ax = vw / 2;
    const ay = vh * params.vpos;
    let transform;
    let perspective = "none";
    let psi = 0;
    if (variant === "C" && params.perspective > 0) {
      // A turn of the head, not a slide: the facade is a plane at the
      // viewer's focal distance f, straight ahead at CENTER_X; looking at
      // point x means turning by psi = atan(u / f), and the plane is drawn
      // rotated by psi about the eye (translateZ(f) rotateY translateZ(-f)
      // under perspective f): the exact picture a camera turned by psi
      // would see. The intensity shortens f, i.e. a wider lens.
      const f = FOCAL_PX / params.perspective;
      const u = (x - CENTER_X) * scale;
      psi = Math.atan(u / f);
      perspective = `${f.toFixed(1)}px`;
      transform =
        `translate3d(${ax.toFixed(2)}px,${ay.toFixed(2)}px,0) ` +
        `translateZ(${f.toFixed(1)}px) rotateY(${(psi / RAD).toFixed(4)}deg) translateZ(${(-f).toFixed(1)}px) ` +
        `translate3d(${(-CENTER_X * scale).toFixed(2)}px,${(-y * scale).toFixed(2)}px,0) scale(${k.toFixed(5)})`;
    } else {
      const tx = ax - x * scale;
      const ty = ay - y * scale;
      transform = `translate3d(${tx.toFixed(2)}px,${ty.toFixed(2)}px,0) scale(${k.toFixed(5)})`;
    }
    if (perspective !== lastPerspective) {
      stage.style.perspective = perspective;
      lastPerspective = perspective;
    }
    stage.style.perspectiveOrigin = `${ax}px ${ay}px`;
    if (transform !== lastTransform) {
      plane.style.transform = transform;
      lastTransform = transform;
    }
    shown = { x, y, psi };
    updateFlicker(now, x, y, scale);

    requestAnimationFrame(frame);
  }

  /// Diagnostics ///

  function f1(v) {
    return (v >= 0 ? "+" : "") + v.toFixed(1);
  }

  function updateHud() {
    if (document.body.classList.contains("ui-hidden")) return;
    const s = scaleShown || 0;
    const vv = window.visualViewport;
    const lines = [
      `FPS ${fps.toFixed(0)}  frame medio ${fps ? (1000 / fps).toFixed(1) : "-"} ms  peggiore ${worstShown.toFixed(0)} ms   variante ${variant}`,
      `viewport ${Math.round(vw)}×${Math.round(vh)}  inner ${innerWidth}×${innerHeight}` +
        (vv ? `  visual ${Math.round(vv.width)}×${Math.round(vv.height)}` : "") +
        `  DPR ${devicePixelRatio}`,
      `facciata ${Math.round((BUILDING_RIGHT - BUILDING_LEFT) * s)}×${Math.round(SPAN_H * s)} px` +
        `  insegne ${Math.round((SIGNS_RIGHT - SIGNS_LEFT) * s)} px  scala ${s.toFixed(3)} px/u`,
      `#map ${Math.round(VB_W * layoutScale)}×${Math.round(VB_H * layoutScale)} px` +
        (Math.abs(s * +params.resolution / layoutScale - 1) > 0.001
          ? "  (zoom in corso)"
          : +params.resolution === 1 ? "  (nitido)" : `  (risoluzione ${Math.round(+params.resolution * 100)}%)`) +
        (halos.frame ? `  ·  aloni disegnati ${halos.drawn}` : ""),
      `camera x ${shown.x.toFixed(1)}u (${Math.round(((shown.x - SIGNS_LEFT) / (SIGNS_RIGHT - SIGNS_LEFT)) * 100)}%)` +
        `  y ${shown.y.toFixed(1)}u` +
        (variant === "C" ? `  rotazione ${f1(shown.psi / RAD)}°` : ""),
      `bagliore: ${PARAMS.find((p) => p.key === "glow").choices.find(([v]) => v === params.glow)[1]}` +
        (glow.units ? `  ·  ${glow.units.length} unità` : "  (in preparazione)") +
        `  ·  filtri nella pagina ${document.querySelectorAll("filter").length}` +
        (halos.manifest ? `  ·  aloni ${halos.manifest.halos.length}` : ""),
      `sfarfallio: ${params.flicker === "off" ? "spento" : params.flickerTech === "js" ? "JavaScript a scatti" : "CSS"}` +
        (params.flicker === "on" ? `${params.flickerVisible === "on" ? " · solo visibili" : ""}  ·  attive ${flick.active}/${flick.units ? flick.units.length : 0}  ·  scritture/s ${flick.writesShown.toFixed(0)}` : ""),
      `sensore: ${gyro.state}` + (gyro.listening && gyro.samples ? `  ${gyro.hz.toFixed(0)} Hz` : ""),
    ];
    if (gyro.listening && gyro.raw) {
      lines.push(
        `angolo relativo: orizz ${f1(gyro.yawF - gyro.yaw0)}°  vert ${f1(gyro.pitchF - gyro.pitch0)}°` +
          `  incl. assoluta ${f1(gyro.raw.pitch)}°` +
          (gyro.flat ? "  (telefono quasi piatto: direzione ferma)" : "")
      );
      lines.push(`α ${gyro.raw.alpha.toFixed(0)}  β ${gyro.raw.beta.toFixed(0)}  γ ${gyro.raw.gamma.toFixed(0)}`);
    }
    hud.textContent = lines.join("\n");
  }
  setInterval(updateHud, 250);

  /// Panel ///

  function paramByKey(key) {
    return PARAMS.find((p) => p.key === key);
  }

  function buildPanel() {
    document.querySelectorAll("[data-param]").forEach((field) => {
      const p = paramByKey(field.dataset.param);
      field.innerHTML = "";
      const head = document.createElement("div");
      head.className = "field__head";
      const label = document.createElement("label");
      label.textContent = p.label;
      head.append(label);
      field.append(head);
      if (p.type === "choice") {
        const box = document.createElement("div");
        box.className = "choices";
        p.choices.forEach(([value, text]) => {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = text;
          b.dataset.value = value;
          b.setAttribute("aria-pressed", String(params[p.key] === value));
          b.addEventListener("click", () => setParam(p.key, value));
          box.append(b);
        });
        field.append(box);
      } else {
        const out = document.createElement("output");
        head.append(out);
        const input = document.createElement("input");
        input.type = "range";
        input.id = "p-" + p.key;
        label.htmlFor = input.id;
        input.min = p.min;
        input.max = p.max;
        input.step = p.step;
        input.value = params[p.key];
        input.addEventListener("input", () => setParam(p.key, +input.value));
        field.append(input);
      }
      if (p.hint) {
        const hint = document.createElement("div");
        hint.className = "field__hint";
        hint.textContent = p.hint;
        field.append(hint);
      }
    });
    refreshPanel();
  }

  function refreshPanel() {
    document.querySelectorAll("[data-param]").forEach((field) => {
      const p = paramByKey(field.dataset.param);
      const out = field.querySelector("output");
      if (out) out.textContent = p.fmt(params[p.key]);
      const input = field.querySelector("input");
      if (input && +input.value !== params[p.key]) input.value = params[p.key];
      field.querySelectorAll(".choices button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === params[p.key])));
      const off = (p.gyro && variant === "A") || (p.only && p.only !== variant);
      field.classList.toggle("is-off", !!off);
    });
    document.querySelectorAll("[data-variant]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.variant === variant)));
  }

  function applyLook() {
    const body = document.body;
    const flickerWas = body.classList.contains("flicker-off");
    body.classList.toggle("flicker-off", params.flicker === "off");
    body.classList.toggle("flicker-js", params.flicker === "on" && params.flickerTech === "js");
    body.classList.toggle("bg-photo", params.background === "photo");
    body.classList.toggle("bg-none", params.background === "none");
    if (flickerWas !== (params.flicker === "off")) syncHaloFlicker();
    resetFlicker();
  }

  /// The flicker: the article's CSS, or written by hand ///

  // The article flickers every glow unit with a CSS animation (style.css,
  // neon-flicker: 9 s, opacity 1 for 92% of the cycle, two dips of ~360 ms
  // to 0.6 and 0.45), each sign shifted by its own --flicker-delay. On an
  // element inside an SVG, WebKit can't hand that opacity to the GPU: every
  // change repaints the SVG, and the running animation restyles all 342
  // units on every frame, dips or not. Measured on an iPhone at the
  // immersive scale: 18-37 fps with it, 58-60 without.
  //
  // "js" keeps the same curve, the same dips and the same phase of every
  // unit (read from its CSS animation before stopping it), but writes the
  // unit's opacity itself, only when the value moves by a step (FLICKER_STEP),
  // so nothing happens during the 92% at 1. "Solo accese e visibili" leaves
  // out the units of signs not lit in the year or outside the frame: with
  // CSS their animation is paused, with JS they're skipped.
  const FLICKER_MS = 9000;
  const FLICKER_STEP = 0.02;
  const flick = { units: null, writes: 0, writesShown: 0, active: 0, since: performance.now() };
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  function prepareFlicker() {
    const root = map.querySelector("svg");
    const rootInv = root.getScreenCTM().inverse();
    const now = document.timeline.currentTime;
    // A unit that is also its sign's year owner (a sign nested in another,
    // e.g. Hermes' "ristorante" and "varieta") gets the year's opacity from
    // js/duomoLights.js on the same element: writing the flicker there would
    // overwrite it. Those keep the CSS animation (marked here, see
    // lab/facciata.css), exactly as in the reference.
    const ownsYear = (el) => {
      if (!el.hasAttribute("data-logo")) return false;
      const up = el.parentElement.closest("[data-logo]");
      return !up || up.dataset.logo !== el.dataset.logo;
    };
    glow.units.forEach((el) => ownsYear(el) && el.setAttribute("data-flicker-css", ""));
    flick.units = glow.units.filter((el) => !ownsYear(el)).map((el) => {
      const css = el.getAnimations().find((a) => a.animationName === "neon-flicker");
      const timing = css ? css.effect.getTiming() : { delay: 0 };
      // the unit's box in facade units, and room for its glow
      const b = el.getBBox();
      const M = rootInv.multiply(el.getScreenCTM());
      const xs = [b.x, b.x + b.width].flatMap((x) => [b.y, b.y + b.height].map((y) => M.a * x + M.c * y + M.e));
      const ys = [b.x, b.x + b.width].flatMap((x) => [b.y, b.y + b.height].map((y) => M.b * x + M.d * y + M.f));
      const groups = [];
      for (let g = el.closest("[data-logo]"); g && g.id !== "Logos"; g = g.parentElement.closest("[data-logo]")) groups.push(g);
      return {
        el,
        groups,
        // the CSS animation's own clock: its start, and its (negative) delay
        start: css && css.startTime !== null ? css.startTime : now,
        delay: +timing.delay || 0,
        x0: Math.min(...xs) - 30,
        x1: Math.max(...xs) + 30,
        y0: Math.min(...ys) - 30,
        y1: Math.max(...ys) + 30,
        value: 1,
        paused: false,
      };
    });
  }

  // back to the CSS animation's own state: no inline opacity, none paused
  function resetFlicker() {
    if (!flick.units) return;
    const js = params.flicker === "on" && params.flickerTech === "js";
    flick.units.forEach((u) => {
      if (!js && u.value !== 1) {
        u.el.style.removeProperty("opacity");
        u.value = 1;
        flick.writes++;
      }
      if (u.paused && (params.flickerVisible === "off" || js || params.flicker === "off")) {
        u.el.style.removeProperty("animation-play-state");
        u.paused = false;
        flick.writes++;
      }
    });
  }

  function updateFlicker(now, x, y, scale) {
    if (!flick.units) return;
    if (now - flick.since >= 1000) {
      flick.writesShown = (flick.writes * 1000) / (now - flick.since);
      flick.writes = 0;
      flick.since = now;
    }
    // reduced motion: no flicker, as style.css does for the CSS one
    if (params.flicker === "off" || reducedMotion.matches) {
      flick.active = 0;
      return;
    }
    const js = params.flickerTech === "js";
    const onlyVisible = params.flickerVisible === "on";
    // the frame, in facade units (wider in variant C, whose edges turn away)
    const widen = variant === "C" ? 1.6 : 1;
    const halfW = (vw / 2 / scale) * widen;
    const top = y - (params.vpos * vh) / scale;
    const bottom = y + ((1 - params.vpos) * vh) / scale;
    let active = 0;
    flick.units.forEach((u) => {
      const shown =
        !onlyVisible ||
        (u.groups.every((g) => g.style.opacity !== "0") && u.x1 > x - halfW && u.x0 < x + halfW && u.y1 > top && u.y0 < bottom);
      if (!js) {
        // CSS: the animation runs or waits
        if (shown === u.paused) {
          u.paused = !shown;
          if (u.paused) u.el.style.setProperty("animation-play-state", "paused");
          else u.el.style.removeProperty("animation-play-state");
          flick.writes++;
        }
        if (shown) active++;
        return;
      }
      let value = 1;
      if (shown) {
        active++;
        const t = (((now - u.start - u.delay) % FLICKER_MS) + FLICKER_MS) % FLICKER_MS;
        value = Math.round(flickerAt(t / FLICKER_MS) / FLICKER_STEP) * FLICKER_STEP;
        if (value > 1 - FLICKER_STEP / 2) value = 1;
      }
      if (value !== u.value) {
        u.value = value;
        if (value === 1) u.el.style.removeProperty("opacity");
        else u.el.style.opacity = value.toFixed(2);
        flick.writes++;
      }
    });
    flick.active = active;
  }

  /// The glow: six ways to compare ///

  // svg100 is exactly the article's glow: js/duomoLights.js sets it on
  // every facade unit itself (its GLOW_LAYERS.facade, an SVG filter fitted
  // to the unit). svg75 and svg50: the same layers with 75% / 50% of each
  // radius (the opacities unchanged), made with the article's own helpers.
  // pre-full and pre-light: halos baked once into images by
  // render/bake-halos.mjs at the article's radius -- the facade's 4 layers,
  // and the catalog's 2 -- shown over the facade, following its year, its
  // flicker and its light sequences with opacity only. none: no glow.
  // One technique at a time: each unit's filter is written only when the
  // mode changes it (setSvgFilter), each definition is made once
  // (svgFilter), and the halo layers are hidden unless their mode is on.
  const GLOW_FACTORS = { svg100: 1, svg75: 0.75, svg50: 0.5 };
  const glow = { units: null, article: [] };

  function prepareGlow() {
    glow.units = Array.from(map.querySelectorAll("#Logos .glow-unit"));
    // the article's own filter on each unit, as js/duomoLights.js set it
    glow.article = glow.units.map((u) => u.style.getPropertyValue("filter"));
  }

  function scaledGlow(unit, i, factor) {
    const layers = GLOW_LAYERS.facade.map(([radius, opacity]) => [radius * factor, opacity]);
    const box = unit.getBBox();
    const reach = glowReach(layers);
    const color = unit.style.getPropertyValue("--glow-color").trim() || "#fff";
    const region = box.width || box.height
      ? { x: box.x - reach, y: box.y - reach, width: box.width + 2 * reach, height: box.height + 2 * reach }
      : null;
    return svgFilter(`lab-glow-${Math.round(factor * 100)}-${i}`, (f) => appendShadows(f, layers, color), region);
  }

  function applyGlow() {
    if (!glow.units) return;
    const factor = GLOW_FACTORS[params.glow];
    glow.units.forEach((unit, i) => {
      const value = factor === 1 ? glow.article[i] : factor ? scaledGlow(unit, i, factor) : "none";
      setSvgFilter(unit, value);
    });
    showHalos();
  }

  /// Baked halos (render/bake-halos.mjs -> lab/halos/) ///

  // All the halos are drawn into one canvas over the facade's SVG, at their
  // own resolution (HALO_PX per facade unit: they're blurs, nothing sharp to
  // lose), inside #map, so the camera moves it with everything else without
  // drawing it again. One layer, no CSS animation: each frame, only while a
  // baked mode is on, every halo of a sign lit in the year is drawn at
  //   year     its sign's opacity (the [data-logo] groups), eased over 0.35 s
  //            as the CSS transition eases the sign itself
  //   flicker  its unit's neon-flicker, read from the unit's own animation
  //   step     its tubes' opacity (the light sequence), read from the tube
  // all of them read from the page's inline styles and animations, which
  // costs nothing (no style computed, no observer).
  const HALO_PX = 2;
  const FLICKER_KEYS = [[0, 1], [0.36, 1], [0.38, 0.6], [0.4, 1], [0.94, 1], [0.96, 0.45], [0.98, 1], [1, 1]];
  const assetVersion = document.documentElement.dataset.assetVersion;
  const versionQuery = assetVersion ? "?v=" + assetVersion : "";
  const halos = { manifest: null, loading: null, canvas: null, ctx: null, sets: {}, frame: 0, drawn: 0 };

  // CSS's "ease", cubic-bezier(0.25, 0.1, 0.25, 1), at x in 0..1
  function cssEase(x) {
    if (x <= 0 || x >= 1) return Math.min(1, Math.max(0, x));
    const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
      const t = (lo + hi) / 2;
      if (at(0.25, 0.25, t) < x) lo = t;
      else hi = t;
    }
    return at(0.1, 1, (lo + hi) / 2);
  }

  function flickerAt(progress) {
    for (let i = 1; i < FLICKER_KEYS.length; i++) {
      const [o1, v1] = FLICKER_KEYS[i];
      if (progress <= o1) {
        const [o0, v0] = FLICKER_KEYS[i - 1];
        return v0 + (v1 - v0) * cssEase((progress - o0) / (o1 - o0 || 1));
      }
    }
    return 1;
  }

  function buildHaloSet(which) {
    const units = map.querySelectorAll("#Logos .glow-unit");
    const byUnit = new Map();
    halos.manifest.halos.forEach((h, n) => {
      const unit = units[h.unit];
      if (!unit) return;
      if (!byUnit.has(unit)) {
        const groups = [];
        for (let g = unit.closest("[data-logo]"); g && g.id !== "Logos"; g = g.parentElement.closest("[data-logo]")) groups.push(g);
        byUnit.set(unit, { unit, groups, items: [], target: null, from: 0, start: 0, css: null });
      }
      const img = new Image();
      img.decoding = "async";
      img.src = `lab/halos/${which}/${n}.webp${versionQuery}`;
      const all = h.tubes && !h.still ? unit.querySelectorAll("*") : null;
      byUnit.get(unit).items.push({ img, r: h[which], tube: all ? all[h.tubes[0]] : null });
    });
    return Array.from(byUnit.values());
  }

  function yearOpacity(rec, now) {
    const target = rec.groups.reduce((p, g) => p * (g.style.opacity === "" ? 1 : +g.style.opacity), 1);
    if (rec.target === null) {
      rec.target = target;
      rec.from = target;
      rec.start = -Infinity;
    } else if (target !== rec.target) {
      rec.from = yearValue(rec, now);
      rec.target = target;
      rec.start = now;
    }
    return yearValue(rec, now);
  }
  function yearValue(rec, now) {
    const t = Math.min(1, (now - rec.start) / 350);
    return rec.from + (rec.target - rec.from) * cssEase(t);
  }

  function unitFlicker(rec) {
    if (params.flicker === "off") return 1;
    // written by hand: the unit's own opacity is the flicker
    if (params.flickerTech === "js" && !rec.unit.hasAttribute("data-flicker-css"))
      return rec.unit.style.opacity === "" ? 1 : +rec.unit.style.opacity;
    if (!rec.css || rec.css.playState === "idle") {
      rec.css = rec.unit.getAnimations().find((a) => a.animationName === "neon-flicker") || null;
      if (!rec.css) return 1;
    }
    const p = rec.css.effect.getComputedTiming().progress;
    return p === null ? 1 : flickerAt(p);
  }

  function drawHalos(now) {
    const which = params.glow === "pre-full" ? "full" : params.glow === "pre-light" ? "light" : null;
    const set = which && halos.sets[which];
    if (!set) {
      halos.frame = 0;
      return;
    }
    const ctx = halos.ctx;
    ctx.clearRect(0, 0, halos.canvas.width, halos.canvas.height);
    let drawn = 0;
    set.forEach((rec) => {
      const year = yearOpacity(rec, now);
      if (year <= 0.001) return;
      const base = year * unitFlicker(rec);
      rec.items.forEach(({ img, r, tube }) => {
        if (!img.complete || !img.naturalWidth) return;
        const step = tube ? (tube.style.opacity === "" ? 1 : +tube.style.opacity) : 1;
        if (step <= 0) return;
        ctx.globalAlpha = base * step;
        ctx.drawImage(img, r.x * HALO_PX, r.y * HALO_PX, r.w * HALO_PX, r.h * HALO_PX);
        drawn++;
      });
    });
    ctx.globalAlpha = 1;
    halos.drawn = drawn;
    halos.frame = requestAnimationFrame(drawHalos);
  }

  async function showHalos() {
    const which = params.glow === "pre-full" ? "full" : params.glow === "pre-light" ? "light" : null;
    if (halos.canvas) halos.canvas.hidden = !which;
    if (!which || !glow.units) return;
    if (!halos.manifest) {
      halos.loading =
        halos.loading ||
        fetch("lab/halos/halos.json" + versionQuery)
          .then((r) => r.json())
          .then((m) => (halos.manifest = m));
      await halos.loading;
    }
    if (!halos.canvas) {
      halos.canvas = document.createElement("canvas");
      halos.canvas.className = "lab-halos";
      halos.canvas.width = VB_W * HALO_PX;
      halos.canvas.height = VB_H * HALO_PX;
      halos.ctx = halos.canvas.getContext("2d");
      map.append(halos.canvas);
    }
    if (!halos.sets[which]) halos.sets[which] = buildHaloSet(which);
    // the mode may have changed while the list was loading
    const still = params.glow === "pre-full" || params.glow === "pre-light";
    halos.canvas.hidden = !still;
    if (still && !halos.frame) halos.frame = requestAnimationFrame(drawHalos);
  }

  // the flicker is read from the units' animations at each frame: nothing
  // to restart when it's switched off or on
  function syncHaloFlicker() {}

  function setParam(key, value) {
    params[key] = value;
    if (key === "height" && whole) setWhole(false);
    if (key === "year") showYear();
    if (key === "flicker" || key === "background" || key === "flickerTech" || key === "flickerVisible") applyLook();
    if (key === "glow") applyGlow();
    if (key === "smoothing" || key === "response") {
      // the filters start again from the current value, no jump
      gyro.yaw.reset();
      gyro.pitch.reset();
    }
    refreshPanel();
  }

  function setVariant(v) {
    if (v === variant) return;
    foldGyro();
    variant = v;
    if (v === "A") listen(false);
    else if (gyro.on) listen(true);
    gyro.needBaseline = true;
    updateGyroButton();
    refreshPanel();
  }

  document.querySelectorAll("[data-variant]").forEach((b) => b.addEventListener("click", () => setVariant(b.dataset.variant)));
  gyroButton.addEventListener("click", () => (gyro.on ? switchGyroOff() : switchGyroOn()));
  document.getElementById("recenter").addEventListener("click", recenter);
  wholeButton.addEventListener("click", () => setWhole(!whole));

  const more = document.getElementById("more");
  const paramsBox = document.getElementById("params");
  more.addEventListener("click", () => {
    paramsBox.hidden = !paramsBox.hidden;
    more.setAttribute("aria-expanded", String(!paramsBox.hidden));
    more.textContent = paramsBox.hidden ? "Parametri ▾" : "Parametri ▴";
  });

  const showUi = document.getElementById("show-ui");
  document.getElementById("hide-ui").addEventListener("click", () => {
    document.body.classList.add("ui-hidden");
    showUi.hidden = false;
  });
  showUi.addEventListener("click", () => {
    document.body.classList.remove("ui-hidden");
    showUi.hidden = true;
    updateHud();
  });

  document.getElementById("reset").addEventListener("click", () => {
    PARAMS.forEach((p) => (params[p.key] = p.def));
    if (whole) setWhole(false);
    applyLook();
    applyGlow();
    showYear();
    gyro.yaw.reset();
    gyro.pitch.reset();
    recenter();
    refreshPanel();
    toast("Valori di default");
  });

  function configText() {
    const s = scaleShown;
    return JSON.stringify(
      {
        variante: variant,
        giroscopio: gyro.on ? "attivo" : gyro.state,
        facciataIntera: !!whole,
        parametri: { ...params },
        derivati: {
          scalaPxPerUnita: +s.toFixed(4),
          facciataPx: [Math.round((BUILDING_RIGHT - BUILDING_LEFT) * s), Math.round(SPAN_H * s)],
          cameraX: +shown.x.toFixed(1),
          viewport: [Math.round(vw), Math.round(vh)],
          dpr: devicePixelRatio,
          fps: Math.round(fps),
        },
        browser: navigator.userAgent,
      },
      null,
      2
    );
  }

  document.getElementById("copy").addEventListener("click", () => {
    const text = configText();
    const fallback = document.getElementById("copy-fallback");
    const showFallback = () => {
      fallback.value = text;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      toast("Copia non riuscita: seleziona il testo qui sotto");
    };
    try {
      navigator.clipboard.writeText(text).then(() => toast("Configurazione copiata"), showFallback);
    } catch (err) {
      showFallback();
    }
  });

  let toastTimer = 0;
  function toast(text) {
    let el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      document.body.append(el);
    }
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 1600);
  }

  /// The renderer: the real facade, the real years ///

  const lightsReady = new Promise((resolve) => {
    if (window.duomoLights) resolve(window.duomoLights);
    else document.addEventListener("duomolights:ready", () => resolve(window.duomoLights), { once: true });
  });
  const facadeReady = new Promise((resolve) => document.addEventListener("duomolights:colors", resolve, { once: true }));

  function showYear() {
    Promise.all([lightsReady, facadeReady]).then(([lights]) => lights.setYear(params.year));
  }

  facadeReady.then(() => {
    document.getElementById("loading").classList.add("is-done");
    // js/duomoLights.js builds the light sequences (which add glow units of
    // their own) in the frame after this event: the filters come after them
    requestAnimationFrame(() =>
      setTimeout(function waitForArticleGlow(tries = 0) {
        // js/duomoLights.js gives each unit its filter after the sequences
        const units = map.querySelectorAll("#Logos .glow-unit");
        const ready = units.length && Array.from(units).every((u) => u.style.getPropertyValue("filter"));
        if (!ready && tries < 30) return setTimeout(() => waitForArticleGlow(tries + 1), 100);
        prepareGlow();
        prepareFlicker();
        applyGlow();
      }, 50)
    );
  });

  /// Start ///

  function onResize() {
    measure();
    if (whole) whole.scale = wholeScale();
    // a rotation or Safari's bars changing size: the camera keeps its
    // point, the gyro starts again from here
    rebaseline();
  }
  addEventListener("resize", onResize);
  if (window.visualViewport) visualViewport.addEventListener("resize", onResize);

  measure();
  commitLayout(wantedScale() * +params.resolution);
  scaleShown = layoutScale;
  applyLook();
  buildPanel();
  updateGyroButton();
  showYear();
  requestAnimationFrame((t) => {
    lastFrame = t;
    frame(t);
  });

  // for the automatic checks (render/), read only
  window.__lab = { get state() { return { variant, vw, vh, layoutScale, scaleShown, shown, cam: { ...cam }, gyro: { state: gyro.state, on: gyro.on, listening: gyro.listening, yawF: gyro.yawF, yaw0: gyro.yaw0, yawU: gyro.yawU, samples: gyro.samples } }; }, params };
})();

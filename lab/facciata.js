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
      key: "smoothing", label: "Smoothing a riposo", min: 0, max: 1, step: 0.01, def: 0.5, gyro: true,
      fmt: (v) => minCutoff(v).toFixed(2) + " Hz",
      hint: "Più alto = immagine più ferma quando il telefono è fermo, ma più lenta a partire.",
    },
    {
      key: "response", label: "Reattività nel movimento", min: 0, max: 1, step: 0.01, def: 0.5, gyro: true,
      fmt: (v) => "β " + beta(v).toFixed(3),
      hint: "Più alto = meno ritardo quando giri il telefono velocemente.",
    },
    {
      key: "vertical", label: "Giroscopio anche in verticale", type: "choice", def: "off", gyro: true,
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
      key: "inertia", label: "Inerzia del trascinamento", min: 0, max: 1, step: 0.01, def: 0.5,
      fmt: (v) => (v === 0 ? "nessuna" : Math.round(v * 700) + " ms"),
    },
    {
      key: "glow", label: "Bagliore delle insegne", type: "choice", def: "svg100",
      choices: [
        ["svg100", "SVG pieno (articolo)"],
        ["svg75", "SVG 75%"],
        ["svg50", "SVG 50%"],
        ["pre-full", "Precalcolato pieno"],
        ["pre-light", "Precalcolato leggero"],
        ["none", "Nessuno"],
      ],
      hint: "SVG pieno è il bagliore dell'articolo. 75% e 50% riducono il raggio, non l'intensità. Precalcolato: lo stesso bagliore pieno (4 livelli) o quello del catalogo (2), al raggio dell'articolo, calcolato una volta in immagini.",
    },
    { key: "flicker", label: "Sfarfallio", type: "choice", def: "on", choices: [["on", "Sì"], ["off", "No"]] },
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

  let variant = "A";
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
    if (!zoomAnim && Math.abs(layoutScale - scale) / scale > 0.001 && now - lastScaleChange > 180) {
      commitLayout(scale);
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
        (Math.abs(s / layoutScale - 1) > 0.001 ? "  (zoom in corso)" : "  (nitido)"),
      `camera x ${shown.x.toFixed(1)}u (${Math.round(((shown.x - SIGNS_LEFT) / (SIGNS_RIGHT - SIGNS_LEFT)) * 100)}%)` +
        `  y ${shown.y.toFixed(1)}u` +
        (variant === "C" ? `  rotazione ${f1(shown.psi / RAD)}°` : ""),
      `bagliore: ${PARAMS.find((p) => p.key === "glow").choices.find(([v]) => v === params.glow)[1]}` +
        (glow.units ? `  ·  ${glow.units.length} unità` : "  (in preparazione)") +
        `  ·  filtri nella pagina ${document.querySelectorAll("filter").length}` +
        (halos.manifest ? `  ·  aloni ${halos.manifest.halos.length}` : ""),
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
    body.classList.toggle("bg-photo", params.background === "photo");
    body.classList.toggle("bg-none", params.background === "none");
    if (flickerWas !== (params.flicker === "off")) syncHaloFlicker();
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

  // One image per glow unit, or per step of a light sequence, over the
  // facade's SVG in a layer of its own. Nothing in it is filtered: only
  // opacities change, which the browser composites without drawing again:
  //   year box   follows the sign's [data-logo] groups (the year's fade)
  //   flicker    the same neon-flicker as the unit, on the same clock
  //   image      follows its step's tubes (the light sequence)
  const FLICKER = [
    { offset: 0, opacity: 1 },
    { offset: 0.36, opacity: 1 },
    { offset: 0.38, opacity: 0.6 },
    { offset: 0.4, opacity: 1 },
    { offset: 0.94, opacity: 1 },
    { offset: 0.96, opacity: 0.45 },
    { offset: 0.98, opacity: 1 },
    { offset: 1, opacity: 1 },
  ].map((k) => ({ ...k, easing: "ease" })); // CSS's default, per segment
  const assetVersion = document.documentElement.dataset.assetVersion;
  const versionQuery = assetVersion ? "?v=" + assetVersion : "";
  const halos = { manifest: null, loading: null, layers: {}, flickers: [] };

  function pct(v, of) {
    return (v / of) * 100 + "%";
  }

  function buildHaloLayer(which) {
    const manifest = halos.manifest;
    const units = map.querySelectorAll("#Logos .glow-unit");
    const layer = document.createElement("div");
    layer.className = "lab-halos";
    layer.hidden = true;
    map.append(layer);
    const byUnit = new Map();
    manifest.halos.forEach((h, n) => {
      if (!byUnit.has(h.unit)) byUnit.set(h.unit, []);
      byUnit.get(h.unit).push({ ...h, n });
    });
    const tubeImgs = new Map(); // tube -> images following it
    const groupBoxes = new Map(); // [data-logo] group -> year boxes it drives
    byUnit.forEach((list, ui) => {
      const unit = units[ui];
      if (!unit) return;
      const x0 = Math.min(...list.map((h) => h[which].x));
      const y0 = Math.min(...list.map((h) => h[which].y));
      const x1 = Math.max(...list.map((h) => h[which].x + h[which].w));
      const y1 = Math.max(...list.map((h) => h[which].y + h[which].h));
      const year = document.createElement("div");
      year.className = "lab-halo-year";
      Object.assign(year.style, { left: pct(x0, VB_W), top: pct(y0, VB_H), width: pct(x1 - x0, VB_W), height: pct(y1 - y0, VB_H) });
      const flick = document.createElement("div");
      flick.className = "lab-halo-flick";
      year.append(flick);
      const all = unit.querySelectorAll("*");
      list.forEach((h) => {
        const img = document.createElement("img");
        img.alt = "";
        img.decoding = "async";
        img.src = `lab/halos/${which}/${h.n}.webp${versionQuery}`;
        const r = h[which];
        Object.assign(img.style, { left: pct(r.x - x0, x1 - x0), top: pct(r.y - y0, y1 - y0), width: pct(r.w, x1 - x0), height: pct(r.h, y1 - y0) });
        flick.append(img);
        if (h.tubes && !h.still) {
          const tube = all[h.tubes[0]];
          if (tube) {
            if (!tubeImgs.has(tube)) tubeImgs.set(tube, []);
            tubeImgs.get(tube).push(img);
            img.style.opacity = tube.style.opacity === "" ? 1 : tube.style.opacity;
          }
        }
      });
      const groups = [];
      for (let g = unit.closest("[data-logo]"); g && g.id !== "Logos"; g = g.parentElement.closest("[data-logo]")) groups.push(g);
      const rec = { year, groups };
      groups.forEach((g) => {
        if (!groupBoxes.has(g)) groupBoxes.set(g, []);
        groupBoxes.get(g).push(rec);
      });
      setHaloYear(rec);
      layer.append(year);
      halos.flickers.push({ unit, flick, anim: null });
    });
    // the year's fade and the light sequences both set inline opacity, on
    // the groups and on the tubes: the halos follow, nothing else
    new MutationObserver((records) => {
      records.forEach((r) => {
        const imgs = tubeImgs.get(r.target);
        if (imgs) {
          const o = r.target.style.opacity === "" ? 1 : r.target.style.opacity;
          imgs.forEach((img) => (img.style.opacity = o));
        }
        const boxes = groupBoxes.get(r.target);
        if (boxes) boxes.forEach(setHaloYear);
      });
    }).observe(map.querySelector("#Logos"), { subtree: true, attributes: true, attributeFilter: ["style"] });
    syncHaloFlicker();
    return layer;
  }

  function setHaloYear(rec) {
    rec.year.style.opacity = rec.groups.reduce((p, g) => p * (g.style.opacity === "" ? 1 : +g.style.opacity), 1);
  }

  // each halo flickers on its unit's own clock; none while the flicker is
  // off (the units' CSS animation is gone then too)
  function syncHaloFlicker() {
    halos.flickers.forEach((f) => {
      if (f.anim) f.anim.cancel();
      f.anim = null;
    });
    if (params.flicker === "off") return;
    requestAnimationFrame(() =>
      halos.flickers.forEach((f) => {
        const css = f.unit.getAnimations().find((a) => a.animationName === "neon-flicker");
        if (!css) return;
        css.ready.then(() => {
          if (params.flicker === "off" || f.anim) return;
          f.anim = f.flick.animate(FLICKER, { duration: 9000, iterations: Infinity, delay: css.effect.getTiming().delay });
          f.anim.startTime = css.startTime;
        });
      })
    );
  }

  async function showHalos() {
    const which = params.glow === "pre-full" ? "full" : params.glow === "pre-light" ? "light" : null;
    Object.entries(halos.layers).forEach(([k, l]) => (l.hidden = k !== which));
    if (!which || !glow.units) return;
    if (!halos.manifest) {
      halos.loading =
        halos.loading ||
        fetch("lab/halos/halos.json" + versionQuery)
          .then((r) => r.json())
          .then((m) => (halos.manifest = m));
      await halos.loading;
    }
    if (!halos.layers[which]) halos.layers[which] = buildHaloLayer(which);
    // the mode may have changed while the images' list was loading
    Object.entries(halos.layers).forEach(([k, l]) => (l.hidden = k !== (params.glow === "pre-full" ? "full" : params.glow === "pre-light" ? "light" : null)));
  }

  function setParam(key, value) {
    params[key] = value;
    if (key === "height" && whole) setWhole(false);
    if (key === "year") showYear();
    if (key === "flicker" || key === "background") applyLook();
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
  commitLayout(wantedScale());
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

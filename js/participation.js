"use strict";

// articolo.html's participation sections: the poll (#riaccendere) and the
// contributions (#contribuisci), plus the "Partecipa" menu in the top bar.
// Presentation and interaction only: every call goes through the service
// from js/participation-service.js, which decides whether anything is
// simulated (demo), switched off (disabled) or, later, really sent.

(function () {
  const service = window.Participation.createService(window.PARTICIPATION_CONFIG);
  const demo = service.mode === "demo";
  const { CHOICES, SCENARIOS, percentages } = window.Participation;

  const CHOICE_LABELS = {
    permanente: "Sì, in modo permanente.",
    occasioni: "Sì, in occasioni speciali.",
    no: "No, preferisco la piazza com’è oggi.",
    indeciso: "Non ho un’opinione precisa.",
  };

  const MESSAGES = {
    network: "Non è stato possibile inviare. Controlla la connessione e riprova.",
    unavailable: "Il servizio non è disponibile in questo momento. Riprova più tardi.",
    // the module switched off, before the launch or by the kill switch
    disabled: "L’invio non è disponibile in questo momento.",
    rejected: "Qualcosa non va nei dati inviati. Controlla e riprova.",
    // a file whose content is none of the accepted formats, whatever its name
    unsupported: "Questo file non è in un formato accettato: JPG, PNG, HEIC o PDF.",
    // the live poll (texts to approve: docs/backend-poll-testing.md)
    temporary: "Non è stato possibile registrare la risposta in questo momento. Riprova tra qualche istante.",
    busy: "Stiamo ricevendo molte risposte. Riprova tra un minuto.",
    closed: "Il sondaggio è chiuso.",
    not_open: "Il sondaggio aprirà a breve.",
    verification: "Non è stato possibile verificare l’invio. Riprova.",
  };
  const BELOW_THRESHOLD = "I risultati saranno visibili dopo aver raccolto almeno 20 risposte.";
  // responses collected, not people: the same browser may answer again
  // once its cookie has expired (docs/backend-poll-proposal.md)
  const ALREADY_ANSWERED = "Hai già espresso la tua opinione.";
  const messageFor = (error) => MESSAGES[error && error.code] || MESSAGES.network;

  // the funnel steps, for js/analytics.js: never the answer chosen, nor
  // anything written or sent
  const analytics = window.LuciAnalytics;
  const track = (name, props) => analytics && analytics.track(name, props);
  const trackOnce = (key, name, props) => analytics && analytics.once(key, () => analytics.track(name, props));
  const OUTCOMES = ["network", "unavailable", "disabled", "rejected"];
  // the live poll's extra codes, folded into the taxonomy's outcomes
  const OUTCOME_ALIASES = { unsupported: "rejected", temporary: "network", busy: "network", verification: "rejected", closed: "disabled", not_open: "disabled" };
  const outcomeOf = (error) => {
    const code = error && (OUTCOME_ALIASES[error.code] || error.code);
    return OUTCOMES.includes(code) ? code : "network";
  };

  function show(el, text) {
    el.textContent = text;
    el.hidden = !text;
  }

  // a button's own label while it waits, restored afterwards
  function setBusy(button, busy, busyText) {
    if (busy) {
      button.dataset.label = button.textContent;
      button.textContent = busyText;
      button.setAttribute("aria-busy", "true");
      button.classList.add("is-busy");
    } else {
      if (button.dataset.label) button.textContent = button.dataset.label;
      button.removeAttribute("aria-busy");
      button.classList.remove("is-busy");
    }
  }

  if (demo) document.querySelectorAll("[data-demo-only]").forEach((el) => (el.hidden = false));

  // the full notices live apart from the page (informative/); their
  // addresses come from the config, so they can move without touching HTML
  const LEGAL = (window.PARTICIPATION_CONFIG && window.PARTICIPATION_CONFIG.legal) || {};
  document.querySelectorAll("a[data-legal]").forEach((a) => {
    if (LEGAL[a.dataset.legal]) a.href = LEGAL[a.dataset.legal];
  });
  const consentRecord = () => ({ privacy: true, version: LEGAL.version || null });

  /// The poll ///

  const pollForm = document.getElementById("poll-form");
  const pollFieldset = pollForm.querySelector("fieldset");
  const pollButton = pollForm.querySelector("button[type=submit]");
  const pollHint = document.getElementById("poll-hint");
  const pollMessage = document.getElementById("poll-message");
  const pollResults = document.getElementById("poll-results");
  const chosen = () => {
    const input = pollForm.querySelector("input[name=poll-choice]:checked");
    return input ? input.value : null;
  };

  pollForm.addEventListener("change", () => {
    if (chosen()) trackOnce("poll:answer", "poll_answer_select");
    pollButton.disabled = !chosen();
    show(pollHint, chosen() ? "" : "Scegli una risposta per continuare.");
    show(pollMessage, "");
  });

  function closePoll(text) {
    pollFieldset.disabled = true;
    pollButton.hidden = true;
    show(pollHint, text);
  }

  pollForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const choice = chosen();
    if (!choice) {
      show(pollHint, "Scegli una risposta per continuare.");
      return;
    }
    show(pollMessage, "");
    pollFieldset.disabled = true;
    pollButton.disabled = true;
    setBusy(pollButton, true, "Invio in corso…");
    track("poll_submit");
    try {
      // success only once the server said so
      const results = await service.submitVote(choice);
      track("poll_result", { outcome: "ok" });
      showResults(results, results.outcome === "already_voted" ? ALREADY_ANSWERED : "Grazie per aver risposto.");
    } catch (error) {
      track("poll_result", { outcome: outcomeOf(error) });
      setBusy(pollButton, false);
      if (error.code === "disabled" || error.code === "unavailable" || error.code === "closed" || error.code === "not_open") {
        closePoll(messageFor(error));
      } else {
        pollFieldset.disabled = false;
        pollButton.disabled = false;
        show(pollMessage, messageFor(error));
      }
    }
  });


  function showResults(results, title, { focus = true } = {}) {
    const { total, counts, vote } = results;
    pollResults.innerHTML = "";

    const heading = document.createElement("h3");
    heading.className = "poll__results-title";
    heading.id = "poll-results-title";
    heading.textContent = title;
    pollResults.append(heading);

    if (results.demo) {
      const tag = document.createElement("p");
      tag.className = "part-badge part-badge--inline";
      tag.textContent = "Dati dimostrativi: non sono risultati reali";
      pollResults.append(tag);
    }

    // below the threshold: no percentages, no count; the visitor's own
    // answer only, as the confirmation of what was recorded
    if (results.available === false) {
      const note = document.createElement("p");
      note.className = "results__total";
      note.textContent = BELOW_THRESHOLD;
      pollResults.append(note);
      if (vote && CHOICE_LABELS[vote]) {
        const mine = document.createElement("p");
        mine.className = "results__total";
        mine.textContent = `La tua risposta: ${CHOICE_LABELS[vote]}`;
        pollResults.append(mine);
      }
      return finishResults(focus);
    }

    // whole percentages adding up to 100 (presentation only)
    const pcts = percentages(counts, CHOICES);
    const list = document.createElement("ul");
    list.className = "results";
    CHOICES.forEach((choice) => {
      const pct = pcts[choice];
      const item = document.createElement("li");
      item.className = "result" + (choice === vote ? " is-mine" : "");
      item.innerHTML = `
        <div class="result__row">
          <span class="result__label"></span>
          <span class="result__pct">${pct}%</span>
        </div>
        <div class="result__bar" aria-hidden="true"><i></i></div>`;
      item.querySelector(".result__label").textContent = CHOICE_LABELS[choice];
      if (choice === vote) {
        const mine = document.createElement("span");
        mine.className = "result__mine";
        mine.textContent = "La tua risposta";
        item.querySelector(".result__label").append(" ", mine);
      }
      // grows from zero once on the page
      item.querySelector(".result__bar i").dataset.width = pct;
      list.append(item);
    });
    pollResults.append(list);

    const count = document.createElement("p");
    count.className = "results__total";
    count.textContent = total === 1 ? "1 risposta raccolta." : `${total.toLocaleString("it-IT")} risposte raccolte.`;
    pollResults.append(count);

    return finishResults(focus);
  }

  function finishResults(focus) {
    pollResults.append(shareBlock());

    pollForm.hidden = true;
    pollResults.hidden = false;
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        pollResults.querySelectorAll(".result__bar i").forEach((bar) => (bar.style.width = bar.dataset.width + "%"))
      )
    );
    // after a vote, not when the page opens on an earlier one
    if (focus) pollResults.focus({ preventScroll: true });
  }

  // the page's own address, pointing at the poll (works under any subpath)
  function shareBlock() {
    const block = document.createElement("div");
    block.className = "share";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "part-button part-button--quiet";
    button.textContent = "Condividi la pagina";
    const status = document.createElement("p");
    status.className = "share__status";
    status.setAttribute("role", "status");
    button.addEventListener("click", async () => {
      const url = location.href.split("#")[0] + "#riaccendere";
      try {
        if (navigator.share) {
          await navigator.share({ title: document.title, url });
          track("share", { context: "poll", method: "native" });
          return;
        }
        await navigator.clipboard.writeText(url);
        track("share", { context: "poll", method: "clipboard" });
        status.textContent = "Link copiato: puoi incollarlo dove vuoi.";
      } catch (error) {
        if (error && error.name === "AbortError") return;
        track("share", { context: "poll", method: "manual" });
        status.textContent = `Copia questo link: ${url}`;
      }
    });
    block.append(button, status);
    return block;
  }

  async function initPoll() {
    pollButton.disabled = true;
    let status;
    try {
      status = await service.getPollStatus();
    } catch (error) {
      status = { state: "unavailable" };
    }
    if (status.state === "disabled" || status.state === "not_open") return closePoll(MESSAGES.not_open);
    if (status.state === "unavailable") return closePoll(MESSAGES.unavailable);
    if (status.state === "closed") {
      if (status.results) return showResults(status.results, MESSAGES.closed, { focus: false });
      return closePoll(MESSAGES.closed);
    }
    if (status.hasVoted) {
      try {
        const results = status.results || (await service.getPollResults());
        showResults(results, ALREADY_ANSWERED, { focus: false });
      } catch (error) {
        closePoll(messageFor(error));
      }
    }
  }

  // The real poll asks the server only when the reader gets near it: a visit
  // that never reaches #riaccendere costs no request at all. Demo and
  // disabled answer at once, as before.
  const pollSection = document.getElementById("riaccendere");
  if (service.mode === "live" && "IntersectionObserver" in window && pollSection) {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          initPoll();
        }
      },
      { rootMargin: "800px 0px" }
    );
    observer.observe(pollSection);
  } else {
    initPoll();
  }

  /// Contributions ///

  const choiceButtons = document.querySelectorAll(".contrib__choice");
  const forms = {
    materiale: document.getElementById("contrib-materiale"),
    ricordo: document.getElementById("contrib-ricordo"),
  };
  const thanks = document.getElementById("contrib-thanks");
  const closedNote = document.getElementById("contrib-closed");

  if (service.mode === "disabled" || service.contributions === false) {
    choiceButtons.forEach((button) => (button.disabled = true));
    show(closedNote, "La raccolta dei contributi aprirà a breve.");
  }

  function openPath(path) {
    thanks.hidden = true;
    Object.entries(forms).forEach(([key, form]) => (form.hidden = key !== path));
    choiceButtons.forEach((button) => {
      const open = button.dataset.path === path;
      button.setAttribute("aria-expanded", open);
      button.classList.toggle("is-open", open);
    });
    const form = forms[path];
    if (form) {
      trackOnce(`contrib:open:${path}`, "contrib_open", { path });
      form.querySelector(".contrib__form-title").focus({ preventScroll: true });
      form.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    }
  }

  function closePath(path) {
    // closed without sending (a sent form is closed by finish())
    track("contrib_close", { path });
    forms[path].hidden = true;
    const button = document.querySelector(`.contrib__choice[data-path="${path}"]`);
    button.setAttribute("aria-expanded", "false");
    button.classList.remove("is-open");
    button.focus();
  }

  choiceButtons.forEach((button) =>
    button.addEventListener("click", () => {
      const path = button.dataset.path;
      if (forms[path].hidden) openPath(path);
      else closePath(path);
    })
  );
  Object.entries(forms).forEach(([path, form]) =>
    form.querySelector("[data-close]").addEventListener("click", () => closePath(path))
  );

  // field errors: written under the field, announced, first one focused
  function fieldError(input, text) {
    const error = document.getElementById(input.getAttribute("aria-describedby").split(" ").find((id) => id.endsWith("-error")));
    input.setAttribute("aria-invalid", text ? "true" : "false");
    if (error) show(error, text);
  }
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // radio groups and the consent box: the error under the group
  function groupError(id, text) {
    show(document.getElementById(id), text);
  }
  const CONSENT_ERROR = "Per inviare serve il tuo consenso al trattamento dei dati.";

  /// Path A: send the files, or only tell that the material exists ///

  const modeOf = () => (forms.materiale.querySelector("input[name=mode]:checked") || {}).value || "carica";
  function applyMode() {
    const mode = modeOf();
    forms.materiale.querySelectorAll("[data-mode]").forEach((el) => (el.hidden = el.dataset.mode !== mode));
  }
  forms.materiale.querySelectorAll("input[name=mode]").forEach((input) => input.addEventListener("change", () => {
    applyMode();
    fieldError(forms.materiale.elements.text, "");
    show(forms.materiale.querySelector("[data-form-message]"), "");
  }));

  /// Files (path A) ///

  // as the server (backend/modules/contributions): 3 files of 10 MB at most,
  // JPEG, PNG, HEIC or PDF (the server checks the content again)
  const MAX_FILES = 3;
  const MAX_BYTES = 10 * 1024 * 1024;
  const TYPES = ["image/jpeg", "image/png", "image/heic", "image/heif", "application/pdf"];
  const EXTENSIONS = /\.(jpe?g|png|heic|heif|pdf)$/i;
  // a preview only where every browser can draw it
  const PREVIEWABLE = ["image/jpeg", "image/png"];
  const fileInput = document.getElementById("contrib-files");
  const fileList = document.getElementById("contrib-file-list");
  const dropzone = fileInput.closest(".dropzone");
  let files = []; // { file, url, status, progress, remote, controller, el }

  const sizeLabel = (bytes) =>
    bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;

  function addFiles(list) {
    const notes = [];
    Array.from(list).forEach((file) => {
      // some browsers give HEIC no type: the name decides, the server checks
      const okType = TYPES.includes(file.type) || (!file.type && EXTENSIONS.test(file.name));
      if (!okType) {
        track("contrib_file", { outcome: "unsupported" });
        return notes.push(`«${file.name}» non è una fotografia JPG, PNG o HEIC né un PDF.`);
      }
      if (file.size > MAX_BYTES) {
        track("contrib_file", { outcome: "too_large" });
        return notes.push(`«${file.name}» è troppo grande (più di 10 MB).`);
      }
      if (files.length >= MAX_FILES) return notes.push(`Si possono aggiungere al massimo ${MAX_FILES} file.`);
      const item = {
        file,
        // a preview kept only in this page's memory, released on removal
        url: PREVIEWABLE.includes(file.type) ? URL.createObjectURL(file) : null,
        status: "uploading",
        progress: 0,
        remote: null,
        controller: null,
        el: null,
      };
      files.push(item);
      renderFile(item);
      upload(item);
    });
    show(forms.materiale.querySelector("[data-form-message]"), [...new Set(notes)].join(" "));
  }

  function renderFile(item) {
    const li = document.createElement("li");
    li.className = "file";
    li.innerHTML = `
      <div class="file__thumb" aria-hidden="true"></div>
      <div class="file__body">
        <p class="file__name"></p>
        <p class="file__status" role="status"></p>
        <div class="file__bar" aria-hidden="true"><i></i></div>
      </div>
      <div class="file__actions">
        <button type="button" class="file__retry" hidden>Riprova</button>
        <button type="button" class="file__remove">Rimuovi</button>
      </div>`;
    const thumb = li.querySelector(".file__thumb");
    if (item.url) {
      const img = document.createElement("img");
      img.src = item.url;
      img.alt = "";
      thumb.append(img);
    } else {
      thumb.textContent = item.file.type === "application/pdf" || /\.pdf$/i.test(item.file.name) ? "PDF" : "HEIC";
    }
    li.querySelector(".file__name").textContent = item.file.name;
    li.querySelector(".file__remove").setAttribute("aria-label", `Rimuovi ${item.file.name}`);
    li.querySelector(".file__retry").setAttribute("aria-label", `Riprova a caricare ${item.file.name}`);
    li.querySelector(".file__remove").addEventListener("click", () => removeFile(item));
    li.querySelector(".file__retry").addEventListener("click", () => upload(item));
    item.el = li;
    fileList.append(li);
    updateFile(item);
  }

  function updateFile(item) {
    const li = item.el;
    li.dataset.status = item.status;
    const status = li.querySelector(".file__status");
    const size = sizeLabel(item.file.size);
    if (item.status === "uploading") status.textContent = `${size} · caricamento ${Math.round(item.progress * 100)}%`;
    if (item.status === "done") status.textContent = `${size} · caricato`;
    if (item.status === "error") status.textContent = `${size} · ${item.error}`;
    li.querySelector(".file__bar i").style.width = `${Math.round(item.progress * 100)}%`;
    li.querySelector(".file__retry").hidden = item.status !== "error" || item.retryable === false;
  }

  // an upload's outcome for analytics: closed values, never the file's name,
  // size or the error's message (one event per attempt, retries included)
  const fileOutcome = (error) =>
    error.code === "unsupported" ? "unsupported" : error.status === 413 ? "too_large" : error.code === "network" ? "network" : "other";

  async function upload(item) {
    item.status = "uploading";
    item.progress = 0;
    item.controller = new AbortController();
    updateFile(item);
    try {
      const result = await service.uploadAttachment(item.file, {
        signal: item.controller.signal,
        onProgress: (p) => {
          item.progress = p;
          updateFile(item);
        },
      });
      item.remote = result.id;
      item.status = "done";
      item.progress = 1;
      track("contrib_file", { outcome: "ok" });
    } catch (error) {
      if (error.code === "aborted") return;
      track("contrib_file", { outcome: fileOutcome(error) });
      item.status = "error";
      item.retryable = error.code !== "unsupported"; // the same bytes would fail again
      item.error = error.code === "network" ? "caricamento non riuscito" : messageFor(error);
    }
    if (files.includes(item)) updateFile(item);
  }

  function removeFile(item) {
    if (item.controller) item.controller.abort();
    if (item.url) URL.revokeObjectURL(item.url);
    item.el.remove();
    files = files.filter((f) => f !== item);
    fileInput.focus();
  }

  function clearFiles() {
    files.forEach((item) => {
      if (item.controller) item.controller.abort();
      if (item.url) URL.revokeObjectURL(item.url);
    });
    files = [];
    fileList.innerHTML = "";
  }

  fileInput.addEventListener("change", () => {
    addFiles(fileInput.files);
    fileInput.value = ""; // the same file can be picked again after removing it
  });
  ["dragenter", "dragover"].forEach((type) =>
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.add("is-over");
    })
  );
  ["dragleave", "drop"].forEach((type) =>
    dropzone.addEventListener(type, () => dropzone.classList.remove("is-over"))
  );
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    if (event.dataTransfer && event.dataTransfer.files.length) addFiles(event.dataTransfer.files);
  });

  /// Sending ///

  const filesBucket = (n) => String(Math.min(n, 3)); // "0" to "3", the limit

  async function send(form, contribution) {
    const button = form.querySelector("button[type=submit]");
    const message = form.querySelector("[data-form-message]");
    const path = contribution.kind;
    show(message, "");
    button.disabled = true;
    setBusy(button, true, "Invio in corso…");
    track("contrib_submit", {
      path,
      mode: contribution.mode || "testo",
      files: filesBucket((contribution.attachments || []).length),
    });
    try {
      await service.submitContribution(contribution);
      track("contrib_result", { path, outcome: "ok" });
      setBusy(button, false);
      button.disabled = false;
      finish(form);
    } catch (error) {
      track("contrib_result", { path, outcome: outcomeOf(error) });
      setBusy(button, false);
      button.disabled = false;
      show(message, messageFor(error));
    }
  }

  // which field stopped a send: its name only, once per field per visit
  const invalid = (path, field) => trackOnce(`contrib:invalid:${path}:${field}`, "contrib_invalid", { path, field });

  function finish(form) {
    form.reset();
    if (form === forms.materiale) {
      clearFiles();
      applyMode();
    }
    Object.values(forms).forEach((f) => (f.hidden = true));
    choiceButtons.forEach((button) => {
      button.setAttribute("aria-expanded", "false");
      button.classList.remove("is-open");
    });
    thanks.hidden = false;
    thanks.focus({ preventScroll: true });
    thanks.scrollIntoView({ block: "center" });
  }

  forms.materiale.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = forms.materiale;
    const message = form.querySelector("[data-form-message]");
    const email = form.elements.email;
    const text = form.elements.text;
    const link = form.elements.link.value.trim();
    const mode = modeOf();
    const signal = mode === "segnala";
    const rights = form.querySelector("input[name=rights]:checked");
    const consent = form.elements.consent;
    const problems = [];

    // only telling: the description is the contribution
    const textOk = !signal || !!text.value.trim();
    fieldError(text, textOk ? "" : "Descrivi il materiale e dove si trova: anche poche parole bastano.");
    if (!textOk) problems.push(text);

    groupError("m-rights-error", rights ? "" : "Scegli una risposta, anche «Non lo so».");
    if (!rights) problems.push(form.querySelector("input[name=rights]"));

    const emailOk = EMAIL.test(email.value.trim());
    fieldError(email, emailOk ? "" : email.value.trim() ? "Questo indirizzo email non sembra completo." : "Serve un’email per poterti ricontattare.");
    if (!emailOk) problems.push(email);

    groupError("m-consent-error", consent.checked ? "" : CONSENT_ERROR);
    if (!consent.checked) problems.push(consent);
    if (!textOk) invalid("materiale", "text");
    if (!rights) invalid("materiale", "rights");
    if (!emailOk) invalid("materiale", "email");
    if (!consent.checked) invalid("materiale", "consent");

    if (signal) {
      if (problems.length) {
        show(message, "");
        problems[0].focus();
        return;
      }
      send(form, {
        kind: "materiale",
        mode: "segnalazione",
        name: form.elements.name.value.trim() || null,
        email: email.value.trim(),
        period: form.elements.period.value.trim() || null,
        author: form.elements.author.value.trim() || null,
        rights: rights.value,
        text: text.value.trim(),
        link: link || null,
        attachments: [],
        consent: consentRecord(),
      });
      return;
    }

    if (files.some((f) => f.status === "uploading")) {
      show(message, "Attendi che finiscano i caricamenti, poi invia.");
      return;
    }
    if (files.some((f) => f.status === "error")) {
      show(message, "Alcuni file non sono stati caricati: riprova o rimuovili.");
      return;
    }
    if (!files.length && !link) {
      invalid("materiale", "files");
      show(message, "Aggiungi almeno una fotografia o un documento, oppure un link. Se preferisci non caricarlo, scegli «Lo segnalo soltanto».");
      (problems[0] || fileInput).focus();
      return;
    }
    if (problems.length) {
      show(message, "");
      problems[0].focus();
      return;
    }
    send(form, {
      kind: "materiale",
      mode: "caricamento",
      name: form.elements.name.value.trim() || null,
      email: email.value.trim(),
      period: form.elements.period.value.trim() || null,
      author: form.elements.author.value.trim() || null,
      rights: rights.value,
      text: text.value.trim() || null,
      link: link || null,
      attachments: files.map((f) => f.remote),
      consent: consentRecord(),
    });
  });

  forms.ricordo.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = forms.ricordo;
    const text = form.elements.text;
    const email = form.elements.email;
    const problems = [];
    const textOk = !!text.value.trim();
    fieldError(text, textOk ? "" : "Scrivi qualcosa prima di inviare: anche una riga basta.");
    if (!textOk) problems.push(text);
    const emailValue = email.value.trim();
    const emailOk = !emailValue || EMAIL.test(emailValue);
    fieldError(email, emailOk ? "" : "Questo indirizzo email non sembra completo.");
    if (!emailOk) problems.push(email);
    const consent = form.elements.consent;
    groupError("r-consent-error", consent.checked ? "" : CONSENT_ERROR);
    if (!consent.checked) problems.push(consent);
    if (!textOk) invalid("ricordo", "text");
    if (!emailOk) invalid("ricordo", "email");
    if (!consent.checked) invalid("ricordo", "consent");
    if (problems.length) {
      problems[0].focus();
      return;
    }
    const type = form.querySelector("input[name=type]:checked");
    send(form, {
      kind: "ricordo",
      type: type ? type.value : null,
      text: text.value.trim(),
      period: form.elements.period.value.trim() || null,
      name: form.elements.name.value.trim() || null,
      email: emailValue || null,
      consent: consentRecord(),
    });
  });

  // a group answered, or the box ticked, loses its error too
  forms.materiale.querySelectorAll("input[name=rights]").forEach((input) =>
    input.addEventListener("change", () => groupError("m-rights-error", ""))
  );
  [["materiale", "m-consent-error"], ["ricordo", "r-consent-error"]].forEach(([path, id]) =>
    forms[path].elements.consent.addEventListener("change", (event) => {
      if (event.target.checked) groupError(id, "");
    })
  );

  // a corrected field loses its error as soon as it's edited
  document.querySelectorAll(".contrib__form .field__input[aria-describedby]").forEach((input) =>
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true") fieldError(input, "");
    })
  );

  document.getElementById("contrib-again").addEventListener("click", () => {
    thanks.hidden = true;
    choiceButtons[0].focus();
  });

  /// "Partecipa" in the top bar ///

  const menuButton = document.querySelector(".topbar__partecipa");
  const menu = document.getElementById("partecipa-menu");

  function setMenu(open) {
    menu.hidden = !open;
    menuButton.setAttribute("aria-expanded", open);
  }
  menuButton.addEventListener("click", () => setMenu(menu.hidden));
  menu.addEventListener("click", (event) => {
    if (event.target.closest("a")) setMenu(false);
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !event.target.closest(".topbar__more")) setMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setMenu(false);
      menuButton.focus();
    }
  });
  // lit like the other links while either section is on screen (js/article.js
  // marks the menu's own links)
  const menuLinks = menu.querySelectorAll("a");
  new MutationObserver(() =>
    menuButton.classList.toggle("is-active", Array.from(menuLinks).some((a) => a.classList.contains("is-active")))
  ).observe(menu, { subtree: true, attributes: true, attributeFilter: ["class"] });

  /// Demo bar: try every state ///

  if (demo && window.PARTICIPATION_CONFIG && window.PARTICIPATION_CONFIG.demoBar) {
    const bar = document.createElement("div");
    bar.className = "demo-bar";
    bar.innerHTML = `
      <label for="demo-scenario"><b>Prototipo</b> · scenario</label>
      <select id="demo-scenario"></select>`;
    const select = bar.querySelector("select");
    Object.entries(SCENARIOS).forEach(([key, { label }]) => {
      const option = new Option(label, key, false, key === service.scenario);
      select.append(option);
    });
    select.addEventListener("change", () => {
      const params = new URLSearchParams(location.search);
      params.set("scenario", select.value);
      // a fresh page: the mock keeps nothing between loads
      location.search = params.toString();
    });
    document.body.append(bar);
  }
})();

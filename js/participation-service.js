"use strict";

// The participation sections talk to one small service, whatever stands
// behind it. js/participation.js only ever calls these five operations:
//
//   getPollStatus()                 -> { state, hasVoted, vote, results? }
//       state: "open" | "closed" | "not_open" | "disabled" | "unavailable"
//   submitVote(choice)              -> results (below), plus outcome:
//                                       "accepted" | "already_voted"
//   getPollResults()                -> results: { available, total, counts:
//                                       { [choice]: n }, vote, demo }
//       available: false below the threshold (20 votes): no total, no counts
//   uploadAttachment(file, { onProgress, signal })
//                                   -> { id }      (onProgress(0..1); signal aborts)
//   submitContribution(contribution)-> { id }
//       contribution: { kind: "materiale" | "ricordo", name, email, period,
//                       text, author, link, type, attachments: [id],
//                       mode, rights, consent: { privacy, version } }
//
// Every operation returns a Promise and rejects with a ParticipationError
// whose code is "network" (worth retrying), "temporary" (a hiccup: worth
// retrying shortly), "busy" (the poll's write cap is reached: retry in a
// minute), "unavailable" (service down), "disabled"
// (sending off on this page), "closed" (the poll is closed), "not_open"
// (the poll opens later), "rejected"
// (bad input), "unsupported" (a file in none of the accepted formats), "verification" (the bot check failed) or "aborted".
//
// Adapters: createMockAdapter (demo mode: everything simulated in memory),
// createDisabledAdapter (public page with no backend), createRemoteAdapter
// (the real APIs: /api/participation for the poll, /api/contributions for
// the contributions).
// docs/partecipazione.md, docs/backend-poll-api.md.

(function () {
  const CHOICES = ["permanente", "occasioni", "no", "indeciso"];

  // Whole percentages that always add up to 100 (largest remainder method):
  // every share is rounded down, then the points still missing go, one each,
  // to the largest remainders. Ties: the larger count first, then the order
  // of the answers. Presentation only: the counts are never changed. With no
  // vote at all, every share is 0.
  function percentages(counts, choices = CHOICES) {
    const values = choices.map((c) => Math.max(0, Number((counts && counts[c]) || 0)));
    const total = values.reduce((a, b) => a + b, 0);
    const out = {};
    if (!total) {
      choices.forEach((c) => (out[c] = 0));
      return out;
    }
    const shares = choices.map((c, i) => {
      const exact = (values[i] * 100) / total;
      const floor = Math.floor(exact);
      return { c, i, n: values[i], floor, rest: exact - floor };
    });
    let missing = 100 - shares.reduce((a, s) => a + s.floor, 0);
    const order = [...shares].sort((a, b) => b.rest - a.rest || b.n - a.n || a.i - b.i);
    for (const s of order) {
      if (missing <= 0) break;
      if (s.rest > 0) {
        s.floor += 1;
        missing -= 1;
      }
    }
    shares.forEach((s) => (out[s.c] = s.floor));
    return out;
  }

  class ParticipationError extends Error {
    constructor(code, message) {
      super(message || code);
      this.code = code;
    }
  }

  const wait = (ms, signal) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new ParticipationError("aborted"));
          },
          { once: true }
        );
      }
    });

  /// Demo: everything in memory, gone on reload ///

  // The states a visitor can run into, to try each by hand. Counts are
  // invented and always shown as demo data.
  const SCENARIOS = {
    normale: { label: "Funzionamento normale", counts: { permanente: 118, occasioni: 164, no: 61, indeciso: 29 } },
    nessuno: { label: "Nessun voto finora", counts: { permanente: 0, occasioni: 0, no: 0, indeciso: 0 } },
    pochi: { label: "Pochi voti", counts: { permanente: 2, occasioni: 1, no: 1, indeciso: 0 } },
    molti: { label: "Molti voti", counts: { permanente: 4210, occasioni: 6385, no: 1893, indeciso: 712 } },
    "gia-votato": {
      label: "Hai già votato",
      counts: { permanente: 118, occasioni: 164, no: 61, indeciso: 29 },
      previousVote: "occasioni",
    },
    "errore-invio": {
      label: "Errore di invio",
      counts: { permanente: 118, occasioni: 164, no: 61, indeciso: 29 },
      failSubmit: true,
    },
    "non-disponibile": { label: "Servizio non disponibile", counts: null, unavailable: true },
    "upload-difficili": {
      label: "Caricamenti che a volte falliscono",
      counts: { permanente: 118, occasioni: 164, no: 61, indeciso: 29 },
      flakyUploads: true,
    },
  };

  function createMockAdapter(scenarioName) {
    const scenario = SCENARIOS[scenarioName] || SCENARIOS.normale;
    const counts = scenario.counts ? { ...scenario.counts } : null;
    // a previous vote is already among the counts
    let vote = scenario.previousVote || null;
    let uploads = 0;
    let contributions = 0;
    const attempts = new Map(); // file -> upload attempts, for flaky uploads

    const results = () => ({
      available: true,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      counts: { ...counts },
      vote,
      demo: true,
    });

    return {
      mode: "demo",
      scenario: scenarioName in SCENARIOS ? scenarioName : "normale",

      async getPollStatus() {
        await wait(350);
        if (scenario.unavailable) return { state: "unavailable", hasVoted: false, vote: null };
        return { state: "open", hasVoted: !!vote, vote };
      },

      async submitVote(choice) {
        if (!CHOICES.includes(choice)) throw new ParticipationError("rejected", "Risposta non valida.");
        await wait(1100);
        if (scenario.unavailable) throw new ParticipationError("unavailable");
        if (scenario.failSubmit) throw new ParticipationError("network");
        if (vote) return results(); // one vote per visitor
        vote = choice;
        counts[choice] += 1;
        return results();
      },

      async getPollResults() {
        await wait(400);
        if (scenario.unavailable) throw new ParticipationError("unavailable");
        return results();
      },

      async uploadAttachment(file, { onProgress, signal } = {}) {
        // the file never leaves the page: progress is simulated over a time
        // that grows with its size
        const n = (attempts.get(file) || 0) + 1;
        attempts.set(file, n);
        const steps = 20;
        const stepMs = Math.min(160, 40 + file.size / 200000);
        // flaky: every other file fails halfway on its first try
        const failAt = scenario.flakyUploads && n === 1 && uploads % 2 === 0 ? 10 : null;
        uploads += 1;
        for (let i = 1; i <= steps; i++) {
          await wait(stepMs, signal);
          if (i === failAt) throw new ParticipationError("network");
          if (onProgress) onProgress(i / steps);
        }
        if (scenario.unavailable) throw new ParticipationError("unavailable");
        return { id: `demo-file-${uploads}` };
      },

      async submitContribution(contribution) {
        await wait(1200);
        if (scenario.unavailable) throw new ParticipationError("unavailable");
        if (scenario.failSubmit) throw new ParticipationError("network");
        if (!contribution || !contribution.kind) throw new ParticipationError("rejected");
        // nothing is accepted without the consent to the privacy notice
        if (!contribution.consent || !contribution.consent.privacy) throw new ParticipationError("rejected");
        contributions += 1;
        // nothing is kept: the contribution is dropped right here
        return { id: `demo-contribution-${contributions}` };
      },
    };
  }

  /// Public page without a backend: open nothing, show nothing ///

  function createDisabledAdapter() {
    const off = () => Promise.reject(new ParticipationError("disabled"));
    return {
      mode: "disabled",
      getPollStatus: () => Promise.resolve({ state: "disabled", hasVoted: false, vote: null }),
      submitVote: off,
      getPollResults: off,
      uploadAttachment: off,
      submitContribution: off,
    };
  }

  /// The real backend ///

  // The poll API of backend/modules/participation (docs/backend-poll-api.md).
  // Same-origin requests only; the vote cookie is HttpOnly, this code never
  // sees it. Nothing is stored in the browser by this code: the submission
  // id lives in memory for this page only, so that every retry of the same
  // vote (a lost answer, a double click) is the same vote on the server.
  // Contributions (backend/modules/contributions): one id per contribution,
  // in memory, shared by its files and its sending, so that a retry is the
  // same contribution on the server; a new one after each success.
  const TIMEOUT_MS = 10000;
  const UPLOAD_TIMEOUT_MS = 120000;

  function randomId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    let s = "";
    bytes.forEach((b) => (s += String.fromCharCode(b)));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function toResults(data) {
    const r = (data && data.results) || { available: false };
    return {
      available: r.available === true,
      total: r.available ? r.total : null,
      counts: r.available ? r.counts : null,
      vote: (data && data.participation && data.participation.vote) || null,
      demo: false,
    };
  }

  // an API error, as the pages' codes. The HTTP status rides along (never
  // shown, never changing the code): analytics tells a file too large (413)
  // apart from other refusals
  function errorFor(status, body, options) {
    const error = classifyError(status, body, options);
    error.status = status;
    return error;
  }
  function classifyError(status, body, { voting = false } = {}) {
    const code = body && body.error && body.error.code;
    if (code === "disabled") return new ParticipationError("disabled");
    if (code === "poll_closed") return new ParticipationError("closed");
    if (code === "poll_not_open") return new ParticipationError("not_open");
    if (code === "verification_failed") return new ParticipationError("verification");
    if (code === "rate_limited") return new ParticipationError("busy");
    if (code === "unsupported_file") return new ParticipationError("unsupported");
    if (status === 400 || status === 413 || status === 415) return new ParticipationError("rejected");
    // while voting a server-side hiccup is worth a retry: the same
    // submission id can't count twice
    if (status >= 500) return new ParticipationError(voting ? "temporary" : "unavailable");
    return new ParticipationError("network");
  }

  // getVerification: called before every attempt to vote, for a fresh
  // bot-check token (Turnstile tokens are single-use: a retry needs a new
  // one). None by default: the check is off.
  function createRemoteAdapter(config, { getVerification } = {}) {
    const base = (config && config.endpoint) || "/api/participation";
    const contribBase = (config && config.contributionsEndpoint) || "/api/contributions";
    let submission = null; // one per page, for every retry of the vote
    let contribution = null; // one per contribution, for its files and its sending
    let known = null; // results already received, to save a request
    const contributionId = () => (contribution = contribution || randomId());

    async function call(path, init, { voting = false, root = base } = {}) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      let response;
      try {
        response = await fetch(root + path, { ...init, credentials: "same-origin", cache: "no-store", signal: controller.signal });
      } catch (error) {
        throw new ParticipationError("network");
      } finally {
        clearTimeout(timer);
      }
      let body = null;
      try {
        body = await response.json();
      } catch (error) {
        body = null;
      }
      if (response.ok && body && body.ok) return body.data;
      throw errorFor(response.status, body, { voting });
    }

    // a file, as is: the server decides its format from its content
    function upload(file, { onProgress, signal } = {}) {
      return new Promise((resolve, reject) => {
        if (signal && signal.aborted) return reject(new ParticipationError("aborted"));
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `${contribBase}/files?submission=${encodeURIComponent(contributionId())}`);
        xhr.timeout = UPLOAD_TIMEOUT_MS;
        xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
        };
        xhr.onload = () => {
          let body = null;
          try {
            body = JSON.parse(xhr.responseText);
          } catch (error) {
            body = null;
          }
          if (xhr.status === 200 && body && body.ok) resolve({ id: body.data.id });
          else reject(errorFor(xhr.status, body));
        };
        xhr.onerror = () => reject(new ParticipationError("network"));
        xhr.ontimeout = () => reject(new ParticipationError("network"));
        xhr.onabort = () => reject(new ParticipationError("aborted"));
        if (signal) signal.addEventListener("abort", () => xhr.abort(), { once: true });
        xhr.send(file);
      });
    }

    return {
      mode: "live",
      contributions: true,

      async getPollStatus() {
        let data;
        try {
          data = await call("/poll", { method: "GET" });
        } catch (error) {
          if (error.code === "disabled") return { state: "disabled", hasVoted: false, vote: null };
          throw error;
        }
        known = data.results ? toResults(data) : null;
        return {
          state: data.poll.state,
          hasVoted: data.participation.voted,
          vote: data.participation.vote,
          results: known,
        };
      },

      async submitVote(choice) {
        if (!CHOICES.includes(choice)) throw new ParticipationError("rejected", "Risposta non valida.");
        submission = submission || randomId();
        const body = { choice, submission };
        const verification = getVerification ? await getVerification() : undefined;
        if (verification) body.verification = verification;
        const data = await call(
          "/vote",
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
          { voting: true }
        );
        known = toResults(data);
        return { ...known, outcome: data.outcome };
      },

      async getPollResults() {
        if (known) return known;
        known = toResults(await call("/results", { method: "GET" }));
        return known;
      },

      uploadAttachment(file, options) {
        return upload(file, options);
      },

      async submitContribution(fields) {
        const data = await call(
          "",
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, submission: contributionId() }) },
          { root: contribBase }
        );
        contribution = null; // sent: the next one is a new contribution
        return { id: data.id };
      },
    };
  }

  /// Picking the adapter ///

  // The prototype (demo, and its ?scenario=) exists only on a local machine
  // (js/environment.js). A published page -- Cloudflare previews included --
  // is "disabled" unless the config says "live": no URL parameter, and not
  // even mode: "demo" in the config, can turn the simulation on there.
  //
  // "live" comes only from the configuration, which the build writes
  // (MV_POLL_MODE=live, scripts/build.py): no URL parameter turns the real
  // poll on. On a local address only, with the live build, ?bot=dev,
  // ?bot=fail or ?bot=flaky (fails once, then passes) send the local
  // stand-in of the bot check; published pages never see URL parameters
  // (LuciEnv.params is empty there).
  const env = window.LuciEnv || { local: false, params: new URLSearchParams() };

  function resolveMode(config) {
    const mode = (config && config.mode) || "auto";
    if (!env.local) {
      if (mode === "demo") console.warn("[partecipazione] la modalità demo esiste solo in locale: invii disattivati");
      return mode === "live" ? "live" : "disabled";
    }
    return mode === "auto" ? "demo" : mode;
  }

  function localBotStandIn(bot) {
    if (bot === "dev") return async () => "dev-pass";
    if (bot === "fail") return async () => "dev-fail";
    if (bot === "flaky") {
      let attempts = 0;
      return async () => (attempts++ === 0 ? "dev-fail" : "dev-pass");
    }
    return undefined;
  }

  function createService(config) {
    const mode = resolveMode(config);
    if (mode === "demo") {
      const scenario = env.params.get("scenario") || "normale";
      return createMockAdapter(scenario);
    }
    if (mode === "live") {
      return createRemoteAdapter(config, { getVerification: localBotStandIn(env.local ? env.params.get("bot") : null) });
    }
    return createDisabledAdapter();
  }

  window.Participation = {
    CHOICES,
    percentages,
    SCENARIOS,
    ParticipationError,
    createService,
    createMockAdapter,
    createDisabledAdapter,
    createRemoteAdapter,
  };
})();

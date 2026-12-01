"use strict";

// The participation sections talk to one small service, whatever stands
// behind it. js/participation.js only ever calls these five operations:
//
//   getPollStatus()                 -> { state, hasVoted, vote }
//       state: "open" | "disabled" | "unavailable"
//   submitVote(choice)              -> results (below)
//   getPollResults()                -> results: { total, counts: { [choice]: n },
//                                       vote, demo }
//   uploadAttachment(file, { onProgress, signal })
//                                   -> { id }      (onProgress(0..1); signal aborts)
//   submitContribution(contribution)-> { id }
//       contribution: { kind: "materiale" | "ricordo", name, email, period,
//                       text, author, link, type, attachments: [id],
//                       mode, rights, consent: { privacy, version } }
//
// Every operation returns a Promise and rejects with a ParticipationError
// whose code is "network" (worth retrying), "unavailable" (service down),
// "disabled" (sending off on this page), "rejected" (bad input) or "aborted".
//
// Adapters: createMockAdapter (demo mode: everything simulated in memory),
// createDisabledAdapter (public page with no backend). A real backend is a
// third adapter with the same five operations -- see createRemoteAdapter
// and docs/partecipazione.md.

(function () {
  const CHOICES = ["permanente", "occasioni", "no", "indeciso"];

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

  /// The real backend, later ///

  // To be written once the backend is chosen: the same five operations,
  // calling config.endpoint (relative to the page). Until then "live"
  // falls back to the disabled adapter.
  function createRemoteAdapter(/* config */) {
    return null;
  }

  /// Picking the adapter ///

  // The prototype (demo, and its ?scenario=) exists only on a local machine
  // (js/environment.js). A published page -- Cloudflare previews included --
  // is "disabled" unless the config says "live": no URL parameter, and not
  // even mode: "demo" in the config, can turn the simulation on there.
  const env = window.LuciEnv || { local: false, params: new URLSearchParams() };

  function resolveMode(config) {
    const mode = (config && config.mode) || "auto";
    if (!env.local) {
      if (mode === "demo") console.warn("[partecipazione] la modalità demo esiste solo in locale: invii disattivati");
      return mode === "live" ? "live" : "disabled";
    }
    return mode === "auto" ? "demo" : mode;
  }

  function createService(config) {
    const mode = resolveMode(config);
    if (mode === "demo") {
      const scenario = env.params.get("scenario") || "normale";
      return createMockAdapter(scenario);
    }
    if (mode === "live") {
      const remote = createRemoteAdapter(config);
      if (remote) return remote;
      console.warn("[partecipazione] modalità live senza adapter: invii disattivati");
    }
    return createDisabledAdapter();
  }

  window.Participation = {
    CHOICES,
    SCENARIOS,
    ParticipationError,
    createService,
    createMockAdapter,
    createDisabledAdapter,
  };
})();

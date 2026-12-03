"use strict";

// How the participation sections (the poll #riaccendere and the
// contributions #contribuisci) behave. One setting, read by
// js/participation-service.js:
//
//   "auto"     -- "demo" on a local machine (js/environment.js: localhost,
//                 127.0.0.1, a file:// URL, a private network address);
//                 "disabled" anywhere published, Cloudflare previews
//                 included. The safe default: a prototype published by
//                 mistake shows closed sections, never fake votes.
//   "demo"     -- local machine only: everything simulated in the browser
//                 (mock adapter), fake latency, fake results labelled as
//                 such, nothing sent or stored. With ?scenario=... to try
//                 every state (or the demo bar, when demoBar is true).
//                 Published, it is ignored ("disabled"), and so are ?demo
//                 and ?scenario: no URL can turn the simulation on there.
//   "disabled" -- public page without a backend: the sections are there,
//                 sending is off, no results are shown.
//   "live"     -- the real poll API (/api/participation, or endpoint).
//                 Never written here by hand: the build sets it
//                 (MV_POLL_MODE=live python3 scripts/build.py), and
//                 refuses to on the production branch. No URL parameter
//                 can turn it on.
window.PARTICIPATION_CONFIG = {
  mode: "auto",
  // the "Prototipo · scenario" switcher at the bottom left, in demo mode only
  demoBar: false,
  // the full notices the forms and the poll link to. Documents of their
  // own (informative/), not part of the article, so they can be updated
  // apart and, later, live at the site root for every Milano Visibile
  // project: then only these two addresses change. `version` goes with
  // every contribution, to know which text the sender had in front of them.
  legal: {
    privacy: "informative/privacy.html",
    materiali: "informative/materiali.html",
    version: "bozza-2026-11-30",
  },
  // for "live": where the poll API answers (null: /api/participation, at
  // the root of the site, whatever subpath the page is under)
  endpoint: null,
};

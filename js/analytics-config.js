"use strict";

// How the analytics layer (js/analytics.js) behaves. Nothing here talks to
// a remote service: the only adapter today is the development one, which
// writes events to the console and, if asked, to a small debug panel.
//
//   mode
//     "auto"  -- "dev" when the page runs locally (localhost, 127.0.0.1,
//                a file:// URL) or the URL carries ?analytics=dev; "off"
//                anywhere else, so a published page measures nothing.
//     "dev"   -- events validated, logged to the console, kept in memory
//                (window.LuciAnalytics.log) and shown in the debug panel.
//     "off"   -- nothing is listened to or recorded.
//     later: "umami", "plausible"... once an adapter is written
//                (docs/analytics.md, "Collegare un provider").
//
//   debugPanel -- the on-page list of events, bottom right, in "dev" mode
//                 only. Also turned on by ?analytics-debug in the URL.
//   console    -- log each event to the console in "dev" mode.
window.ANALYTICS_CONFIG = {
  mode: "auto",
  debugPanel: false,
  console: true,
};

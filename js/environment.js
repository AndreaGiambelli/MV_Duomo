"use strict";

// Where the page runs: on a developer's machine, or published (Cloudflare
// Pages, its preview deployments, milanovisibile.com, anything else).
//
// Development tools -- the participation prototype (?demo, ?scenario), the
// analytics development mode (?analytics=dev, ?analytics-debug) and the
// storyboard's offline render (?render) -- exist only where this says
// local. A published page ignores every one of those parameters: no URL
// can turn on a simulation or a development mode online.
//
// Local means: a file:// page, localhost and *.localhost, 127.0.0.1, [::1],
// and a private network address (10.x, 172.16-31.x, 192.168.x: the same
// machine seen from a phone on the home network). Nothing published ever
// has one of those addresses.
window.LuciEnv = (function () {
  const host = location.hostname;
  const local =
    location.protocol === "file:" ||
    host === "" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1" ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host);
  // the URL's parameters, but only where they may change anything
  const params = local ? new URLSearchParams(location.search) : new URLSearchParams();
  return Object.freeze({ local, params });
})();

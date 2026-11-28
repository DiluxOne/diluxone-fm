// infra/site/: create-site.sh, bind-domain.sh and verify.sh, the public site's App Service app (issue #330), run
// against the fake az of tests/helpers/infra-stubs.mjs (webappAnswer), which keeps the app between runs.
import test from "node:test";
import assert from "node:assert/strict";
import { makeStubs } from "./helpers/infra-stubs.mjs";

const TOKEN = "feedtoken0123456789abcdef0123456789abcdef0123456789abcdef01234567";
const ENV = { FM_SITE_RG: "rg-web", FM_SITE_PLAN: "plan-linux", FM_SITE_APP: "diluxone-fm-site", FM_PUBLIC_FEED_TOKEN: TOKEN };
const APP = ENV.FM_SITE_APP;
const HOST = "radio.pablodiloreto.com";

type Stubs = ReturnType<typeof makeStubs>;

function stubs(t: test.TestContext) {
  const s = makeStubs();
  t.after(s.cleanup);
  return s;
}

// The calls that change something in Azure.
const changes = (calls: string[]) => calls.filter((c) => /^az webapp (?:.* )?(create|update|set|add|bind)( |$)/.test(c));
const app = (s: Stubs) => (s.state() as { webapps: Record<string, any> }).webapps[APP];

test("create-site.sh creates the app HTTPS only, with WebSockets, Node 26 LTS and always on, then changes nothing (C1)", (t) => {
  const s = stubs(t);
  s.setState((st: any) => (st.dnsReady = true));
  const first = s.run("site/create-site.sh", [], { env: ENV });
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const a = app(s);
  assert.ok(a, "the app exists");
  assert.equal(a.plan, "plan-linux");
  assert.equal(a.group, "rg-web");
  assert.equal(a.runtime, "NODE:26-lts");
  assert.equal(a.httpsOnly, true);
  assert.deepEqual(
    { ws: a.siteConfig.webSocketsEnabled, on: a.siteConfig.alwaysOn, fx: a.siteConfig.linuxFxVersion, tls: a.siteConfig.minTlsVersion, ftps: a.siteConfig.ftpsState, cmd: a.siteConfig.appCommandLine },
    { ws: true, on: true, fx: "NODE|26-lts", tls: "1.2", ftps: "Disabled", cmd: "npm start" },
  );
  assert.equal(a.settings.FM_PUBLIC_FEED_TOKEN, TOKEN, "the feed token is an app setting");
  // The domain: bound, with a managed certificate, SNI.
  assert.deepEqual(a.hostnames.find((h: any) => h.name === HOST), { name: HOST, sslState: "SniEnabled" });
  assert.ok(changes(s.calls()).length > 0);
  // The DNS records the maintainer adds by hand.
  assert.match(first.stdout, /CNAME\s+radio\s+.*diluxone-fm-site\.azurewebsites\.net/);
  assert.match(first.stdout, /TXT\s+asuid\.radio\s+.*0F1E2D3C4B5A6978/);

  s.reset();
  const second = s.run("site/create-site.sh", [], { env: ENV });
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.deepEqual(changes(s.calls()), [], "the second run creates, updates, sets, adds and binds nothing");
  assert.match(second.stdout, /CNAME\s+radio\s+/, "the records are printed in every run");
  assert.match(second.stdout, /TXT\s+asuid\.radio\s+/);

  for (const r of [first, second]) {
    assert.ok(!(r.stdout + r.stderr).includes(TOKEN), "the feed token never shows in the output");
  }
  assert.ok(!s.calls().join("\n").includes(TOKEN), "nor in any command line");
});

test("create-site.sh only fixes what differs on an existing app (C1)", (t) => {
  const s = stubs(t);
  s.setState((st: any) => (st.dnsReady = true));
  assert.equal(s.run("site/create-site.sh", [], { env: ENV }).status, 0);
  s.setState((st: any) => (st.webapps[APP].siteConfig.webSocketsEnabled = false));
  s.reset();
  const r = s.run("site/create-site.sh", [], { env: ENV });
  assert.equal(r.status, 0, r.stderr);
  const c = changes(s.calls());
  assert.equal(c.length, 1, c.join("\n"));
  assert.match(c[0], /^az webapp config set .*--web-sockets-enabled true/);
  assert.equal(app(s).siteConfig.webSocketsEnabled, true);
});

test("bind-domain.sh prints the records and asks to run again while the DNS is not there yet (C1)", (t) => {
  const s = stubs(t);
  const r = s.run("site/create-site.sh", [], { env: ENV });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /CNAME\s+radio\s+/);
  assert.match(r.stdout, /TXT\s+asuid\.radio\s+/);
  assert.match(r.stdout, /run again/i);
  assert.ok(!app(s).hostnames.some((h: any) => h.name === HOST));
  // With the records in, bind-domain.sh alone binds the host and its certificate.
  s.setState((st: any) => (st.dnsReady = true));
  const again = s.run("site/bind-domain.sh", [], { env: ENV });
  assert.equal(again.status, 0, again.stderr + again.stdout);
  assert.deepEqual(app(s).hostnames.find((h: any) => h.name === HOST), { name: HOST, sslState: "SniEnabled" });
});

test("create-site.sh refuses to start without the group or the plan, and never creates a plan (C1)", (t) => {
  const s = stubs(t);
  for (const missing of ["FM_SITE_RG", "FM_SITE_PLAN", "FM_SITE_APP"]) {
    const r = s.run("site/create-site.sh", [], { env: { ...ENV, [missing]: "" } });
    assert.notEqual(r.status, 0, missing);
    assert.match(r.stderr, new RegExp(missing));
  }
  assert.deepEqual(s.calls().filter((c) => c.startsWith("az ")), []);
});

test("create-site.sh refuses a feed token shorter than 32 characters and keeps one already set (C1)", (t) => {
  const s = stubs(t);
  const short = s.run("site/create-site.sh", [], { env: { ...ENV, FM_PUBLIC_FEED_TOKEN: "short" } });
  assert.notEqual(short.status, 0);
  assert.match(short.stderr, /FM_PUBLIC_FEED_TOKEN/);
  assert.equal(app(s), undefined, "nothing is created");
  assert.equal(s.run("site/create-site.sh", [], { env: ENV }).status, 0);
  // A later run without the token in the environment leaves the app's own as it is.
  s.reset();
  const r = s.run("site/create-site.sh", [], { env: { ...ENV, FM_PUBLIC_FEED_TOKEN: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(app(s).settings.FM_PUBLIC_FEED_TOKEN, TOKEN);
  assert.ok(!s.calls().some((c) => c.startsWith("az webapp config appsettings set")));
});

test("create-site.sh warns when no feed token is set anywhere, and the site then refuses every push (C1)", (t) => {
  const s = stubs(t);
  const r = s.run("site/create-site.sh", [], { env: { ...ENV, FM_PUBLIC_FEED_TOKEN: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /FM_PUBLIC_FEED_TOKEN.*(not set|missing)/i);
  assert.equal(app(s).settings.FM_PUBLIC_FEED_TOKEN, undefined);
});

test("create-site.sh stops on an az error that is not 'not found', creating nothing (C1)", (t) => {
  const s = stubs(t);
  s.setState((st: any) => (st.fail = ["az webapp show"]));
  const r = s.run("site/create-site.sh", [], { env: ENV });
  assert.notEqual(r.status, 0);
  assert.deepEqual(changes(s.calls()), []);
});

// A live app as verify.sh finds it after create-site.sh and the DNS: bound, certified and answering.
function live(t: test.TestContext) {
  const s = stubs(t);
  s.setState((st: any) => (st.dnsReady = true));
  assert.equal(s.run("site/create-site.sh", [], { env: ENV }).status, 0);
  s.setState((st: any) => {
    st.sitePages = {
      [`https://${HOST}/`]: { status: 200, body: "<h1>El sitio de DiluxOne FM está en camino</h1>" },
      [`https://${HOST}/healthz`]: { status: 200, body: '{"ok":true}' },
    };
  });
  s.reset();
  return s;
}

test("verify.sh passes on the live app: HTTPS only, WebSockets, Node 26, always on, its certificate and pages (C2)", (t) => {
  const s = live(t);
  const r = s.run("site/verify.sh", [], { env: ENV });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const what of ["HTTPS only", "WebSockets", "Node 26", "always on", "certificate", "placeholder", "healthz"]) {
    assert.match(r.stdout, new RegExp(`^ok: .*${what}`, "mi"), what);
  }
  assert.doesNotMatch(r.stdout, /^FAIL/m);
  assert.deepEqual(changes(s.calls()), [], "verify.sh only reads");
});

test("verify.sh fails on each thing the site lacks (C2)", (t) => {
  const cases: [string, (st: any) => void, RegExp][] = [
    ["HTTPS only", (st) => (st.webapps[APP].httpsOnly = false), /^FAIL: .*HTTPS only/m],
    ["WebSockets", (st) => (st.webapps[APP].siteConfig.webSocketsEnabled = false), /^FAIL: .*WebSockets/m],
    ["Node", (st) => (st.webapps[APP].siteConfig.linuxFxVersion = "NODE|22-lts"), /^FAIL: .*Node 26/m],
    ["always on", (st) => (st.webapps[APP].siteConfig.alwaysOn = false), /^FAIL: .*always on/m],
    ["no certificate", (st) => (st.webappCerts = []), /^FAIL: .*certificate/m],
    ["expiring certificate", (st) => (st.webappCerts[0].expirationDate = new Date(Date.now() + 3 * 86400e3).toISOString()), /^FAIL: .*certificate/m],
    ["not SNI", (st) => (st.webapps[APP].hostnames.find((h: any) => h.name === HOST).sslState = "Disabled"), /^FAIL: .*certificate/m],
    ["page down", (st) => (st.sitePages[`https://${HOST}/`].status = 503), /^FAIL: .*placeholder/m],
    ["not the placeholder", (st) => (st.sitePages[`https://${HOST}/`].body = "Hello"), /^FAIL: .*placeholder/m],
    ["health down", (st) => (st.sitePages[`https://${HOST}/healthz`].status = 500), /^FAIL: .*healthz/m],
    ["no DNS", (st) => (st.sitePages = { [`https://other.example/`]: { status: 200, body: "" } }), /^FAIL: .*placeholder/m],
  ];
  for (const [name, breakIt, expected] of cases) {
    const s = live(t);
    s.setState(breakIt);
    const r = s.run("site/verify.sh", [], { env: ENV });
    assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, expected, name);
  }
});

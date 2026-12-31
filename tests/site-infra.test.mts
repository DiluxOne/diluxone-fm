// infra/site/: create-site.sh, bind-domain.sh and verify.sh, the public site's App Service app (issue #330), run
// against the fake az of tests/helpers/infra-stubs.mjs (webappAnswer), which keeps the app between runs.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
      [`https://${HOST}/`]: { status: 200, body: "<title>Dilo Radio · Música y Contenido con IA</title>" },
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
  for (const what of ["HTTPS only", "WebSockets", "Node 26", "always on", "certificate", "Dilo Radio page", "healthz"]) {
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
    ["page down", (st) => (st.sitePages[`https://${HOST}/`].status = 503), /^FAIL: .*Dilo Radio page/m],
    ["not the radio's page", (st) => (st.sitePages[`https://${HOST}/`].body = "Hello"), /^FAIL: .*Dilo Radio page/m],
    ["health down", (st) => (st.sitePages[`https://${HOST}/healthz`].status = 500), /^FAIL: .*healthz/m],
    ["no DNS", (st) => (st.sitePages = { [`https://other.example/`]: { status: 200, body: "" } }), /^FAIL: .*Dilo Radio page/m],
  ];
  for (const [name, breakIt, expected] of cases) {
    const s = live(t);
    s.setState(breakIt);
    const r = s.run("site/verify.sh", [], { env: ENV });
    assert.equal(r.status, 1, `${name}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, expected, name);
  }
});

// C4: .github/workflows/site.yml, the site's deploy. The autopilot cannot push a workflow, so a maintainer adds it from
// the pull request's description. Its absence fails these checks on an assertion, never a skip or a file error.
// FM_SITE_WORKFLOW points them at another copy.
const WORKFLOW = process.env.FM_SITE_WORKFLOW || fileURLToPath(new URL("../.github/workflows/site.yml", import.meta.url));
const workflow = () => {
  assert.ok(existsSync(WORKFLOW), "the site's deploy workflow .github/workflows/site.yml exists (C4)");
  return readFileSync(WORKFLOW, "utf8");
};

// A step's lines, from its `- ` line to the next step at the same indent.
function step(text: string, marker: RegExp): string {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => marker.test(l));
  assert.ok(at >= 0, `a step matches ${marker}`);
  let start = at;
  while (start > 0 && !/^\s*- /.test(lines[start])) start--;
  const indent = lines[start].search(/-/);
  let end = start + 1;
  while (end < lines.length && !(lines[end].trim() && lines[end].search(/\S/) <= indent)) end++;
  return lines.slice(start, end).join("\n");
}

// The `run: |` block of a step, unindented.
function runBlock(stepText: string): string {
  const lines = stepText.split("\n");
  const at = lines.findIndex((l) => /^\s*run: \|\s*$/.test(l));
  assert.ok(at >= 0, "the step has a run block");
  const body = lines.slice(at + 1);
  const indent = body.find((l) => l.trim())!.search(/\S/);
  return body.map((l) => l.slice(indent)).join("\n");
}

test("the site workflow deploys site/ on a push to main that changes it, with the publish profile (C4)", () => {
  const w = workflow();
  const on = w.match(/^on:\n((?:[ \t]+.*\n|\n)*)/m)?.[1] ?? "";
  assert.match(on, /^\s{2}push:\s*$/m, "it runs on push");
  assert.match(on, /branches:\s*\[\s*["']?main["']?\s*\]/, "only on main");
  assert.match(on, /paths:\s*\[\s*["']site\/\*\*["']\s*\]/, "only when site/ changes");
  assert.doesNotMatch(on, /pull_request/, "never on a pull request, which would reach the secrets");
  assert.match(w, /^permissions:\n\s+contents: read\s*$/m, "the token only reads");
  assert.match(w, /^concurrency:/m);
  assert.match(w, /node-version: ["']?26["']?\s*$/m, "Node 26");
  const deploy = step(w, /uses: azure\/webapps-deploy@/);
  assert.match(deploy, /publish-profile: \$\{\{ secrets\.FM_SITE_PUBLISH_PROFILE \}\}/);
  assert.match(deploy, /app-name: \$\{\{ vars\.FM_SITE_APP \}\}/);
  assert.match(deploy, /package: site\s*$/m);
  assert.ok(w.indexOf("node --test tests/site.test.mts") >= 0 && w.indexOf("node --test tests/site.test.mts") < w.indexOf(deploy), "the site's tests run before the deploy");
  assert.ok(w.indexOf(step(w, /id: health/)) > w.indexOf(deploy), "the health check runs after the deploy");
});

test("the site workflow pins every action by its commit SHA (C4)", () => {
  const uses = [...workflow().matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map((m) => m[1]);
  assert.ok(uses.length >= 3, "checkout, setup-node and the deploy");
  for (const u of uses) assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${u} is pinned by SHA`);
});

test("the site workflow's health step passes on a 200 from /healthz and fails the job otherwise (C4)", (t) => {
  const script = runBlock(step(workflow(), /id: health/));
  assert.match(script, /https:\/\/\$FM_SITE_HOST\/healthz/);
  const dir = mkdtempSync(join(tmpdir(), "site-health-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const curl = join(dir, "curl");
  // The fake curl answers the codes in $CODES, one per call; it logs the URL it was asked.
  writeFileSync(
    curl,
    '#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in https://*) echo "$a" >> "$LOG";; esac; done\n' +
      'n=$(wc -l < "$LOG"); code=$(echo "$CODES" | cut -d" " -f"$n"); [ -n "$code" ] || code=503; printf %s "$code"\n',
  );
  chmodSync(curl, 0o755);
  const run = (codes: string) => {
    const log = join(dir, `log-${codes.replace(/ /g, "-")}`);
    writeFileSync(log, "");
    const r = spawnSync("bash", ["-e", "-c", script], {
      env: { PATH: `${dir}:${process.env.PATH}`, FM_SITE_HOST: HOST, HEALTH_WAIT: "0", CODES: codes, LOG: log },
      encoding: "utf8",
    });
    return { status: r.status, calls: readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
  };
  const ok = run("200");
  assert.equal(ok.status, 0);
  assert.deepEqual(ok.calls, [`https://${HOST}/healthz`]);
  const late = run("503 000 200");
  assert.equal(late.status, 0, "it retries while the app starts");
  assert.equal(late.calls.length, 3);
  const down = run("503");
  assert.notEqual(down.status, 0, "a health route that never answers 200 fails the job");
  assert.ok(down.calls.length > 1 && down.calls.length <= 30, "a bounded number of tries");
});

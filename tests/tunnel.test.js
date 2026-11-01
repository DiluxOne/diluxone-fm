const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "infra", "tunnel.sh");
const HOST = "fm.example.com";
const TOKEN = "cf-test-token-1234";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TUNNEL_ID = "6ff42ae2-765d-4adf-8112-31c55c1551ef";
const AUD = "3f1a2b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f70";

// A stub of the Cloudflare API over a JSON state file: the Access applications, their policies and the team.
// Every call is recorded as { method, path, body, auth }.
const CURL = `#!/usr/bin/env node
const fs = require("node:fs");
const [state, calls] = [process.env.STUB_STATE, process.env.STUB_CURL_CALLS];
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const stdin = args.includes("@-") ? fs.readFileSync(0, "utf8") : "";
const auth = (stdin.match(/^Authorization: Bearer (.*)$/m) || [])[1];
const method = opt("-X") || "GET";
const url = new URL(args[args.length - 1]);
const body = opt("--data") ? JSON.parse(opt("--data")) : undefined;
const route = url.pathname.replace("/client/v4/accounts/${ACCOUNT}", "");
fs.appendFileSync(calls, JSON.stringify({ method, path: route, body, auth: auth === "${TOKEN}" }) + "\\n");
const s = JSON.parse(fs.readFileSync(state, "utf8"));
const say = (result) => { fs.writeFileSync(state, JSON.stringify(s)); process.stdout.write(JSON.stringify({ success: true, errors: [], result })); };
// Lists are paginated like Cloudflare's: per_page asked for, capped at the stub's page size, and result_info.
const list = (all) => {
  const size = Math.min(Number(url.searchParams.get("per_page")) || 20, Number(process.env.STUB_PAGE_SIZE) || 20);
  const page = Number(url.searchParams.get("page")) || 1;
  const result = all.slice((page - 1) * size, page * size);
  process.stdout.write(JSON.stringify({ success: true, errors: [], result,
    result_info: { page, per_page: size, count: result.length, total_count: all.length, total_pages: Math.max(1, Math.ceil(all.length / size)) } }));
};
if (auth !== "${TOKEN}" || !url.pathname.startsWith("/client/v4/accounts/${ACCOUNT}/")) {
  process.stdout.write(JSON.stringify({ success: false, errors: [{ message: "Authentication error" }] }));
  process.exit(22);
}
let m;
if (method === "GET" && route === "/access/organizations") say(s.org);
else if (method === "GET" && route === "/access/apps") list(s.apps);
else if (method === "POST" && route === "/access/apps") {
  const app = { ...body, id: "app-" + (s.apps.length + 1), aud: "${AUD}" };
  s.apps.push(app); s.policies[app.id] = []; say(app);
} else if (method === "PUT" && (m = route.match(/^\\/access\\/apps\\/([^/]+)$/))) {
  const app = s.apps.find((a) => a.id === m[1]); Object.assign(app, body); say(app);
} else if ((m = route.match(/^\\/access\\/apps\\/([^/]+)\\/policies(?:\\/([^/]+))?$/))) {
  const policies = s.policies[m[1]];
  if (method === "GET") list(policies);
  else if (method === "POST") { const p = { ...body, id: "pol-" + Date.now() + policies.length }; policies.push(p); say(p); }
  else if (method === "PUT") { const p = policies.find((x) => x.id === m[2]); Object.assign(p, body); say(p); }
  else if (method === "DELETE") { s.policies[m[1]] = policies.filter((x) => x.id !== m[2]); say({ id: m[2] }); }
} else { process.stdout.write(JSON.stringify({ success: false, errors: [{ message: "no route " + route }] })); }
`;

// A stub of cloudflared: its tunnels in a JSON file, credentials and the service unit written under the root.
const CLOUDFLARED = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_CLOUDFLARED_CALLS, args.join(" ") + "\\n");
const file = process.env.STUB_TUNNELS;
const tunnels = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
const rest = args[0] === "tunnel" ? args.slice(3) : args.slice(2);
if (args[0] === "tunnel" && args[1] !== "--origincert") process.exit(2);
const [cmd] = rest;
if (cmd === "list") process.stdout.write(JSON.stringify(tunnels));
else if (cmd === "create") { tunnels.push({ id: "${TUNNEL_ID}", name: rest[1] }); fs.writeFileSync(file, JSON.stringify(tunnels)); }
else if (cmd === "token") fs.writeFileSync(rest[2], "{}");
else if (cmd === "route") {}
else if (args.includes("service")) {
  const unit = path.join(process.env.FM_PROVISION_ROOT, "etc/systemd/system/cloudflared.service");
  fs.mkdirSync(path.dirname(unit), { recursive: true });
  fs.writeFileSync(unit, "[Unit]\\n");
} else process.exit(2);
`;

// A temporary root with the login's cert, the three stubs on PATH and the call logs.
function sandbox({ cert = true, secrets, apps = [], policies = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-tunnel-"));
  const root = path.join(dir, "root");
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin, { recursive: true });
  if (cert) {
    fs.mkdirSync(path.join(root, "root/.cloudflared"), { recursive: true });
    fs.writeFileSync(path.join(root, "root/.cloudflared/cert.pem"), "cert");
  }
  if (secrets !== undefined) {
    fs.mkdirSync(path.join(root, "etc/diluxone"), { recursive: true });
    fs.writeFileSync(path.join(root, "etc/diluxone/secrets.env"), secrets, { mode: 0o600 });
  }
  const files = {
    state: path.join(dir, "cf-state.json"),
    tunnels: path.join(dir, "tunnels.json"),
    curl: path.join(dir, "curl.calls"),
    cloudflared: path.join(dir, "cloudflared.calls"),
    systemctl: path.join(dir, "systemctl.calls"),
  };
  fs.writeFileSync(files.state, JSON.stringify({ org: { auth_domain: "diluxone.cloudflareaccess.com" }, apps, policies }));
  fs.writeFileSync(path.join(bin, "curl"), CURL, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "cloudflared"), CLOUDFLARED, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "systemctl"), `#!/bin/sh\necho "$*" >> "${files.systemctl}"\n`, { mode: 0o755 });
  const run = (args, env = {}) => {
    const r = spawnSync("bash", [SCRIPT, ...args], {
      env: {
        ...process.env,
        FM_PROVISION_ROOT: root,
        PATH: `${bin}:${process.env.PATH}`,
        CLOUDFLARE_API_TOKEN: TOKEN,
        CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
        STUB_STATE: files.state,
        STUB_TUNNELS: files.tunnels,
        STUB_CURL_CALLS: files.curl,
        STUB_CLOUDFLARED_CALLS: files.cloudflared,
        ...env,
      },
      encoding: "utf8",
    });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : []);
  const reset = () => [files.curl, files.cloudflared, files.systemctl].forEach((f) => fs.rmSync(f, { force: true }));
  return {
    dir, root, run, reset,
    curl: () => lines(files.curl).map((l) => JSON.parse(l)),
    cloudflared: () => lines(files.cloudflared),
    systemctl: () => lines(files.systemctl),
    state: () => JSON.parse(fs.readFileSync(files.state, "utf8")),
    read: (rel) => fs.readFileSync(path.join(root, rel), "utf8"),
    mode: (rel) => fs.statSync(path.join(root, rel)).mode & 0o777,
  };
}

const ok = (r) => assert.equal(r.status, 0, r.out);

test("tunnel.sh creates the Access application for the hostname with an allow policy for the given emails, and routes the hostname to the control center (C1)", (t) => {
  const box = sandbox({ secrets: "ANTHROPIC_API_KEY=sk-keep-me\n" });
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  const r = box.run([HOST, "Dilo@Example.com", "pablo@example.com"]);
  ok(r);

  // Every API call carries the token, through stdin, and the token is never printed.
  const calls = box.curl();
  assert.ok(calls.length > 0 && calls.every((c) => c.auth));
  assert.ok(!r.out.includes(TOKEN) && !r.out.includes(AUD), "a secret in the output");
  const created = calls.find((c) => c.method === "POST" && c.path === "/access/apps");
  assert.deepEqual(created.body, { name: "DiluxOne FM control center", domain: HOST, type: "self_hosted", session_duration: "24h" });
  const policy = calls.find((c) => c.method === "POST" && c.path === "/access/apps/app-1/policies");
  assert.equal(policy.body.decision, "allow");
  assert.deepEqual(policy.body.include, [{ email: { email: "dilo@example.com" } }, { email: { email: "pablo@example.com" } }]);

  // The tunnel: created, its credentials at mode 600, the hostname routed and the ingress to 127.0.0.1:8083.
  const cf = box.cloudflared();
  assert.ok(cf.some((c) => /^tunnel --origincert \S+\/root\/\.cloudflared\/cert\.pem create diluxone-fm$/.test(c)), cf.join("\n"));
  assert.ok(cf.some((c) => c.endsWith(`route dns diluxone-fm ${HOST}`)));
  assert.ok(cf.some((c) => c.endsWith("service install")));
  assert.equal(box.mode(`etc/cloudflared/${TUNNEL_ID}.json`), 0o600);
  const config = box.read("etc/cloudflared/config.yml");
  assert.match(config, new RegExp(`^tunnel: ${TUNNEL_ID}$`, "m"));
  assert.match(config, new RegExp(`^credentials-file: /etc/cloudflared/${TUNNEL_ID}\\.json$`, "m"));
  assert.match(config, new RegExp(`- hostname: ${HOST.replace(/\./g, "\\.")}\\n\\s+service: http://127\\.0\\.0\\.1:8083\\n`));
  assert.doesNotMatch(config, /<[A-Z_]+>/);

  // The keys the admin guard needs, other lines kept, mode 600; fm-control restarts for them.
  const secrets = box.read("etc/diluxone/secrets.env");
  assert.match(secrets, /^ANTHROPIC_API_KEY=sk-keep-me$/m);
  assert.match(secrets, /^FM_CF_ACCESS_TEAM_DOMAIN=diluxone\.cloudflareaccess\.com$/m);
  assert.match(secrets, new RegExp(`^FM_CF_ACCESS_AUD=${AUD}$`, "m"));
  assert.match(secrets, new RegExp(`^FM_PUBLIC_ORIGIN=https://${HOST.replace(/\./g, "\\.")}$`, "m"));
  assert.equal(box.mode("etc/diluxone/secrets.env"), 0o600);
  assert.ok(box.systemctl().includes("restart fm-control"));
  // The service was just installed: it starts with the new config, no restart of cloudflared.
  assert.ok(!box.systemctl().includes("restart cloudflared"));
});

test("tunnel.sh refuses without the login's cert, the API token, a hostname or a valid email (C1)", (t) => {
  const box = sandbox({ cert: false });
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  const noCert = box.run([HOST, "dilo@example.com"]);
  assert.notEqual(noCert.status, 0);
  assert.match(noCert.out, /cloudflared tunnel login/);
  const full = sandbox();
  t.after(() => fs.rmSync(full.dir, { recursive: true, force: true }));
  assert.match(full.run([HOST, "dilo@example.com"], { CLOUDFLARE_API_TOKEN: "" }).out, /CLOUDFLARE_API_TOKEN is missing/);
  assert.match(full.run([HOST]).out, /usage/);
  assert.match(full.run(["fm.example.com\nservice: x", "dilo@example.com"]).out, /not a hostname/);
  assert.match(full.run([HOST, "dilo@example.com\n- x"]).out, /not an email/);
  assert.deepEqual(full.curl(), []);
  assert.ok(!fs.existsSync(path.join(full.root, "etc/cloudflared/config.yml")));
});

test("README explains how to run tunnel.sh, add or remove a person, and the manual checks on the VM (C1)", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "infra", "README.md"), "utf8");
  for (const s of ["infra/tunnel.sh", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "cloudflared tunnel login", "FM_CF_ACCESS_TEAM_DOMAIN", "FM_CF_ACCESS_AUD", "FM_PUBLIC_ORIGIN", "/api/config"]) {
    assert.ok(readme.includes(s), s);
  }
  assert.match(readme, /add or remove a person/i);
});

test("tunnel.sh lets in exactly the given emails: removing one updates the policy, other policies go (C2)", (t) => {
  const box = sandbox();
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  ok(box.run([HOST, "dilo@example.com", "pablo@example.com", "dilo@example.com"]));
  const include = () => box.state().policies["app-1"].map((p) => ({ decision: p.decision, include: p.include, exclude: p.exclude, require: p.require }));
  assert.deepEqual(include(), [{ decision: "allow", include: [{ email: { email: "dilo@example.com" } }, { email: { email: "pablo@example.com" } }], exclude: [], require: [] }]);

  box.reset();
  ok(box.run([HOST, "dilo@example.com"]));
  const updates = box.curl().filter((c) => c.method !== "GET");
  assert.deepEqual(updates.map((c) => `${c.method} ${c.path.replace(/pol-\d+/, "pol")}`), ["PUT /access/apps/app-1/policies/pol"]);
  assert.deepEqual(include(), [{ decision: "allow", include: [{ email: { email: "dilo@example.com" } }], exclude: [], require: [] }]);

  // A policy added by hand in the dashboard (another allow, or anyone) is removed, and a changed one put back.
  const s = box.state();
  s.policies["app-1"][0].include.push({ everyone: {} });
  s.policies["app-1"].push({ id: "pol-extra", decision: "allow", include: [{ email_domain: { domain: "example.com" } }] });
  fs.writeFileSync(path.join(box.dir, "cf-state.json"), JSON.stringify(s));
  box.reset();
  ok(box.run([HOST, "dilo@example.com"]));
  assert.deepEqual(box.curl().filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path.replace(/pol-\d+/, "pol")}`),
    ["DELETE /access/apps/app-1/policies/pol-extra", "PUT /access/apps/app-1/policies/pol"]);
  assert.deepEqual(include(), [{ decision: "allow", include: [{ email: { email: "dilo@example.com" } }], exclude: [], require: [] }]);
  // A changed list touches neither the tunnel nor the secrets.
  assert.deepEqual(box.systemctl(), []);
});

test("tunnel.sh requires Access on the ingress and answers 404 for anything else (C2)", (t) => {
  const box = sandbox();
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  ok(box.run([HOST, "dilo@example.com"]));
  const config = box.read("etc/cloudflared/config.yml");
  const ingress = config.slice(config.indexOf("ingress:"));
  assert.match(ingress, /originRequest:\n\s+(#.*\n\s+)*access:\n\s+required: true\n\s+teamName: diluxone\n\s+audTag:\n\s+- 3f1a2b/);
  assert.match(ingress, new RegExp(`audTag:\\n\\s+- ${AUD}\\n`));
  // Exactly two rules: the hostname, and the catch-all last.
  const rules = ingress.split("\n").filter((l) => /^ {2}- /.test(l));
  assert.deepEqual(rules, [`  - hostname: ${HOST}`, "  - service: http_status:404"]);
  assert.doesNotMatch(config, /127\.0\.0\.1:808[01]/);
});

// Every file under the root, with its content, mode and modification time.
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const st = fs.statSync(p);
        out[path.relative(root, p)] = { text: fs.readFileSync(p, "utf8"), mode: st.mode, mtime: st.mtimeMs };
      }
    }
  };
  walk(root);
  return out;
}

test("tunnel.sh run twice: the second run creates, updates and restarts nothing, leaves the files unchanged and exits 0 (C4)", (t) => {
  const box = sandbox({ secrets: "ANTHROPIC_API_KEY=sk-keep-me\n" });
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  const args = [HOST, "dilo@example.com", "pablo@example.com"];
  ok(box.run(args));
  const before = snapshot(box.root);
  const state = box.state();
  box.reset();

  const second = box.run(args);
  assert.equal(second.status, 0, second.out);
  assert.deepEqual(box.curl().filter((c) => c.method !== "GET"), [], "an API change on the second run");
  assert.deepEqual(box.cloudflared().filter((c) => !/ list --output json --name diluxone-fm$/.test(c)), [], "a cloudflared change on the second run");
  assert.deepEqual(box.systemctl(), [], "a restart on the second run");
  assert.deepEqual(snapshot(box.root), before);
  assert.deepEqual(box.state(), state);
  for (const line of second.out.trim().split("\n")) assert.match(line, /up to date|reused|installed$/, line);

  // The same list in another order or case is the same policy.
  box.reset();
  ok(box.run([HOST, "Pablo@example.com", "dilo@example.com"]));
  assert.deepEqual(box.curl().filter((c) => c.method !== "GET"), []);
  assert.deepEqual(snapshot(box.root), before);
});

test("tunnel.sh puts back what drifted: a changed config restarts cloudflared, a changed key restarts fm-control (C4)", (t) => {
  const box = sandbox({ secrets: "ANTHROPIC_API_KEY=sk-keep-me\n" });
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  ok(box.run([HOST, "dilo@example.com"]));
  const config = box.read("etc/cloudflared/config.yml");
  const secrets = box.read("etc/diluxone/secrets.env");

  fs.writeFileSync(path.join(box.root, "etc/cloudflared/config.yml"), "tunnel: other\n");
  fs.writeFileSync(path.join(box.root, "etc/diluxone/secrets.env"), `${secrets}FM_CF_ACCESS_AUD=stale\n`);
  fs.chmodSync(path.join(box.root, "etc/diluxone/secrets.env"), 0o644);
  box.reset();
  ok(box.run([HOST, "dilo@example.com"]));
  assert.equal(box.read("etc/cloudflared/config.yml"), config);
  assert.equal(box.read("etc/diluxone/secrets.env"), secrets);
  assert.equal(box.mode("etc/diluxone/secrets.env"), 0o600);
  assert.deepEqual(box.systemctl(), ["restart cloudflared", "is-active --quiet fm-control", "restart fm-control"]);
  assert.ok(box.cloudflared().some((c) => c.endsWith(`route dns diluxone-fm ${HOST}`)));
});

test("tunnel.sh reads every page of the Access applications and policies: an application on page 2 is reused, not created again (C4)", (t) => {
  // Other applications fill the first pages; this hostname's application, with two policies, comes last.
  const others = Array.from({ length: 5 }, (_, i) => ({ id: `other-${i}`, name: `Other ${i}`, domain: `app${i}.example.com`, type: "self_hosted", session_duration: "24h", aud: "ab" }));
  const ours = { id: "app-ours", name: "DiluxOne FM control center", domain: HOST, type: "self_hosted", session_duration: "24h", aud: AUD };
  const policy = (id, email) => ({ id, name: "Allowed emails", decision: "allow", precedence: 1, include: [{ email: { email } }], exclude: [], require: [] });
  const box = sandbox({ apps: [...others, ours], policies: { "app-ours": [policy("pol-1", "dilo@example.com"), policy("pol-2", "x@example.com"), policy("pol-3", "y@example.com")] } });
  t.after(() => fs.rmSync(box.dir, { recursive: true, force: true }));
  const r = box.run([HOST, "dilo@example.com"], { STUB_PAGE_SIZE: "2" });
  ok(r);
  assert.match(r.out, /access: application up to date/);
  const gets = box.curl().filter((c) => c.method === "GET" && c.path === "/access/apps");
  assert.equal(gets.length, 3, "one read per page");
  assert.deepEqual(box.curl().filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`),
    ["DELETE /access/apps/app-ours/policies/pol-2", "DELETE /access/apps/app-ours/policies/pol-3"]);
  assert.equal(box.state().apps.length, 6);
});

// Fake system commands for the infra/ scripts' tests: az, apt-get, dpkg-query, systemctl, loginctl, useradd,
// id, gpasswd, git, npm, npx, node, curl (and the public site's pages), chown, stat, apparmor_parser, ss, sudo, and for the home target (WSL2)
// ffmpeg (pushes and one-frame grabs), powercfg.exe, cmd.exe, wslpath and tailscale.exe; az also plays App Service
// (az webapp ..., webappAnswer) for infra/site/. Each one is a shell shim
// that runs this file with its own name; they log every call to calls.log and keep their state in state.json,
// in a temporary directory, so a test can run a script twice and see exactly what it did.
//
// state().fail lists call prefixes that exit 1, to test what a script does when a command breaks.
//
// git clone and fetch behave like the private repository: they ask $GIT_ASKPASS for the password and fail with git's
// "Authentication failed" unless it answers state().repoToken; state().git records, per call, the GIT_ASKPASS path
// and whether the token showed up in the helper's file, an argument or an environment value. seedToken(stubs) writes a
// secrets.env with FM_REPO_TOKEN set and gives the stubs the same token.
//
// For infra/deploy.sh (#584): flock (state().flockBusy makes it time out), systemd-run (the backup), runuser (runs the
// rest of its command), ffmpeg's volumedetect read (state().ffmpeg.peak, the max_volume it prints; null: the read
// fails), git show <sha>:infra/provision.sh (a fake provision.sh that logs "provision <args>" to calls.log and writes
// the commit it was given to .fm-deployed; a sha in state().provisionFails exits 1, one in state().stationCommits names
// the stations' templates) and git log -1 --format=%s
// (state().titles[sha]). makeStubs({ commands: ["sleep"] }) adds a sleep that returns at once.
//
// makeStubs() gives { dir, root, bin, run(script, args, opts), calls(), stats(), state(), setState(fn), reset(), cleanup() }.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const REPO = path.resolve(path.dirname(SELF), "..", "..");
// What NodeSource's nodejs package is, per major (the fake apt-get installs it after the fake curl fetched its setup).
const NODESOURCE = { 22: "v22.18.0", 26: "v26.13.1" };

const COMMANDS = ["flock", "systemd-run", "runuser", "az", "apt-get", "dpkg-query", "systemctl", "loginctl", "useradd", "id", "gpasswd", "git", "npm", "npx", "node", "curl", "chown", "stat", "apparmor_parser", "ss", "sudo", "ffmpeg", "powercfg.exe", "cmd.exe", "wslpath", "tailscale.exe"];
export const REMOTE_COMMIT = "1111111111111111111111111111111111111111";
export const PUBLIC_IP = "20.30.40.50";
// A fake fine-grained token for the tests' secrets.env: one plain word, so no scanner reads it as a real one.
export const REPO_TOKEN = "repo-token-for-the-tests-0001";
// The keys provision.sh creates secrets.env with, FM_REPO_TOKEN first.
export const SECRET_KEYS = ["FM_REPO_TOKEN", "ANTHROPIC_API_KEY", "YT_STREAM_KEY", "YT_CLIENT_ID", "YT_CLIENT_SECRET", "YT_REFRESH_TOKEN", "FM_CF_ACCESS_TEAM_DOMAIN", "FM_CF_ACCESS_AUD"];

// secrets.env as provision.sh creates it, with FM_REPO_TOKEN filled in, and the stubs' private repo answering to it.
export function seedToken(stubs, token = REPO_TOKEN) {
  const file = path.join(stubs.root, "etc/diluxone/secrets.env");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines = ["# DiluxOne FM secrets: fill in on the VM, then restart the fm-* services (infra/README.md).", ...SECRET_KEYS.map((k) => `${k}=${k === "FM_REPO_TOKEN" ? token : ""}`)];
  fs.writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
  stubs.setState((s) => (s.repoToken = token));
  return token;
}

const fresh = () => ({
  az: {}, // "<kind> <name>" -> the flags it was created with
  packages: [],
  node: "",
  users: {}, // name -> groups
  units: {}, // name -> { enabled, active }
  mainPids: {}, // unit -> its MainPID, what systemctl show -p MainPID --value prints (0 when missing)
  owners: {}, // path -> "user:group"
  remote: { main: REMOTE_COMMIT },
  heads: {}, // clone dir -> commit
  ss: [],
  sudo: "User diluxone is not allowed to run sudo on vm-fm.",
  ffmpeg: { speed: "1.00", connect: true, crop: "1280:720:0:0" }, // the speed ffmpeg keeps on the line, whether it reaches the ingest, and the page in an x11grab frame as W:H:X:Y ("black": no page; null: the grab fails)
  powercfg: { sleep: 0, hibernate: 0, locale: "en" }, // seconds on AC before Windows sleeps or hibernates; 0 is never, null hides the setting (Windows hides "Hibernate after" while hibernate is off); locale "es" prints Spanish labels
  tailscaleServe: {}, // what `tailscale.exe serve status --json` prints
  httpStatus: "403", // what `curl -w '%{http_code}'` prints
  youtube: null, // the channel behind FM_YOUTUBE_TOKEN_URL and FM_YOUTUBE_API_BASE (youtubeAnswer); null: no fake
  repoToken: null, // the token the private repo answers to; null: none does
  git: [], // per clone or fetch: { call, askpass (its path), helperHoldsToken, tokenInArgs, tokenInEnv }
  fail: [], // calls that start with one of these exit 1, as a broken command or an outage would
  webapps: {}, // App Service apps by name (webappAnswer): { group, plan, httpsOnly, siteConfig, settings, hostnames, certs, ... }
  dnsReady: false, // whether the site's DNS records exist: az webapp config hostname add fails until they do
  sitePages: {}, // URL -> { status, body }: what the fake curl answers for the public site (infra/site/verify.sh)
});

// The fake provision.sh git show hands deploy.sh: it logs its arguments and records the commit it deployed.
export const FAKE_PROVISION = [
  "#!/usr/bin/env bash",
  'echo "provision $*" >>"$FM_STUB_DIR/calls.log"',
  'sha=""',
  'while [[ $# -gt 0 ]]; do if [[ "$1" == --deploy ]]; then sha="$2"; shift; fi; shift; done',
  'printf "commit %s\\n" "$sha" >"$FM_PROVISION_ROOT/opt/diluxone/.fm-deployed"',
].join("\n") + "\n";

export function makeStubs(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-infra-"));
  const root = path.join(dir, "root");
  const bin = path.join(dir, "bin");
  fs.mkdirSync(root);
  fs.mkdirSync(bin);
  // systemd runs as PID 1, as on the VM and on a WSL2 with systemd=true (provision.sh --home checks it).
  fs.mkdirSync(path.join(root, "run", "systemd", "system"), { recursive: true });
  for (const name of [...COMMANDS, ...(opts.commands || [])]) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${SELF}" ${name} "$@"\n`, { mode: 0o755 });
  }
  const statePath = path.join(dir, "state.json");
  const callsPath = path.join(dir, "calls.log");
  fs.writeFileSync(statePath, JSON.stringify(fresh()));
  const state = () => JSON.parse(fs.readFileSync(statePath, "utf8"));
  const env = (extra = {}) => ({
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FM_STUB_DIR: dir,
    FM_STUB_REPO: REPO,
    FM_PROVISION_ROOT: root,
    ...extra,
  });
  return {
    dir,
    root,
    bin,
    // Runs an infra script; { status, stdout, stderr }.
    run(script, args = [], opts = {}) {
      const r = spawnSync("bash", [path.join(REPO, "infra", script), ...args], { env: env(opts.env), encoding: "utf8", input: opts.input ?? "" });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    },
    // What stat answered, "<path> <answer>" per call: the mode a file had before the script set it.
    stats: () => (fs.existsSync(path.join(dir, "stat.log")) ? fs.readFileSync(path.join(dir, "stat.log"), "utf8").split("\n").filter(Boolean) : []),
    calls: () => (fs.existsSync(callsPath) ? fs.readFileSync(callsPath, "utf8").split("\n").filter(Boolean) : []),
    reset: () => fs.rmSync(callsPath, { force: true }),
    state,
    setState(fn) {
      const s = state();
      fn(s);
      fs.writeFileSync(statePath, JSON.stringify(s));
    },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

// --- the stub side: `node infra-stubs.mjs <command> <args...>` -------------------------------------------------

// The fake Google and YouTube behind curl. yt is state().youtube: { refreshToken, accessToken, streams: [{ id, title,
// key }], broadcasts: [{ id, title, status: "upcoming" | "active", boundStreamId? }], requests }. The token request
// is the form on stdin, and answers only to the refresh token; an API request is answered only with the access token
// in the "Authorization: Bearer" header on stdin. Each request goes to yt.requests as { url, auth }. null is a
// refusal (curl -f's error 22).
function youtubeAnswer(yt, url, stdin, apiPath) {
  yt.requests ||= [];
  if (apiPath === null) {
    const form = new URLSearchParams(stdin.trim());
    const ok = form.get("grant_type") === "refresh_token" && form.get("refresh_token") === yt.refreshToken && Boolean(form.get("client_id")) && Boolean(form.get("client_secret"));
    yt.requests.push({ url, auth: ok });
    return ok ? { access_token: yt.accessToken, token_type: "Bearer", expires_in: 3599 } : null;
  }
  const auth = stdin.split(/\r?\n/).includes(`Authorization: Bearer ${yt.accessToken}`);
  yt.requests.push({ url, auth });
  if (!auth) return null;
  const query = new URL(url).searchParams;
  if (apiPath.startsWith("/liveStreams?")) {
    return { items: yt.streams.map((x) => ({ id: x.id, snippet: { title: x.title }, cdn: { ingestionInfo: { streamName: x.key, ingestionAddress: "rtmp://a.rtmp.youtube.com/live2" } } })) };
  }
  if (apiPath.startsWith("/liveBroadcasts?")) {
    const status = query.get("broadcastStatus");
    return {
      items: yt.broadcasts
        .filter((b) => b.status === status)
        .map((b) => ({ id: b.id, snippet: { title: b.title }, contentDetails: b.boundStreamId ? { boundStreamId: b.boundStreamId } : {} })),
    };
  }
  return null;
}

// A tiny JMESPath for the az --query the infra/site scripts use: a dotted path, "[].field" and "[?key=='value'].field".
function jmes(value, query) {
  const filter = query.match(/^\[\?(\w+)=='([^']*)'\](?:\.(\w+))?$/);
  if (filter) return (value || []).filter((x) => String(x[filter[1]]) === filter[2]).map((x) => (filter[3] ? x[filter[3]] : x));
  const each = query.match(/^\[\]\.(\w+)$/);
  if (each) return (value || []).map((x) => x[each[1]]);
  return query.split(".").reduce((v, k) => (v == null ? undefined : v[k]), value);
}

// az --output tsv: one line per array item, nothing for null, and booleans as Python prints them (True/False), as
// the real az does.
function tsv(value) {
  if (value == null) return "";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (Array.isArray(value)) return value.map(tsv).join("\n");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

// The fake App Service behind `az webapp ...` (infra/site/): an app keeps its config, settings, hostnames and the
// group's managed certificates in state().webapps between runs. Returns the exit code, or null when not a webapp call.
function webappAnswer(s, args, opt, out, save) {
  if (args[0] !== "webapp") return null;
  const rest = args.slice(1);
  const firstFlag = rest.findIndex((a) => a.startsWith("-"));
  const cmd = (firstFlag < 0 ? rest : rest.slice(0, firstFlag)).join(" ");
  const name = opt("-n", "--name", "--webapp-name");
  const app = s.webapps[name];
  const answer = (value) => {
    const query = opt("--query");
    const v = query ? jmes(value, query) : value;
    out(opt("-o", "--output") === "tsv" ? tsv(v) : JSON.stringify(v));
    return 0;
  };
  const missing = () => {
    process.stderr.write(`(ResourceNotFound) The Resource 'Microsoft.Web/sites/${name}' under resource group '${opt("-g", "--resource-group")}' was not found.\n`);
    return 3;
  };
  if (cmd === "create") {
    s.webapps[name] = {
      group: opt("-g", "--resource-group"),
      plan: opt("-p", "--plan"),
      runtime: opt("--runtime", "-r"),
      httpsOnly: false,
      defaultHostName: `${name}.azurewebsites.net`,
      customDomainVerificationId: "0F1E2D3C4B5A69788796A5B4C3D2E1F00F1E2D3C4B5A69788796A5B4C3D2E1F0",
      siteConfig: { webSocketsEnabled: false, alwaysOn: false, linuxFxVersion: "NODE|26-lts", minTlsVersion: "1.2", ftpsState: "AllAllowed", appCommandLine: "" },
      settings: {},
      hostnames: [{ name: `${name}.azurewebsites.net`, sslState: "Disabled" }],
    };
    save();
    return 0;
  }
  // The group's managed certificates, listed without an app.
  const certs = (s.webappCerts ||= []);
  if (cmd === "config ssl list") return answer(certs.map((c) => ({ thumbprint: c.thumbprint, subjectName: c.subjectName, expirationDate: c.expirationDate, hostNames: [c.subjectName] })));
  if (!app) return missing();
  switch (cmd) {
    case "show":
      return answer({ name, httpsOnly: app.httpsOnly, defaultHostName: app.defaultHostName, customDomainVerificationId: app.customDomainVerificationId, siteConfig: app.siteConfig });
    case "update":
      if (opt("--https-only") !== undefined) app.httpsOnly = opt("--https-only") === "true";
      break;
    case "config show":
      return answer(app.siteConfig);
    case "config set": {
      const flag = { "--web-sockets-enabled": "webSocketsEnabled", "--always-on": "alwaysOn", "--min-tls-version": "minTlsVersion", "--ftps-state": "ftpsState", "--linux-fx-version": "linuxFxVersion", "--startup-file": "appCommandLine" };
      for (const [f, k] of Object.entries(flag)) {
        const v = opt(f);
        if (v !== undefined) app.siteConfig[k] = v === "true" ? true : v === "false" ? false : v;
      }
      break;
    }
    case "config appsettings list":
      return answer(Object.entries(app.settings).map(([k, value]) => ({ name: k, value, slotSetting: false })));
    case "config appsettings set": {
      const arg = opt("--settings");
      const pairs = arg.startsWith("@") ? JSON.parse(fs.readFileSync(arg.slice(1), "utf8")) : Object.fromEntries([arg.split(/=(.*)/s).slice(0, 2)]);
      if (Array.isArray(pairs)) for (const p of pairs) app.settings[p.name] = p.value;
      else Object.assign(app.settings, pairs);
      break;
    }
    case "config hostname list":
      return answer(app.hostnames.map((h) => ({ name: h.name, sslState: h.sslState })));
    case "config hostname add": {
      const host = opt("--hostname");
      if (!s.dnsReady) {
        process.stderr.write(`(BadRequest) A TXT record pointing from asuid.${host} to ${app.customDomainVerificationId} was not found.\n`);
        return 1;
      }
      app.hostnames.push({ name: host, sslState: "Disabled" });
      break;
    }
    case "config ssl create": {
      const host = opt("--hostname");
      if (!app.hostnames.some((h) => h.name === host)) {
        process.stderr.write(`(BadRequest) Hostname ${host} is not bound to ${name}.\n`);
        return 1;
      }
      const cert = { thumbprint: `THUMB${certs.length + 1}`.padEnd(40, "0"), subjectName: host, expirationDate: s.certExpiry || new Date(Date.now() + 180 * 86400e3).toISOString() };
      certs.push(cert);
      save();
      return answer(cert);
    }
    case "config ssl bind": {
      const cert = certs.find((c) => c.thumbprint === opt("--certificate-thumbprint"));
      if (!cert) return 1;
      const h = app.hostnames.find((x) => x.name === cert.subjectName);
      if (h) h.sslState = opt("--ssl-type") === "SNI" ? "SniEnabled" : "IpBasedEnabled";
      break;
    }
    default:
      return 0;
  }
  save();
  out("{}");
  return 0;
}

function stub(name, args) {
  const dir = process.env.FM_STUB_DIR;
  const statePath = path.join(dir, "state.json");
  const s = JSON.parse(fs.readFileSync(statePath, "utf8"));
  fs.appendFileSync(path.join(dir, "calls.log"), [name, ...args].join(" ") + "\n");
  const save = () => fs.writeFileSync(statePath, JSON.stringify(s));
  const out = (text) => process.stdout.write(text + "\n");
  const opt = (...names) => {
    for (const n of names) {
      const i = args.indexOf(n);
      if (i >= 0) return args[i + 1];
    }
    return undefined;
  };
  const root = process.env.FM_PROVISION_ROOT || "";
  const call = [name, ...args].join(" ");
  if (s.fail.some((prefix) => call.startsWith(prefix))) {
    process.stderr.write(`${name}: failed (stub)\n`);
    return 1;
  }
  switch (name) {
    case "az": {
      if (args[0] === "account") return 0;
      const web = webappAnswer(s, args, opt, out, save);
      if (web !== null) return web;
      const verbAt = args.findIndex((a) => ["show", "create", "update", "list", "delete"].includes(a));
      const kind = args.slice(0, verbAt).join(" ");
      const verb = args[verbAt];
      const key = `${kind} ${opt("-n", "--name")}`;
      if (verb === "list" && kind === "network nsg rule") {
        const nsg = opt("--nsg-name");
        for (const [k, v] of Object.entries(s.az)) {
          if (k.startsWith("network nsg rule ") && v["--nsg-name"] === nsg && v["--direction"] === "Inbound") out(k.slice("network nsg rule ".length));
        }
        return 0;
      }
      if (verb === "show") {
        const r = s.az[key];
        if (!r) {
          process.stderr.write(`(ResourceNotFound) ${key} was not found\n`);
          return 3;
        }
        const query = opt("--query");
        if (query === "ipAddress") out(PUBLIC_IP);
        else if (query === "sourceAddressPrefix") out(r["--source-address-prefixes"]);
        else if (query) out("");
        else out(JSON.stringify(r));
        return 0;
      }
      const flags = {};
      for (let i = verbAt + 1; i < args.length; i++) {
        if (args[i].startsWith("-")) flags[args[i]] = args[i + 1] !== undefined && !args[i + 1].startsWith("--") ? args[++i] : true;
      }
      if (verb === "create") s.az[key] = flags;
      else if (verb === "update") Object.assign(s.az[key], flags);
      else if (verb === "delete") delete s.az[key];
      save();
      return 0;
    }
    case "dpkg-query": {
      const pkg = args[args.length - 1];
      if (s.packages.includes(pkg)) {
        out("install ok installed");
        return 0;
      }
      process.stderr.write(`dpkg-query: no packages found matching ${pkg}\n`);
      return 1;
    }
    case "apt-get": {
      if (args.includes("install")) {
        for (const pkg of args.filter((a) => !a.startsWith("-") && a !== "install")) {
          if (!s.packages.includes(pkg)) s.packages.push(pkg);
          // NodeSource's repository installs the newest of the major its setup script added.
          if (pkg === "nodejs") s.node = NODESOURCE[s.nodeSource || "22"] || `v${s.nodeSource}.0.0`;
        }
        save();
      }
      return 0;
    }
    case "node": {
      if (!s.node) return 127;
      out(s.node);
      return 0;
    }
    case "curl": {
      const url = args.find((a) => /^https?:\/\//.test(a)) || "";
      const stdin = args.includes("@-") ? fs.readFileSync(0, "utf8") : "";
      const tokenUrl = process.env.FM_YOUTUBE_TOKEN_URL;
      const apiBase = process.env.FM_YOUTUBE_API_BASE;
      // Google's token endpoint and the YouTube Data API, from state().youtube (see youtubeAnswer).
      if (s.youtube && ((tokenUrl && url.startsWith(tokenUrl)) || (apiBase && url.startsWith(`${apiBase}/`)))) {
        const answer = youtubeAnswer(s.youtube, url, stdin, url.startsWith(`${apiBase}/`) ? url.slice(apiBase.length) : null);
        save();
        if (answer === null) {
          process.stderr.write(`curl: (22) The requested URL returned error: 401\n`);
          return 22;
        }
        out(JSON.stringify(answer));
        return 0;
      }
      const file = opt("-o");
      // The public site (state().sitePages): its body to -o (or stdout), its status for -w; a URL it does not know
      // fails as a name that does not resolve.
      if (url.startsWith("https://") && Object.keys(s.sitePages || {}).some((u) => new URL(u).host === new URL(url).host)) {
        const page = s.sitePages[url];
        if (!page) {
          process.stderr.write(`curl: (6) Could not resolve host\n`);
          return 6;
        }
        if (file && file !== "/dev/null") fs.writeFileSync(file, page.body);
        else if (!file) process.stdout.write(page.body);
        if (opt("-w")) process.stdout.write(String(page.status));
        return 0;
      }
      const nodeSource = url.match(/^https:\/\/deb\.nodesource\.com\/setup_(\d+)\.x$/);
      if (nodeSource) {
        s.nodeSource = nodeSource[1];
        save();
      }
      if (file) fs.writeFileSync(file, "#!/bin/sh\n# the NodeSource setup script\n");
      if (opt("-w")) process.stdout.write(s.httpStatus);
      return 0;
    }
    case "id": {
      const user = args[args.length - 1];
      if (!s.users[user]) {
        process.stderr.write(`id: '${user}': no such user\n`);
        return 1;
      }
      if (args.includes("-nG")) out(s.users[user].join(" "));
      else out("998");
      return 0;
    }
    case "useradd": {
      s.users[args[args.length - 1]] = [args[args.length - 1]];
      save();
      return 0;
    }
    case "gpasswd": {
      const [user, group] = [opt("-d"), args[args.length - 1]];
      s.users[user] = s.users[user].filter((g) => g !== group);
      save();
      return 0;
    }
    case "loginctl": {
      if (args[0] === "enable-linger") {
        const dir = path.join(root, "var/lib/systemd/linger");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, args[1]), "");
      }
      return 0;
    }
    case "chown": {
      const [owner, file] = args.slice(-2);
      s.owners[path.resolve(file)] = owner.includes(":") ? owner : `${owner}:${owner}`;
      save();
      return 0;
    }
    case "stat": {
      const [format, file] = [opt("-c"), args[args.length - 1]];
      let st;
      try {
        st = fs.lstatSync(file);
      } catch {
        process.stderr.write(`stat: cannot statx '${file}': No such file or directory\n`);
        return 1;
      }
      const owner = s.owners[path.resolve(file)] || `${os.userInfo().username}:${os.userInfo().username}`;
      const answer = format.replace("%a", (st.mode & 0o7777).toString(8)).replace("%U:%G", owner).replace("%Y", String(Math.floor(st.mtimeMs / 1000)));
      fs.appendFileSync(path.join(dir, "stat.log"), `${path.resolve(file)} ${answer}\n`);
      out(answer);
      return 0;
    }
    case "systemctl": {
      const units = args.filter((a) => !a.startsWith("-")).slice(1);
      const unit = (u) => (s.units[u] ||= { enabled: false, active: false });
      // systemctl show -p MainPID --value <unit>: state().mainPids[unit], 0 when it is not running.
      // systemctl show -p Environment --value <unit>: state().environments[unit] when set, else the Environment= lines
      // of the installed unit file, space-separated, as systemd prints them.
      if (args[0] === "show" && args.includes("Environment")) {
        const name = units[units.length - 1];
        const file = path.join(process.env.FM_PROVISION_ROOT || "/", "etc/systemd/system", name);
        const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("Environment=")).map((l) => l.slice("Environment=".length)) : [];
        out(s.environments?.[name] ?? lines.join(" "));
        return 0;
      }
      if (args[0] === "show") {
        out(String(s.mainPids?.[units[units.length - 1]] ?? 0));
        return 0;
      }
      if (args[0] === "is-enabled") return units.every((u) => unit(u).enabled) ? 0 : 1;
      if (args[0] === "is-active") return units.every((u) => unit(u).active) ? 0 : 3;
      if (args[0] === "enable") for (const u of units) Object.assign(unit(u), { enabled: true, active: args.includes("--now") || unit(u).active });
      if (args[0] === "restart" || args[0] === "start") for (const u of units) unit(u).active = true;
      if (args[0] === "stop") for (const u of units) unit(u).active = false;
      if (args[0] === "disable") for (const u of units) Object.assign(unit(u), { enabled: false, active: args.includes("--now") ? false : unit(u).active });
      save();
      return 0;
    }
    case "git": {
      let rest = args;
      while (rest[0] === "-c") rest = rest.slice(2);
      const cwd = rest[0] === "-C" ? rest[1] : process.cwd();
      if (rest[0] === "-C") rest = rest.slice(2);
      if (rest[0] === "clone" || rest[0] === "fetch") {
        // The private repository: git asks GIT_ASKPASS for the user and the password, and only the token gets in.
        const token = s.repoToken;
        const askpass = process.env.GIT_ASKPASS;
        const leaks = (v) => Boolean(token) && String(v).includes(token);
        const helper = askpass && fs.existsSync(askpass) ? fs.readFileSync(askpass, "utf8") : "";
        s.git.push({ call, askpass: askpass || "", helperHoldsToken: leaks(helper), tokenInArgs: args.some(leaks), tokenInEnv: Object.values(process.env).some(leaks) });
        save();
        if (!askpass) {
          process.stderr.write("fatal: could not read Username for 'https://github.com': terminal prompts disabled\n");
          return 128;
        }
        const ask = (prompt) => spawnSync(askpass, [prompt], { encoding: "utf8" }).stdout.replace(/\n$/, "");
        ask("Username for 'https://github.com': ");
        if (!token || ask("Password for 'https://x-access-token@github.com': ") !== token) {
          process.stderr.write("remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/DiluxOne/diluxone-fm/'\n");
          return 128;
        }
      }
      const checkout = (dest, commit) => {
        fs.mkdirSync(path.join(dest, ".git"), { recursive: true });
        fs.cpSync(path.join(process.env.FM_STUB_REPO, "infra"), path.join(dest, "infra"), { recursive: true });
        fs.copyFileSync(path.join(process.env.FM_STUB_REPO, "package.json"), path.join(dest, "package.json"));
        s.heads[path.resolve(dest)] = commit;
      };
      if (rest[0] === "clone") checkout(rest[rest.length - 1], s.remote.main);
      else if (rest[0] === "fetch") {
        const ref = rest[rest.length - 1];
        s.heads[`${path.resolve(cwd)} FETCH_HEAD`] = /^[0-9a-f]{40}$/.test(ref) ? ref : s.remote[ref];
      } else if (rest[0] === "show") {
        const [sha, file] = rest[1].split(":");
        if (file !== "infra/provision.sh") return 128;
        // A sha in state().stationCommits is a commit with the stations (#599): its provision.sh names the templates.
        const stations = (s.stationCommits || []).includes(sha) ? "# installs fm-stream@.service\n" : "";
        process.stdout.write((s.provisionFails || []).includes(sha) ? "#!/usr/bin/env bash\necho \"provision $*\" >>\"$FM_STUB_DIR/calls.log\"\nexit 1\n" : FAKE_PROVISION + stations);
        return 0;
      } else if (rest[0] === "log") out((s.titles || {})[rest[rest.length - 1]] ?? `title of ${rest[rest.length - 1].slice(0, 7)}`);
      else if (rest[0] === "rev-parse") out(rest[1] === "FETCH_HEAD" ? s.heads[`${path.resolve(cwd)} FETCH_HEAD`] : s.heads[path.resolve(cwd)]);
      else if (rest[0] === "checkout") checkout(cwd, rest[rest.length - 1]);
      save();
      return 0;
    }
    case "npm": {
      if (args[0] === "ci") fs.mkdirSync(path.join(process.cwd(), "node_modules"), { recursive: true });
      return 0;
    }
    case "npx": {
      const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
      fs.mkdirSync(path.join(browsers, "chromium-1200", "chrome-linux"), { recursive: true });
      fs.writeFileSync(path.join(browsers, "chromium-1200", "chrome-linux", "chrome"), "", { mode: 0o755 });
      return 0;
    }
    case "ss": {
      for (const line of s.ss) out(line);
      return 0;
    }
    case "tailscale.exe": {
      out(JSON.stringify(s.tailscaleServe, null, 2));
      return 0;
    }
    case "sudo": {
      out(s.sudo);
      return 0;
    }
    case "flock":
      return s.flockBusy ? 1 : 0;
    case "runuser": {
      const at = args.indexOf("--");
      const r = spawnSync(args[at + 1], args.slice(at + 2), { stdio: "inherit" });
      return r.status ?? 1;
    }
    case "ffmpeg": {
      // The deploy's health read (#584): volumedetect's max_volume on stderr, as ffmpeg prints it.
      if (args.includes("volumedetect")) {
        const peak = s.ffmpeg.peak === undefined ? "-14.2" : s.ffmpeg.peak;
        if (peak === null) {
          process.stderr.write("[in#0 @ 0x5580] Error opening input: Connection refused\n");
          return 1;
        }
        process.stderr.write(`[Parsed_volumedetect_0 @ 0x5581] mean_volume: -30.1 dB\n[Parsed_volumedetect_0 @ 0x5581] max_volume: ${peak} dB\n`);
        return 0;
      }
      // One frame of the display through a cropdetect on each band the filter graph crops (crop=W:H:X:Y,cropdetect@name):
      // the page (state().ffmpeg.crop, W:H:X:Y of the frame) as that band sees it, on stderr as ffmpeg prints it at
      // -loglevel info; a band with no page in it, or crop "black", prints cropdetect's negative crop for nothing found.
      if (args.includes("x11grab")) {
        const display = args[args.indexOf("-i") + 1];
        const crop = s.ffmpeg.crop === undefined ? "1280:720:0:0" : s.ffmpeg.crop;
        if (crop === null) {
          process.stderr.write(`[x11grab @ 0x5581] Cannot open display ${display}, error 1.\n[in#0 @ 0x5580] Error opening input: Input/output error\n`);
          return 1;
        }
        const [pw, ph, px, py] = crop === "black" ? [0, 0, 0, 0] : crop.split(":").map(Number);
        const graph = args[args.indexOf("-filter_complex") + 1] || "";
        for (const m of graph.matchAll(/crop=(\d+):(\d+):(\d+):(\d+),cropdetect@(\w+)=/g)) {
          const [bw, bh, bx, by] = m.slice(1, 5).map(Number);
          const x1 = Math.max(px, bx) - bx, x2 = Math.min(px + pw, bx + bw) - bx - 1;
          const y1 = Math.max(py, by) - by, y2 = Math.min(py + ph, by + bh) - by - 1;
          const found = x2 >= x1 && y2 >= y1;
          const [w, h, x, y] = found ? [x2 - x1 + 1, y2 - y1 + 1, x1, y1] : [2 - bw, 2 - bh, bw, bh];
          process.stderr.write(`[cropdetect@${m[5]} @ 0x5582] x1:${x1} x2:${x2} y1:${y1} y2:${y2} w:${w} h:${h} x:${x} y:${y} pts:0 t:0.000000 limit:8.000000 crop=${w}:${h}:${x}:${y}\n`);
        }
        return 0;
      }
      const url = args[args.length - 1];
      if (s.ffmpeg.connect === false) {
        process.stderr.write(`[tcp @ 0x5581] Connection to tcp://a.rtmp.youtube.com:1935 failed: Connection timed out\n[out#0/flv @ 0x5582] Error opening output ${url}: Connection timed out\n`);
        return 1;
      }
      out(`frame=300\nbitrate=3100.0kbits/s\nspeed=${s.ffmpeg.speed}x\nprogress=end`);
      return 0;
    }
    case "powercfg.exe": {
      const hex = (n) => "0x" + n.toString(16).padStart(8, "0");
      // The labels as an English or a Spanish Windows prints them: only the GUIDs and the values stay the same.
      const L = s.powercfg.locale === "es"
        ? { scheme: "GUID del plan de energía", subgroup: "GUID del subgrupo", setting: "GUID de configuración de energía", min: "Configuración mínima posible", max: "Configuración máxima posible", inc: "Incremento de configuraciones posibles", units: "Unidades de configuraciones posibles", ac: "Índice de configuración de corriente alterna actual", dc: "Índice de configuración de corriente continua actual", index: "Índice de configuración posible", friendly: "Nombre descriptivo de configuración posible", balanced: "Equilibrado", sleepGroup: "Suspender", sleep: "Suspender tras", hybrid: "Permitir suspensión híbrida", hibernate: "Hibernar tras", off: "Desactivado", seconds: "Segundos" }
        : { scheme: "Power Scheme GUID", subgroup: "Subgroup GUID", setting: "Power Setting GUID", min: "Minimum Possible Setting", max: "Maximum Possible Setting", inc: "Possible Settings increment", units: "Possible Settings units", ac: "Current AC Power Setting Index", dc: "Current DC Power Setting Index", index: "Possible Setting Index", friendly: "Possible Setting Friendly Name", balanced: "Balanced", sleepGroup: "Sleep", sleep: "Sleep after", hybrid: "Allow hybrid sleep", hibernate: "Hibernate after", off: "Off", seconds: "Seconds" };
      const setting = (guid, label, ac) =>
        ac === null ? [] : [`    ${L.setting}: ${guid}  (${label})`, `      ${L.min}:        0x00000000`, `      ${L.max}:        0xffffffff`, `      ${L.inc}:     0x00000001`, `      ${L.units}:         ${L.seconds}`, `    ${L.ac}: ${hex(ac)}`, `    ${L.dc}: 0x00000384`, ""];
      const text = [
        `${L.scheme}: 381b4222-f694-41f0-9685-ff5bb260df2e  (${L.balanced})`,
        `  ${L.subgroup}: 238c9fa8-0aad-41ed-83f4-97be242c8f20  (${L.sleepGroup})`,
        ...setting("29f6c1db-86da-48c5-9fdb-f2b67b1f44da", L.sleep, s.powercfg.sleep),
        `    ${L.setting}: 94ac6d29-73ce-41a6-809f-6363ba21b47e  (${L.hybrid})`,
        `      ${L.index}: 000`,
        `      ${L.friendly}: ${L.off}`,
        `    ${L.ac}: 0x00000001`,
        `    ${L.dc}: 0x00000001`,
        "",
        ...setting("9d7815a6-7ee4-497e-8888-515a05f02364", L.hibernate, s.powercfg.hibernate),
      ];
      process.stdout.write(text.join("\r\n") + "\r\n");
      return 0;
    }
    case "cmd.exe": {
      process.stdout.write("C:\\Users\\dilo\r\n");
      return 0;
    }
    case "wslpath": {
      out(path.join(dir, "winhome"));
      return 0;
    }
    default:
      return 0;
  }
}

if (process.argv[1] === SELF) process.exit(stub(process.argv[2], process.argv.slice(3)));

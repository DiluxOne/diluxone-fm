# infra

Scripts that set up the VM. Every one is idempotent: a second run changes nothing and exits 0, so running one again is always safe. `create-vm.sh` and `provision.sh` print what they changed and end with `changed: N`.

- `create-vm.sh`: the VM in Azure, with SSH open to one IP only (`docs/SPEC.md` 8).
- `provision.sh`: everything on the VM: packages, Node.js 26, Chromium, the `diluxone` user, `secrets.env`, the repo and the `fm-*` services (journald: 30 days and 1G at most). With `--home`, the same on a WSL2 Ubuntu at home ("Home trial: WSL2 on Windows", below).
- `systemd/fm-*.service`: the six services of `docs/SPEC.md` 4.3, installed by `provision.sh`; `stream.sh` is `fm-stream`'s command.
- `tunnel.sh`: the way into the control center, through Cloudflare Tunnel + Access (`docs/SPEC.md` 4.7).
- `cloudflared/config.yml`: the tunnel's config template, filled in by `tunnel.sh`.
- `container/`: the container target (#505, "Container: any machine with Docker", below): `supervisor.ts`, the image's init, `processes.ts`, its fixed process table, `healthcheck.ts`, the image's health check, and `seccomp-chromium.json`, the seccomp profile that lets Chromium keep its sandbox. The `Dockerfile`, `.dockerignore` and `compose.yaml` are at the repository's root.
- `site/create-site.sh`, `site/bind-domain.sh`, `site/verify.sh`: the public site's App Service app, its domain and its checks ("Sitio público (Azure App Service)", below).

## create-vm.sh: the VM

Runs on Dilo's laptop. It needs the Azure CLI logged in (`az login`) to an account with the "MVP 2026" subscription, the SSH public key (`~/.ssh/id_ed25519.pub`, or another one in `FM_SSH_KEY`) and the public IP SSH will come from (`curl -s https://ifconfig.me`).

```sh
infra/create-vm.sh <your-ip>
```

It selects "MVP 2026" and creates what is missing, in `eastus`: the resource group `rg-diluxone-fm`, the public IP `pip-fm`, the NSG `nsg-fm` with a single inbound rule `allow-ssh-dilo` (TCP 22 from `<your-ip>`, priority 100) and the VM `vm-fm` (`Standard_D2pls_v5`, Ubuntu 24.04 arm64, 32 GB StandardSSD, admin user `dilux`) on that NSG. Azure's default rules deny every other inbound connection from the internet, and any other inbound rule found on `nsg-fm` is deleted. It refuses anything that is not an IPv4 address (`/32` allowed) before calling `az`. At the end it prints the VM's public IP and the provision command to run next.

When your IP changes, run it again with the new one: the rule's source becomes that IP, the only one allowed.

To check by hand that only that IP reaches port 22:

```sh
az network nsg rule list -g rg-diluxone-fm --nsg-name nsg-fm -o table
```

It lists `allow-ssh-dilo` alone: `Inbound`, `Allow`, `Tcp`, destination port `22`, source your IP.

## provision.sh: everything on the VM

Runs on the VM as root, from the laptop, over the SSH that `create-vm.sh` opened (the key it installed, from the IP it allowed):

```sh
ssh dilux@<vm-ip> 'sudo bash -s' < infra/provision.sh            # main
ssh dilux@<vm-ip> 'sudo bash -s -- <ref>' < infra/provision.sh   # a branch, tag or commit
```

It does only what is missing or different:

1. the journald drop-in `/etc/systemd/journald.conf.d/diluxone.conf` (30 days, 1G), restarting journald when it changed;
2. the packages `xvfb pulseaudio ffmpeg jq git unattended-upgrades`, installing only the missing ones, and Node.js 26 from NodeSource when `node -v` is not v26.13.1 or a later 26 (no Node, Node 22 or an older 26 is moved to the newest 26.x). Not Claude Code: production runs the `api` engine (`docs/security/audit-2026-10.md`, F-16);
3. the `diluxone` system user, with no sudo (it is taken out of `sudo` or `admin` if found there) and with linger, and its data directory `/var/lib/diluxone` (mode 750, the data volume, `FM_DATA_DIR`);
4. `/etc/diluxone/secrets.env`, created only when missing, mode 600, owned by root, with the keys empty: `FM_REPO_TOKEN`, `ANTHROPIC_API_KEY`, `FM_CF_ACCESS_TEAM_DOMAIN`, `FM_CF_ACCESS_AUD`, `FM_SITE_INGEST_URL`, `FM_PUBLIC_FEED_TOKEN`. An existing file is never overwritten; its mode and owner are put back on every run;
5. the repo, cloned from GitHub into `/opt/diluxone/fm` (owned by root, read-only for the services) at the ref, with `FM_REPO_TOKEN` from `secrets.env` (the repository is private; "The secrets", below). While that key is empty, it stops here, before any git call, with a message naming it: fill it in and run `provision.sh` again. git gets the token only through a `GIT_ASKPASS` helper that reads the file when asked, in a root-only temporary directory removed when the run ends, with no credential store, so it is never on a command line, in an environment, in a remote URL or in the clone's `.git/config`. It runs `npm ci --omit=dev --ignore-scripts` when the commit changed (no native module to rebuild);
6. Playwright's Chromium (at the repo's `@playwright/test` version) in `/opt/diluxone/browsers`, linked as `/opt/diluxone/bin/chromium`, with an AppArmor profile that lets its sandbox use user namespaces (Ubuntu 24.04 restricts them);
7. the station's files (#599, "Stations", below): `/etc/diluxone/stations/<id>.env` and `<id>.secrets.env` for `mar-de-ajo`, or for the station `--station <id>` names; on the home target `mar-de-ajo`'s display is picked there when its env file is first written;
8. the runtime folder `/run/diluxone` (#504, `FM_RUN_DIR`: the watchdog's trigger files and Monitor's frame, never on the data volume), from the tmpfiles.d entry `infra/tmpfiles/diluxone.conf` installed as `/etc/tmpfiles.d/diluxone.conf` (mode 0750, owned by `diluxone`, made again at every boot) and created now when missing; trigger files left in `/var/lib/diluxone` by an older controller are removed;
9. `/etc/diluxone/deploy-state` (root, 644) gets the target (`target home` or `target vm`) for `deploy.sh`, and the pin is set or released ("Deploys", below). Run by hand it first takes `/run/fm-deploy.lock`, waiting up to 15 minutes for a deploy in progress;
10. the templates of `infra/systemd/` (`fm-<unit>@.service`, `fm-<step>-restart@.{path,service}`, `fm-deploy.*`) copied to `/etc/systemd/system/` when they differ (then `daemon-reload`), every station's instances (`fm-<unit>@<station>`, its three path units) enabled and started when they are not, and restarted when a template, the station's env file or the code changed since the last deploy that went through. The units from before the stations (`fm-xvfb.service` and the rest) are stopped, disabled and removed in the same run, and `mar-de-ajo`'s instances take over with the same display, sink, ports and frame. That deploy is recorded in `/opt/diluxone/.fm-deployed` (the commit, each unit's checksum and each station's env file's, never a secrets file's) only after the reload and every restart went through.

`fm-deploy.timer` is enabled with them and started once; `provision.sh` never starts a deploy itself.

A file that must be applied (the journald drop-in, the AppArmor profile) is taken back when applying it fails, so the next run writes and applies it again.

The services are system units that run as `diluxone`, all with `Restart=always` and `RestartSec=5`: systemd reads `secrets.env` as root and hands the values to the process, except `FM_REPO_TOKEN`, which `fm-round` and `fm-stream` unset (`UnsetEnvironment=`): only `provision.sh` uses it. Everything listens on `127.0.0.1` only: the scene on 8080, its WebSocket on 8081, the control center on 8083; Xvfb has no TCP and PulseAudio only a local socket.

| Service | What it runs | Depends on |
|---|---|---|
| `fm-xvfb@` | `Xvfb ${DISPLAY} -screen 0 1280x720x24 -nolisten tcp` (the station's display) | |
| `fm-audio@` | PulseAudio with the station's null sink (`fm` for `mar-de-ajo`), socket in its `FM_PULSE_DIR` (`/run/diluxone-pulse`) | |
| `fm-scene@` | `scripts/serve-scene.js` on 127.0.0.1:`FM_SCENE_PORT` (8080) | |
| `fm-browser@` | Chromium kiosk on the station's `FM_SCENE_URL` (`http://127.0.0.1:8080`) | fm-xvfb@, fm-audio@, fm-scene@ |
| `fm-stream` | `infra/stream.sh`: ffmpeg, to YouTube once `YT_STREAM_KEY` is set and to nowhere until then; what it sends comes from the station's `/run/diluxone/<station>/stream.json` (Administración > Al aire > Transmisión, #597), today's 720p30 when the file is missing or invalid, and `stream.sh --print-command` prints the command with the key masked | wants fm-browser (`Wants=`, not `Requires=`: stopping the browser never stops it; the music watchdog restarts both, see below) |
| `fm-round@` | `controller/control.ts` (production, `api` engine, data in `/var/lib/diluxone` for `mar-de-ajo`, `/var/lib/diluxone/stations/<id>` for another, the library shared) | fm-scene@ |

Each row is a template, run once per station as `<unit>@<station>` (the numbers in brackets are `mar-de-ajo`'s).

The music has its own watchdog (#347). The scene climbs a ladder while its music is silent (a new track at 2 s, a restart of its music engine 10 s later, a page reload 30 s after that, at most one every 10 minutes) and reports its music to the controller every 5 s. When the kiosk stays silent for 90 s, or reports nothing for 60 s while a scene is connected, the controller records a `high` event and writes `/run/diluxone/browser-restart`, at most once every 15 minutes. `fm-browser-restart.path` (enabled) watches that file (`PathModified=`) and starts `fm-browser-restart.service`, a root oneshot that runs only `systemctl restart fm-browser.service fm-stream.service`, at most 2 times in 15 minutes (`StartLimitIntervalSec=900`, `StartLimitBurst=2`). The stream restarts with the browser because a browser restart alone sends ffmpeg's PulseAudio timestamps backward ("Queue input is backward in time", "Non-monotonic DTS") and the live stutters until `fm-stream` restarts too; the page's own recoveries come first and never touch it. It never reads the file, so `diluxone` gains no other power and still has no sudo.

The page's report is the music inside Web Audio, so a sound lost between Chromium and PulseAudio still reads as playing (#359). The controller also measures what goes on air: each station's env file sets `PULSE_SERVER` and `FM_ONAIR_DEVICE` (`unix:/run/diluxone-pulse/native` and `fm.monitor` for `mar-de-ajo`), and every 30 s the controller runs one fixed `ffmpeg -f pulse -i fm.monitor -t 1` read (no shell, killed after 5 s) and keeps only its peak level. When every read for 60 s is below −70 dBFS (no waves either) while the page says it plays, it records a `high` `music_onair_restart` event and asks for a restart, under the same 15-minute limit, climbing a ladder (#414): `browser` first (the same trigger file), then, while the air is still silent at the next allowed restart, `audio` (`/run/diluxone/audio-restart`, watched by `fm-audio-restart.path`, whose root oneshot runs only `systemctl restart fm-audio.service fm-browser.service fm-stream.service`), then `stack` (`/run/diluxone/stack-restart`, `fm-stack-restart.path`, only `systemctl restart fm-xvfb.service fm-audio.service fm-browser.service fm-stream.service`, never `fm-scene`, which `fm-round` `Requires=`, so the controller and its ladder are never restarted), which repeats; each pair keeps the same start limit and never reads its file, and the event's `step` says which ran; the air audible again for 15 minutes without a break starts the ladder over at `browser`; when the page itself reports silent, the page's path above owns it. A failed read is "sin medición", never a silence. No new package or unit: ffmpeg is installed and `diluxone` already owns the PulseAudio socket. Inicio shows the level on air and the last restart.

The kiosk runs without `PULSE_LATENCY_MSEC` (#428). #414 set it to 120 ms in `fm-browser.service` for a loaded machine whose air went silent while the page played, but Chromium sets its own output buffer and ignores it: measured on the home target, the stream's buffer latency stayed at 43 ms with 120 set, and at 101 ms (the page's "playback" hint) with 250. The silence was the music graph costing the renderer's audio thread more than real time, so Chromium missed every audio callback while the page believed it played. The answer is in the page: the Audio quality setting (Administración, `settings.json` `audio`) trades sound for render cost, the page reports its render load and whether its audio context falls behind, and every watchdog's first step rebuilds the audio context before any restart. A drop-in made by hand for the latency, `/run/systemd/system/fm-browser.service.d/latency.conf`, does nothing: delete it.

The X display is set in one place: the station's env file (#599). `fm-xvfb@`, `fm-browser@` and `fm-stream@` read `DISPLAY` from `/etc/diluxone/stations/<id>.env`, and `stream.sh` grabs the display it is given (`${DISPLAY:-:99}`), never a fixed one. On the VM `mar-de-ajo` is on `:99`. On the home target `provision.sh --home` picks `mar-de-ajo`'s display when it first writes its env file: the one the old `/etc/diluxone/display.env` named (folded in, then that file is removed), else `:99` when it is free or the radio's own Xvfb holds it, else the first free one up to `:199`, naming the holder of `:99` ("display: :99 is held by Xvfb (pid 4242), the radio uses :100"). The env file is never rewritten afterwards, so the display stays; to move it, edit `DISPLAY=` in the file and run `provision.sh --home` again, which restarts that station's units. A new station takes the lowest display from `:100` that no station holds (and, at home, nothing else holds).

### Stations (#599)

One machine can run several radios. `sudo bash infra/provision.sh --station <id>` (with `--home` on the home target) adds one: its env file `/etc/diluxone/stations/<id>.env` (root, 644, never a secret) with the lowest free display from `:100`, the sink `fm-<id>`, its PulseAudio folder `/run/diluxone-pulse-<id>`, ports at the next step of 10 above the highest in use (8090, 8091 and 8093 for the second), its run folder `/run/diluxone/<id>/` and its frame there; its secrets file `/etc/diluxone/stations/<id>.secrets.env` (root, 600) with every key empty (`YT_STREAM_KEY`, `YT_TEST_STREAM_KEY`, `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`: fill them in, then run it again); its data folder `/var/lib/diluxone/stations/<id>/`; its tmpfiles lines; and its instances enabled. Run again it changes nothing: an env file is never rewritten. A station id is lowercase letters, digits and `-`, 32 at most. The first run of this version on a machine provisioned before moves the YouTube keys out of `secrets.env` into `stations/mar-de-ajo.secrets.env`, once (a file that exists is left alone), and `secrets.env` keeps only the shared ones. `--no-systemctl` writes every file and calls no systemctl (the tests). The library (`/var/lib/diluxone/library/`) is shared: each station's controller syncs it into the same folder, which is safe because a file is downloaded to a temporary name, checked and renamed, and a checked file is never downloaded again.

**Moving a machine to the stations, once, by hand.** `deploy.sh`'s on-air proof is read from the `deploy.sh` that was on air, and the one from before the stations asks for `fm-xvfb`, `fm-stream` and the rest by their old names, which the migration removes: it would find them stopped and roll back. So the first commit with the stations goes on air by hand: pin the radio where it is before it reaches main (`sudo bash infra/provision.sh <the commit on air>`), then, once it is in main, `sudo bash infra/provision.sh` (with `--home` on the home target), which migrates to the `@mar-de-ajo` instances and releases the pin; `sudo bash /opt/diluxone/fm/infra/verify.sh stations` then prints `ok mar-de-ajo`, and every later deploy checks each station.

A rollback by `deploy.sh` to a commit from before the stations (one whose `provision.sh` installs no template) stops and disables every station's `fm-*@<station>` instances first and copies the keys the migration moved into `stations/mar-de-ajo.secrets.env` back into `secrets.env` where it lacks them (never printed), so the old units that commit installs find the display, the sink, the ports and the stream key free; the stations' files stay, and the next deploy of a current commit migrates them again and takes the copied keys back out of `secrets.env` (only those whose value is the station's own). A hand `provision.sh <ref>` to such a commit does none of it: stop and disable the instances and copy the keys back yourself first.

## Deploys: main goes on air by itself

Every change that enters main reaches the radio on its own (#584). `fm-deploy.timer` (5 minutes after boot, then 5 minutes after each run, on the VM and the home target alike) starts `fm-deploy.service`, a root oneshot that runs one fixed command with no argument, `/opt/diluxone/fm/infra/deploy.sh`. The machine pulls: nothing reaches it from GitHub, and there is no new secret, port or inbound access. Each run:

1. takes `/run/fm-deploy.lock` (waiting up to 15 minutes while a hand `provision.sh` runs) and reads only root's own files: `/etc/diluxone/deploy-hold` (the pin), `/etc/diluxone/deploy-state` (the target, the commit deployed and when, the one before it, and the one a rollback refused; every value checked before it is used) and `/opt/diluxone/.fm-deployed` (the commit on air). It never reads a file the controller writes;
2. with a pin, deploys nothing and reports `held`;
3. fetches `origin/main` with `FM_REPO_TOKEN` through the same `GIT_ASKPASS` helper as `provision.sh` (`infra/lib/git-askpass.sh`); when main is the commit on air, or the commit a rollback refused, it does nothing and reports `unchanged`. Several commits that entered main since the last run go out as one deploy of the newest;
4. takes a backup of the data volume as `diluxone`, with the services' secrets for the export's secret check: `systemd-run --uid=diluxone ... /usr/bin/npm --prefix /opt/diluxone/fm run data:backup -- <short sha>` writes `/var/lib/diluxone/backups/pre-<short sha>.tar.gz` (600) and keeps the newest 5, none older than 14 days. It carries the records from the database `FM_DATABASE_URL` (or `FM_DATABASE_AUTH=entra`) names in `secrets.env`, as `database/<table>.jsonl` entries like `data:export` (#594); with no database configured or reachable it writes nothing and exits 1. The archive holds the security events (handles and excerpts, 30 days at most), so the export keeps only their last 15 days in it and leaves out the daily copies of the records (`backups/diluxone-*.jsonl.gz`, and the SQLite `*.db` ones from before #594, whose events would outlive 30 days inside it; a move with `data:export` still carries them), and the controller's daily job expires these archives as well, so none outlives its 14 days when main stays quiet; exports leave these archives out. A backup that fails stops the deploy with nothing provisioned;
5. runs that commit's own `provision.sh` (read from git into a root-only file) with the machine's target flag (`--home` or none) and `--deploy <commit>`, so only what changed restarts;
6. gives the radio 10 minutes to prove it is on air, reading every 30 s: the six `fm-*` services active (`systemctl is-active`), the on-air frame `/run/diluxone/onair/frame.jpg` younger than 30 s (its mtime, without following a link) and the music not silent (10 s of `fm.monitor`, the source `fm-stream` sends, read as `diluxone` with `ffmpeg -af volumedetect`: silent when the peak stays under −60 dBFS or the read fails). It passes once all three hold for 5 readings in a row (2 minutes) and reports `deployed`;
7. otherwise, or when `provision.sh` failed, it provisions the commit that was on air again, refuses the new one until main moves past it and reports `rolled_back`.

Each run writes `/run/diluxone/deploy-status.json` (the commit on air and its subject, the commit before it, when it was deployed, the run's time and result, the pin, and the commit a rollback refused, kept until main moves past it) through a new file and a rename; Inicio shows it in the "Despliegue" card (the refused commit for as long as it is refused), and the controller records a `high` `deploy_done` or `deploy_rolled_back` event (the commits and the time only) once per deploy, by its time, whatever the result of the run it reads it from, so a rollback read only after the next run is still recorded. The timer counts its 5 minutes from the end of each run (`OnUnitInactiveSec`), so a rollback's 10 minutes never make the next run start at once. `deploy.sh` logs to journald: commits, steps, durations and results, never a token. Read them with `journalctl -u fm-deploy`; `systemctl list-timers fm-deploy.timer` shows the next run.

A deploy goes out when it is ready: it may cut the stream for a few seconds and resets the open vote.

**Pin and unpin.** `provision.sh` run by hand with a ref other than `main` (a branch, a tag or a commit) pins the radio there: it writes the ref to `/etc/diluxone/deploy-hold` (root, 644), and `deploy.sh` deploys nothing while that file exists, so a branch that is not in main yet is never overwritten. Running `provision.sh` with `main`, or with no ref, removes it, and main deploys again at the next run:

```sh
sudo bash /opt/diluxone/fm/infra/provision.sh --home feat/123-something   # pin (home target; no --home on the VM)
sudo bash /opt/diluxone/fm/infra/provision.sh --home main                 # unpin
```

**Roll back by hand.** Pin the commit you want: `sudo bash /opt/diluxone/fm/infra/provision.sh [--home] <commit>`. It stays until you run it with `main`. To restore the data from before a deploy as well, stop the services and import the backup it took (`npm run data:import`, "Moving Dilo Radio to another host", below) into an empty data folder.

## The order, from nothing to on air

1. `infra/create-vm.sh <your-ip>` on the laptop.
2. `ssh dilux@<vm-ip> 'sudo bash -s' < infra/provision.sh`. The first time it creates `secrets.env` and stops for `FM_REPO_TOKEN`: fill that key in on the VM (`sudo nano /etc/diluxone/secrets.env`; how to create the token is in "The secrets", below), then run the same command again.
3. Create the live event and fill in the secrets on the VM ("Going live on YouTube", below); `tunnel.sh` writes the Cloudflare keys itself.
4. Restart the services so they read them: `sudo systemctl restart fm-round@mar-de-ajo fm-stream@mar-de-ajo`.
5. Check the VM: `sudo bash infra/verify.sh`, from `/opt/diluxone/fm` (below), then the live's checks.

## Going live on YouTube

The live is the channel's own: `fm-round` finds its chat with `liveBroadcasts.list` (`broadcastStatus=active`), which only returns the authorised channel's broadcasts, so the bot writes as the channel that streams. The channel's name may be any (the owner's personal channel too): the AI disclosure in the chat is the prefix `🤖 Dilo Radio (IA): ` that starts every reply the bot posts. Your own messages from that channel, without the prefix, show in the control center as yours and never vote.

### 1. The live event, once

In YouTube Studio > Create > Go live > Stream (the live stays the same one for every restart, so it is set up once):

- **Stream key**: a new key, "Reusable" (persistent), named `fm-vm`, at a fixed 720p30 resolution. Copy it for `YT_STREAM_KEY`.
- **Settings > Enable auto-start: on; Enable auto-stop: off.** With these, a restarted `fm-stream` (a crash, `kill`, a reboot) reconnects to the same live and it resumes on its own, without touching Studio.
- **Audience: "No, it's not made for kids".**
- **Visibility**: unlisted for the 4-hour test, public after.
- **Altered or synthetic content: yes** (the music and the texts are made with AI).
- **Title**: `Dilo Radio · Música y Contenido con IA desde Mar de Ajó`.
- **Description**, with the AI disclosure and the weather's CC BY attribution, both required:

  ```text
  Radio 24/7 desde una playa de Mar de Ajó dibujada con código, con Estelita.
  Esta música es creada con inteligencia artificial en tiempo real: la música, la escena y las respuestas del chat las genera una IA. El chat vota la música, las olas y lo que hace Estelita.
  Clima: Open-Meteo.com (https://open-meteo.com/), datos bajo licencia CC BY 4.0.
  ```

### 2. The secrets

`/etc/diluxone/secrets.env` (mode 600, root, created empty by `provision.sh`): `sudo nano /etc/diluxone/secrets.env`, one `KEY=value` per line, no quotes, never pasted anywhere else. The YouTube keys below (`YT_STREAM_KEY`, `YT_TEST_STREAM_KEY`, `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`) belong to the station (#599): they go in `/etc/diluxone/stations/mar-de-ajo.secrets.env` (mode 600, root, created by `provision.sh`), the rest in `secrets.env`.

| Key | Where it comes from |
|---|---|
| `YT_STREAM_KEY` | the reusable stream key of step 1 |
| `YT_CLIENT_ID`, `YT_CLIENT_SECRET` | Google Cloud console > APIs & Services: enable "YouTube Data API v3", then Credentials > Create credentials > OAuth client ID, type "Web application", with the authorised redirect URI `https://developers.google.com/oauthplayground` |
| `YT_REFRESH_TOKEN` | [OAuth 2.0 Playground](https://developers.google.com/oauthplayground): gear icon > "Use your own OAuth credentials" with the client above; scope `https://www.googleapis.com/auth/youtube.force-ssl`; "Authorize APIs" logged in as the channel (choose the radio's channel, not your personal one); "Exchange authorization code for tokens"; copy the refresh token |
| `ANTHROPIC_API_KEY` | console.anthropic.com > API keys. Production pays Claude by API, never with the subscription |
| `FM_REPO_TOKEN` | github.com > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token: resource owner **DiluxOne**, an expiration (90 days recommended), "Only select repositories" with `DiluxOne/diluxone-fm` alone, and under Repository permissions only **Contents: Read-only** (GitHub adds Metadata: Read-only by itself), nothing else. Before it expires, create a new one and replace the line. Only `provision.sh` reads it, to clone and fetch the private repository; the services never get it (`fm-round` and `fm-stream` unset it) |

While the OAuth consent screen is in "Testing", Google expires the refresh token after 7 days: publish it ("In production") before going on air.

### 3. Start the services

```sh
sudo systemctl restart fm-round@mar-de-ajo fm-stream@mar-de-ajo
systemctl status 'fm-*' --no-pager
journalctl -u fm-stream@mar-de-ajo -u fm-round@mar-de-ajo -n 50 --no-pager
```

All six show `active (running)`. `fm-stream` logs nothing while it streams well (ffmpeg only prints warnings), and no longer says `YT_STREAM_KEY is empty`. `fm-round` logs `youtube: live (stream)` once the live is on and it reads its chat.

If YouTube ends the broadcast while `fm-stream` keeps pushing (it did on 2026-12-10, after 16 days, #412), `fm-round` recreates it on its own: about 6 minutes into the wait, when `YT_STREAM_KEY`'s stream is pushing, it creates a broadcast with the last one's title, description, category, privacy and settings, binds it to that stream and, if auto-start has not fired 2 minutes later, writes `/run/diluxone/browser-restart`, so `fm-browser-restart.service` restarts the browser and the stream (a few seconds of music) and the reconnection starts the live. Inicio shows it as "Transmisión de YouTube": "Recreada" (a `high` `broadcast_recreated` event in Seguridad, with the old and new broadcast ids and whether the stream was reconnected), "No recreada" (`broadcast_recreate_refused`: one was already created in the last hour; it tries again once the hour is over, or create it by hand in YouTube Studio) or "Falló" (look at it in YouTube Studio). It never binds `YT_TEST_STREAM_KEY`'s stream and does nothing while the stream is not pushing, so stopping `fm-stream` is how to keep the radio off YouTube on purpose. Its log lines carry ids and reasons only (`youtube: broadcast recovery: ...`).

### 4. The acceptance checks

1. **On air in 2 minutes (C1).** From the restart of step 3, Studio's live control room shows "Excellent" or "Good" and the preview plays the beach with sound within 2 minutes. Stats for nerds on the watch page say `1280x720@30`.
2. **4 hours with no cut, CPU under 85% (C2).** Leave it running 4 hours. In Studio > the live > Stream health, there is no "No data" gap and no "stream ended". On the VM, during it, `pidstat -u -h 60 > /tmp/cpu.txt` (package `sysstat`), or `top -b -d 60 -n 240 | grep '^%Cpu' > /tmp/cpu.txt`, and check that the total stays under 85% (each line: 100 − idle).
3. **The chat moves the scene and the bot answers once (C3).** From another account, write "más olas" in the live chat. At the end of the pass (5 minutes at most) the scene changes (the waves rise, as far as the real weather lets them) and the radio writes one reply in the chat, starting with `🤖 Dilo Radio (IA): `.
4. **It comes back on its own (C4).** `sudo systemctl kill -s KILL fm-stream@mar-de-ajo`; systemd starts it again 5 s later, and the live resumes in Studio within a minute, without touching anything there (`journalctl -u fm-stream@mar-de-ajo` shows the restart).
5. **No key in the logs (C5).** Replace the placeholders with the values in `secrets.env` without echoing them, then search every service's log:

   ```sh
   sudo bash -c 'set -a; . /etc/diluxone/secrets.env; journalctl -u "fm-*" --no-pager | grep -cF -e "$YT_STREAM_KEY" -e "$ANTHROPIC_API_KEY" -e "$YT_CLIENT_SECRET" -e "$YT_REFRESH_TOKEN" -e "$FM_REPO_TOKEN"'
   ```

   It prints `0`.

### The 4-hour test

Recorded here (or on the issue) by whoever ran it.

| Date | Commit | Duration | Cuts (Stream health) | Peak sustained CPU | C1 | C3 | C4 | C5 | Who |
|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | |

## verify.sh: checking the VM

Runs on the VM as root, after provisioning:

```sh
sudo bash /opt/diluxone/fm/infra/verify.sh
```

It prints one `ok:` or `FAIL:` line per check and exits 1 when any failed. `verify.sh ports` (or `restart`, or `secrets`, or any other check below) runs only that check; with none it runs `stations restart display pointer ports secrets music deploy`. Every station in `STATIONS_DIR` (`/etc/diluxone/stations` by default) is checked; `SYSTEMCTL` names another systemctl (the tests). `verify.sh tailscale` is for the home target only and never part of the default run (below), and `verify.sh onair-frame` runs only when asked.

- **stations** (#599): for each station, `ok <station>` when its six `fm-*@<station>` services are active and its env file holds no secret, else one `FAIL <station>: fm-stream not active` line per unit that is not (and `FAIL <station>: <KEY> is a secret in <id>.env` naming the key, never its value), so a stopped stream names its station alone.
- **restart**: it kills each station's `fm-*@<station>` service's main process and expects systemd to bring it back, with a new PID, within 10 s. The stream drops for a few seconds while it runs: do it before going live.
- **display**: it grabs one frame of each station's display (`DISPLAY` in its env file, `:99` for `mar-de-ajo`) as `fm-stream` does, without the pointer, and runs ffmpeg's `cropdetect` on a band across its middle rows (the page's left and right edges) and one down its middle columns (top and bottom), so a browser bar across the top, which is not black, cannot hide the bars at the sides of the page it squeezed; it passes only when the page fills the whole 1280x720, and fails on a black frame (no page at all). It grabs again for up to 20 s while the page loads, and in the default run it comes after `restart`, so the frame is the one after `fm-browser` came back. A `FAIL` names the page's size and position and the edges with black bars, or that ffmpeg could not grab the display.
- **pointer**: the mouse pointer never goes on air (#369). With `fm-stream` running, it reads its main process's command line (`/proc/<MainPID>/cmdline`) and passes only when that process is ffmpeg grabbing the display with `-f x11grab` and `-draw_mouse 0` among the grab's own options (before its `-i`); while `fm-stream` is stopped (the home run's `upload` and `ingest` need it so), it reads the `stream.sh` its unit runs instead and says so. The command line holds the stream key: it is only tested, never printed. The scene hides its cursor too (`cursor: none` on air, outside the development tools).
- **onair-frame** (only when asked): Monitor's on-air picture (#392), each station's `FM_ONAIR_FRAME` (`/run/diluxone/onair/frame.jpg` for `mar-de-ajo`), exists and is younger than 10 s. `fm-stream@` gives `stream.sh` `FM_ONAIR_FRAME` from the station's env file; `stream.sh` creates its folder and `fm-stream@`'s `ExecStopPost` removes the frame when the stream stops, and ffmpeg writes one 640x360 JPEG of what it encodes every 2 s there; `fm-round.service` reads the same path and serves it behind the admin guard. A missing or old frame means the stream is down or stalled. It reads only the file's age, never the stream's command line.
- **ports**: `ss -tulnH` shows nothing listening outside `127.0.0.0/8` and `::1` except SSH on 22 (the DHCP client's UDP 68 on the VM's interface is a client, and allowed).
- **secrets**: `stat` shows `/etc/diluxone/secrets.env` as `600 root:root`, `diluxone` is in neither `sudo` nor `admin`, and `sudo -l -U diluxone` says it may not run sudo.
- **music**: each station's `fm-browser-restart@<station>.path`, `fm-audio-restart@<station>.path` and `fm-stack-restart@<station>.path` are enabled and active, each installed template service runs only its fixed restart of its own station's units within its start limit (`fm-browser-restart@.service` only `systemctl restart fm-browser@%i.service fm-stream@%i.service`), the installed `fm-stream.service` only `Wants=` the browser, the installed `fm-round.service` carries `PULSE_SERVER` and `FM_ONAIR_DEVICE=fm.monitor` (the on-air read, #359).
- **deploy**: `fm-deploy.timer` is enabled and active, 5 minutes after boot and 5 minutes after each run (`OnBootSec`, `OnUnitInactiveSec`), and the installed `fm-deploy.service` runs only `infra/deploy.sh` (#584).

On the home target, `verify.sh home` runs `keepalive bindings upload ingest display pointer ports secrets music deploy` instead, with `ports` allowing no SSH either (see "Home trial: WSL2 on Windows"):

- **keepalive**: the Windows `.wslconfig` (found through `cmd.exe` and `wslpath`; `cmd.exe` and `powercfg.exe` come from `PATH`, else from `/mnt/c/Windows/System32`, since `sudo` drops the Windows directories from `PATH`; set `FM_WINDIR` when Windows is not on `C:`) has `vmIdleTimeout=-1` under `[wsl2]`, and `powercfg.exe /query SCHEME_CURRENT SUB_SLEEP` shows sleep and hibernate on AC at 0 (never); it finds them by their GUIDs, so a Windows in Spanish or any other language reads the same, and a hidden "Hibernate after" (Windows hides it while hibernate is off) counts as no hibernate. It only reads them; each `FAIL` names the fix.
- **bindings**: before any push, it asks the YouTube Data API which stream each upcoming and active broadcast is bound to, with `YT_CLIENT_ID`, `YT_CLIENT_SECRET` and `YT_REFRESH_TOKEN` from `secrets.env` and `stations/mar-de-ajo.secrets.env` (read as data; the form and the access token reach `curl` on its stdin, never on a command line). It fails, naming the broadcast by title and id, when one is bound to `YT_TEST_STREAM_KEY`'s stream (the test push would go out on it as a public live), and when one is bound to any stream but `YT_STREAM_KEY`'s. It also fails when a credential is empty, Google refuses the token, the API does not answer, or either key is not among the channel's streams (credentials of another channel, or a deleted key). It passes with the count of broadcasts on `YT_STREAM_KEY`'s stream, or with "no broadcast bound yet" before the live event exists. To fix a binding: YouTube Studio > Go live > Manage, open the broadcast, and in its stream settings pick the live's key (the one in `YT_STREAM_KEY`), never `fm-test`. The keys are only compared, never printed.
- **ingest**: ffmpeg pushes a 10-second test pattern at the output's settings (720p30 H.264 3000 kbps, keyframe every 2 s, AAC 128 kbps) to `rtmp://a.rtmp.youtube.com/live2/<YT_TEST_STREAM_KEY>` and must connect and run to the end.
- **upload**: the same push at 1.5 times the output (4700 kbps with the audio) for 20 s must keep ffmpeg at real time: at least 0.97x, since with `-re` it never reads more than 1.00x and a good line may read 0.99x; under it, it prints the kbps it reached against the 3128 kbps the output needs.

Both pushes use `YT_TEST_STREAM_KEY`, never the live's key (auto-start is on there, so a push would start the broadcast): they fail when it is empty or equal to `YT_STREAM_KEY`, and while `fm-stream` is active (its own 3 Mbps would skew the measure), and they push only once **bindings** passed in the same run (run alone, `verify.sh ingest` runs it first); otherwise they print `skipped: bindings failed` and push nothing. A key that no live event uses can still be bound to one in YouTube Studio, which is what **bindings** catches. The key never shows in what they print (`live2/***`).

## Moving Dilo Radio to another host

Dilo Radio keeps everything it must carry to another host (an App Service-like host, a container platform or a VM) in one folder, the data volume `FM_DATA_DIR` (#504): `settings.json`, `library/` (the tracks' files, `<sha256>.mp3` in one flat folder; their rows are in the records since #596), `stats/`, `backups/`, `youtube-chat.json`, and the `bench/` and `eval/` outputs. Nothing else is data: the watchdog's trigger files and Monitor's frame live in the machine's runtime folder `FM_RUN_DIR` (`/run/diluxone`), and the secrets come from the environment (`/etc/diluxone/secrets.env` on the VM and at home), never from the volume. The records are not on the volume either (#594): they live in PostgreSQL ("The records' database", below).

**What the volume must support.** Block storage (a disk attached to the host) is the safe choice. A file share works when a file written to it can be synced, renamed and read back. The controller checks it on every start: it refuses a folder that is missing, read-only or where a short probe cannot write, sync, rename and read back a file of its own, with the reason in one log line (`{"dataDir":"refused",...}`), and exits 1. It never creates a folder `FM_DATA_DIR` names, so mount the volume first.

**Steps.**

1. On the old host, take the archive while the radio runs (the database copy is consistent while it writes), as the service user and with the services' own secrets in its environment, so the secret check below has their values to look for: `sudo systemd-run --uid=diluxone --pipe --wait --collect -p EnvironmentFile=/etc/diluxone/secrets.env -E FM_DATA_DIR=/var/lib/diluxone /usr/bin/npm --prefix /opt/diluxone/fm run data:export -- /tmp/dilofm.tar.gz` (systemd reads `secrets.env` as root and hands it only to that process; `npm` goes by its absolute path, where NodeSource's `nodejs` installs it, so the transient unit's own `PATH` does not matter; a plain `sudo -u diluxone` would run the check with no secret to compare). It writes one `.tar.gz` (list it with `tar tzf`), never inside the volume and never over an existing file. It leaves out `secrets.env`, `.env*`, keys, the dev site's token folder, the transient files of a write in progress (`*.tmp`, `*.lock`) and the volume's `lost+found`, and it stops with no archive when a file it would add holds the value of a secret set in the environment, naming only the file: remove that value from the file and run it again. A file that changes or goes away while it reads stops it the same way: run it again.
2. Treat the archive like the database: it holds the records' security events (handles and excerpts, 30 days at most) and the backups. Copy it to the new host over SSH, never to a public place, and delete it once the import went through.
3. On the new host, mount the volume (empty) and set `FM_DATA_DIR` to it, `FM_RUN_DIR` to a local folder the service user can write (`/run/diluxone` with the tmpfiles entry above), and the secrets in its own environment: they are set there, never copied in the archive.
4. Restore: `FM_DATA_DIR=<the volume> npm run data:import -- dilofm.tar.gz`. It refuses a folder that is not empty (exit 1; the `lost+found` folder a freshly formatted volume holds at its root does not count, and stays), a missing archive, any entry outside the target, links, devices and any file whose bytes differ from the archive's manifest; it writes files at 600 and folders at 700 and runs the start-up check on the result. A failure midway leaves a partial folder: empty it and import again.
5. Start the services and check Inicio: the same settings, records and library (Sala de escucha > Temas nuevos).

## The records' database (PostgreSQL)

The records (passes, tracks, Claude calls, the daily summary, security events, the audit and the rest; `controller/storage.ts`) live in PostgreSQL (#594), every row under its station (`FM_STATION_ID`, `mar-de-ajo` by default; a station that is not on record is added at start). The controller connects, runs `SELECT 1` and applies the numbered migrations (`controller/store/migrations.ts`, recorded in `schema_migrations`) before anything else; a database it cannot reach or migrate stops the start with one line, `{"database":"refused","reason":"database unreachable at <host:port/database>: <code>"}`, never the URL, the user, the password or a token.

**Connecting.** Either `FM_DATABASE_URL` (a `postgres://user:password@host:port/database` URL, in `secrets.env`), or, on Azure with the machine's managed identity, `FM_DATABASE_AUTH=entra` with `FM_DATABASE_HOST`, `FM_DATABASE_NAME` and `FM_DATABASE_USER` (the role created for that identity in the server): the password is then a Microsoft Entra token from `DefaultAzureCredential`, asked again before it expires. TLS with the certificate checked is required unless the host is `127.0.0.1`, `localhost` or `::1`. `FM_DATABASE_POOL_MAX` (1 to 50, 10 by default) bounds the pool. The app's role needs only `CREATE` on its schema and `SELECT`, `INSERT`, `UPDATE`, `DELETE` on its tables.

**Development (WSL or Linux).** Install the distribution's server and make a local database:

```
sudo apt install postgresql
sudo -u postgres createuser --pwprompt dilofm
sudo -u postgres createdb --owner dilofm dilofm_dev
export FM_DATABASE_URL=postgres://dilofm:<password>@127.0.0.1/dilofm_dev
```

`npm run dev` refuses to start, with that line, while `FM_DATABASE_URL` is unset. The tests never touch it: they run on a throwaway in-process PostgreSQL (PGlite, `tests/helpers/pg.mts`).

**Moving the old SQLite records.** `npm run data:migrate-sqlite -- /var/lib/diluxone/diluxone.db` copies every row of the old file into the database under `FM_STATION_ID` (`mar-de-ajo` by default), in one transaction, and prints the counts per table; it never writes the file. It refuses a database that already holds records, and the controller writes some as soon as it starts (the settings' audit, then a pass and a call every few minutes), so `--replace` deletes the running station's rows first, in the same transaction (another station's rows still refuse it). The order on a machine that still runs on the SQLite file:

1. Create the database and its role, and add `FM_DATABASE_URL` (or the `FM_DATABASE_AUTH=entra` lines) to `/etc/diluxone/secrets.env`. Until then main does not stay on air: its controller refuses to start with no database, so the deploy rolls back and refuses that commit until main moves, and once main runs, its own backup stops a deploy with exit 1 (`journalctl -u fm-deploy`).
2. Put main on air by hand, even a commit a rollback refused, which also releases a pin: `sudo bash /opt/diluxone/fm/infra/provision.sh [--home] main`. The controller starts on the empty database and writes its first records there.
3. Hold the deploys and stop the controller, so nothing writes while the records move: `sudo systemctl stop fm-deploy.timer fm-round@mar-de-ajo`.
4. Move them, as the service user with the services' secrets, replacing what the first start wrote: `sudo systemd-run --uid=diluxone --pipe --wait --collect -p EnvironmentFile=/etc/diluxone/secrets.env /usr/bin/npm --prefix /opt/diluxone/fm run data:migrate-sqlite -- --replace /var/lib/diluxone/diluxone.db`. A failure copies nothing: fix what it names and run it again.
5. Start them again: `sudo systemctl start fm-round@mar-de-ajo fm-deploy.timer`, and check Inicio and Reportes: the passes, tracks and costs from before the move are there. Keep `diluxone.db` until you no longer need it; the radio never opens it.

`npm run data:export` and `data:import` carry the records as `database/<table>.jsonl` entries from the database `FM_DATABASE_URL` (or `FM_DATABASE_AUTH=entra`) names; with no database configured they stop with exit 1 unless `--no-records` leaves the records out on purpose, and an old archive's `diluxone.db` is skipped with a note. The daily backups are `backups/diluxone-YYYY-MM-DD-HHMMSS.jsonl.gz`, the station's rows as JSON lines.

## The library's storage and the off-site backups (#596)

The library's tracks are rows in the records' database (`library_tracks`, shared by every station, and `library_station`, each station's status and rating) and files named by their content, `/var/lib/diluxone/library/<sha256>.mp3`. Their master copy is an Azure Storage account's `library` container, and the daily backup of the records plus `settings.json` goes to its `backups` container (`db/<day>.jsonl.gz`, `settings/<day>.json`). Creating the account, its two containers and the `backups` lifecycle rule that deletes blobs after 30 days (the off-site copy leaves out security events, and its settings copy the blocked handles and channel ids, which would outlive their 30 days in it) is infrastructure, outside these scripts; give the VM's managed identity "Storage Blob Data Contributor" on the account.

- **Connecting.** Add `FM_STORAGE_ACCOUNT=<account name>` to `/etc/diluxone/secrets.env`; `FM_STORAGE_AUTH` is `entra` by default (the managed identity, `DefaultAzureCredential`). `FM_STORAGE_AUTH=key` with `FM_STORAGE_CONNECTION_STRING` is for development only: production refuses it. Without `FM_STORAGE_ACCOUNT` the radio plays what is on its disk and makes no off-site backup.
- **The sync.** At start the controller checks the sha256 of every approved local file, then every 60 s and after an approval it downloads what the station approved and lacks, checks it and only then plays it. A file that is not its sha256 is deleted and recorded (`library_sync_mismatch`); storage unreachable leaves the local files playing and shows a card on Inicio.
- **Moving a library from before #596.** `provision.sh` runs `npm run library:migrate` as `diluxone` on every provision (the deploy's included), before the services restart: it moves `library.json` and its bucket folders to rows and flat files, all or nothing, and uploads each file once `FM_STORAGE_ACCOUNT` is set. A missing file or a sha256 shared by two entries stops it naming the entry, with nothing changed; a later run with storage set uploads what is still missing, and once done it changes nothing. By hand: `systemd-run --uid=diluxone --pipe --wait --collect -p EnvironmentFile=/etc/diluxone/secrets.env -E FM_MODE=production -E FM_DATA_DIR=/var/lib/diluxone /usr/bin/npm --prefix /opt/diluxone/fm run library:migrate`.

## Home trial: WSL2 on Windows

A first trial on air from Dilo's Windows PC, before paying for the VM: the same services, user, secrets file, journald limits and production mode, in the WSL2 Ubuntu 24.04 that runs on the PC. `create-vm.sh` and `tunnel.sh` are not used: there is no cloud firewall and no SSH to open, and the admin opens the control center from the same PC. The VM stays the reference: everything else in this README applies to it.

Costs: there is no VM, egress, disk or IP to pay at home, so `provision.sh --home` gives fm-round `FM_TARGET=home` (the drop-in `/etc/systemd/system/fm-round@.service.d/target.conf`, shared by every station's `fm-round@`, removed by a run without `--home`) and the control center starts with zero infra rates; a saved `settings.json` holding exactly the VM's default rates is reset to 0 at start, and any figure an admin entered in Costos stays. The cost per hour on air shows only from 1 hour on air in the period.

What the PC adds is its own ways to go off air: Windows sleeping or restarting for an update, WSL shutting the distro down when no terminal is open, and the home upload. The steps below cover each, and `verify.sh home` checks them before going live.

1. **systemd in WSL.** In Ubuntu, `sudo nano /etc/wsl.conf` and add:

   ```ini
   [boot]
   systemd=true
   ```

   Then, in Windows PowerShell, `wsl.exe --shutdown`, and open Ubuntu again. `provision.sh --home` stops with this same hint when systemd is not running.

2. **WSL never stops when idle.** In Windows, `notepad $env:USERPROFILE\.wslconfig`:

   ```ini
   [wsl2]
   vmIdleTimeout=-1
   ```

   Then `wsl.exe --shutdown` again. Keep WSL's default NAT networking: no `networkingMode=mirrored`, no port opened to the LAN. The services listen on `127.0.0.1` only, and WSL's localhost forwarding lets the Windows browser reach the control center at `http://localhost:8083`.

3. **The distro kept running from logon.** Windows Task Scheduler > Create Task: "Run only when user is logged on", trigger "At log on", action `wsl.exe` with the arguments `-d Ubuntu-24.04 --exec /bin/sleep infinity`, and under Settings uncheck "Stop the task if it runs longer than". After a Windows restart it brings WSL back, and systemd starts the `fm-*` services. Enable the automatic sign-in for the account, or the task waits for a logon.

4. **Windows never sleeps.** In PowerShell as administrator:

   ```powershell
   powercfg /change standby-timeout-ac 0
   powercfg /change hibernate-timeout-ac 0
   ```

   And in Settings > Windows Update > Advanced options > Active hours, set the hours the trial runs, so an update does not restart the PC in the middle of it; keep the PC on AC power.

5. **Provision.** In Ubuntu:

   ```sh
   git clone https://github.com/DiluxOne/diluxone-fm ~/diluxone-fm
   sudo bash ~/diluxone-fm/infra/provision.sh --home          # main
   sudo bash ~/diluxone-fm/infra/provision.sh --home <ref>    # a branch, tag or commit
   ```

   The first run creates `/etc/diluxone/secrets.env` and stops for `FM_REPO_TOKEN`: `sudo nano /etc/diluxone/secrets.env`, fill in that key (how to create the token is in "Going live on YouTube", "The secrets"), then run the same command again.

   It does what it does on the VM (the list in "provision.sh", above), except the AppArmor profile for Chromium: WSL2's kernel has no AppArmor. It also picks the X display: another app on the PC (an IDE's `xvfb-run -a`, say) may already hold `:99`, and then the radio moves to the next free display and says who holds `:99` (the table's note in "provision.sh"). It installs into `/opt/diluxone/fm`, not into the clone, and a second run prints `changed: 0`.

6. **The secrets**, by hand as in "Going live on YouTube", steps 1 and 2: `sudo nano /etc/diluxone/secrets.env`, with `ANTHROPIC_API_KEY` (an API key: production never takes the subscription), `YT_STREAM_KEY`, `YT_CLIENT_ID`, `YT_CLIENT_SECRET` and `YT_REFRESH_TOKEN`, plus one more line:

   - `YT_TEST_STREAM_KEY`: in YouTube Studio > Go live > Stream, a second reusable key (`fm-test`) that no live event uses. `verify.sh home` pushes its test pattern there, never to the live's key, and only after its `bindings` check found no broadcast bound to it.

   Leave `FM_CF_ACCESS_TEAM_DOMAIN` and `FM_CF_ACCESS_AUD` empty: there is no tunnel. A Windows administrator can read the WSL disk, and so this file: an accepted risk on one's own PC.

7. **Check it** before going live, with `fm-stream` stopped (the measure would count its own 3 Mbps):

   ```sh
   sudo systemctl stop fm-stream@mar-de-ajo
   sudo bash /opt/diluxone/fm/infra/verify.sh home
   ```

   Every line says `ok:`; a `FAIL:` names what to fix (`.wslconfig`, `powercfg`, a broadcast bound to the wrong key, the test key, or an upload under 4700 kbps, the output's 3128 kbps with a margin).

8. **On air.** `sudo systemctl restart fm-round@mar-de-ajo fm-stream@mar-de-ajo`, then the acceptance checks of "Going live on YouTube", step 4.

9. **Into the control center.** In production the control center lets nobody in without a Cloudflare Access token, except through the emergency door, which closes by itself within 4 hours, is recorded as a `high` `local_door_open` event and shows on Inicio. To open it for a session:

   ```sh
   sudo mkdir -p /run/systemd/system/fm-round@mar-de-ajo.service.d
   printf '[Service]\nEnvironment=FM_ALLOW_LOCAL_UNTIL=%s\n' "$(date -Iseconds -d '+3 hours 55 minutes')" | sudo tee /run/systemd/system/fm-round@mar-de-ajo.service.d/door.conf
   sudo systemctl daemon-reload && sudo systemctl restart fm-round@mar-de-ajo
   ```

   Then open `http://localhost:8083` in the Windows browser. Restarting `fm-round` does not stop `fm-stream`. The drop-in is under `/run`, so it is gone at the next WSL start; to close the door before its time, `sudo rm /run/systemd/system/fm-round.service.d/door.conf`, `daemon-reload` and restart `fm-round` again. Run the same commands to open it for another session.

10. **Stopping for good.** `sudo systemctl disable --now fm-browser-restart@mar-de-ajo.path fm-audio-restart@mar-de-ajo.path fm-stack-restart@mar-de-ajo.path fm-round@mar-de-ajo fm-stream@mar-de-ajo fm-browser@mar-de-ajo fm-scene@mar-de-ajo fm-audio@mar-de-ajo fm-xvfb@mar-de-ajo`, then disable the scheduled task of step 3. The VM, when it comes, is provisioned from scratch with `create-vm.sh` and `provision.sh`, without `--home`.

## tunnel.sh: reaching the control center

The control center listens only on `127.0.0.1:8083` and refuses every request without a valid Cloudflare Access token. `tunnel.sh` opens one hostname to it, for a list of emails only:

1. installs `cloudflared` from Cloudflare's apt repository (and `jq`) if missing;
2. creates the `diluxone-fm` tunnel, or reuses it, writes its credentials to `/etc/cloudflared/<tunnel id>.json` (mode 600), routes the hostname's DNS to it and writes `/etc/cloudflared/config.yml` from the template: the hostname goes to `http://127.0.0.1:8083` with `access.required: true`, everything else answers 404 (the scene and the WebSocket stay off the tunnel). It installs the `cloudflared` service, or restarts it only when the config changed;
3. creates the self-hosted Access application for the hostname (24 h session), or reuses it, and sets its single allow policy to exactly the emails given; any other policy of the application is removed;
4. sets three keys in `/etc/diluxone/secrets.env` (mode 600), touching no other line, and restarts `fm-round` only when one changed:
   - `FM_CF_ACCESS_TEAM_DOMAIN`: the team domain, `<team>.cloudflareaccess.com`;
   - `FM_CF_ACCESS_AUD`: the application's AUD tag;
   - `FM_PUBLIC_ORIGIN`: `https://<hostname>`.

It never prints the token, the AUD tag or any value it writes.

### Before the first run

- A Cloudflare account with Zero Trust on (its team domain set) and the hostname's zone in it.
- An API token, made once in the dashboard (My Profile > API Tokens > Create Token > Custom): permission **Account > Access: Apps and Policies > Edit**, for this account only. Keep it out of the VM: the script asks for it on each run and never writes it to a file.
- The account id (the dashboard's Overview page).
- On the VM, as root, the tunnel's login, which writes `/root/.cloudflared/cert.pem`:

  ```sh
  sudo cloudflared tunnel login
  ```

  (`tunnel.sh` installs `cloudflared` if it is missing and stops asking for this login when the cert is not there: run it, then `tunnel.sh` again.)

### Running it

```sh
sudo infra/tunnel.sh <hostname> <email> [<email>...]
```

For example `sudo infra/tunnel.sh fm.example.com dilo@example.com`. It asks for the API token (not shown as you type) and the account id. They can come from `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment instead, but never put the token on `sudo`'s command line: the process list and sudo's log would show it.

### Add or remove a person

Run it again with the new, whole list: the policy becomes exactly those emails. To add Pablo, `sudo infra/tunnel.sh fm.example.com dilo@example.com pablo@example.com`; to remove him, the same without his email. Nothing else changes, and the people already in keep their session until it ends (24 h at most): to cut someone off at once, revoke their session in Zero Trust (My Team > Users > Revoke session).

### Checking it on the VM

After the first run:

1. **An allowed email gets in.** Open `https://<hostname>` in a browser: Cloudflare asks for the login, the email in the list gets its code and the control center loads.
2. **Any other email is denied.** In a private window, log in with an email not in the list: Cloudflare says access is denied, and the control center never sees the request (nothing about it in `journalctl -u fm-round`).
3. **No token, no entry.** On the VM, `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8083/api/config` answers `403`, and the attempt shows as an `auth_failure` security event in Administración.
4. **A change is signed.** A settings change shows in `GET /api/audit` with the email.

A second run of `tunnel.sh` prints only "up to date", "reused" and "installed" lines.

## Home target: the control center over Tailscale

At home the control center is reached from the maintainer's other devices through the tailnet, never the public internet. Tailscale runs on the Windows host, `tailscale serve` in HTTPS mode forwards a tailnet-only address to the control center on `127.0.0.1:8083` (WSL2 forwards localhost), and adds the `Tailscale-User-Login` header with who is asking. The control center still listens only on `127.0.0.1`; in Tailscale mode it trusts that header only from a loopback peer with no Cloudflare header, only for a login in its allow-list, and never reads an Access token. Installing and logging in to Tailscale itself is outside this repository.

### Setting it up

1. On the Windows host (PowerShell), once:

   ```sh
   tailscale serve --bg --https=<port> http://127.0.0.1:8083
   ```

   For example `--https=443` or `--https=8443`. The control center is then at `https://<machine>.<tailnet>.ts.net:<port>` (`tailscale status` names the machine, the admin console the tailnet), from the tailnet only.
2. Never enable Funnel (`tailscale funnel`) for this port, nor for the scene's two below: it would put them on the public internet.
3. In `/etc/diluxone/secrets.env` (mode 600), with no `FM_CF_ACCESS_TEAM_DOMAIN` or `FM_CF_ACCESS_AUD` (one identity source only):

   ```sh
   FM_ADMIN_IDENTITY=tailscale
   FM_TS_ALLOWED_LOGINS=dilo@example.com
   FM_PUBLIC_ORIGIN=https://<machine>.<tailnet>.ts.net:<port>
   ```

   `FM_TS_ALLOWED_LOGINS` is a comma-separated list of Tailscale logins (as the admin console shows them: an email, or `name@github` for a GitHub login), compared without case. `FM_PUBLIC_ORIGIN` is the URL's origin, for the CSRF check. Then `sudo systemctl restart fm-round`.

### Showing the scene in Monitor

Monitor's main view is the on-air frame `fm-stream` writes (#392), served by the control center itself: it needs nothing below. The steps below are only for its collapsed "Vista local, no es lo que sale al aire", a copy of the scene running in the admin's browser, which shares the live state but not Estelita's or the walkers' own simulation.

Administración > Transmisión > Monitor's local view frames the scene from the admin's own device, where `127.0.0.1` is not this machine and an `https` page cannot open a plain `ws://` socket. So `tailscale serve` publishes the scene and its socket on two more tailnet-only HTTPS ports (it proxies the WebSocket upgrade):

1. On the Windows host (PowerShell), once:

   ```sh
   tailscale serve --bg --https=8444 http://127.0.0.1:8080
   tailscale serve --bg --https=8445 http://127.0.0.1:8081
   ```

   Other ports work too: `verify.sh` then reads them from `FM_TS_SCENE_PORT` and `FM_TS_WS_PORT`. Never Funnel for either: the scene would be on the public internet.
2. In `/etc/diluxone/secrets.env`, next to the lines above:

   ```sh
   FM_SCENE_PUBLIC_ORIGIN=https://<machine>.<tailnet>.ts.net:8444
   FM_SCENE_PUBLIC_WS=wss://<machine>.<tailnet>.ts.net:8445
   ```

   `FM_SCENE_PUBLIC_ORIGIN` is where the page frames the scene from; `FM_SCENE_PUBLIC_WS` is the socket the framed scene is told to use (`?ws=`). It must be a bare `wss://host[:port]` origin, with no path, query or credentials; anything else is logged and ignored, and Monitor's scene then cannot connect.
3. The scene server (`fm-scene`) never reads the secrets file, so it gets the socket's address on its own, for its Content-Security-Policy (`connect-src`): `sudo systemctl edit fm-scene@mar-de-ajo` and add

   ```ini
   [Service]
   Environment=FM_SCENE_PUBLIC_WS=wss://<machine>.<tailnet>.ts.net:8445
   ```

   The address is not a secret. Then `sudo systemctl restart fm-scene@mar-de-ajo fm-round@mar-de-ajo`.

The scene and its socket answer any device of the tailnet without the admin's login: what they show is what goes on air publicly, never admin data. The socket still refuses with 403 any web page whose origin is not the scene's or the control center's (`controller/ws.ts`); a program on a tailnet device (no browser `Origin`) can read the scene's state, as a local process can.

The control center refuses to start, and says why, when `FM_ADMIN_IDENTITY` is not `cloudflare` (the default, the VM's), `tailscale` or `entra`, when Tailscale has an empty allow-list, or when it is set together with the Cloudflare Access variables. At start it logs only how many logins are allowed, never which.

### Add or remove a person

Edit `FM_TS_ALLOWED_LOGINS` in `/etc/diluxone/secrets.env` to the new, whole list and restart `fm-round`. Someone removed is refused from their next request. Their device must be in the tailnet too, which the Tailscale admin console decides.

### Checking it

From WSL, with Tailscale's CLI reachable through interop:

```sh
bash infra/verify.sh tailscale
```

- **serve**: `tailscale.exe serve status --json` maps HTTPS port `FM_TS_SERVE_PORT` (443 by default) to `http://127.0.0.1:8083`, `FM_TS_SCENE_PORT` (8444) to the scene on `http://127.0.0.1:8080` and `FM_TS_WS_PORT` (8445) to its socket on `http://127.0.0.1:8081` (`FM_CONTROL_PORT`, `FM_SCENE_PORT` and `FM_WS_PORT` move the local ones), each missing or misdirected port named; and Funnel is off, every port that has it on named. `FM_TAILSCALE_BIN` points at another CLI.
- **no login, no entry**: `curl http://127.0.0.1:8083/api/config`, with no `Tailscale-User-Login`, answers 403.

Then, by hand: an allowed login opens `https://<machine>.<tailnet>.ts.net:<port>` from another device of the tailnet, a login not in the list gets 403 (an `auth_failure` security event in Administración), and a settings change shows in `GET /api/audit` with the Tailscale login, and Administración > Transmisión > Monitor shows the on-air picture "En vivo", and its "Vista local" shows the scene moving (its clock ticking, the waves following the live state).

Any process on the same machine (Windows host or WSL) can reach loopback and set the header: the same trust Tailscale's own model places on the serve host.

## The control center behind Entra ID (Azure App Service)

When the admin runs as an Azure App Service, it can sign in with a Microsoft account instead of Cloudflare Access or Tailscale: App Service Authentication (Easy Auth) signs the admin in and forwards each request with the user's ID token, and the guard verifies that token on every request (`controller/entra.ts`, `docs/SPEC.md` 4.7). Creating the Entra app registration and turning Easy Auth on are outside this repository; Easy Auth must keep its token store on, so the `X-MS-TOKEN-AAD-ID-TOKEN` header reaches the app. Its Microsoft provider must issue v2 ID tokens: set its Issuer URL to `https://login.microsoftonline.com/<tenant id>/v2.0` (with `/v2.0`, which the Azure portal's "Add identity provider" uses by default), since the guard accepts only that issuer; a token from the v1 issuer (`https://sts.windows.net/<tenant id>/`) gets 401 with `iss: not this tenant`. In App Service it runs as a process of its own ("The admin on its own", below).

The variables, in place of the Cloudflare and Tailscale ones (with any of `FM_CF_ACCESS_TEAM_DOMAIN`, `FM_CF_ACCESS_AUD` or `FM_TS_ALLOWED_LOGINS` set it refuses to start):

```
FM_ADMIN_IDENTITY=entra
FM_ENTRA_TENANT_ID=<the tenant's id, a GUID>
FM_ENTRA_CLIENT_ID=<the app registration's client id, a GUID>
FM_ENTRA_ALLOWED=<object ids or emails, comma-separated>
FM_PUBLIC_ORIGIN=https://<the app's host>
```

`FM_ENTRA_ALLOWED` takes each person's object id (Entra admin center > Users > the user > Object ID) or email, compared without case; it never trusts `preferred_username`. Prefer the object id: it never changes, while Microsoft does not guarantee the `email` claim is verified or stable (a guest account, or a user whose mail an admin of the tenant changes, can carry another person's address), so list an email only for a member of your own tenant whose mail your admins control. To add or remove a person, edit the whole list and restart the control center. At start it logs only how many users are allowed, never which. A request without a valid token gets 401, a valid token of someone not in the list 403, each an `auth_failure` security event in Administración. Switching back is changing `FM_ADMIN_IDENTITY` and its variables.

## The admin on its own (Azure App Service)

The admin can run away from the machine that streams (#598, `docs/SPEC.md` 4.5): `npm run admin` serves the same page over the records' database, and the station connects out to it, so the admin answers with the radio down and the streaming machine serves no control center. Creating the App Service, its VNet integration and the Entra app is outside this repository. What it needs:

- **The app**: Linux, Node 26.13.1 or newer, the repository's files with `npm ci --omit=dev`, start command `npm run admin`. It listens on the platform's `PORT`. Deploy it from the same commit as the station: whichever starts first applies the database's migrations.
- **Web sockets on**, **Always On**, and **one instance**: the station's link and the page's events meet in the process's memory.
- **App Service Authentication** as in the section above, with `/api/station/link` as an excluded path (`globalValidation.excludedPaths`): the station has no browser to sign in with, and the admin checks its token itself.
- **A managed identity** that reads and writes the same PostgreSQL (`FM_DATABASE_AUTH=entra` and its variables, as on the VM) and reads the storage account's `library` container.

The admin's variables, besides the Entra ones above and the database's:

```
FM_STATION_ID=mar-de-ajo
FM_STATION_IDENTITIES=<object id of the station's managed identity>=mar-de-ajo
FM_ADMIN_AUDIENCE=api://<the admin's client id>
FM_STORAGE_ACCOUNT=<the library's storage account>
```

`FM_STATION_IDENTITIES` takes several pairs separated by commas; two stations of one machine repeat its object id. Empty, no station may connect. The process holds no Anthropic, YouTube or stream credential, ignores `FM_ALLOW_LOCAL_UNTIL`, and refuses to start, saying why, without a complete `entra` identity, a readable `FM_STATION_IDENTITIES` or its database.

The station's variables, in `/etc/diluxone/secrets.env` or the container's environment:

```
FM_ADMIN_URL=wss://<the admin's host>
FM_ADMIN_AUDIENCE=api://<the admin's client id>
```

Each station is in one of two cases, and its log says which at start:

- **With `FM_ADMIN_URL`**: no control page, no route and no emergency door on the station, only the scene's two ports on `127.0.0.1` and the link out.
- **Without it** (the VM, the home target and the container as they are today): the station serves its own control center on `127.0.0.1` behind its identity source, and the log says "the admin is still local". Nothing changes until you set the variable.

Half a configuration is refused: `FM_ADMIN_URL` without `FM_ADMIN_AUDIENCE`, or with an address that is not a bare `wss://` origin (no path, no user, no slash at the end), stops the start naming what is missing. The station never serves the page instead.

**Moving a station**, once its settings are in the database (it started at least once since #597: an admin that starts first on an empty database writes the defaults, and the old `settings.json` would no longer be imported):

1. Start the admin and sign in: every page loads, and the top bar says the station is not connected.
2. Set the two variables on the station and restart `fm-round@<station>`. Its log says `"admin_link":{"state":"connected"}` and the top bar changes within seconds. From then on the station listens only on the scene's two ports on `127.0.0.1`, so the Cloudflare tunnel or `tailscale serve` to 8083 answers nothing and can be removed.
3. If the link is refused, Seguridad shows why ("Conexión rechazada: no es una radio permitida"): the audience, the tenant, or the object id missing from the list.

Going back is removing the two variables and restarting `fm-round@<station>`: the station serves its own control center again. The link's traffic is mostly the on-air picture, a small JPEG every 2 s: of the order of 1 to 2 GB a day out of the station, an estimate from its size, not a measure.

## Container: any machine with Docker

The same radio in one image (#505), for a host that runs containers (an App Service for containers, a container platform, any machine with Docker), next to the VM and home targets, which stay as they are. The `Dockerfile` builds Node 26, Xvfb, PulseAudio, ffmpeg, Playwright's Chromium (at the `@playwright/test` version of `package.json`) and the radio's code, copied through an allow-list `.dockerignore`: no `data/`, `.env*`, `secrets.env`, key or token is in the image (`tests/container-image.test.mts`). Everything runs as `diluxone` (uid 10001, no sudo).

Inside it, `tini` is PID 1 (it forwards the stop signal and reaps what an exited process leaves behind), and `infra/container/supervisor.ts` does what the units do on a host: it starts Xvfb, PulseAudio, the scene, the controller, the kiosk and `stream.sh`, in that order, each once the one before is ready, and brings back any that exits 5 s later. The commands are the units' own (`infra/container/processes.ts`; `tests/container-supervisor.test.mts` keeps them equal), so the output is the same: 1280x720 at 30 fps, H.264 3000 kbps, AAC 128 kbps, no pointer, no OBS and a scene with nothing from the internet. The container runs one station, `mar-de-ajo` (or `FM_STATION_ID`), as that station's `fm-*@` units do on a host: the display and the kiosk go through `infra/lib/screen-size.sh` and the stream reads the station's `FM_RUN_DIR/<station>/stream.json`, so Administración > Al aire > Transmisión applies the same. The on-air ladder works the same: the controller writes `FM_RUN_DIR/<station>/<step>-restart` (`/run/diluxone/mar-de-ajo/` in the image, where the `fm-<step>-restart@.path` units watch on a host), and the supervisor restarts that step's processes (`browser`: the kiosk and the stream; `audio`: PulseAudio too; `stack`: the display too; never the scene or the controller), never reading the file, at most 2 times per step every 15 minutes.

- **Data**: the radio's files persist on the volume at `/data` (`FM_DATA_DIR`): the library's files, the backups and the YouTube cache (a `settings.json` there is imported once into the database). The records and the settings live in PostgreSQL (#594), the database `FM_DATABASE_URL` names (or `FM_DATABASE_AUTH=entra` with its variables, as on the VM); compose runs one beside the radio, on its own volume `fm-db`. Nothing else in the container needs to survive a restart. In production the container refuses to start with no database configured, with the reason in its log. A bind mount must be writable by uid 10001 (`chown -R 10001:10001 <dir>`); a named volume already is.
- **Secrets**: only from the environment the host sets (`FM_DATABASE_URL`, `ANTHROPIC_API_KEY`, the YouTube credentials, `YT_STREAM_KEY`, the admin identity's variables). With no `YT_STREAM_KEY` the stream encodes to a null sink; with no API key the autopilot plays. The supervisor never prints the environment. The controller gets the host's whole environment, since it uses the stream keys too (a recreated broadcast is bound to `YT_STREAM_KEY`'s stream, and Transmisión refuses a key that is not loaded); the stream gets only the two stream keys besides its own slots; the display, PulseAudio, the scene and the kiosk get no secret.
- **The admin identity**: the control center and the scene listen on `127.0.0.1` inside the container, behind the admin guard, with its one identity source (`FM_ADMIN_IDENTITY`). In production the container refuses to start without a complete one, with the reason in its log: Cloudflare needs both `FM_CF_ACCESS_TEAM_DOMAIN` and `FM_CF_ACCESS_AUD`, Tailscale at least one login in `FM_TS_ALLOWED_LOGINS`, and never both. A station whose admin runs on its own (`FM_ADMIN_URL` and `FM_ADMIN_AUDIENCE`, the section above) serves no control center and needs no identity source. No port is published: an admin comes in through a tunnel that shares the container's network namespace (compose's `tunnel` profile with `cloudflared`; an App Service sidecar or a Kubernetes pod shares localhost the same way), so the guard still sees loopback and no tunnel token is in the radio's image.
- **Health**: the controller writes `FM_RUN_DIR/<station>/health.json` every 10 s (`/run/diluxone/mar-de-ajo/health.json` in the image; on a host each station writes its own, where its env file sets `FM_RUN_DIR`) (when, whether a scene is connected and the music's state, nothing else); the image's `HEALTHCHECK` (`infra/container/healthcheck.ts`) passes while it and the on-air frame are younger than 30 s.
- **Chromium's sandbox**: Docker's default seccomp profile refuses the user namespaces Chromium's sandbox needs, so the kiosk would abort. Run the image with `--security-opt seccomp=infra/container/seccomp-chromium.json` (compose does), which allows them and still refuses what the radio never needs (kernel modules, mounts, ptrace, the keyring, bpf, reboot), never with `--no-sandbox`. Chromium also needs a larger `/dev/shm` (`--shm-size 1g`).

Locally, with compose: put the secrets in `radio.env` and `db.env` next to `compose.yaml` (both in `.gitignore`; never commit them). `db.env` holds the database's `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB`; `radio.env` at least the admin identity and `FM_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/<db>` with the same values. The database listens only on `127.0.0.1` of one network namespace, so the controller reaches it on loopback, with no TLS and no port published. That namespace belongs to `net`, a container that only sleeps (a pod's pause container): the database, the radio and the tunnel each join it (`network_mode: "service:net"`), so any of them restarting alone, a crash, an OOM kill or `docker restart db`, joins it again and finds the others on loopback (`tests/container-smoke.test.mts` restarts the database alone and checks it). A container joining another's namespace keeps the old one when that one restarts, which is why none joins the database's or the radio's. The one limit: if `net` itself restarts, the others are left on its old namespace; compose restarts them with it (`restart: true` in their `depends_on`), and if it was restarted outside compose, `docker compose restart` brings them back. Then:

```sh
docker compose up -d --build            # the database, then the radio, with the named volumes fm-db and fm-data
docker compose logs -f radio            # the supervisor's and the processes' lines
docker compose --profile tunnel up -d   # and cloudflared, with TUNNEL_TOKEN in tunnel.env
```

compose drops every capability, sets `no-new-privileges`, restarts the radio unless it was stopped, gives it 30 s to stop in order and caps its logs at 5 files of 10 MB. Without compose, against a PostgreSQL the host already has (TLS with a checked certificate is required off loopback): `docker run -d --name dilofm --env-file radio.env -v fm-data:/data --shm-size 1g --cap-drop ALL --security-opt no-new-privileges:true --security-opt seccomp=infra/container/seccomp-chromium.json diluxone-fm`.

CI's `container` job builds the image and runs `tests/container-image.test.mts` and `tests/container-smoke.test.mts` with `FM_CONTAINER_SMOKE=1`: the container starts on a volume seeded from `tests/fixtures/container-data/`, on the loopback of a namespace it shares with a PostgreSQL at compose's digest, held by a container that only sleeps as compose's `net`, in production with Tailscale and one fixture login, no YouTube key and no API key, and within 60 s its health is fresh with the music playing, the on-air frame is fresh (also through `GET /api/monitor/frame-status`, behind the guard) and the `HEALTHCHECK` passes; stopped and started again on the same volume and database, its settings, every record it had and the library's files are the same; and with the database restarted alone, the radio reaches it on loopback again and stays healthy. Locally: `docker build -t diluxone-fm:test . && FM_CONTAINER_SMOKE=1 node --test tests/container-image.test.mts tests/container-smoke.test.mts`.

## Sitio público (Azure App Service)

The public site for technical viewers, `https://radio.pablodiloreto.com`, is the small Node app in `site/` (`site/README.md`), hosted on the maintainer's existing Linux App Service plan. It is separate from the control center, which stays closed (Cloudflare Access on the VM, Tailscale at home): the site only receives what the radio pushes to `POST /ingest`, never opens a connection to the radio and has no route to the control center. What the site shows is a later feature; for now it is a placeholder page and `/healthz`.

### Desarrollo local

Before anything reaches the App Service, the site and the feed run together on the laptop (#444). Run `npm run dev:site` in one terminal: the site (`scripts/dev-site.mjs`, never deployed with `site/`) listens on `http://127.0.0.1:8183` with its state in `data/dev/site`, and generates its feed token once in `data/dev/site/feed-token` (mode 600, git-ignored, never logged). In another terminal run `FM_SITE_INGEST_URL=http://127.0.0.1:8183/ingest npm run dev`: the control center reads that token when `FM_PUBLIC_FEED_TOKEN` is unset (`controller/dev-feed.ts`), logs `public feed: on` and pushes the same feed as production. Open `http://127.0.0.1:8183` and the panels fill at each pass. Without `FM_SITE_INGEST_URL`, `npm run dev` pushes nothing (`public feed: off`).

### Prerequisites

- `az` logged in on the laptop, on the subscription of the existing App Service plan (Linux), and the plan's resource group and name.
- A name for the app, free across Azure (it becomes `<app>.azurewebsites.net`).
- Access to the DNS of `pablodiloreto.com`.
- A feed token: `openssl rand -hex 32` (64 characters; the site refuses every push with one under 32, or none).

### 1. The app

```sh
FM_SITE_RG=<group> FM_SITE_PLAN=<plan> FM_SITE_APP=<app> FM_PUBLIC_FEED_TOKEN=<token> bash infra/site/create-site.sh
```

It creates the app on that plan with `NODE:26-lts` when it is missing (it never creates or changes the plan), then sets only what differs: HTTPS only, WebSockets on, always on, `NODE|26-lts`, TLS 1.2 at least, FTPS off and the startup command `npm start`. The token becomes the app setting `FM_PUBLIC_FEED_TOKEN` only when the app has none: it goes to `az` through a mode-600 temporary file, never on a command line or in the output; an app that already has one keeps it (to change it, edit the app setting in the portal and `secrets.env` together). Without a token anywhere it warns and goes on: the site then refuses every push. `FM_SITE_HOST` moves the domain (`radio.pablodiloreto.com` by default). A second run changes nothing.

### 2. The domain and its certificate

`create-site.sh` ends by running `bind-domain.sh`, which prints, every run, the two records to add by hand at the domain's DNS:

```
CNAME  radio        →  <app>.azurewebsites.net
TXT    asuid.radio  →  <the app's customDomainVerificationId>
```

Until they answer, the hostname cannot bind: it says "Add these records and run again" and exits 0. Once they are in (a few minutes), run it again, alone or through `create-site.sh`:

```sh
FM_SITE_RG=<group> FM_SITE_APP=<app> bash infra/site/bind-domain.sh
```

It binds the hostname, creates the free App Service managed certificate for it and binds it SNI, each only when missing. App Service renews the certificate by itself while the CNAME stays.

### 3. The secrets

- `FM_PUBLIC_FEED_TOKEN`: the same value in two places only, the app setting (step 1) and the radio's `/etc/diluxone/secrets.env` (mode 600, like the other secrets) for the public feed (`controller/public-feed.ts`, #331), which sends it as the Bearer token and uses it as the HMAC-SHA256 key of `X-FM-Signature`. Never in the repository or a log.
- `FM_SITE_INGEST_URL`: in the radio's `secrets.env`, `https://radio.pablodiloreto.com/ingest`. The feed is on only with both keys (and only over https); `fm-round` logs `public feed: on` or `off` at start and refuses to start with a bad URL or a token under 32 characters. A `secrets.env` created before #331 lacks both lines: add them by hand and restart `fm-round`.
- `FM_SITE_YOUTUBE_CHANNEL` (optional): an app setting with the channel id (`UC…`) whose live the page embeds from `youtube-nocookie.com`; without it the page shows a note instead of the video.
- `FM_SITE_DATA_DIR` (optional): where the site keeps its last state (`state.json`); on App Service it defaults to `/home/data/diluxone-site`, which survives restarts.
- `FM_SITE_PUBLISH_PROFILE`: a repository secret (Settings > Secrets and variables > Actions) holding the app's publish profile (`az webapp deployment list-publishing-profiles -g <group> -n <app> --xml`, or the portal's "Download publish profile"). It deploys this one app and nothing else; App Service needs "SCM Basic Auth Publishing Credentials" on for it.
- `FM_SITE_APP`: a repository variable with the app's name.

### 4. The deploy

`.github/workflows/site.yml` deploys `site/` on every push to `main` that changes it (and by hand, `workflow_dispatch`): it checks out, sets up Node 26, runs the site's tests, deploys the `site` folder with `azure/webapps-deploy` (`publish-profile: ${{ secrets.FM_SITE_PUBLISH_PROFILE }}`, `app-name: ${{ vars.FM_SITE_APP }}`), then asks `https://radio.pablodiloreto.com/healthz` with retries and fails the job unless it answers 200. Its actions are pinned by commit SHA, it runs with `permissions: contents: read` and one run per ref at a time.

### 5. Checking it

```sh
FM_SITE_RG=<group> FM_SITE_APP=<app> bash infra/site/verify.sh
```

It only reads, and prints one `ok:` or `FAIL:` line per check, exiting 1 when any failed: HTTPS only, WebSockets on, Node 26 LTS, always on; the managed certificate for the host bound SNI and valid for 14 more days at least; `https://radio.pablodiloreto.com/` serving the placeholder page (curl checks the certificate's chain and host) and `/healthz` answering 200.

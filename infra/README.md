# infra

Scripts that set up the VM. Every one is idempotent: a second run changes nothing and exits 0, so running one again is always safe. `create-vm.sh` and `provision.sh` print what they changed and end with `changed: N`.

- `create-vm.sh`: the VM in Azure, with SSH open to one IP only (`docs/SPEC.md` 8).
- `provision.sh`: everything on the VM: packages, Node.js 22, Chromium, the `diluxone` user, `secrets.env`, the repo and the `fm-*` services (journald: 30 days and 1G at most).
- `systemd/fm-*.service`: the six services of `docs/SPEC.md` 4.3, installed by `provision.sh`; `stream.sh` is `fm-stream`'s command.
- `tunnel.sh`: the way into the control center, through Cloudflare Tunnel + Access (`docs/SPEC.md` 4.7).
- `cloudflared/config.yml`: the tunnel's config template, filled in by `tunnel.sh`.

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
2. the packages `xvfb pulseaudio ffmpeg jq git unattended-upgrades`, installing only the missing ones, and Node.js 22 from NodeSource when `node -v` is not v22. Not Claude Code: production runs the `api` engine (`docs/security/audit-2026-10.md`, F-16);
3. the `diluxone` system user, with no sudo (it is taken out of `sudo` or `admin` if found there) and with linger, and its data directory `/var/lib/diluxone` (mode 750);
4. `/etc/diluxone/secrets.env`, created only when missing, mode 600, owned by root, with the keys empty: `ANTHROPIC_API_KEY`, `YT_STREAM_KEY`, `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`, `FM_CF_ACCESS_TEAM_DOMAIN`, `FM_CF_ACCESS_AUD`. An existing file is never overwritten; its mode and owner are put back on every run;
5. the repo, cloned from GitHub into `/opt/diluxone/fm` (owned by root, read-only for the services) at the ref, with `npm ci --omit=dev --ignore-scripts` and `npm rebuild better-sqlite3` when the commit changed;
6. Playwright's Chromium (at the repo's `@playwright/test` version) in `/opt/diluxone/browsers`, linked as `/opt/diluxone/bin/chromium`, with an AppArmor profile that lets its sandbox use user namespaces (Ubuntu 24.04 restricts them);
7. the units of `infra/systemd/` copied to `/etc/systemd/system/` when they differ (then `daemon-reload`), enabled and started when they are not, and restarted when their unit or the code changed since the last deploy that went through. That deploy is recorded in `/opt/diluxone/.fm-deployed` (the commit and each unit's checksum) only after the reload and every restart, so a run that fails midway is reloaded and restarted by the next one.

A file that must be applied (the journald drop-in, the AppArmor profile) is taken back when applying it fails, so the next run writes and applies it again.

The services are system units that run as `diluxone`, all with `Restart=always` and `RestartSec=5`: systemd reads `secrets.env` as root and hands the values to the process. Everything listens on `127.0.0.1` only: the scene on 8080, its WebSocket on 8081, the control center on 8083; Xvfb has no TCP and PulseAudio only a local socket.

| Service | What it runs | Depends on |
|---|---|---|
| `fm-xvfb` | `Xvfb :99 -screen 0 1280x720x24 -nolisten tcp` | |
| `fm-audio` | PulseAudio with the null sink `fm`, socket in `/run/diluxone-pulse` | |
| `fm-scene` | `scripts/serve-scene.js` on 127.0.0.1:8080 | |
| `fm-browser` | Chromium kiosk on `http://127.0.0.1:8080` | fm-xvfb, fm-audio, fm-scene |
| `fm-stream` | `infra/stream.sh`: ffmpeg, to YouTube once `YT_STREAM_KEY` is set and to nowhere until then | fm-browser |
| `fm-round` | `controller/control.ts` (production, `api` engine, data in `/var/lib/diluxone`) | fm-scene |

## The order, from nothing to on air

1. `infra/create-vm.sh <your-ip>` on the laptop.
2. `ssh dilux@<vm-ip> 'sudo bash -s' < infra/provision.sh`.
3. Fill in the secrets on the VM: `sudo nano /etc/diluxone/secrets.env` (at least `ANTHROPIC_API_KEY`; the YouTube and Cloudflare keys when those are set up, `tunnel.sh` writes its own).
4. Restart the services so they read them: `sudo systemctl restart fm-round fm-stream`.
5. Check the VM: `sudo bash infra/verify.sh`, from `/opt/diluxone/fm` (below).

## verify.sh: checking the VM

Runs on the VM as root, after provisioning:

```sh
sudo bash /opt/diluxone/fm/infra/verify.sh
```

It prints one `ok:` or `FAIL:` line per check and exits 1 when any failed. `verify.sh ports` (or `restart`, or `secrets`) runs only that check.

- **restart**: it kills each `fm-*` service's main process and expects systemd to bring it back, with a new PID, within 10 s. The stream drops for a few seconds while it runs: do it before going live.
- **ports**: `ss -tulnH` shows nothing listening outside `127.0.0.0/8` and `::1` except SSH on 22 (the DHCP client's UDP 68 on the VM's interface is a client, and allowed).
- **secrets**: `stat` shows `/etc/diluxone/secrets.env` as `600 root:root`, `diluxone` is in neither `sudo` nor `admin`, and `sudo -l -U diluxone` says it may not run sudo.

## tunnel.sh: reaching the control center

The control center listens only on `127.0.0.1:8083` and refuses every request without a valid Cloudflare Access token. `tunnel.sh` opens one hostname to it, for a list of emails only:

1. installs `cloudflared` from Cloudflare's apt repository (and `jq`) if missing;
2. creates the `diluxone-fm` tunnel, or reuses it, writes its credentials to `/etc/cloudflared/<tunnel id>.json` (mode 600), routes the hostname's DNS to it and writes `/etc/cloudflared/config.yml` from the template: the hostname goes to `http://127.0.0.1:8083` with `access.required: true`, everything else answers 404 (the scene and the WebSocket stay off the tunnel). It installs the `cloudflared` service, or restarts it only when the config changed;
3. creates the self-hosted Access application for the hostname (24 h session), or reuses it, and sets its single allow policy to exactly the emails given; any other policy of the application is removed;
4. sets three keys in `/etc/diluxone/secrets.env` (mode 600), touching no other line, and restarts `fm-control` only when one changed:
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
2. **Any other email is denied.** In a private window, log in with an email not in the list: Cloudflare says access is denied, and the control center never sees the request (nothing about it in `journalctl -u fm-control`).
3. **No token, no entry.** On the VM, `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8083/api/config` answers `403`, and the attempt shows as an `auth_failure` security event in Administración.
4. **A change is signed.** A settings change shows in `GET /api/audit` with the email.

A second run of `tunnel.sh` prints only "up to date", "reused" and "installed" lines.

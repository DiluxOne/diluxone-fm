# infra

Scripts that set up the VM. Every one is idempotent: a second run changes nothing and exits 0, so running one again is always safe. Each prints what it did and ends with `changed: N`.

- `create-vm.sh`: the VM in Azure, with SSH open to one IP only (`docs/SPEC.md` 8).
- `provision.sh`: the VM's base (journald: 30 days and 1G at most).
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

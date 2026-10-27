# infra/

The scripts that build the DiluxOne FM machine in Azure (`docs/SPEC.md` 8). Every script checks before it acts, prints what it changed and ends with `changed: N`: running one again is safe, and a run on a machine that is already right reports `changed: 0`.

## 1. Create the VM (`create-vm.sh`)

Runs on Dilo's laptop:

```bash
infra/create-vm.sh <ssh-ip>
```

It needs:

- the Azure CLI (`az`) logged in with access to the subscription "MVP 2026";
- the SSH public key in `~/.ssh/id_ed25519.pub` (another one with `FM_SSH_KEY=<path>`);
- the IPv4 address SSH is allowed from (Dilo's), optionally with `/32`. Anything else is rejected before any `az` call.

It creates, only when missing, the resource group `rg-diluxone-fm` (eastus), the public IP `pip-fm`, the network security group `nsg-fm` with one inbound rule `allow-ssh-dilo` (TCP 22 from `<ssh-ip>`, priority 100) and the VM `vm-fm` (`Standard_D2pls_v5`, Ubuntu 24.04 arm64, admin user `dilux`) attached to that NSG. Because the VM gets our own NSG, `az vm create` adds no SSH-from-anywhere rule, and Azure's default rules deny every other inbound connection from the internet. Run it again with a new IP when Dilo's changes: it moves the rule to the new IP, so only the newest one can reach port 22. At the end it prints the public IP and the command for the next step.

Check by hand that only that IP reaches port 22:

```bash
az network nsg rule list -g rg-diluxone-fm --nsg-name nsg-fm -o table
```

It must list only `allow-ssh-dilo`, with `22` and the IP.

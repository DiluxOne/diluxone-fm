// Fake commands for the infra/ scripts' tests: a PATH directory of small bash scripts that log every call and keep
// their state in a temporary directory, so create-vm.sh and provision.sh run on a laptop without Azure or a VM.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Every stub logs its name and arguments, one call per line, arguments separated by a tab.
const LOG = `printf '%s' "$(basename "$0")" >> "$STUB_LOG"; for a in "$@"; do printf '\\t%s' "$a" >> "$STUB_LOG"; done; echo >> "$STUB_LOG"`;

// `az`: the resources it creates are files under $STUB_STATE/az, named by kind and name.
const AZ = `
words=(); name=""; query=""; src=""
while [ $# -gt 0 ]; do
  case "$1" in
    -n|--name) name="$2"; shift 2 ;;
    --query) query="$2"; shift 2 ;;
    --source-address-prefixes) src="$2"; shift 2 ;;
    --*|-*) if [ $# -gt 1 ] && [ "\${2#-}" = "$2" ]; then shift 2; else shift; fi ;;
    *) words+=("$1"); shift ;;
  esac
done
verb="\${words[\${#words[@]}-1]}"
kind="$(IFS=-; echo "\${words[*]:0:\${#words[@]}-1}")"
dir="$STUB_STATE/az"; mkdir -p "$dir"
file="$dir/$kind.$name"
case "$verb" in
  set) exit 0 ;;
  show)
    [ -f "$file" ] || { echo "ResourceNotFound: $kind $name" >&2; exit 3; }
    case "$query" in
      sourceAddressPrefix) cat "$file" ;;
      ipAddress) echo "203.0.113.10" ;;
      *) echo "{}" ;;
    esac ;;
  create) [ -f "$file" ] && { echo "already exists: $kind $name" >&2; exit 1; }; printf '%s\\n' "$src" > "$file"; echo "{}" ;;
  update) [ -f "$file" ] || exit 3; printf '%s\\n' "$src" > "$file"; echo "{}" ;;
  *) echo "stub az: unknown verb $verb" >&2; exit 2 ;;
esac
`;

const STUBS = { az: AZ };

// A fresh stub environment: { dir, bin, state, log, env, calls() }.
export function makeStubs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-infra-"));
  const bin = path.join(dir, "bin");
  const state = path.join(dir, "state");
  const log = path.join(dir, "calls.log");
  fs.mkdirSync(bin);
  fs.mkdirSync(state);
  fs.writeFileSync(log, "");
  for (const [name, body] of Object.entries(STUBS)) {
    fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\nset -u\n${LOG}\n${body}`, { mode: 0o755 });
  }
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: log, STUB_STATE: state };
  // The calls logged so far, each as [command, ...args].
  const calls = () =>
    fs
      .readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t"));
  const clearCalls = () => fs.writeFileSync(log, "");
  return { dir, bin, state, log, env, calls, clearCalls };
}

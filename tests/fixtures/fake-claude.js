// Stand-in for the claude CLI in tests: node fake-claude.js <echo|slow> <claude args...>
const [mode, ...args] = process.argv.slice(2);
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  if (mode === "slow") {
    setTimeout(() => {}, 10000);
    return;
  }
  const tools = args[args.indexOf("--tools") + 1];
  const structured_output = { echoed: JSON.parse(input), apiKey: process.env.ANTHROPIC_API_KEY || null, tools };
  process.stdout.write(JSON.stringify({ is_error: false, structured_output }));
});

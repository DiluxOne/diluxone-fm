// Port clashes between Playwright workers (#364): each stack asks the OS for free ports and releases them before its
// processes bind them, so two workers can, rarely, be handed the same one. A start that failed that way is worth one
// more try with fresh ports; any other failure is a real one and fails the spec with its output.
export function retryOnPortClash(logs: string[]): boolean {
  return logs.some((line) => line.includes("EADDRINUSE"));
}

// Current weather in Mar de Ajó from Open-Meteo (free, no key). The scene never reaches the internet, so the
// controller fetches it and sends it to the scene as a `weather` message.
import type { SceneMessage } from "./round.ts";

const URL_BASE = "https://api.open-meteo.com/v1/forecast";
const MAR_DE_AJO = { latitude: -36.7167, longitude: -56.6833 };
const EVERY_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export type Weather = Extract<SceneMessage, { type: "weather" }>;
type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

// WMO weather codes in plain Spanish, short enough for the on-air line.
const CODES: [number[], string][] = [
  [[0], "despejado"],
  [[1], "mayormente despejado"],
  [[2], "parcialmente nublado"],
  [[3], "nublado"],
  [[45, 48], "niebla"],
  [[51, 53, 55, 56, 57], "llovizna"],
  [[61, 63, 65, 66, 67], "lluvia"],
  [[71, 73, 75, 77, 85, 86], "nieve"],
  [[80, 81, 82], "chaparrones"],
  [[95, 96, 99], "tormenta"],
];

export const WEATHER_DESCRIPTIONS = CODES.map(([, description]) => description);

export function describeWeather(code: number): string | null {
  return CODES.find(([codes]) => codes.includes(code))?.[1] ?? null;
}

export async function fetchWeather(fetcher: Fetch = fetch): Promise<Weather | null> {
  const params = new URLSearchParams({
    latitude: String(MAR_DE_AJO.latitude),
    longitude: String(MAR_DE_AJO.longitude),
    current: "temperature_2m,weather_code",
    timezone: "America/Argentina/Buenos_Aires",
  });
  try {
    const res = await fetcher(`${URL_BASE}?${params}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = await res.json();
    const temperature = body?.current?.temperature_2m;
    const description = describeWeather(body?.current?.weather_code);
    if (typeof temperature !== "number" || !description) return null;
    return { type: "weather", temperature: Math.round(temperature), description };
  } catch {
    return null;
  }
}

// Polls the weather and broadcasts each reading; a failed poll keeps the last one on screen.
export function startWeather(broadcast: (message: Weather) => void, options: { fetch?: Fetch; everyMs?: number } = {}) {
  let last: Weather | null = null;
  async function poll() {
    const reading = await fetchWeather(options.fetch);
    if (!reading) return;
    last = reading;
    broadcast(reading);
  }
  const ready = poll();
  const timer = setInterval(poll, options.everyMs ?? EVERY_MS);
  return {
    ready,
    last: () => last,
    stop: () => clearInterval(timer),
  };
}

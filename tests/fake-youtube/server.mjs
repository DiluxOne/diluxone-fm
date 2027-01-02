// A fake of the slice of Google's APIs the radio uses: the OAuth token endpoint, liveBroadcasts.list, videos.list
// (liveStreamingDetails: the video's active chat id and its viewers), and for the broadcast recovery (issue #412)
// liveStreams.list, completed broadcasts, liveBroadcasts.insert/bind and videos.update, with auto-start firing when
// the stream reconnects (reconnectStream) or, with autoStartOnBind, as soon as a broadcast is bound to a pushing stream;
// liveChatMessages.list/insert (REST) and liveChatMessages.streamList (gRPC, controller/stream_list.proto), with
// real-looking pagination, pollingIntervalMillis, quota and errors. Tests drive it in-process (startFakeYouTube)
// or over HTTP under /__fake/ (the E2E suite runs it as its own process:
// node tests/fake-youtube/server.mjs --port 8195 --grpc-port 8196).
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";

// As Google charges them (controller/youtube.ts COSTS): a streamList connection, and each response it pushes.
const COSTS = { broadcasts: 1, videos: 1, list: 5, insert: 20, stream: 5, streamResponse: 5, liveStreams: 1, broadcastInsert: 50, bind: 50, videoUpdate: 50 };
const BOT_CHANNEL = "UC-diluxone-fm";
// The radio's channel is named like the bot (infra/README.md): its replies show in the chat under this name.
const BOT_NAME = "Dilo Radio (IA)";
const RECENT = 20; // what a stream opened without a pageToken sends first: the most recent messages
const PROTO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "controller", "stream_list.proto");
// The readings of 2026-12-25 and 2026-12-29, and a GLM file with no flash near the beach (#634, #659).
const WEATHER_FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "weather");
const weatherFixture = (name) => JSON.parse(fs.readFileSync(path.join(WEATHER_FIXTURES, name), "utf8"));
// The weather scenarios POST /__fake/weather selects: the default breezy afternoon (null), the recorded evening of
// 2026-12-25 at 20:15 with Open-Meteo's default reading saying storm (code 95) or showers (code 80), or the storm of
// 2026-12-29 at 17:40 under a full sun (#660), with its measured radiation and the lightning satellite down.
// `reading` and `models` are Open-Meteo's answers, `code` replaces the reading's own, `radiation` is the measured sun
// (none: an empty series) and `lightningDown` makes the satellite's bucket answer 503.
const evening = (code) => ({ reading: "open-meteo-2026-12-25-default.json", code, models: "open-meteo-2026-12-25-models.json" });
const WEATHER_SCENARIOS = {
  default: null,
  "2026-12-25-storm": evening(95),
  "2026-12-25-showers": evening(80),
  "2026-12-29-storm": {
    reading: "open-meteo-2026-12-29-default-by-hand.json",
    models: "open-meteo-2026-12-29-models-by-hand.json",
    radiation: "radiation-2026-12-29.json",
    lightningDown: true,
  },
};
const pad = (n, w = 2) => String(n).padStart(w, "0");
// A recorded radiation as if measured now: its times moved together, so the newest is 20 minutes old to the minute
// (Argentina's local time, UTC-3, as the answer carries it) and the spacing between them stays.
function radiationNow(name) {
  const { hourly } = weatherFixture(name);
  const ms = hourly.time.map((t) => Date.parse(`${t}:00-03:00`));
  const shift = Math.floor(Date.now() / 60_000) * 60_000 - 20 * 60_000 - Math.max(...ms);
  return { hourly: { ...hourly, time: ms.map((t) => new Date(t + shift - 3 * 3_600_000).toISOString().slice(0, 16)) } };
}
// A GLM file key ending at `end` (ms), as NOAA's bucket names them.
function glmKey(end) {
  const stamp = (t) => {
    const d = new Date(t);
    const doy = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
    return { dir: `${d.getUTCFullYear()}/${pad(doy, 3)}/${pad(d.getUTCHours())}`, s: `${d.getUTCFullYear()}${pad(doy, 3)}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}0` };
  };
  const e = stamp(end);
  return `GLM-L2-LCFA/${e.dir}/OR_GLM-L2-LCFA_G19_s${stamp(end - 20_000).s}_e${e.s}_c${e.s}.nc`;
}

function apiError(res, code, reason, message) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code, message: message || reason, errors: [{ reason, message: message || reason }] } }));
}

// A REST liveChatMessage as the gRPC LiveChatMessage (proto-loader field names, enums by name).
function toProto(item) {
  const s = item.snippet;
  const a = item.authorDetails;
  return {
    kind: item.kind,
    id: item.id,
    snippet: {
      type: "TEXT_MESSAGE_EVENT",
      liveChatId: s.liveChatId,
      authorChannelId: s.authorChannelId,
      publishedAt: s.publishedAt,
      hasDisplayContent: true,
      displayMessage: s.displayMessage,
      textMessageDetails: { messageText: s.textMessageDetails.messageText },
    },
    authorDetails: { channelId: a.channelId, displayName: a.displayName, isChatOwner: a.isChatOwner, isChatModerator: false, isChatSponsor: false, isVerified: false },
  };
}

export function startFakeYouTube(options = {}) {
  const config = {
    port: options.port ?? 0,
    grpcPort: options.grpcPort ?? 0,
    pageSize: options.pageSize ?? 500,
    pollingIntervalMillis: options.pollingIntervalMillis ?? 1000,
    quotaPerDay: options.quotaPerDay ?? 10_000,
    tokenTtl: options.tokenTtl ?? 3600,
    clientId: options.clientId ?? "fake-client",
    clientSecret: options.clientSecret ?? "fake-secret",
    refreshToken: options.refreshToken ?? "fake-refresh",
    // The stream keys the radio pushes to: its live key's stream and the test key's.
    streamKey: options.streamKey ?? "fake-live-key",
    testStreamKey: options.testStreamKey ?? "fake-test-key",
    autoStartOnBind: options.autoStartOnBind ?? false, // on 2026-12-10 auto-start fired only after a reconnection
  };
  // The previous broadcast's settings, as the channel had them.
  const FIRST = {
    title: "DiluxOne FM · en vivo",
    description: "Radio con IA desde Mar de Ajó.",
    categoryId: "10",
    privacyStatus: "public",
    selfDeclaredMadeForKids: false,
    contentDetails: { enableAutoStart: true, enableAutoStop: false, enableDvr: true, latencyPreference: "normal", enableClosedCaptions: false, monitorStream: { enableMonitorStream: false } },
  };

  let state;
  const streams = new Set(); // open StreamList calls: { liveChatId, push(item), end(offlineAt?) }
  function reset() {
    for (const s of streams) s.end();
    state = {
      tokens: new Set(),
      tokenCount: 0,
      broadcast: 0,
      live: true,
      chats: new Map(), // liveChatId → { ended, messages: [{ seq, item }] }
      seq: 0,
      posts: [],
      quotaUsed: 0,
      calls: { token: 0, broadcasts: 0, videos: 0, list: 0, insert: 0, stream: 0, liveStreams: 0, broadcastInsert: 0, bind: 0, videoUpdate: 0 },
      currentId: "", // the live broadcast's id (its video's)
      current: { ...FIRST }, // the live broadcast's title, description, privacy and settings
      completed: [], // ended broadcasts, newest last: { id, meta, endedAt }
      created: [], // broadcasts inserted through the API: { id, meta, streamId, live }
      inserts: [], // the bodies liveBroadcasts.insert received
      binds: [], // { id, streamId }
      videoUpdates: [], // the bodies videos.update received
      streamsPushing: true, // the live key's stream: active and receiving data
      activeChat: "", // the chat viewers write in: the video's liveStreamingDetails.activeLiveChatId
      broadcastChat: null, // what liveBroadcasts.list says in snippet.liveChatId, when it is another (issue #395)
      viewers: 1, // the video's concurrentViewers; null leaves the figure out, as YouTube sometimes does
      hideActive: false, // the video answers without activeLiveChatId while live
      failures: [], // queued failures: { mode, times, on }
      delays: {}, // how long the answers of an endpoint wait, in ms: { list, broadcasts, videos } (#566)
      weather: { scenario: "default", forecast: 0, models: 0, glmListings: 0, glmFiles: 0, radiation: 0 }, // #634, #659
    };
    newBroadcast();
  }
  function chatId() {
    return state.activeChat;
  }
  function newBroadcast(id, meta) {
    state.broadcast++;
    state.currentId = id || `broadcast-${state.broadcast}`;
    if (meta) state.current = meta;
    state.live = true;
    state.activeChat = `chat-${state.broadcast}`;
    state.broadcastChat = null;
    state.chats.set(chatId(), { ended: false, messages: [] });
  }
  // The broadcast names in snippet.liveChatId a chat nobody writes in, while its video's active chat is the real
  // one (what happened on 2026-12-06, issue #395). Listing that chat works and returns nothing.
  function splitBroadcastChat() {
    state.broadcastChat = `broadcast-chat-${state.broadcast}`;
    state.chats.set(state.broadcastChat, { ended: false, messages: [] });
  }
  // The video's active chat changes mid-broadcast; the old one stays readable and silent.
  function switchActiveChat() {
    const old = state.activeChat;
    state.activeChat = `${old.replace(/-active\d+$/, "")}-active${state.seq + 1}`;
    state.chats.set(state.activeChat, { ended: false, messages: [] });
    if (!state.broadcastChat) state.broadcastChat = old;
    return state.activeChat;
  }
  function setViewers(n) {
    state.viewers = n;
  }
  // The video, still live, answers with no activeLiveChatId: the radio falls back to the broadcast's chat id.
  function hideActiveChat(hide = true) {
    state.hideActive = hide;
  }
  function endBroadcast() {
    const id = chatId();
    const chat = state.chats.get(id);
    if (chat) chat.ended = true;
    if (state.live) state.completed.push({ id: state.currentId, meta: state.current, endedAt: new Date().toISOString() });
    state.live = false;
    for (const s of streams) if (s.liveChatId === id) s.end(new Date().toISOString());
  }

  // No broadcast ever existed on the channel: nothing live, nothing completed.
  function clearBroadcasts() {
    endBroadcast();
    state.completed = [];
  }
  // Whether the live key's stream is pushing (status.streamStatus active, health good) or not (inactive, noData).
  function setStreamPushing(pushing = true) {
    state.streamsPushing = pushing;
  }
  function liveStreams() {
    return [
      { kind: "youtube#liveStream", id: "stream-live", cdn: { ingestionInfo: { streamName: config.streamKey } }, status: state.streamsPushing ? { streamStatus: "active", healthStatus: { status: "good" } } : { streamStatus: "inactive", healthStatus: { status: "noData" } } },
      { kind: "youtube#liveStream", id: "stream-test", cdn: { ingestionInfo: { streamName: config.testStreamKey } }, status: { streamStatus: "active", healthStatus: { status: "good" } } },
    ];
  }
  function pushing(streamId) {
    return streamId === "stream-test" || (streamId === "stream-live" && state.streamsPushing);
  }
  // A created broadcast goes live (auto-start): it becomes the channel's live one, with a fresh chat.
  function goLive(b) {
    if (b.live || !b.streamId || !b.meta.contentDetails?.enableAutoStart || !pushing(b.streamId)) return;
    if (state.live) endBroadcast();
    b.live = true;
    newBroadcast(b.id, b.meta);
  }
  // The stream reconnects (fm-stream restarted): auto-start fires on what is bound to it.
  function reconnectStream() {
    for (const b of state.created) goLive(b);
  }
  function broadcastResource(id, meta, lifeCycleStatus, extra = {}) {
    return {
      kind: "youtube#liveBroadcast",
      id,
      snippet: { title: meta.title, description: meta.description, channelId: BOT_CHANNEL, ...extra },
      status: { lifeCycleStatus, privacyStatus: meta.privacyStatus, selfDeclaredMadeForKids: meta.selfDeclaredMadeForKids },
      contentDetails: meta.contentDetails,
    };
  }

  // `publishedAt` (epoch ms): when the viewer wrote it, for a message YouTube holds before the radio reads it (#587).
  function addMessage(liveChatId, author, text, channelId, publishedAt) {
    const chat = state.chats.get(liveChatId);
    if (!chat) return null;
    const seq = ++state.seq;
    const item = {
      kind: "youtube#liveChatMessage",
      id: `msg-${seq}`,
      snippet: {
        type: "textMessageEvent",
        liveChatId,
        authorChannelId: channelId,
        publishedAt: new Date(publishedAt ?? Date.now()).toISOString(),
        hasDisplayContent: true,
        displayMessage: text,
        textMessageDetails: { messageText: text },
      },
      authorDetails: {
        channelId,
        displayName: author,
        isChatOwner: channelId === BOT_CHANNEL,
        isChatModerator: false,
        isChatSponsor: false,
        isVerified: false,
      },
    };
    chat.messages.push({ seq, item });
    for (const s of streams) if (s.liveChatId === liveChatId) s.push(seq, item);
    return item;
  }

  function inject(author, text, publishedAt) {
    const name = author.startsWith("@") ? author : `@${author}`;
    return addMessage(chatId(), name, text, `UC-${name.slice(1).replace(/[^a-z0-9_]/gi, "") || "viewer"}`, publishedAt);
  }

  // A line typed by the person who owns the radio's channel (the broadcaster), not by the bot.
  function injectOwner(author, text) {
    return addMessage(chatId(), author, text, BOT_CHANNEL);
  }

  // A queued failure for the next matching call: "quota", "unauthorized", "server-error" (list), "invalid-grant"
  // (token), "stream-unavailable" and "stream-drop" (when a stream opens: "stream-open"), "no-answer" (list: never
  // answers).
  function takeFailure(kind) {
    const f = state.failures[0];
    if (!f || (f.on && f.on !== kind)) return null;
    if (--f.times <= 0) state.failures.shift();
    return f.mode;
  }

  function charge(res, units) {
    if (state.quotaUsed + units > config.quotaPerDay) {
      apiError(res, 403, "quotaExceeded", "The request cannot be completed because you have exceeded your quota.");
      return false;
    }
    state.quotaUsed += units;
    return true;
  }

  // A refused call (401) is charged like an answered one, as Google does.
  function authorized(req, res, units) {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!state.tokens.has(token)) {
      state.quotaUsed += units;
      apiError(res, 401, "authError", "Request had invalid authentication credentials.");
      return false;
    }
    return true;
  }

  function readBody(req) {
    return new Promise((resolve) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => resolve(body));
    });
  }

  const json = (res, code, data) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(data));

  // The messages after a page token, or (no token) the most recent ones, never older.
  function page(chat, token, max) {
    const after = token ? Number(String(token).replace(/^p/, "")) : Math.max(0, (chat.messages.at(-max)?.seq ?? state.seq + 1) - 1);
    const items = chat.messages.filter((m) => m.seq > after).slice(0, max);
    const last = items.length ? items.at(-1).seq : token ? after : (chat.messages.at(-1)?.seq ?? state.seq);
    return { items, last };
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://fake");
    const route = `${req.method} ${url.pathname}`;

    // ---- Google OAuth ------------------------------------------------------------------------------
    if (route === "POST /token") {
      state.calls.token++;
      const form = new URLSearchParams(await readBody(req));
      if (form.get("grant_type") !== "refresh_token" || form.get("client_id") !== config.clientId || form.get("client_secret") !== config.clientSecret || form.get("refresh_token") !== config.refreshToken || takeFailure("token") === "invalid-grant") {
        return json(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      }
      const token = `fake-access-${++state.tokenCount}`;
      state.tokens.add(token);
      return json(res, 200, { access_token: token, expires_in: config.tokenTtl, token_type: "Bearer", scope: "https://www.googleapis.com/auth/youtube" });
    }

    // ---- Open-Meteo ----------------------------------------------------------------------------------
    // A fixed breezy afternoon, so the waves a test asks for fit within what the weather allows. At 17 °C, under the
    // beach groups' 18 °C (scene/families.js, #577): no E2E scene gets groups by the season, only when a test asks.
    if (route === "GET /v1/forecast") {
      const scenario = WEATHER_SCENARIOS[state.weather.scenario];
      // The 6 forecast models' current 15 minutes (#634): all dry on the default afternoon, else the scenario's.
      if (url.searchParams.has("models")) {
        state.weather.models++;
        if (scenario) return json(res, 200, weatherFixture(scenario.models));
        const models = url.searchParams.get("models").split(",");
        return json(res, 200, { minutely_15: Object.fromEntries(models.map((m) => [`precipitation_${m}`, [0]])) });
      }
      state.weather.forecast++;
      if (scenario) {
        const body = weatherFixture(scenario.reading);
        if (scenario.code) body.current.weather_code = scenario.code;
        return json(res, 200, body);
      }
      return json(res, 200, {
        current: { temperature_2m: 17, weather_code: 2, cloud_cover: 40, precipitation: 0, rain: 0, showers: 0, snowfall: 0, wind_speed_10m: 25, wind_direction_10m: 90, wind_gusts_10m: 30, visibility: 20000, is_day: 1 },
        daily: { sunrise: ["2026-10-25T06:20"], sunset: ["2026-10-25T19:45"] },
      });
    }

    // The satellite radiation (#659): the scenario's own, else an empty series, so no measurement, and the sky is the
    // forecast's.
    if (route === "GET /v1/archive") {
      state.weather.radiation++;
      const radiation = WEATHER_SCENARIOS[state.weather.scenario]?.radiation;
      if (radiation) return json(res, 200, radiationNow(radiation));
      return json(res, 200, { hourly: { time: [], shortwave_radiation: [], terrestrial_radiation: [] } });
    }

    // ---- NOAA's GOES-19 lightning mapper (#634) ------------------------------------------------------
    // The bucket's listing names a file ending 20 s and 40 s ago (in the hour asked), and every file is the recorded
    // one with no flash near the beach: a recent, valid answer with no lightning. Nothing the request sent is echoed
    // back (only keys the fake builds from the clock), so the listing carries no reflected markup. A scenario with the
    // satellite down answers 503 to both, counted all the same.
    if (route === "GET /glm/" && url.searchParams.get("list-type") === "2") {
      state.weather.glmListings++;
      if (WEATHER_SCENARIOS[state.weather.scenario]?.lightningDown) return apiError(res, 503, "backendError", "the satellite is down");
      const prefix = url.searchParams.get("prefix") || "";
      const now = Date.now();
      const keys = [now - 40_000, now - 20_000].map(glmKey).filter((k) => k.startsWith(prefix));
      res.writeHead(200, { "content-type": "application/xml" });
      return res.end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><KeyCount>${keys.length}</KeyCount><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`);
    }
    if (req.method === "GET" && /^\/glm\/GLM-L2-LCFA\/[\w/.-]+\.nc$/.test(url.pathname)) {
      state.weather.glmFiles++;
      if (WEATHER_SCENARIOS[state.weather.scenario]?.lightningDown) return apiError(res, 503, "backendError", "the satellite is down");
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return res.end(fs.readFileSync(path.join(WEATHER_FIXTURES, "glm-no-flash.nc")));
    }

    // ---- YouTube Data API v3 -----------------------------------------------------------------------
    if (route === "GET /youtube/v3/liveBroadcasts") {
      if (!authorized(req, res, COSTS.broadcasts)) return;
      state.calls.broadcasts++;
      await held("broadcasts");
      const failure = takeFailure("broadcasts");
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (!charge(res, COSTS.broadcasts)) return;
      const live = () => (state.live ? [broadcastResource(state.currentId, state.current, "live", { liveChatId: state.broadcastChat || chatId() })] : []);
      const completed = () => state.completed.map((b) => broadcastResource(b.id, b.meta, "complete", { actualEndTime: b.endedAt }));
      const created = () => state.created.filter((b) => !b.live).map((b) => broadcastResource(b.id, b.meta, b.streamId ? "ready" : "created"));
      const id = url.searchParams.get("id");
      const status = url.searchParams.get("broadcastStatus");
      const items = id ? [...live(), ...completed(), ...created()].filter((b) => b.id === id) : status === "completed" ? completed().reverse() : live();
      return json(res, 200, { kind: "youtube#liveBroadcastListResponse", items, pageInfo: { totalResults: items.length, resultsPerPage: 25 } });
    }

    // videos.list?part=liveStreamingDetails&id=<the broadcast's id>: the chat viewers write in, and how many watch.
    if (route === "GET /youtube/v3/videos") {
      if (!authorized(req, res, COSTS.videos)) return;
      state.calls.videos++;
      await held("videos");
      const failure = takeFailure("videos");
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (!charge(res, COSTS.videos)) return;
      const ids = String(url.searchParams.get("id") || "").split(",");
      const ended = state.completed.find((b) => ids.includes(b.id) && b.id !== state.currentId);
      const snippet = (meta) => ({ title: meta.title, description: meta.description, categoryId: meta.categoryId, channelId: BOT_CHANNEL });
      const items = ids.includes(state.currentId)
        ? [{ kind: "youtube#video", id: state.currentId, snippet: snippet(state.current), liveStreamingDetails: state.live ? { ...(state.hideActive ? {} : { activeLiveChatId: chatId() }), ...(state.viewers == null ? {} : { concurrentViewers: String(state.viewers) }) } : { actualEndTime: new Date().toISOString() } }]
        : ended
          ? [{ kind: "youtube#video", id: ended.id, snippet: snippet(ended.meta), liveStreamingDetails: { actualEndTime: ended.endedAt } }]
          : [];
      return json(res, 200, { kind: "youtube#videoListResponse", items, pageInfo: { totalResults: items.length, resultsPerPage: items.length } });
    }

    // liveStreams.list?part=id,cdn,status&mine=true: the channel's stream keys' streams and whether they push.
    if (route === "GET /youtube/v3/liveStreams") {
      if (!authorized(req, res, COSTS.liveStreams)) return;
      state.calls.liveStreams++;
      if (!charge(res, COSTS.liveStreams)) return;
      const items = liveStreams();
      return json(res, 200, { kind: "youtube#liveStreamListResponse", items, pageInfo: { totalResults: items.length, resultsPerPage: items.length } });
    }

    // liveBroadcasts.insert: a new broadcast, not yet bound.
    if (route === "POST /youtube/v3/liveBroadcasts") {
      if (!authorized(req, res, COSTS.broadcastInsert)) return;
      state.calls.broadcastInsert++;
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return apiError(res, 400, "parseError");
      }
      if (!body?.snippet?.title || !body?.snippet?.scheduledStartTime || !body?.status?.privacyStatus) return apiError(res, 400, "invalidValue");
      if (!charge(res, COSTS.broadcastInsert)) return;
      state.inserts.push(body);
      const id = `created-${state.created.length + 1}`;
      const meta = { title: body.snippet.title, description: body.snippet.description || "", categoryId: "", privacyStatus: body.status.privacyStatus, selfDeclaredMadeForKids: body.status.selfDeclaredMadeForKids, contentDetails: body.contentDetails || {} };
      state.created.push({ id, meta, streamId: null, live: false });
      return json(res, 200, broadcastResource(id, meta, "created"));
    }

    // liveBroadcasts.bind?id=…&streamId=…: the broadcast takes the stream; with autoStartOnBind it goes live at once.
    if (route === "POST /youtube/v3/liveBroadcasts/bind") {
      if (!authorized(req, res, COSTS.bind)) return;
      state.calls.bind++;
      const b = state.created.find((x) => x.id === url.searchParams.get("id"));
      const streamId = url.searchParams.get("streamId");
      if (!b) return apiError(res, 404, "liveBroadcastNotFound");
      if (takeFailure("bind") === "server-error") return apiError(res, 503, "backendError");
      if (!liveStreams().some((x) => x.id === streamId)) return apiError(res, 404, "liveStreamNotFound");
      if (!charge(res, COSTS.bind)) return;
      b.streamId = streamId;
      state.binds.push({ id: b.id, streamId });
      if (config.autoStartOnBind) goLive(b);
      return json(res, 200, broadcastResource(b.id, b.meta, b.live ? "live" : "ready"));
    }

    // videos.update?part=snippet: the title, description and category of a broadcast's video.
    if (route === "PUT /youtube/v3/videos") {
      if (!authorized(req, res, COSTS.videoUpdate)) return;
      state.calls.videoUpdate++;
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return apiError(res, 400, "parseError");
      }
      const b = state.created.find((x) => x.id === body?.id);
      if (!b) return apiError(res, 404, "videoNotFound");
      if (!body.snippet?.title || !body.snippet?.categoryId) return apiError(res, 400, "invalidValue");
      if (!charge(res, COSTS.videoUpdate)) return;
      state.videoUpdates.push(body);
      b.meta = { ...b.meta, title: body.snippet.title, description: body.snippet.description || "", categoryId: body.snippet.categoryId };
      if (b.live && state.currentId === b.id) state.current = b.meta;
      return json(res, 200, { kind: "youtube#video", id: b.id, snippet: body.snippet });
    }

    if (route === "GET /youtube/v3/liveChat/messages") {
      if (!authorized(req, res, COSTS.list)) return;
      state.calls.list++;
      await held("list");
      const failure = takeFailure("list");
      if (failure === "unauthorized") {
        state.tokens.clear();
        state.quotaUsed += COSTS.list;
        return apiError(res, 401, "authError", "Request had invalid authentication credentials.");
      }
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (failure === "quota") return apiError(res, 403, "quotaExceeded", "The request cannot be completed because you have exceeded your quota.");
      if (failure === "no-answer") return; // the call hangs: no answer until the fake closes (#587)
      const chat = state.chats.get(url.searchParams.get("liveChatId"));
      if (!chat) return apiError(res, 404, "liveChatNotFound");
      if (chat.ended) return apiError(res, 403, "liveChatEnded", "The live chat is no longer live.");
      if (!charge(res, COSTS.list)) return;
      const max = Math.min(Number(url.searchParams.get("maxResults") || 500), config.pageSize);
      const { items, last } = page(chat, url.searchParams.get("pageToken"), max);
      return json(res, 200, {
        kind: "youtube#liveChatMessageListResponse",
        nextPageToken: `p${last}`,
        pollingIntervalMillis: config.pollingIntervalMillis,
        pageInfo: { totalResults: items.length, resultsPerPage: items.length },
        items: items.map((m) => m.item),
      });
    }

    if (route === "POST /youtube/v3/liveChat/messages") {
      if (!authorized(req, res, COSTS.insert)) return;
      state.calls.insert++;
      const failure = takeFailure("insert");
      if (failure === "quota") return apiError(res, 403, "quotaExceeded");
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch {
        return apiError(res, 400, "parseError");
      }
      const s = body && body.snippet;
      // YouTube's 200-character limit, counted in code points as docs/SPEC.md 4.4 says (the bot's emoji is one).
      const text = s && s.textMessageDetails && s.textMessageDetails.messageText;
      if (!s || s.type !== "textMessageEvent" || typeof text !== "string" || !text || [...text].length > 200) return apiError(res, 400, "invalidValue");
      const chat = state.chats.get(s.liveChatId);
      if (!chat) return apiError(res, 404, "liveChatNotFound");
      if (chat.ended) return apiError(res, 403, "liveChatEnded");
      if (!charge(res, COSTS.insert)) return;
      const item = addMessage(s.liveChatId, BOT_NAME, text, BOT_CHANNEL);
      state.posts.push({ text, author: BOT_NAME, liveChatId: s.liveChatId, at: Date.now() });
      return json(res, 200, item);
    }

    // ---- control API for tests ---------------------------------------------------------------------
    if (route === "POST /__fake/messages") {
      const body = JSON.parse((await readBody(req)) || "{}");
      const items = Array.isArray(body.messages) ? body.messages : [body];
      return json(res, 200, items.map((m) => inject(m.author, m.text)));
    }
    if (route === "GET /__fake/posts") return json(res, 200, state.posts);
    if (route === "GET /__fake/stats") return json(res, 200, stats());
    if (route === "POST /__fake/weather") {
      const body = JSON.parse((await readBody(req)) || "{}");
      if (!Object.hasOwn(WEATHER_SCENARIOS, body.scenario)) return json(res, 400, { error: "unknown scenario" });
      state.weather.scenario = body.scenario;
      return json(res, 200, { ...state.weather });
    }
    if (route === "POST /__fake/fail") {
      const body = JSON.parse((await readBody(req)) || "{}");
      fail(body.mode, body.times, body.on);
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/end-broadcast") {
      endBroadcast();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/start-broadcast") {
      newBroadcast();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/clear-broadcasts") {
      clearBroadcasts();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/stream-pushing") {
      setStreamPushing(JSON.parse((await readBody(req)) || "{}").pushing !== false);
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/reconnect-stream") {
      reconnectStream();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/split-broadcast-chat") {
      splitBroadcastChat();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/switch-active-chat") {
      switchActiveChat();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/hide-active-chat") {
      hideActiveChat(JSON.parse((await readBody(req)) || "{}").hide !== false);
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/viewers") {
      setViewers(Number(JSON.parse((await readBody(req)) || "{}").viewers) || 0);
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/drop-streams") {
      dropStreams();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/revoke-tokens") {
      revokeTokens();
      return json(res, 200, stats());
    }
    if (route === "POST /__fake/reset") {
      reset();
      return json(res, 200, stats());
    }
    res.writeHead(404).end();
  }

  // ---- liveChatMessages.streamList (gRPC) ------------------------------------------------------------
  function streamList(call) {
    state.calls.stream++;
    const auth = call.metadata.get("authorization")[0] || "";
    const token = String(auth).startsWith("Bearer ") ? String(auth).slice(7) : "";
    const failure = takeFailure("stream-open");
    const fail = (code, details) => call.emit("error", { code, details });
    if (failure === "stream-unavailable") return fail(grpc.status.UNAVAILABLE, "The service is currently unavailable.");
    if (failure === "quota") return fail(grpc.status.RESOURCE_EXHAUSTED, "quotaExceeded");
    if (!state.tokens.has(token)) {
      state.quotaUsed += COSTS.stream; // refused, and charged
      return fail(grpc.status.UNAUTHENTICATED, "Request had invalid authentication credentials.");
    }
    const req = call.request;
    const chat = state.chats.get(req.liveChatId);
    if (!chat) return fail(grpc.status.NOT_FOUND, "liveChatNotFound");
    if (chat.ended) return fail(grpc.status.FAILED_PRECONDITION, "LIVE_CHAT_ENDED");
    if (state.quotaUsed + COSTS.stream > config.quotaPerDay) return fail(grpc.status.RESOURCE_EXHAUSTED, "quotaExceeded");
    state.quotaUsed += COSTS.stream;
    // Every response pushed is charged; when the day's quota runs out the stream ends with quotaExceeded.
    let open = true;
    let entry = null;
    const send = (response) => {
      if (!open) return false;
      if (state.quotaUsed + COSTS.streamResponse > config.quotaPerDay) {
        open = false;
        streams.delete(entry);
        fail(grpc.status.RESOURCE_EXHAUSTED, "quotaExceeded");
        return false;
      }
      state.quotaUsed += COSTS.streamResponse;
      call.write(response);
      return true;
    };

    const first = page(chat, req.pageToken || null, req.pageToken ? 2000 : RECENT);
    if (!send({ kind: "youtube#liveChatMessageListResponse", nextPageToken: `p${first.last}`, pollingIntervalMillis: config.pollingIntervalMillis, items: first.items.map((m) => toProto(m.item)) })) return;
    if (failure === "stream-drop") return call.end();

    entry = {
      liveChatId: req.liveChatId,
      push(seq, item) {
        send({ kind: "youtube#liveChatMessageListResponse", nextPageToken: `p${seq}`, items: [toProto(item)] });
      },
      end(offlineAt) {
        streams.delete(entry);
        if (!open) return;
        if (offlineAt && !send({ kind: "youtube#liveChatMessageListResponse", offlineAt, items: [] })) return;
        open = false;
        call.end();
      },
    };
    streams.add(entry);
    call.on("cancelled", () => {
      open = false;
      streams.delete(entry);
    });
  }

  // The server closes every open stream (as YouTube may at any time).
  function dropStreams() {
    for (const s of [...streams]) s.end();
  }
  // Every access token stops working (as when they expire).
  function revokeTokens() {
    state.tokens.clear();
  }

  // Every later answer of one endpoint ("list", "broadcasts" or "videos") waits ms first, as on a loaded machine
  // (#566); 0 answers at once again. The call is counted when it arrives.
  function delay(ms, on) {
    if (!["list", "broadcasts", "videos"].includes(on)) throw new Error(`no delay for ${on}`);
    state.delays[on] = ms;
  }
  const held = (on) => (state.delays[on] ? new Promise((r) => setTimeout(r, state.delays[on])) : null);

  function fail(mode, times = 1, on) {
    const defaults = { quota: "list", unauthorized: "list", "server-error": "list", "no-answer": "list", "invalid-grant": "token", "stream-unavailable": "stream-open", "stream-drop": "stream-open" };
    state.failures.push({ mode, times, on: on || defaults[mode] });
  }
  function stats() {
    return { currentId: state.live ? state.currentId : null, liveChatId: state.live ? chatId() : null, broadcastChatId: state.live ? state.broadcastChat || chatId() : null, viewers: state.viewers, broadcast: state.broadcast, quotaUsed: state.quotaUsed, calls: { ...state.calls }, posts: state.posts.length, streams: streams.size, weather: { ...state.weather } };
  }

  reset();
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      res.writeHead(500).end(String(err));
    });
  });
  const definition = protoLoader.loadSync(PROTO, { keepCase: false, longs: String, enums: String, defaults: false, oneofs: true });
  const service = grpc.loadPackageDefinition(definition).youtube.api.v3.V3DataLiveChatMessageService.service;
  const rpc = new grpc.Server();
  rpc.addService(service, { StreamList: streamList });

  return new Promise((resolve, reject) => {
    rpc.bindAsync(`127.0.0.1:${config.grpcPort}`, grpc.ServerCredentials.createInsecure(), (err, grpcPort) => {
      if (err) return reject(err);
      server.listen(config.port, "127.0.0.1", () => {
        const base = `http://127.0.0.1:${server.address().port}`;
        resolve({
          url: base,
          apiBase: `${base}/youtube/v3`,
          tokenUrl: `${base}/token`,
          grpcTarget: `127.0.0.1:${grpcPort}`,
          credentials: { clientId: config.clientId, clientSecret: config.clientSecret, refreshToken: config.refreshToken },
          botChannel: BOT_CHANNEL,
          inject,
          injectOwner,
          posts: () => state.posts.slice(),
          stats,
          fail,
          delay,
          endBroadcast,
          startBroadcast: () => newBroadcast(),
          clearBroadcasts,
          setStreamPushing,
          reconnectStream,
          streamKeys: { live: config.streamKey, test: config.testStreamKey },
          // What the recovery did (issue #412): the insert bodies, binds, video updates and the created broadcasts.
          recovery: () => ({ inserts: state.inserts.slice(), binds: state.binds.slice(), videoUpdates: state.videoUpdates.slice(), created: state.created.map((b) => ({ id: b.id, streamId: b.streamId, live: b.live, meta: b.meta })), current: state.live ? { id: state.currentId, ...state.current } : null }),
          splitBroadcastChat,
          switchActiveChat,
          setViewers,
          hideActiveChat,
          dropStreams,
          revokeTokens,
          reset,
          close: () =>
            new Promise((r) => {
              dropStreams();
              rpc.forceShutdown();
              server.close(r);
              server.closeAllConnections(); // a call held with "no-answer" too
            }),
        });
      });
    });
  });
}

// node tests/fake-youtube/server.mjs --port 8195 --grpc-port 8196 [--page-size 5] [--polling 500]
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? Number(process.argv[i + 1]) : fallback;
  };
  const fake = await startFakeYouTube({ port: arg("--port", 8195), grpcPort: arg("--grpc-port", 8196), pageSize: arg("--page-size", 500), pollingIntervalMillis: arg("--polling", 1000) });
  console.log(`fake YouTube on ${fake.url} · api ${fake.apiBase} · token ${fake.tokenUrl} · grpc ${fake.grpcTarget}`);
}

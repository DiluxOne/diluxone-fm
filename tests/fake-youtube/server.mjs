// A fake of the slice of Google's APIs the radio uses: the OAuth token endpoint, liveBroadcasts.list, videos.list
// (liveStreamingDetails: the video's active chat id and its viewers),
// liveChatMessages.list/insert (REST) and liveChatMessages.streamList (gRPC, controller/stream_list.proto), with
// real-looking pagination, pollingIntervalMillis, quota and errors. Tests drive it in-process (startFakeYouTube)
// or over HTTP under /__fake/ (the E2E suite runs it as its own process:
// node tests/fake-youtube/server.mjs --port 8195 --grpc-port 8196).
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";

// As Google charges them (controller/youtube.ts COSTS): a streamList connection, and each response it pushes.
const COSTS = { broadcasts: 1, videos: 1, list: 5, insert: 20, stream: 5, streamResponse: 5 };
const BOT_CHANNEL = "UC-diluxone-fm";
// The radio's channel is named like the bot (infra/README.md): its replies show in the chat under this name.
const BOT_NAME = "DiluxOne FM (IA)";
const RECENT = 20; // what a stream opened without a pageToken sends first: the most recent messages
const PROTO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "controller", "stream_list.proto");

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
      calls: { token: 0, broadcasts: 0, videos: 0, list: 0, insert: 0, stream: 0 },
      activeChat: "", // the chat viewers write in: the video's liveStreamingDetails.activeLiveChatId
      broadcastChat: null, // what liveBroadcasts.list says in snippet.liveChatId, when it is another (issue #395)
      viewers: 1, // the video's concurrentViewers
      hideActive: false, // the video answers without activeLiveChatId while live
      failures: [], // queued failures: { mode, times, on }
    };
    newBroadcast();
  }
  function chatId() {
    return state.activeChat;
  }
  function newBroadcast() {
    state.broadcast++;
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
    state.live = false;
    for (const s of streams) if (s.liveChatId === id) s.end(new Date().toISOString());
  }

  function addMessage(liveChatId, author, text, channelId) {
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
        publishedAt: new Date().toISOString(),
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

  function inject(author, text) {
    const name = author.startsWith("@") ? author : `@${author}`;
    return addMessage(chatId(), name, text, `UC-${name.slice(1).replace(/[^a-z0-9_]/gi, "") || "viewer"}`);
  }

  // A line typed by the person who owns the radio's channel (the broadcaster), not by the bot.
  function injectOwner(author, text) {
    return addMessage(chatId(), author, text, BOT_CHANNEL);
  }

  // A queued failure for the next matching call: "quota", "unauthorized", "server-error" (list), "invalid-grant"
  // (token), "stream-unavailable" and "stream-drop" (when a stream opens: "stream-open").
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
    // A fixed breezy afternoon, so the waves a test asks for fit within what the weather allows.
    if (route === "GET /v1/forecast") {
      return json(res, 200, {
        current: { temperature_2m: 18, weather_code: 2, cloud_cover: 40, precipitation: 0, rain: 0, showers: 0, snowfall: 0, wind_speed_10m: 25, wind_direction_10m: 90, wind_gusts_10m: 30, visibility: 20000, is_day: 1 },
        daily: { sunrise: ["2026-10-25T06:20"], sunset: ["2026-10-25T19:45"] },
      });
    }

    // ---- YouTube Data API v3 -----------------------------------------------------------------------
    if (route === "GET /youtube/v3/liveBroadcasts") {
      if (!authorized(req, res, COSTS.broadcasts)) return;
      state.calls.broadcasts++;
      const failure = takeFailure("broadcasts");
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (!charge(res, COSTS.broadcasts)) return;
      const items = state.live
        ? [{ kind: "youtube#liveBroadcast", id: `broadcast-${state.broadcast}`, snippet: { title: "DiluxOne FM · en vivo", channelId: BOT_CHANNEL, liveChatId: state.broadcastChat || chatId() }, status: { lifeCycleStatus: "live" } }]
        : [];
      return json(res, 200, { kind: "youtube#liveBroadcastListResponse", items, pageInfo: { totalResults: items.length, resultsPerPage: 25 } });
    }

    // videos.list?part=liveStreamingDetails&id=<the broadcast's id>: the chat viewers write in, and how many watch.
    if (route === "GET /youtube/v3/videos") {
      if (!authorized(req, res, COSTS.videos)) return;
      state.calls.videos++;
      const failure = takeFailure("videos");
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (!charge(res, COSTS.videos)) return;
      const ids = String(url.searchParams.get("id") || "").split(",");
      const items = ids.includes(`broadcast-${state.broadcast}`)
        ? [{ kind: "youtube#video", id: `broadcast-${state.broadcast}`, liveStreamingDetails: state.live ? { ...(state.hideActive ? {} : { activeLiveChatId: chatId() }), concurrentViewers: String(state.viewers) } : { actualEndTime: new Date().toISOString() } }]
        : [];
      return json(res, 200, { kind: "youtube#videoListResponse", items, pageInfo: { totalResults: items.length, resultsPerPage: items.length } });
    }

    if (route === "GET /youtube/v3/liveChat/messages") {
      if (!authorized(req, res, COSTS.list)) return;
      state.calls.list++;
      const failure = takeFailure("list");
      if (failure === "unauthorized") {
        state.tokens.clear();
        state.quotaUsed += COSTS.list;
        return apiError(res, 401, "authError", "Request had invalid authentication credentials.");
      }
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (failure === "quota") return apiError(res, 403, "quotaExceeded", "The request cannot be completed because you have exceeded your quota.");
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
      const text = s && s.textMessageDetails && s.textMessageDetails.messageText;
      if (!s || s.type !== "textMessageEvent" || typeof text !== "string" || !text || text.length > 200) return apiError(res, 400, "invalidValue");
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

  function fail(mode, times = 1, on) {
    const defaults = { quota: "list", unauthorized: "list", "server-error": "list", "invalid-grant": "token", "stream-unavailable": "stream-open", "stream-drop": "stream-open" };
    state.failures.push({ mode, times, on: on || defaults[mode] });
  }
  function stats() {
    return { liveChatId: state.live ? chatId() : null, broadcastChatId: state.live ? state.broadcastChat || chatId() : null, viewers: state.viewers, broadcast: state.broadcast, quotaUsed: state.quotaUsed, calls: { ...state.calls }, posts: state.posts.length, streams: streams.size };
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
          endBroadcast,
          startBroadcast: newBroadcast,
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

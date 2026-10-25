// A fake of the slice of Google's APIs the radio uses: the OAuth token endpoint, liveBroadcasts.list and
// liveChatMessages.list/insert, with real-looking pagination, pollingIntervalMillis, quota and errors.
// Tests drive it in-process (startFakeYouTube) or over HTTP under /__fake/ (the E2E suite runs it as its own
// process: node tests/fake-youtube/server.mjs --port 8195).
import http from "node:http";

const COSTS = { broadcasts: 1, list: 5, insert: 20 };
const BOT_CHANNEL = "UC-diluxone-fm";

function apiError(res, code, reason, message) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code, message: message || reason, errors: [{ reason, message: message || reason }] } }));
}

export function startFakeYouTube(options = {}) {
  const config = {
    port: options.port ?? 0,
    pageSize: options.pageSize ?? 500,
    pollingIntervalMillis: options.pollingIntervalMillis ?? 1000,
    quotaPerDay: options.quotaPerDay ?? 10_000,
    tokenTtl: options.tokenTtl ?? 3600,
    clientId: options.clientId ?? "fake-client",
    clientSecret: options.clientSecret ?? "fake-secret",
    refreshToken: options.refreshToken ?? "fake-refresh",
  };

  let state;
  function reset() {
    state = {
      tokens: new Set(),
      tokenCount: 0,
      broadcast: 0,
      live: true,
      chats: new Map(), // liveChatId → { ended, messages: [{ seq, item }] }
      seq: 0,
      posts: [],
      quotaUsed: 0,
      calls: { token: 0, broadcasts: 0, list: 0, insert: 0 },
      failures: [], // queued one-shot failures: { mode, times }
    };
    newBroadcast();
  }
  function chatId() {
    return `chat-${state.broadcast}`;
  }
  function newBroadcast() {
    state.broadcast++;
    state.live = true;
    state.chats.set(chatId(), { ended: false, messages: [] });
  }
  function endBroadcast() {
    const chat = state.chats.get(chatId());
    if (chat) chat.ended = true;
    state.live = false;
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
    return item;
  }

  function inject(author, text) {
    const name = author.startsWith("@") ? author : `@${author}`;
    return addMessage(chatId(), name, text, `UC-${name.slice(1).replace(/[^a-z0-9_]/gi, "") || "viewer"}`);
  }

  // A queued failure for the next matching call ("quota", "unauthorized", "server-error").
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

  function authorized(req, res) {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!state.tokens.has(token)) {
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

    // ---- YouTube Data API v3 -----------------------------------------------------------------------
    if (route === "GET /youtube/v3/liveBroadcasts") {
      if (!authorized(req, res)) return;
      state.calls.broadcasts++;
      const failure = takeFailure("broadcasts");
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (!charge(res, COSTS.broadcasts)) return;
      const items = state.live
        ? [{ kind: "youtube#liveBroadcast", id: `broadcast-${state.broadcast}`, snippet: { title: "DiluxOne FM · en vivo", channelId: BOT_CHANNEL, liveChatId: chatId() }, status: { lifeCycleStatus: "live" } }]
        : [];
      return json(res, 200, { kind: "youtube#liveBroadcastListResponse", items, pageInfo: { totalResults: items.length, resultsPerPage: 25 } });
    }

    if (route === "GET /youtube/v3/liveChat/messages") {
      if (!authorized(req, res)) return;
      state.calls.list++;
      const failure = takeFailure("list");
      if (failure === "unauthorized") {
        state.tokens.clear();
        return apiError(res, 401, "authError", "Request had invalid authentication credentials.");
      }
      if (failure === "server-error") return apiError(res, 503, "backendError");
      if (failure === "quota") return apiError(res, 403, "quotaExceeded", "The request cannot be completed because you have exceeded your quota.");
      const chat = state.chats.get(url.searchParams.get("liveChatId"));
      if (!chat) return apiError(res, 404, "liveChatNotFound");
      if (chat.ended) return apiError(res, 403, "liveChatEnded", "The live chat is no longer live.");
      if (!charge(res, COSTS.list)) return;
      const token = url.searchParams.get("pageToken");
      const max = Math.min(Number(url.searchParams.get("maxResults") || 500), config.pageSize);
      // No token: like YouTube, the most recent messages only, never older ones.
      const after = token ? Number(token.replace(/^p/, "")) : Math.max(0, (chat.messages.at(-max)?.seq ?? state.seq + 1) - 1);
      const items = chat.messages.filter((m) => m.seq > after).slice(0, max);
      const last = items.length ? items.at(-1).seq : token ? after : (chat.messages.at(-1)?.seq ?? state.seq);
      return json(res, 200, {
        kind: "youtube#liveChatMessageListResponse",
        nextPageToken: `p${last}`,
        pollingIntervalMillis: config.pollingIntervalMillis,
        pageInfo: { totalResults: items.length, resultsPerPage: items.length },
        items: items.map((m) => m.item),
      });
    }

    if (route === "POST /youtube/v3/liveChat/messages") {
      if (!authorized(req, res)) return;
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
      const item = addMessage(s.liveChatId, "DiluxOne FM", text, BOT_CHANNEL);
      state.posts.push({ text, liveChatId: s.liveChatId, at: Date.now() });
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
    if (route === "POST /__fake/reset") {
      reset();
      return json(res, 200, stats());
    }
    res.writeHead(404).end();
  }

  function fail(mode, times = 1, on) {
    state.failures.push({ mode, times, on: on || { quota: "list", unauthorized: "list", "server-error": "list", "invalid-grant": "token" }[mode] });
  }
  function stats() {
    return { liveChatId: state.live ? chatId() : null, broadcast: state.broadcast, quotaUsed: state.quotaUsed, calls: { ...state.calls }, posts: state.posts.length };
  }

  reset();
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      res.writeHead(500).end(String(err));
    });
  });

  return new Promise((resolve) => {
    server.listen(config.port, "127.0.0.1", () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({
        url: base,
        apiBase: `${base}/youtube/v3`,
        tokenUrl: `${base}/token`,
        credentials: { clientId: config.clientId, clientSecret: config.clientSecret, refreshToken: config.refreshToken },
        botChannel: BOT_CHANNEL,
        inject,
        posts: () => state.posts.slice(),
        stats,
        fail,
        endBroadcast,
        startBroadcast: newBroadcast,
        reset,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

// node tests/fake-youtube/server.mjs --port 8195 [--page-size 5] [--polling 500]
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? Number(process.argv[i + 1]) : fallback;
  };
  const fake = await startFakeYouTube({ port: arg("--port", 8195), pageSize: arg("--page-size", 500), pollingIntervalMillis: arg("--polling", 1000) });
  console.log(`fake YouTube on ${fake.url} · api ${fake.apiBase} · token ${fake.tokenUrl}`);
}

// GET /live: the read-only WebSocket that carries the radio's feed to the browsers (#331), on node:http with no
// dependency (RFC 6455, text frames out only). A browser that connects gets the last state first, then each message
// as it arrives. What browsers send is never read as data: pings get a pong, a close is answered, anything else is
// ignored, and a frame over 1 KiB (or a masked-frame violation) cuts the connection. Connections are capped in total
// (503) and per client address (429, #418), the address taken as /ingest takes it, and the Origin must be the site's
// own (its Host, or one of `origins`). Refusals are logged as counts only, never an address.
import { createHash } from "node:crypto";
import { clientAddress, fixedWindow } from "./ingest.mjs";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const DEFAULT_MAX_CLIENTS = 500;
export const DEFAULT_MAX_PER_ADDRESS = 5;
export const DEFAULT_PER_ADDRESS_PER_MINUTE = 20;
const WINDOW_MS = 60_000;
const MAX_ADDRESSES = 10_000;
const MAX_IN_FRAME = 1024;
const PING_MS = 30_000;

function frame(opcode, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const n = body.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64BE(BigInt(n));
    return b;
  })()]);
  return Buffer.concat([head, body]);
}

function refuse(socket, status, reason) {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function originAllowed(req, origins) {
  const origin = req.headers.origin;
  if (!origin) return false;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (origins.includes(url.origin)) return true;
  return url.host === req.headers.host && (url.protocol === "https:" || url.protocol === "http:");
}

// opts: snapshot() (the first message a browser gets), origins, maxClients, maxPerAddress (open sockets per address),
// perAddressPerMinute (new connections per address a minute), maxAddresses (the minute's addresses before they share
// one bucket), trustProxy (the address from App Service's X-Forwarded-For), now, log.
export function createLive({ snapshot, origins = [], maxClients = DEFAULT_MAX_CLIENTS, maxPerAddress = DEFAULT_MAX_PER_ADDRESS, perAddressPerMinute = DEFAULT_PER_ADDRESS_PER_MINUTE, maxAddresses = MAX_ADDRESSES, trustProxy = false, now = Date.now, log = () => {} }) {
  const clients = new Set();
  // Accepted connections per address this minute (refusals do not count, so a retry storm cannot extend a lockout).
  const minute = fixedWindow(now, WINDOW_MS);
  // Open sockets per address; an entry lives only while its address has one open.
  const openBy = new Map();
  const addressOf = new Map();
  const refused = {};
  const refuseCounted = (socket, reason, headers = "") => {
    refused[reason] = (refused[reason] || 0) + 1;
    log(`live: 429 ${reason} (${refused[reason]} refused)`);
    socket.end(`HTTP/1.1 429 Too Many Requests\r\n${headers}Connection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  // A socket leaves the set once, whichever way it goes, and its address's count goes down exactly then.
  const leave = (socket) => {
    if (!clients.delete(socket)) return;
    const address = addressOf.get(socket);
    addressOf.delete(socket);
    const n = (openBy.get(address) || 0) - 1;
    if (n > 0) openBy.set(address, n);
    else openBy.delete(address);
  };

  function upgrade(req, socket) {
    const key = String(req.headers["sec-websocket-key"] || "");
    if (String(req.headers.upgrade || "").toLowerCase() !== "websocket" || req.headers["sec-websocket-version"] !== "13" || !/^[A-Za-z0-9+/]{22}==$/.test(key)) return refuse(socket, 400, "Bad Request");
    if (!originAllowed(req, origins)) return refuse(socket, 403, "Forbidden");
    const address = clientAddress(req, trustProxy);
    if (minute.count(address) >= perAddressPerMinute) return refuseCounted(socket, "per-minute limit", `Retry-After: ${minute.retryAfter()}\r\n`);
    if ((openBy.get(address) || 0) >= maxPerAddress) return refuseCounted(socket, "per-address cap");
    if (clients.size >= maxClients) return refuse(socket, 503, "Service Unavailable");
    const accept = createHash("sha1").update(key + GUID).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.setNoDelay(true);
    clients.add(socket);
    addressOf.set(socket, address);
    openBy.set(address, (openBy.get(address) || 0) + 1);
    minute.addKey(address, maxAddresses);
    let buffer = Buffer.alloc(0);
    const drop = () => {
      leave(socket);
      socket.destroy();
    };
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const opcode = buffer[0] & 0x0f;
        const masked = (buffer[1] & 0x80) !== 0;
        let len = buffer[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) return;
          len = buffer.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) return drop(); // never that big from a browser that only listens
        if (!masked || len > MAX_IN_FRAME) return drop();
        if (buffer.length < offset + 4 + len) {
          if (buffer.length > MAX_IN_FRAME + 16) return drop();
          return;
        }
        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + len));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        buffer = buffer.subarray(offset + 4 + len);
        if (opcode === 0x8) {
          socket.end(frame(0x8, payload.subarray(0, 2)));
          leave(socket);
          return;
        }
        if (opcode === 0x9) socket.write(frame(0xa, payload));
        // Text, binary and pongs are ignored: the site takes nothing from browsers.
      }
    });
    socket.on("close", () => leave(socket));
    socket.on("error", () => leave(socket));
    socket.write(frame(0x1, JSON.stringify(snapshot())));
  }

  function broadcast(message) {
    if (!clients.size) return;
    const data = frame(0x1, JSON.stringify(message));
    for (const socket of clients) {
      // A browser that cannot keep up is dropped rather than buffered without end.
      if (socket.writableLength > 1_000_000) {
        leave(socket);
        socket.destroy();
        continue;
      }
      socket.write(data);
    }
  }

  const ping = setInterval(() => {
    for (const socket of clients) socket.write(frame(0x9, ""));
  }, PING_MS);
  ping.unref();

  function close() {
    clearInterval(ping);
    for (const socket of [...clients]) {
      leave(socket);
      socket.destroy();
    }
  }

  return { upgrade, broadcast, close, clients: () => clients.size, log };
}

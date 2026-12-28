import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { VOICE_FRAME } from "../shared/voice.ts";
import { Lobby } from "./lobby.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  // The link is shared by hand, not advertised.
  "X-Robots-Tag": "noindex, nofollow",
  // Three.js needs blob: and data: images; the page talks only to its own origin.
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

// 20 updates a second.
const TICK_MS = 50;
const ARENA_TICK_MS = 33;
const PING_MS = 15_000;
const JOIN_DEADLINE_MS = 5_000;
const MAX_PAYLOAD = 1024;

export interface AppOptions {
  /** Folder holding the built client. */
  staticDir: string;
  /** How long a dropped player keeps their place. */
  holdMs?: number;
  joinDeadlineMs?: number;
}

export interface App {
  server: Server;
  lobby: Lobby;
  close(): Promise<void>;
}

// Bound memory for caller-selected room IDs; the prune timer reclaims expired rooms.
const MAX_LOBBIES = 256;
const ROOM_ID = /^[a-zA-Z0-9_-]{1,64}$/;

export function createApp({ staticDir, holdMs, joinDeadlineMs = JOIN_DEADLINE_MS }: AppOptions): App {
  const root = path.resolve(staticDir);
  const lobbies = new Map<string, Lobby>();
  const lobby = new Lobby(holdMs);
  lobbies.set("main", lobby);
  const getLobby = (room: string): Lobby | null => {
    let found = lobbies.get(room);
    if (found) return found;
    if (lobbies.size >= MAX_LOBBIES) return null;
    found = new Lobby(holdMs);
    lobbies.set(room, found);
    return found;
  };
  const server = createServer((req, res) => {
    handleHttp(req, res, root, lobbies).catch(() => {
      if (!res.headersSent) res.writeHead(500, SECURITY_HEADERS);
      res.end();
    });
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD,
    // Compress game messages so the free host's monthly data allowance lasts longer.
    perMessageDeflate: { threshold: 128, zlibDeflateOptions: { level: 6 } },
  });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://x");
    const origin = req.headers.origin;
    const room = url.searchParams.get("room") ?? "main";
    // Browsers always send Origin; refusing foreign ones stops other websites from joining on a visitor's behalf.
    const sameOrigin = !origin || safeHost(origin) === req.headers.host;
    if (url.pathname !== "/ws" || !sameOrigin || !ROOM_ID.test(room)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const selected = getLobby(room);
    if (!selected) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, selected));
  });

  const alive = new WeakSet<WebSocket>();
  function onConnection(ws: WebSocket, roomLobby: Lobby): void {
    const id = roomLobby.connect({ send: (d) => ws.send(d), sendBinary: (d) => ws.send(d, { binary: true }), close: (reason) => (reason === "replaced" ? ws.close(4001, "replaced") : ws.close(1013, "full")) }, Date.now());
    if (id === null) return;
    alive.add(ws);
    ws.on("pong", () => alive.add(ws));
    const deadline = setTimeout(() => ws.close(1008, "join required"), joinDeadlineMs);
    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        const bytes = data as Buffer;
        if (bytes[0] === VOICE_FRAME) roomLobby.voice(id, bytes, Date.now());
        return;
      }
      roomLobby.message(id, data.toString(), Date.now());
      // Only a real join earns the seat; junk text must not stop the deadline.
      if (roomLobby.isJoined(id)) clearTimeout(deadline);
    });
    ws.on("close", () => {
      clearTimeout(deadline);
      roomLobby.disconnect(id, Date.now());
    });
    ws.on("error", () => ws.terminate());
  }

  const tick = setInterval(() => {
    const now = Date.now();
    for (const room of lobbies.values()) room.broadcast(now);
  }, TICK_MS);
  // The arena runs at 30 steps a second, the lobby at 20.
  const arenaTick = setInterval(() => {
    const now = Date.now();
    for (const room of lobbies.values()) room.stepArena(now);
  }, ARENA_TICK_MS);
  const prune = setInterval(() => {
    const now = Date.now();
    for (const [name, room] of lobbies) if (name !== "main" && room.prune(now)) lobbies.delete(name);
  }, 30_000);
  const ping = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, PING_MS);

  return {
    server,
    lobby,
    close: () =>
      new Promise((resolve) => {
        clearInterval(tick);
        clearInterval(arenaTick);
        clearInterval(prune);
        clearInterval(ping);
        for (const ws of wss.clients) ws.terminate();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

function safeHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

async function handleHttp(req: IncomingMessage, res: ServerResponse, root: string, lobbies: Map<string, Lobby>): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { ...SECURITY_HEADERS, Allow: "GET, HEAD" }).end();
    return;
  }
  const pathname = new URL(req.url ?? "/", "http://x").pathname;
  if (pathname === "/healthz") {
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" });
    const players = [...lobbies.values()].reduce((total, room) => total + room.visible, 0);
    res.end(JSON.stringify({ ok: true, players }));
    return;
  }
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, SECURITY_HEADERS).end();
    return;
  }
  if (rel.includes("\0")) {
    res.writeHead(400, SECURITY_HEADERS).end();
    return;
  }
  const file = path.join(root, rel.endsWith("/") ? rel + "index.html" : rel);
  // path.join normalises "..", so this prefix test is what keeps requests inside the client folder.
  if (file !== root && !file.startsWith(root + path.sep)) {
    res.writeHead(404, SECURITY_HEADERS).end();
    return;
  }
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    res.writeHead(404, { ...SECURITY_HEADERS, "Content-Type": "text/plain" }).end("Not found");
    return;
  }
  const raw = await readFile(file);
  const ext = path.extname(file).toLowerCase();
  const gzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
  const body = gzip ? gzipSync(raw) : raw;
  const immutable = file.includes(`${path.sep}assets${path.sep}`) || ext === ".jpg";
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": MIME[ext] ?? "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": immutable ? "public, max-age=86400" : "no-cache",
    Vary: "Accept-Encoding",
    ...(gzip ? { "Content-Encoding": "gzip" } : {}),
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg", ".txt", ".map"]);

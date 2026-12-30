// Serves the demos from their TypeScript source and pairs phones on this computer or, through
// `adb reverse`, on an attached one. The rooms speak the multiplayer-setup-service protocol, so the
// shipped client runs unchanged. They hold nothing worth protecting and never leave localhost.
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { extname } from "node:path";

import { type WebSocket, WebSocketServer } from "ws";

const PROTOCOL = "multiplayer-setup-v1";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_SIGNAL_BYTES = 32 * 1024;
const root = new URL("../", import.meta.url);
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
};

type Role = "host" | "guest";
type Room = { tokens: Partial<Record<Role, string>>; sockets: Partial<Record<Role, WebSocket>> };

const isRole = (value: string | null): value is Role => value === "host" || value === "guest";
const token = () => randomBytes(32).toString("base64url");
const display = (id: string) => id.replace(/(.{4})(?=.)/g, "$1-");

function readSignal(text: string): unknown {
  try {
    const message: unknown = JSON.parse(text);
    return typeof message === "object" && message && "payload" in message
      ? message.payload
      : undefined;
  } catch {
    return undefined;
  }
}

/** Position-preserving type stripping keeps V8 coverage offsets equal to the source file's. */
async function sourceFile(path: string) {
  const file = new URL("." + path, root);
  if (!/\.[jt]s$/.test(path)) {
    return readFile(file);
  }
  return stripTypeScriptTypes(await readFile(new URL(file.href.replace(/js$/, "ts")), "utf8"));
}

export async function startServer(port = 0) {
  const rooms = new Map<string, Room>();

  function json(response: ServerResponse, status: number, body: unknown) {
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  }
  function refuse(response: ServerResponse, status: number, code: string, message: string) {
    json(response, status, { error: { code, message } });
  }
  function admit(id: string, role: Role, room: Room) {
    const capability = token();
    room.tokens[role] = capability;
    return {
      roomId: id,
      displayCode: display(id),
      role,
      [role + "Token"]: capability,
      expiresAt: Math.floor(Date.now() / 1000) + 600,
      websocketPath: `/rooms/${id}/connect`,
    };
  }
  function openRoom(response: ServerResponse) {
    const id = Array.from(randomBytes(12), (byte) => ALPHABET[byte % ALPHABET.length]).join("");
    const room: Room = { tokens: {}, sockets: {} };
    rooms.set(id, room);
    json(response, 201, admit(id, "host", room));
  }
  function joinRoom(response: ServerResponse, code: string) {
    const id = code.replaceAll("-", "");
    const room = rooms.get(id);
    if (!room) {
      refuse(response, 404, "room-not-found", "Room is not available");
    } else if (room.tokens.guest) {
      refuse(response, 409, "room-full", "Room already has two peers");
    } else {
      json(response, 200, admit(id, "guest", room));
    }
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "POST") {
      const code = /^\/rooms\/([\w-]+)\/join$/.exec(pathname)?.[1];
      if (pathname === "/rooms") {
        openRoom(response);
      } else if (code) {
        joinRoom(response, code);
      } else {
        refuse(response, 404, "not-found", "Not found");
      }
      return;
    }
    if (pathname === "/") {
      response.writeHead(302, { location: "/demo/index.html" }).end();
      return;
    }
    const type = types[extname(pathname)];
    if (!type || !/^\/(demo|web)\/[\w-]+\.\w+$/.test(pathname)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await sourceFile(pathname);
      response.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_SIGNAL_BYTES,
    handleProtocols: () => PROTOCOL,
  });

  function relay(id: string, room: Room, role: Role, socket: WebSocket) {
    const other: Role = role === "host" ? "guest" : "host";
    const send = (to: WebSocket | undefined, message: unknown) => to?.send(JSON.stringify(message));
    room.sockets[role]?.close();
    room.sockets[role] = socket;
    send(socket, { type: "connected", role });
    if (room.sockets[other]) {
      send(socket, { type: "peer-connected", peerRole: other });
      send(room.sockets[other], { type: "peer-connected", peerRole: role });
    }
    socket.on("message", (data: Buffer) => {
      const payload = readSignal(data.toString("utf8"));
      if (payload === undefined) {
        send(socket, { type: "error", code: "invalid-message", message: "Invalid message" });
      } else {
        send(room.sockets[other], { type: "signal", from: role, payload });
      }
    });
    socket.on("close", () => {
      if (room.sockets[role] !== socket) {
        return;
      }
      delete room.sockets[role];
      send(room.sockets[other], { type: "peer-disconnected", peerRole: role });
      if (!room.sockets[other]) {
        rooms.delete(id);
      }
    });
  }

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const id = /^\/rooms\/(\w+)\/connect$/.exec(url.pathname)?.[1] ?? "";
    const role = url.searchParams.get("role");
    const room = rooms.get(id);
    const offered = request.headers["sec-websocket-protocol"]?.split(/,\s*/) ?? [];
    const capability = isRole(role) && room?.tokens[role];
    if (!isRole(role) || !room || !capability || !offered.includes("cap." + capability)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => relay(id, room, role, client));
  });

  await new Promise<void>((resolve) => {
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (typeof address !== "object" || !address) {
    throw new Error("The server has no TCP port");
  }
  return {
    origin: `http://localhost:${address.port}`,
    async close() {
      for (const client of sockets.clients) {
        client.terminate();
      }
      server.closeAllConnections();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    },
  };
}

if (import.meta.main) {
  const { origin } = await startServer(Number(process.env["PORT"] ?? 8787));
  console.log(`Demos: ${origin}`);
}

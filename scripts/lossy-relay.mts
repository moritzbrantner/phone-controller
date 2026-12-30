// A worker thread that stands between two WebRTC peers and treats their datagrams like a busy
// Wi-Fi: it drops a share of them and delays the rest. It has a thread of its own because a stall
// here would look like network delay. It reports the longest stall it noticed.
import { createSocket, type RemoteInfo, type Socket } from "node:dgram";
import { parentPort } from "node:worker_threads";

export type Request =
  | { type: "open"; id: number; address: string; port: number; loss: number; delay: number }
  | { type: "reset" };
export type Response = { id: number; port: number } | { stall: number };

const sockets: Socket[] = [];
// The same losses in every run, so both channels face equal conditions.
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

async function bind() {
  const socket = createSocket("udp4");
  sockets.push(socket);
  await new Promise<void>((resolve) => {
    socket.bind(0, resolve);
  });
  return socket;
}

/** Opens a port that stands in for `address:port` in both directions. */
async function open(address: string, port: number, loss: number, delay: number) {
  const front = await bind();
  const backs = new Map<string, Promise<Socket>>();
  const pass = (from: Socket, data: Buffer, to: { address: string; port: number }) => {
    if (random() >= loss) {
      setTimeout(() => {
        // The run may have ended while this datagram was on its way.
        if (sockets.includes(from)) {
          from.send(data, to.port, to.address, () => {});
        }
      }, delay);
    }
  };
  async function back(sender: RemoteInfo) {
    const socket = await bind();
    socket.on("message", (reply) => pass(front, reply, sender));
    return socket;
  }
  front.on("message", (data, sender) => {
    const key = `${sender.address}:${sender.port}`;
    const known = backs.get(key) ?? back(sender);
    backs.set(key, known);
    known.then((socket) => pass(socket, data, { address, port })).catch(console.error);
  });
  return front.address().port;
}

let expected = performance.now() + 5;
let stall = 0;
setInterval(() => {
  const now = performance.now();
  stall = Math.max(stall, now - expected);
  expected = now + 5;
}, 5);

parentPort?.on("message", (request: Request) => {
  if (request.type === "open") {
    const { id, address, port, loss, delay } = request;
    open(address, port, loss, delay)
      .then((opened) => parentPort?.postMessage({ id, port: opened }))
      .catch(console.error);
    return;
  }
  for (const socket of sockets.splice(0)) {
    socket.close();
  }
  parentPort?.postMessage({ stall });
  stall = 0;
  seed = 1;
});

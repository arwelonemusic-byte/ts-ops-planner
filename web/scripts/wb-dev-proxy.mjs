// Lets a game in Workbench Play talk to `npm run dev` (port 3003).
// The engine's RestContext sends `Upgrade: h2c` on every request, and next dev
// treats any Upgrade as a websocket attempt and drops the socket. This listens
// on 127.0.0.1:3004, logs the head of the first requests (credentials masked),
// strips the upgrade headers and forwards to 127.0.0.1:3003.
//
//   node scripts/wb-dev-proxy.mjs
//   Workbench profile ts_replay.json: "contextURL": "http://127.0.0.1:3004/"
//   ("localhost" does not resolve in the engine.)
//
// Open browser pages on http://localhost:3003 directly, not through the proxy.
import net from "node:net";
import http from "node:http";

// Other ports: node scripts/wb-dev-proxy.mjs <site> <listen>. <listen> + 1 is used, too.
const SITE = Number(process.argv[2] ?? 3003);
const LISTEN = Number(process.argv[3] ?? 3004);
const INNER = LISTEN + 1;

const mask = (s) => s.replace(/(Basic\s+)[A-Za-z0-9+/=]+/g, "$1<hidden>");

http
  .createServer({ insecureHTTPParser: true }, (req, res) => {
    const headers = { ...req.headers, host: `127.0.0.1:${SITE}` };
    // The engine asks for an h2c upgrade on every request; next dev treats any
    // Upgrade as a websocket attempt and drops the socket.
    delete headers.upgrade;
    delete headers.connection;
    delete headers["http2-settings"];
    const up = http.request(
      { host: "127.0.0.1", port: SITE, method: req.method, path: req.url, headers },
      (r) => {
        console.log(`[http] ${req.method} ${req.url} -> ${r.statusCode}`);
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    up.on("error", (e) => {
      console.log(`[http] upstream error ${e.message}`);
      res.writeHead(502).end();
    });
    req.pipe(up);
  })
  .on("clientError", (e, sock) => {
    console.log(`[http] clientError ${e.code} ${e.message}`);
    sock.destroy();
  })
  .listen(INNER, "127.0.0.1");

let n = 0;
net
  .createServer((c) => {
    const id = ++n;
    let first = true;
    const up = net.connect(INNER, "127.0.0.1");
    c.on("data", (d) => {
      if (first && id <= 6) {
        first = false;
        const head = d.subarray(0, 700);
        const printable = head.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127));
        if (printable) console.log(`[raw #${id}] ${JSON.stringify(mask(head.toString("latin1")))}`);
        else console.log(`[raw #${id}] binary: ${head.subarray(0, 48).toString("hex")}`);
      }
      up.write(d);
    });
    up.on("data", (d) => c.write(d));
    c.on("end", () => up.end());
    up.on("end", () => c.end());
    c.on("error", () => up.destroy());
    up.on("error", () => c.destroy());
  })
  .listen(LISTEN, "127.0.0.1", () => console.log(`proxy up on ${LISTEN}`));

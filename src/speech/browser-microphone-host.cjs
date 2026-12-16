const fs = require('node:fs/promises');
const { createConnection } = require('node:net');
const { clientIdentity } = require('./browser-microphone-auth.cjs');

const [endpoint, browser, expectedOrigin, caller] = process.argv.slice(2);
if (caller !== expectedOrigin || !expectedOrigin?.startsWith('chrome-extension://')) process.exit(1);

let socket, retry, attached = false;
let pending = Buffer.alloc(0);

function reply(event) {
  const body = Buffer.from(JSON.stringify(event));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([header, body]));
}

async function connect() {
  const configuration = await fs.readFile(endpoint, 'utf8').then(JSON.parse).catch(() => undefined);
  if (!configuration) { retry = setTimeout(connect, 1000); return; }
  const { port } = configuration;
  const identity = clientIdentity(configuration, browser);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !identity) {
    retry = setTimeout(connect, 1000);
    return;
  }
  const connection = socket = createConnection({ port, host: '127.0.0.1' });
  const deadline = setTimeout(() => connection.destroy(), 4000);
  connection.on('error', () => {});
  let pendingLine = '';
  connection.on('data', chunk => {
    // The local port may have been reused. Nothing reaches the extension until
    // this particular connection proves it belongs to the running application.
    for (const part of chunk.toString('utf8').split(/(?<=\n)/)) {
      pendingLine += part;
      if (pendingLine.length > 1024) return connection.destroy();
      if (!part.endsWith('\n')) continue;
      let event;
      try { event = JSON.parse(pendingLine); } catch { return connection.destroy(); }
      pendingLine = '';
      if (!attached) {
        if (event?.type === 'challenge') {
          const hello = identity.hello(event.challenge);
          if (!hello) return connection.destroy();
          connection.write(JSON.stringify(hello) + '\n');
          continue;
        }
        if (event?.type !== 'connected' || !identity.accepts(event.signature)) return connection.destroy();
        clearTimeout(deadline);
        attached = true;
        reply({ type: 'connected' });
        continue;
      }
      if (!['start', 'stop'].includes(event?.type) || typeof event.id !== 'string') return connection.destroy();
      reply({ type: event.type, id: event.id });
    }
  });
  connection.once('close', () => {
    clearTimeout(deadline);
    socket = null;
    if (attached) reply({ type: 'offline' });
    attached = false;
    retry = setTimeout(connect, 1000);
  });
}

process.stdin.on('data', chunk => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4) {
    const length = pending.readUInt32LE();
    if (length === 0 || length > 8192) process.exit(1);
    if (pending.length < length + 4) return;
    const body = pending.subarray(4, length + 4);
    pending = pending.subarray(length + 4);
    if (attached && socket?.writable) socket.write(`${JSON.stringify(JSON.parse(body))}\n`);
  }
});

process.stdin.on('end', () => { clearTimeout(retry); socket?.destroy(); process.exit(0); });
process.stdout.on('error', () => process.exit(0));
const parent = process.ppid;
setInterval(() => { if (parent > 1 && process.ppid === 1) process.exit(0); }, 5000).unref();
void connect();

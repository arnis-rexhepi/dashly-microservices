import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

/**
 * A deliberately tiny WebSocket server (RFC 6455) for tests: it accepts the
 * handshake, echoes text frames with an `echo:` prefix and records the upgrade
 * requests. Enough to prove the gateway forwards a socket end to end.
 */
export interface FakeWsServer {
  url: string;
  upgrades: { url: string; headers: IncomingMessage['headers'] }[];
  close(): Promise<void>;
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(text: string): Buffer {
  const payload = Buffer.from(text);
  if (payload.length >= 126) throw new Error('test frames must be short');
  return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
}

/** Reads one masked client text frame (short payloads only). */
function readFrame(data: Buffer): { opcode: number; text: string } {
  const opcode = data[0]! & 0x0f;
  const length = data[1]! & 0x7f;
  const mask = data.subarray(2, 6);
  const payload = Buffer.from(data.subarray(6, 6 + length).map((byte, i) => byte ^ mask[i % 4]!));
  return { opcode, text: payload.toString('utf8') };
}

export async function startWsServer(): Promise<FakeWsServer> {
  const upgrades: FakeWsServer['upgrades'] = [];
  const sockets = new Set<Duplex>();
  const server: Server = createServer((_req, res) => res.writeHead(426).end());

  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    upgrades.push({ url: req.url ?? '', headers: req.headers });
    const accept = createHash('sha1')
      .update(`${String(req.headers['sec-websocket-key'])}${GUID}`)
      .digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );
    socket.on('data', (data: Buffer) => {
      const { opcode, text } = readFrame(data);
      if (opcode === 0x1) socket.write(frame(`echo:${text}`));
      if (opcode === 0x8) socket.end(Buffer.from([0x88, 0x00]));
    });
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    upgrades,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

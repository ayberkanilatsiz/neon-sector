import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { hostRooms } from './rooms.ts';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 3000);
const app = express();
app.disable('x-powered-by');
const http = createServer(app);
const io = new Server(http, { serveClient: false, perMessageDeflate: false, maxHttpBufferSize: 16_384, pingInterval: 5_000, pingTimeout: 6_000 });
hostRooms(io);

if (dev) {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ server: { middlewareMode: true, hmr: { server: http } }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
  app.use('/assets', express.static(path.join(root, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(root));
}

http.listen(port, () => {
  console.log(`\n  NEON SECTOR\n\n  this computer   http://localhost:${port}`);
  // WebGPU needs a secure context, which plain-http LAN addresses are not; they get WebGL 2.
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`  same network    http://${a.address}:${port}`);
  }
  console.log('');
});

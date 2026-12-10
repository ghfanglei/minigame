'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const { RoomManager, DailyLeaderboard } = require('./room-core.js');
const { SqliteGameRepo } = require('./server/repo/sqlite-repo.js');
const { handleGameApiRequest } = require('./server/routes/game-api.js');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

function encodeWsFrame(opcode, payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = buf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, buf]);
}

function sendWsJson(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return;
  const frame = encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
  socket.write(frame);
}

function loadLeaderboard(leaderboardFile) {
  try {
    if (fs.existsSync(leaderboardFile)) {
      const raw = fs.readFileSync(leaderboardFile, 'utf8');
      return new DailyLeaderboard(JSON.parse(raw));
    }
  } catch (_) {
    // Ignore corrupt file and start fresh
  }
  return new DailyLeaderboard();
}

function saveLeaderboard(leaderboardFile, leaderboard) {
  const dir = path.dirname(leaderboardFile);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(leaderboardFile, JSON.stringify(leaderboard.toJSON(), null, 2), 'utf8');
}

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function createAppServer(opts = {}) {
  const rootDir = path.resolve(opts.rootDir || __dirname);
  const leaderboardFile = path.resolve(
    opts.leaderboardFile || path.join(rootDir, '.data', 'daily-leaderboard.json')
  );
  const dbFile = path.resolve(
    opts.dbFile ||
    (opts.leaderboardFile
      ? `${leaderboardFile}.sqlite`
      : path.join(rootDir, '.data', 'thirdstar.db'))
  );
  const tickIntervalMs = typeof opts.tickIntervalMs === 'number' ? opts.tickIntervalMs : 200;

  const leaderboard = loadLeaderboard(leaderboardFile);
  const sqliteRepo = new SqliteGameRepo(dbFile);
  const parsedMaxRooms = Number(opts.maxRooms ?? process.env.MAX_ACTIVE_ROOMS);
  const maxRooms = Number.isInteger(parsedMaxRooms) && parsedMaxRooms > 0 ? parsedMaxRooms : 500;
  const parsedIdleTtl = Number(opts.roomIdleTtlMs ?? process.env.ROOM_IDLE_TTL_MS);
  const roomIdleTtlMs = Number.isFinite(parsedIdleTtl) && parsedIdleTtl > 0 ? parsedIdleTtl : 30 * 60 * 1000;
  const roomManager = new RoomManager({ maxRooms, roomIdleTtlMs });

  // Track active WebSocket connections
  const clients = new Set(); // Set<socket>
  const socketMeta = new Map(); // socket -> { clientId, code }

  function broadcastRoom(code, extra = {}) {
    const internalRoom = roomManager.rooms.get(code);
    const room = roomManager.getPublicRoom(code);
    if (!room || !internalRoom) return;
    for (const sock of clients) {
      const meta = socketMeta.get(sock);
      if (!meta || meta.code !== code) continue;
      const seatObj = internalRoom.seats.find((s) => s.clientId === meta.clientId);
      const mySeat = seatObj ? seatObj.seat : null;
      sendWsJson(sock, {
        type: 'room_state',
        room,
        mySeat,
        events: extra.events || undefined,
        toast: extra.toast || undefined
      });
    }
  }

  function handleWsMessage(socket, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch (_) {
      sendWsJson(socket, { type: 'error', message: '无效的消息格式' });
      return;
    }
    if (!msg || typeof msg !== 'object') {
      sendWsJson(socket, { type: 'error', message: '无效的消息体' });
      return;
    }

    const clientId = typeof msg.clientId === 'string' && msg.clientId ? msg.clientId : null;
    if (!clientId) {
      sendWsJson(socket, { type: 'error', message: '缺少 clientId' });
      return;
    }

    const meta = socketMeta.get(socket) || { clientId: null, code: null };
    meta.clientId = clientId;
    socketMeta.set(socket, meta);

    let res;
    let targetCode = msg.code || meta.code;

    switch (msg.type) {
      case 'create_room': {
        res = roomManager.createRoom({
          clientId,
          name: msg.name,
          maxPlayers: msg.maxPlayers,
          presetKey: msg.presetKey
        });
        if (!res.error && res.room) {
          targetCode = res.room.code;
          meta.code = targetCode;
        }
        break;
      }
      case 'join_room': {
        res = roomManager.joinRoom({
          code: msg.code,
          clientId,
          name: msg.name
        });
        if (!res.error && res.room) {
          targetCode = res.room.code;
          meta.code = targetCode;
        }
        break;
      }
      case 'configure_room': {
        res = roomManager.configureRoom({
          code: targetCode,
          clientId,
          maxPlayers: msg.maxPlayers,
          presetKey: msg.presetKey
        });
        break;
      }
      case 'set_seat_ai': {
        res = roomManager.setSeatAI({
          code: targetCode,
          clientId,
          seat: msg.seat,
          enabled: msg.enabled
        });
        break;
      }
      case 'update_name': {
        res = roomManager.updatePlayerName({
          code: targetCode,
          clientId,
          name: msg.name
        });
        break;
      }
      case 'start_match': {
        res = roomManager.startMatch({
          code: targetCode,
          clientId,
          seed: msg.seed
        });
        break;
      }
      case 'match_action': {
        res = roomManager.submitAction({
          code: targetCode,
          clientId,
          action: msg.action
        });
        break;
      }
      case 'leave_room': {
        res = roomManager.leaveRoom({
          code: targetCode,
          clientId
        });
        meta.code = null;
        break;
      }
      default: {
        sendWsJson(socket, { type: 'error', message: `未知指令: ${msg.type}` });
        return;
      }
    }

    if (res && res.error) {
      sendWsJson(socket, { type: 'error', message: res.error });
      return;
    }

    if (targetCode) {
      if (msg.type !== 'leave_room') {
        meta.code = targetCode;
      }
      broadcastRoom(targetCode, { events: res && res.events, toast: res && res.toast });
    }
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/api/daily-leaderboard') {
      if (req.method === 'GET') {
        const dateKey = reqUrl.searchParams.get('dateKey') || '';
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ top10: leaderboard.getTop(dateKey) }));
        return;
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const result = leaderboard.submit(body);
          saveLeaderboard(leaderboardFile, leaderboard);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: err.message || 'Bad Request' }));
        }
        return;
      }
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    if (handleGameApiRequest(req, res, reqUrl, pathname, { sqliteRepo, readJsonBody })) {
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const resolved = path.resolve(rootDir, relPath);
    if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.stat(resolved, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(resolved).pipe(res);
    });
  });

  server.on('upgrade', (req, socket) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    clients.add(socket);
    socketMeta.set(socket, { clientId: null, code: null });

    let recvBuf = Buffer.alloc(0);
    let fragChunks = [];

    socket.on('data', (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);

      while (recvBuf.length >= 2) {
        const b0 = recvBuf[0];
        const b1 = recvBuf[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (recvBuf.length < 4) break;
          payloadLen = recvBuf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (recvBuf.length < 10) break;
          payloadLen = Number(recvBuf.readBigUInt64BE(2));
          offset = 10;
        }

        const maskOffset = offset;
        if (masked) {
          if (recvBuf.length < offset + 4) break;
          offset += 4;
        }

        if (recvBuf.length < offset + payloadLen) break;

        let payload = Buffer.from(recvBuf.subarray(offset, offset + payloadLen));
        if (masked) {
          const mask = recvBuf.subarray(maskOffset, maskOffset + 4);
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= mask[i & 3];
          }
        }

        recvBuf = recvBuf.subarray(offset + payloadLen);

        if (opcode === 0x8) {
          // Close
          if (!socket.destroyed && socket.writable) {
            socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
          }
          socket.end();
          return;
        } else if (opcode === 0x9) {
          // Ping -> Pong
          if (!socket.destroyed && socket.writable) {
            socket.write(encodeWsFrame(0xA, payload));
          }
        } else if (opcode === 0xA) {
          // Pong
        } else if (opcode === 0x1 || opcode === 0x0) {
          fragChunks.push(payload);
          if (fin) {
            const fullText = Buffer.concat(fragChunks).toString('utf8');
            fragChunks = [];
            handleWsMessage(socket, fullText);
          }
        }
      }
    });

    const onDisconnect = () => {
      clients.delete(socket);
      const meta = socketMeta.get(socket);
      socketMeta.delete(socket);
      if (meta && meta.clientId && meta.code) {
        let hasActiveSibling = false;
        for (const otherSock of clients) {
          const otherMeta = socketMeta.get(otherSock);
          if (otherMeta && otherMeta.clientId === meta.clientId && otherMeta.code === meta.code) {
            hasActiveSibling = true;
            break;
          }
        }
        if (hasActiveSibling) return;
        const affected = roomManager.markDisconnected({ code: meta.code, clientId: meta.clientId });
        if (Array.isArray(affected) && affected.includes(meta.code)) {
          broadcastRoom(meta.code);
        }
      }
    };

    socket.on('close', onDisconnect);
    socket.on('error', onDisconnect);
  });

  const tickTimer = setInterval(() => {
    const updates = roomManager.tick(Date.now());
    if (Array.isArray(updates)) {
      for (const u of updates) {
        if (u && u.code) {
          broadcastRoom(u.code, { events: u.events, toast: u.toast });
        }
      }
    }
  }, tickIntervalMs);
  if (tickTimer.unref) tickTimer.unref();

  const expireTimer = setInterval(() => {
    try {
      sqliteRepo.scores.settleExpiredRuns(24);
    } catch (_) {}
    try {
      const pruned = roomManager.pruneIdleRooms(Date.now());
      if (pruned.length > 0) {
        const prunedSet = new Set(pruned);
        for (const meta of socketMeta.values()) {
          if (meta && meta.code && prunedSet.has(meta.code)) {
            meta.code = null;
          }
        }
      }
    } catch (_) {}
  }, 300000);
  if (expireTimer.unref) expireTimer.unref();

  async function close() {
    clearInterval(tickTimer);
    clearInterval(expireTimer);
    for (const sock of clients) {
      try {
        sock.destroy();
      } catch (_) {}
    }
    clients.clear();
    socketMeta.clear();
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    await new Promise((resolve) => server.close(() => resolve()));
    sqliteRepo.close();
  }

  return { server, roomManager, leaderboard, sqliteRepo, close };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8173;
  const app = createAppServer();
  app.server.listen(port, '0.0.0.0', () => {
    console.log(`Third Star server listening on:`);
    console.log(`  Local:   http://127.0.0.1:${port}/`);
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`  Network: http://${net.address}:${port}/`);
        }
      }
    }
  });
}

module.exports = { createAppServer };

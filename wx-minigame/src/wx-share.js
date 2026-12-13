'use strict';

function buildChallengeQuery(info) {
  const seed = Number(info && info.seed) >>> 0;
  const score = Math.max(0, Math.floor(Number(info && info.score) || 0));
  const name = encodeURIComponent(String((info && info.name) || '星旅人').slice(0, 10));
  const stageIdx = Math.max(0, Math.floor(Number(info && info.stageIdx) || 2));
  return `seed=${seed}&challengeScore=${score}&inviter=${name}&stageIdx=${stageIdx}`;
}

function parseLaunchQuery(options) {
  const query = options && options.query ? options.query : options;
  if (!query || typeof query !== 'object') return null;
  let inviter = '好友';
  if (query.inviter) {
    try {
      inviter = decodeURIComponent(String(query.inviter));
    } catch (_) {
      inviter = String(query.inviter);
    }
  }
  if (query.room) {
    const roomCode = String(query.room).trim().toUpperCase().slice(0, 8);
    if (roomCode) {
      return { roomCode, fromName: inviter.slice(0, 10) };
    }
  }
  const seedNum = Number(query.seed) >>> 0;
  if (!(seedNum > 0)) return null;
  return {
    seed: seedNum,
    targetScore: Math.max(0, Math.floor(Number(query.challengeScore) || 0)),
    fromName: inviter.slice(0, 10),
    stageIdx: Math.max(0, Math.floor(Number(query.stageIdx) || 2))
  };
}

function createWxShare(opts = {}) {
  const wxEnv = opts.wxEnv || null;
  const getShareState = typeof opts.getShareState === 'function' ? opts.getShareState : () => ({});
  const renderer = opts.renderer || null;

  function buildShareMessagePayload(overrideInfo) {
    const info = Object.assign({ seed: 20261206, score: 0, name: '星旅人', stageIdx: 2 }, getShareState() || {}, overrideInfo || {});
    const query = info.roomCode
      ? `room=${encodeURIComponent(String(info.roomCode))}&inviter=${encodeURIComponent(String(info.name || '星旅人').slice(0, 10))}`
      : buildChallengeQuery(info);
    const seedTag = String(info.seed % 10000).padStart(4, '0');
    return {
      title: info.roomCode
        ? `我在《第三颗星绘》发起了一场双人星局（局号 #${info.roomCode}），快来一起连星观星！`
        : (info.score > 0
          ? `我在《第三颗星绘》星图 #${seedTag} 拿到 ${info.score} 分，同一张星图来试试？`
          : '连点成线 · 围出三角 · 慢慢来点亮第三颗星～'),
      query,
      info
    };
  }

  function initMenus() {
    if (!wxEnv) return;
    try {
      if (typeof wxEnv.showShareMenu === 'function') {
        wxEnv.showShareMenu({
          withShareTicket: true,
          menus: ['shareAppMessage', 'shareTimeline']
        });
      }
      if (typeof wxEnv.onShareAppMessage === 'function') {
        wxEnv.onShareAppMessage(() => {
          const msg = buildShareMessagePayload();
          return { title: msg.title, query: msg.query };
        });
      }
      if (typeof wxEnv.onShareTimeline === 'function') {
        wxEnv.onShareTimeline(() => {
          const msg = buildShareMessagePayload();
          return { title: msg.title, query: msg.query };
        });
      }
    } catch (_) {}
  }

  async function renderChallengeCard(canvasFactory, info) {
    const createCanvas = canvasFactory || (wxEnv && typeof wxEnv.createCanvas === 'function' ? () => wxEnv.createCanvas() : null);
    if (!createCanvas) return null;

    const pw = 750;
    const ph = 600;
    const off = createCanvas();
    off.width = pw;
    off.height = ph;
    const c = off.getContext('2d');
    if (!c) return null;

    const isNight = Boolean(info && info.isNight);
    c.fillStyle = isNight ? '#1B222C' : '#FAF8F5';
    c.fillRect(0, 0, pw, ph);

    c.strokeStyle = isNight ? 'rgba(244,232,193,0.18)' : 'rgba(74,68,63,0.16)';
    c.lineWidth = 2;
    c.strokeRect(24, 24, pw - 48, ph - 48);

    c.textAlign = 'center';
    c.fillStyle = isNight ? '#9AA5B4' : '#8C827A';
    c.font = '13px sans-serif';
    c.fillText('T H E   T H I R D   S T A R   ·   同 图 战 书', pw / 2, 58);

    c.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    c.font = '24px serif';
    const name = String((info && info.name) || '星旅人').slice(0, 10);
    const score = Math.max(0, Math.floor(Number(info && info.score) || 0));
    c.fillText(`「${name}」在此星图取得 ${score} 分`, pw / 2, 98);

    // Draw miniature 360x480 constellation preview on the left
    const ox = 56;
    const oy = 128;
    const bw = 285;
    const bh = 380;
    c.fillStyle = isNight ? '#232D3B' : '#FDFDFB';
    c.fillRect(ox, oy, bw, bh);
    c.strokeStyle = isNight ? 'rgba(244,232,193,0.14)' : 'rgba(74,68,63,0.12)';
    c.strokeRect(ox, oy, bw, bh);

    const sx = bw / 360;
    const sy = bh / 480;
    const stars = (info && Array.isArray(info.stars)) ? info.stars : [];
    const edges = (info && Array.isArray(info.edges)) ? info.edges : [];
    const tris = (info && Array.isArray(info.triangles)) ? info.triangles : [];

    for (const t of tris) {
      const A = stars[t.a], B = stars[t.b], C = stars[t.c];
      if (!A || !B || !C) continue;
      if (renderer && typeof renderer.drawWatercolorTriangle === 'function') {
        const seatCol = renderer.getSeatColor(t.owner || 1, isNight);
        renderer.drawWatercolorTriangle(
          c,
          { x: ox + A.x * sx, y: oy + A.y * sy },
          { x: ox + B.x * sx, y: oy + B.y * sy },
          { x: ox + C.x * sx, y: oy + C.y * sy },
          seatCol.rgb,
          1,
          isNight,
          (t.a + 1) * 19 + (t.b + 1) * 37
        );
      }
    }

    for (const e of edges) {
      const A = stars[e.a], B = stars[e.b];
      if (!A || !B) continue;
      c.strokeStyle = e.owner === 2 ? '#7B9E87' : '#D97D64';
      c.lineWidth = 1.8;
      c.beginPath();
      c.moveTo(ox + A.x * sx, oy + A.y * sy);
      c.lineTo(ox + B.x * sx, oy + B.y * sy);
      c.stroke();
    }

    for (const st of stars) {
      c.fillStyle = st.golden ? '#E2B45A' : (isNight ? '#F4E8C1' : '#4A443F');
      c.beginPath();
      c.arc(ox + st.x * sx, oy + st.y * sy, 3.6, 0, Math.PI * 2);
      c.fill();
    }

    // Right column editorial meta
    const rx = 540;
    const seedNum = Number((info && info.seed) || 0) >>> 0;
    c.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    c.font = '18px sans-serif';
    c.fillText(`星图编号 #${String(seedNum % 10000).padStart(4, '0')}`, rx, 240);
    c.fillStyle = isNight ? '#9AA5B4' : '#8C827A';
    c.font = '15px sans-serif';
    c.fillText('同一片星海，同一种可能', rx, 286);
    c.fillStyle = '#D97D64';
    c.font = '16px sans-serif';
    c.fillText('轻触卡片进入同图挑战', rx, 352);

    c.fillStyle = isNight ? '#727D90' : '#8C827A';
    c.font = '12px sans-serif';
    c.fillText('第三颗星 · 慢慢来', pw / 2, 560);

    if (typeof off.toTempFilePath === 'function') {
      return new Promise((resolve) => {
        try {
          off.toTempFilePath({
            destWidth: pw,
            destHeight: ph,
            fileType: 'png',
            success: (res) => resolve(res && res.tempFilePath ? res.tempFilePath : null),
            fail: () => resolve(null)
          });
        } catch (_) {
          resolve(null);
        }
      });
    }
    return null;
  }

  async function shareChallenge(overrideInfo) {
    const payload = buildShareMessagePayload(overrideInfo);
    const imageUrl = await renderChallengeCard(null, payload.info);
    if (wxEnv && typeof wxEnv.shareAppMessage === 'function') {
      wxEnv.shareAppMessage({
        title: payload.title,
        query: payload.query,
        imageUrl: imageUrl || undefined
      });
    }
    return {
      title: payload.title,
      query: payload.query,
      imageUrl: imageUrl || null
    };
  }

  return {
    initMenus,
    buildChallengeQuery,
    parseLaunchQuery,
    renderChallengeCard,
    shareChallenge
  };
}

module.exports = {
  buildChallengeQuery,
  parseLaunchQuery,
  createWxShare
};

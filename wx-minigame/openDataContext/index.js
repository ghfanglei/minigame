'use strict';

function extractScoreFromKVData(kvList) {
  if (!Array.isArray(kvList)) return 0;
  const item = kvList.find((k) => k && (k.key === 'score' || k.key === 'thirdstar_score'));
  if (!item || item.value == null) return 0;
  try {
    const parsed = JSON.parse(item.value);
    if (parsed && parsed.wxgame && typeof parsed.wxgame.score === 'number') {
      return parsed.wxgame.score;
    }
    if (typeof parsed.score === 'number') return parsed.score;
  } catch (_) {}
  const num = Number(item.value);
  return Number.isFinite(num) ? Math.max(0, Math.floor(num)) : 0;
}

function parseAndSortFriends(friendData) {
  const list = Array.isArray(friendData) ? friendData : [];
  return list
    .map((entry) => ({
      nickname: String((entry && entry.nickname) || '星旅人').slice(0, 12),
      avatarUrl: (entry && entry.avatarUrl) || '',
      score: extractScoreFromKVData(entry && entry.KVDataList)
    }))
    .sort((a, b) => b.score - a.score)
    .map((row, idx) => Object.assign({ rank: idx + 1 }, row));
}

function renderFriendRows(canvas, entries, opts = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') return [];
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const isNight = opts.isNight !== undefined ? Boolean(opts.isNight) : true;
  const w = canvas.width || 300;
  const h = canvas.height || 260;
  const dpr = Math.max(1, Number(opts.dpr) || (w > 460 ? 2 : 1));

  ctx.clearRect(0, 0, w, h);

  const sorted = parseAndSortFriends(entries);
  if (!sorted.length) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = 'rgba(232, 184, 109, 0.72)';
    ctx.font = `${Math.round(24 * dpr)}px serif`;
    ctx.fillText('✦', w / 2, h / 2 - 28 * dpr);

    ctx.fillStyle = isNight ? '#F2E7CF' : '#5E554E';
    ctx.font = `${Math.round(15 * dpr)}px "Songti SC", serif`;
    ctx.fillText('暂无微信好友战绩', w / 2, h / 2 + 4 * dpr);

    ctx.fillStyle = isNight ? 'rgba(218, 226, 238, 0.64)' : '#8C827A';
    ctx.font = `${Math.round(12 * dpr)}px "PingFang SC", sans-serif`;
    ctx.fillText('分享星图给好友，一起点亮排行吧', w / 2, h / 2 + 28 * dpr);
    return sorted;
  }

  const rowH = Math.round(54 * dpr);
  const gap = Math.round(10 * dpr);
  const padX = Math.round(4 * dpr);
  const r = Math.round(14 * dpr);
  const maxRows = Math.max(1, Math.floor((h + gap) / (rowH + gap)));

  sorted.slice(0, maxRows).forEach((item, idx) => {
    const y = Math.round(4 * dpr) + idx * (rowH + gap);
    const rw = w - padX * 2;
    ctx.fillStyle = isNight ? 'rgba(13, 26, 44, 0.56)' : 'rgba(92, 76, 58, 0.06)';
    ctx.strokeStyle = isNight ? 'rgba(180, 204, 232, 0.16)' : 'rgba(92, 76, 58, 0.12)';
    ctx.lineWidth = Math.max(1, dpr * 0.9);
    if (typeof ctx.beginPath === 'function' && typeof ctx.quadraticCurveTo === 'function') {
      ctx.beginPath();
      ctx.moveTo(padX + r, y);
      ctx.lineTo(padX + rw - r, y);
      ctx.quadraticCurveTo(padX + rw, y, padX + rw, y + r);
      ctx.lineTo(padX + rw, y + rowH - r);
      ctx.quadraticCurveTo(padX + rw, y + rowH, padX + rw - r, y + rowH);
      ctx.lineTo(padX + r, y + rowH);
      ctx.quadraticCurveTo(padX, y + rowH, padX, y + rowH - r);
      ctx.lineTo(padX, y + r);
      ctx.quadraticCurveTo(padX, y, padX + r, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(padX, y, rw, rowH);
    }

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = idx < 3 ? '#E8B86D' : (isNight ? 'rgba(218, 226, 238, 0.64)' : '#4A443F');
    ctx.font = `500 ${Math.round(15 * dpr)}px "PingFang SC", sans-serif`;
    ctx.fillText(String(item.rank), padX + Math.round(18 * dpr), y + rowH / 2);

    ctx.fillStyle = isNight ? '#F2E7CF' : '#4A443F';
    ctx.font = `400 ${Math.round(15 * dpr)}px "PingFang SC", sans-serif`;
    ctx.fillText(item.nickname, padX + Math.round(52 * dpr), y + rowH / 2);

    ctx.textAlign = 'right';
    ctx.fillStyle = isNight ? '#D8E3F0' : '#6E6C66';
    ctx.font = `400 ${Math.round(15 * dpr)}px "PingFang SC", sans-serif`;
    ctx.fillText(`${item.score} 分`, padX + rw - Math.round(18 * dpr), y + rowH / 2);
  });

  return sorted;
}

function initOpenDataContext(wxEnv) {
  if (!wxEnv || typeof wxEnv.onMessage !== 'function') return;
  wxEnv.onMessage((msg) => {
    if (!msg || (msg.type !== 'render_friend_rank' && msg.type !== 'render')) return;
    if (typeof wxEnv.getFriendCloudStorage !== 'function' || typeof wxEnv.getSharedCanvas !== 'function') return;
    const sharedCanvas = wxEnv.getSharedCanvas();
    wxEnv.getFriendCloudStorage({
      keyList: ['score', 'thirdstar_score'],
      success: (res) => {
        renderFriendRows(sharedCanvas, res && res.data, {
          isNight: msg.isNight !== undefined ? Boolean(msg.isNight) : true,
          dpr: msg.dpr
        });
      },
      fail: () => {
        renderFriendRows(sharedCanvas, [], {
          isNight: msg.isNight !== undefined ? Boolean(msg.isNight) : true,
          dpr: msg.dpr
        });
      }
    });
  });
}

if (typeof wx !== 'undefined' && typeof wx.onMessage === 'function') {
  initOpenDataContext(wx);
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    extractScoreFromKVData,
    parseAndSortFriends,
    renderFriendRows,
    initOpenDataContext
  };
}

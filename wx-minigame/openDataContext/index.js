'use strict';

function extractScoreFromKVData(kvList) {
  if (!Array.isArray(kvList)) return 0;
  const item = kvList.find((k) => k && k.key === 'thirdstar_score');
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

  const isNight = Boolean(opts.isNight);
  const w = canvas.width || 300;
  const h = canvas.height || 260;

  ctx.clearRect(0, 0, w, h);

  const sorted = parseAndSortFriends(entries);
  if (!sorted.length) {
    const scale = Math.max(1, w / 300);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = isNight ? 'rgba(217,167,90,0.65)' : 'rgba(217,167,90,0.75)';
    ctx.font = `${Math.round(24 * scale)}px serif`;
    ctx.fillText('✦', w / 2, h / 2 - 28 * scale);

    ctx.fillStyle = isNight ? '#E2D9C2' : '#5E554E';
    ctx.font = `${Math.round(15 * scale)}px serif`;
    ctx.fillText('暂无微信好友战绩', w / 2, h / 2 + 4 * scale);

    ctx.fillStyle = isNight ? '#9AA5B4' : '#8C827A';
    ctx.font = `${Math.round(12 * scale)}px sans-serif`;
    ctx.fillText('分享星图给好友，一起点亮排行吧～', w / 2, h / 2 + 28 * scale);
    return sorted;
  }

  const rowH = 42;
  sorted.slice(0, Math.floor(h / rowH)).forEach((item, idx) => {
    const y = 6 + idx * rowH;
    const rh = rowH - 8;
    const r = 12;
    ctx.fillStyle = isNight ? 'rgba(255, 250, 238, 0.08)' : 'rgba(92, 76, 58, 0.06)';
    if (typeof ctx.beginPath === 'function' && typeof ctx.quadraticCurveTo === 'function') {
      ctx.beginPath();
      ctx.moveTo(6 + r, y);
      ctx.lineTo(w - 6 - r, y);
      ctx.quadraticCurveTo(w - 6, y, w - 6, y + r);
      ctx.lineTo(w - 6, y + rh - r);
      ctx.quadraticCurveTo(w - 6, y + rh, w - 6 - r, y + rh);
      ctx.lineTo(6 + r, y + rh);
      ctx.quadraticCurveTo(6, y + rh, 6, y + rh - r);
      ctx.lineTo(6, y + r);
      ctx.quadraticCurveTo(6, y, 6 + r, y);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(6, y, w - 12, rh);
    }

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = idx < 3 ? '#D97D64' : (isNight ? '#F4E8C1' : '#4A443F');
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`#${item.rank}`, 18, y + rh / 2);

    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    ctx.font = '13px sans-serif';
    ctx.fillText(item.nickname, 52, y + rh / 2);

    ctx.textAlign = 'right';
    ctx.fillStyle = isNight ? '#C8BFA8' : '#6E6C66';
    ctx.fillText(`${item.score} 分`, w - 18, y + rh / 2);
  });

  return sorted;
}

function initOpenDataContext(wxEnv) {
  if (!wxEnv || typeof wxEnv.onMessage !== 'function') return;
  wxEnv.onMessage((msg) => {
    if (!msg || msg.type !== 'render_friend_rank') return;
    if (typeof wxEnv.getFriendCloudStorage !== 'function' || typeof wxEnv.getSharedCanvas !== 'function') return;
    const sharedCanvas = wxEnv.getSharedCanvas();
    wxEnv.getFriendCloudStorage({
      keyList: ['thirdstar_score'],
      success: (res) => {
        renderFriendRows(sharedCanvas, res && res.data, { isNight: Boolean(msg.isNight) });
      },
      fail: () => {
        renderFriendRows(sharedCanvas, [], { isNight: Boolean(msg.isNight) });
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

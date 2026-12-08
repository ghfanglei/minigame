'use strict';

const ASSET_MANIFEST = {
  bgPaperDay: 'assets/ui/bg-paper-day.jpg',
  bgPaperNight: 'assets/ui/bg-paper-night.jpg',
  logoHome: 'assets/ui/logo-home.png',
  titleHome: 'assets/ui/title-home.png',
  btnGold: 'assets/ui/btn-gold.png',
  btnPaper: 'assets/ui/btn-paper.png',
  cardSmall: 'assets/ui/card-small.png',
  stampTerracotta: 'assets/ui/stamp-terracotta.png',
  starCoral: 'assets/ui/star-coral.png',
  starSage: 'assets/ui/star-sage.png',
  starLavender: 'assets/ui/star-lavender.png',
  starSky: 'assets/ui/star-sky.png',
  starGoldSelected: 'assets/ui/star-gold-selected.png',
  iconHourglass: 'assets/ui/icon-hourglass.png',
  iconBulb: 'assets/ui/icon-bulb.png',
  watercolorWash: 'assets/ui/watercolor-wash.png',
  homeBg: 'assets/ui/home/home-bg.jpg',
  homeBtnStreak: 'assets/ui/home/home-btn-streak.jpg',
  homeBtnDaily: 'assets/ui/home/home-btn-daily.jpg',
  homeBtnRoom: 'assets/ui/home/home-btn-room.jpg',
  homeBtnCol: 'assets/ui/home/home-btn-col.jpg',
  homeBtnLb: 'assets/ui/home/home-btn-lb.jpg',
  homeIconPause: 'assets/ui/home/home-icon-pause.png',
  homeIconMoon: 'assets/ui/home/home-icon-moon.png',
  colSpringKite: 'assets/ui/screens/col-spring-kite.jpg',
  colSummerFirefly: 'assets/ui/screens/col-summer-firefly.jpg',
  colAutumnWheat: 'assets/ui/screens/col-autumn-wheat.jpg',
  colWinterHearth: 'assets/ui/screens/col-winter-hearth.jpg',
  colLighthouse: 'assets/ui/screens/col-lighthouse.jpg',
  colCloudCat: 'assets/ui/screens/col-cloud-cat.jpg',
  postcardSketch: 'assets/ui/screens/postcard-sketch.jpg',
  gameFrame: 'assets/ui/game/game-frame.jpg',
  gameDieOrb: 'assets/ui/game/game-die-orb.png'
};

const SEAT_STAR_KEYS = ['starCoral', 'starCoral', 'starSky', 'starSage', 'starLavender'];

function createWxAssets(wxEnv) {
  const images = {};
  const ready = {};

  function makeImage() {
    if (wxEnv && typeof wxEnv.createImage === 'function') {
      return wxEnv.createImage();
    }
    if (typeof Image === 'function') {
      return new Image();
    }
    return null;
  }

  function loadOne(key, src) {
    try {
      const img = makeImage();
      if (!img) return;
      img.onload = () => {
        ready[key] = true;
      };
      img.onerror = () => {
        ready[key] = false;
      };
      img.src = src;
      images[key] = img;
    } catch (_) {
      ready[key] = false;
    }
  }

  for (const [key, src] of Object.entries(ASSET_MANIFEST)) {
    loadOne(key, src);
  }

  return {
    get(key) {
      return ready[key] ? images[key] : null;
    },
    getStarForSeat(seat, selected) {
      if (selected) return ready.starGoldSelected ? images.starGoldSelected : null;
      const key = SEAT_STAR_KEYS[seat] || 'starCoral';
      return ready[key] ? images[key] : null;
    }
  };
}

module.exports = {
  ASSET_MANIFEST,
  createWxAssets
};

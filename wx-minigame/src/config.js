'use strict';

/**
 * 微信云开发环境 ID（请在微信开发者工具 -> 云开发控制台 -> 设置 中复制你的环境 ID 替换下方占位符）
 * 示例：'cloud1-6gxxxxxxxxxxxxxx'
 */
const CLOUD_ENV_ID = 'disankexing-d1g66qldcf199bbda';

/** 统一热驻留路由云函数名称 */
const CLOUD_FUNCTION_NAME = 'starGame';

const VERSION = '2.3.0';
const ENABLE_WX_LOGIN = true;

const AD_UNIT_IDS = {
  default: 'adunit-thirdstar-reward',
  interstitial: ''
};

function getCloudEnvId(wxEnv) {
  try {
    if (wxEnv && typeof wxEnv.getStorageSync === 'function') {
      const custom = wxEnv.getStorageSync('ts_wx_cloud_env_id');
      if (custom && typeof custom === 'string' && custom.trim()) {
        return custom.trim();
      }
    }
  } catch (_) {}
  return CLOUD_ENV_ID;
}

function initWxCloud(wxEnv, envIdOverride) {
  if (!wxEnv || !wxEnv.cloud || typeof wxEnv.cloud.init !== 'function') {
    return false;
  }
  const env = String(envIdOverride || getCloudEnvId(wxEnv) || '').trim();
  const initOpts = { traceUser: true };
  if (env && env !== 'REPLACE_WITH_YOUR_ENV_ID') {
    initOpts.env = env;
  } else if (env) {
    initOpts.env = env;
  }
  try {
    wxEnv.cloud.init(initOpts);
    return true;
  } catch (err) {
    console.warn('[wx-minigame] wx.cloud.init failed:', err);
    return false;
  }
}

module.exports = {
  CLOUD_ENV_ID,
  CLOUD_FUNCTION_NAME,
  AD_UNIT_IDS,
  ENABLE_WX_LOGIN,
  VERSION,
  getCloudEnvId,
  initWxCloud
};

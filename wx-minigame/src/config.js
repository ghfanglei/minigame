'use strict';

const API_BASE_URL = 'https://star.qingningji.cn:8443';
const VERSION = '2.2.0';
const ENABLE_WX_LOGIN = true;

const AD_UNIT_IDS = {
  default: 'adunit-thirdstar-reward',
  interstitial: ''
};

function getApiBaseUrl(wxEnv) {
  try {
    if (wxEnv && typeof wxEnv.getStorageSync === 'function') {
      const custom = wxEnv.getStorageSync('ts_wx_api_base');
      if (custom && typeof custom === 'string' && custom.trim()) {
        return custom.trim().replace(/\/+$/, '');
      }
    }
  } catch (_) {}
  return API_BASE_URL;
}

module.exports = {
  API_BASE_URL,
  AD_UNIT_IDS,
  ENABLE_WX_LOGIN,
  VERSION,
  getApiBaseUrl
};

/**
 * 第三颗星 · The Third Star — Shared Engine Bridge (aligns spec path src/core/engine.js with root engine.js)
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && api) {
    root.ThirdStarEngine = api;
  }
  if (typeof globalThis !== 'undefined' && api) {
    globalThis.ThirdStarEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
  if (typeof module === 'object' && module.exports && typeof require === 'function') {
    return require('../../engine.js');
  }
  return (root && root.ThirdStarEngine) || (typeof globalThis !== 'undefined' ? globalThis.ThirdStarEngine : null);
});

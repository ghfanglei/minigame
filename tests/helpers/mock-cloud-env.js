'use strict';

const Engine = require('../../wx-minigame/cloudfunctions/starGame/shared/engine.js');
const { createStarGameHandler } = require('../../wx-minigame/cloudfunctions/starGame/index.js');

function clonePlain(val) {
  if (val === null || typeof val !== 'object') return val;
  return JSON.parse(JSON.stringify(val));
}

function createMockCloudHub(opts = {}) {
  const collections = new Map(); // name -> Map<docId, docObj>
  const watchers = new Set(); // { colName, docId, onChange, onError, closed }
  let nowVal = typeof opts.initialNow === 'number' ? opts.initialNow : Date.now();
  const nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : () => nowVal;

  function getColMap(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  function notifyWatchers(colName, docId, doc, changeType) {
    for (const w of Array.from(watchers)) {
      if (w.closed) continue;
      if (w.colName !== colName || w.docId !== docId) continue;
      const snapshot = {
        type: changeType,
        docs: doc ? [clonePlain(doc)] : [],
        docChanges: [{
          dataType: changeType,
          docId,
          doc: doc ? clonePlain(doc) : null
        }]
      };
      setImmediate(() => {
        if (!w.closed && typeof w.onChange === 'function') {
          w.onChange(snapshot);
        }
      });
    }
  }

  function createCollectionApi(colName) {
    const map = getColMap(colName);
    return {
      doc(docId) {
        const id = String(docId);
        return {
          async get() {
            if (!map.has(id)) {
              const err = new Error(`document.get:fail document with _id ${id} does not exist`);
              err.errCode = -1;
              throw err;
            }
            return { data: clonePlain(map.get(id)) };
          },
          async set({ data }) {
            const next = Object.assign({}, clonePlain(data), { _id: id });
            const existed = map.has(id);
            map.set(id, next);
            notifyWatchers(colName, id, next, existed ? 'update' : 'add');
            return { _id: id, stats: { updated: existed ? 1 : 0, created: existed ? 0 : 1 } };
          },
          async update({ data }) {
            const prev = map.get(id);
            if (!prev) {
              return { stats: { updated: 0 } };
            }
            const next = Object.assign({}, prev, clonePlain(data), { _id: id });
            map.set(id, next);
            notifyWatchers(colName, id, next, 'update');
            return { stats: { updated: 1 } };
          },
          async remove() {
            const existed = map.delete(id);
            if (existed) {
              notifyWatchers(colName, id, null, 'remove');
            }
            return { stats: { removed: existed ? 1 : 0 } };
          },
          watch({ onChange, onError }) {
            const w = {
              colName,
              docId: id,
              onChange,
              onError,
              closed: false,
              close() {
                if (this.closed) return;
                this.closed = true;
                watchers.delete(this);
              }
            };
            watchers.add(w);
            const cur = map.get(id) || null;
            setImmediate(() => {
              if (!w.closed && typeof w.onChange === 'function') {
                w.onChange({
                  type: 'init',
                  docs: cur ? [clonePlain(cur)] : [],
                  docChanges: []
                });
              }
            });
            return w;
          }
        };
      },
      where(query = {}) {
        const filters = Object.assign({}, query);
        let orderField = null;
        let orderDir = 'asc';
        let limitNum = null;

        const api = {
          orderBy(field, dir = 'asc') {
            orderField = field;
            orderDir = String(dir).toLowerCase() === 'desc' ? 'desc' : 'asc';
            return api;
          },
          limit(n) {
            limitNum = Number(n);
            return api;
          },
          async get() {
            let rows = [];
            for (const doc of map.values()) {
              let match = true;
              for (const [k, v] of Object.entries(filters)) {
                if (doc[k] !== v) {
                  match = false;
                  break;
                }
              }
              if (match) rows.push(clonePlain(doc));
            }
            if (orderField) {
              rows.sort((a, b) => {
                const av = a[orderField] ?? 0;
                const bv = b[orderField] ?? 0;
                if (av === bv) return (a.updatedAt || 0) - (b.updatedAt || 0);
                return orderDir === 'desc' ? (bv > av ? 1 : -1) : (av > bv ? 1 : -1);
              });
            }
            if (Number.isInteger(limitNum) && limitNum >= 0) {
              rows = rows.slice(0, limitNum);
            }
            return { data: rows };
          }
        };
        return api;
      }
    };
  }

  let txChain = Promise.resolve();
  const db = {
    collection: createCollectionApi,
    runTransaction(fn) {
      const next = txChain.then(() => fn({ collection: createCollectionApi }));
      txChain = next.catch(() => {});
      return next;
    }
  };

  function createCloudForOpenid(openid) {
    const serverCloud = {
      getWXContext() {
        return { OPENID: openid };
      },
      database() {
        return db;
      }
    };
    const handler = createStarGameHandler({
      cloud: serverCloud,
      engine: Engine,
      nowFn
    });

    const initCalls = [];
    const clientCloud = {
      initCalls,
      init(initOpts) {
        initCalls.push(initOpts);
      },
      database() {
        return db;
      },
      callFunction({ name, data, success, fail }) {
        const p = Promise.resolve()
          .then(() => {
            if (name !== 'starGame') {
              throw new Error(`Unknown cloud function: ${name}`);
            }
            return handler(data || {});
          })
          .then((result) => {
            const wrapped = { result };
            if (typeof success === 'function') success(wrapped);
            return wrapped;
          })
          .catch((err) => {
            if (typeof fail === 'function') fail(err);
            throw err;
          });
        return p;
      }
    };

    return {
      handler,
      clientCloud,
      call: (event) => handler(event)
    };
  }

  return {
    db,
    collections,
    watchers,
    advanceTime(ms) {
      nowVal += ms;
    },
    setNow(ts) {
      nowVal = ts;
    },
    getNow: () => nowFn(),
    getActiveWatcherCount: () => watchers.size,
    dropWatchersForDoc(docId) {
      for (const w of Array.from(watchers)) {
        if (!docId || w.docId === docId) {
          if (typeof w.onError === 'function') {
            w.onError(new Error('network_dropped'));
          }
        }
      }
    },
    createClient: createCloudForOpenid
  };
}

module.exports = { createMockCloudHub };

const {createHash} = require('node:crypto');

const pending = new Map();
const unavailable = new Set();
const refresh = new Set();

function cacheName(config = {}) {
  const {host, port, user, database, path, socketPath, prefix, schema} = config;
  const environment = process.env.VERCEL_ENV;
  const identity = JSON.stringify([host, port, user, database, path, socketPath, prefix, schema, environment]);
  return 'options:v2:' + createHash('sha256').update(identity).digest('hex');
}

function cacheType() {
  if (typeof think.cache !== 'function') return;
  if (think.env !== 'vercel' && process.env.VERCEL !== '1') return 'optionsFile';
  const config = think.config('cache').optionsGlobalConfig;
  if (config.connection && config.token && config.secret?.length >= 16) return 'optionsGlobalConfig';
}

// Serialize fills and invalidations for the same cache key in this process.
function serialize(name, operation) {
  const result = (pending.get(name) || Promise.resolve()).catch(() => {}).then(operation);
  pending.set(name, result);
  return result.finally(() => {
    if (pending.get(name) === result) pending.delete(name);
  });
}

function readOptions(config, load) {
  const type = cacheType();
  if (!type) return load();
  const name = cacheName(config);
  return serialize(name, async() => {
    if (unavailable.has(name)) return load();
    if (refresh.has(name)) {
      const values = await load();
      try {
        await think.cache(name, values, type);
        refresh.delete(name);
      } catch {
        unavailable.add(name);
      }
      return values;
    }
    let loaded;
    try {
      return await think.cache(name, () => {
        loaded = load();
        return loaded;
      }, type);
    } catch {
      return loaded || load();
    }
  });
}

async function invalidateOptionsCache(config) {
  const type = cacheType();
  if (!type) return;
  const name = cacheName(config);
  await serialize(name, async() => {
    try {
      await think.cache(name, null, type);
      unavailable.delete(name);
      if (type === 'optionsGlobalConfig') refresh.add(name);
    } catch {
      unavailable.add(name);
    }
  });
}

module.exports = {readOptions, invalidateOptionsCache};

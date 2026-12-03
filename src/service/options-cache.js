const cluster = require('node:cluster');

const optionsCache = Symbol.for('firekylin.optionsCache');
const cacheInvalidated = 'firekylin:options:invalidate';

function invalidateOptionsCache() {
  delete think[optionsCache];
}

function optionsWritten() {
  invalidateOptionsCache();
  if (cluster.isWorker && process.connected && think.messenger) {
    think.messenger.broadcast(cacheInvalidated, process.pid);
  }
}

function subscribeOptionsCache() {
  if (!cluster.isWorker || !think.messenger || think.messenger.listenerCount(cacheInvalidated)) return;
  think.messenger.on(cacheInvalidated, pid => {
    if (pid !== process.pid) invalidateOptionsCache();
  });
}

module.exports = {optionsCache, invalidateOptionsCache, optionsWritten, subscribeOptionsCache};

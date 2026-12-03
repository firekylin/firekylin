const entries = new Map();

module.exports = class MemoryCache {
  constructor({timeout}) {
    this.timeout = timeout;
  }

  async get(key) {
    return entries.get(key)?.value;
  }

  async set(key, value) {
    this.delete(key);
    const timer = setTimeout(() => entries.delete(key), this.timeout);
    timer.unref();
    entries.set(key, {value, timer});
  }

  delete(key) {
    clearTimeout(entries.get(key)?.timer);
    entries.delete(key);
  }
};

const {createHash} = require('node:crypto');
const localeSettings = require('../service/i18n-settings');
const captcha = require('../service/captcha');
const {CREDENTIAL_PREFIX} = require('../ai/store');

const requestOptions = Symbol('requestOptions');
const warmOptions = new WeakMap();

function invalidateOptions() {
  const app = think.app;
  if (!app) return;
  warmOptions.delete(app);
  const state = app.currentContext?.state;
  if (state) delete state[requestOptions];
}

function isDuplicateKey(error) {
  return ['ER_DUP_ENTRY', '23505', 'SQLITE_CONSTRAINT', 'SQLITE_CONSTRAINT_PRIMARYKEY'].includes(error.code) ||
    /duplicate key|unique constraint|UNIQUE constraint failed/i.test(error.message || '');
}

module.exports = class extends think.Model {
  get pk() {
    return 'key';
  }

  async getOptionValues(keys) {
    if (!keys.length) return {};
    const rows = await this.where({key: ['IN', keys]}).field('key,value').select();
    return Object.fromEntries(rows.map(({key, value}) => [key, value]));
  }

  async getPermalinkOptions() {
    return this.getOptionValues(['post_permalink', 'page_permalink']);
  }

  optionsCacheKey() {
    const {host, port, database, path, user, schema, handle} = this.config;
    const identity = JSON.stringify([handle?.name, host, port, database, path, user, schema, this.tableName]);
    return 'firekylin-options-' + createHash('sha256').update(identity).digest('hex');
  }

  async getOptionRows() {
    const cache = think.config?.('optionsCache');
    if ((cache !== true && typeof cache !== 'function') || this.config.reuseDB ||
        Object.keys(this.options).length) return this.select();

    const key = this.optionsCacheKey();
    if (typeof cache === 'function') {
      let pending;
      const load = () => pending ??= Promise.resolve().then(() => this.select());
      try {
        const rows = await cache({action: 'read', key, load});
        if (Array.isArray(rows) && rows.every(row => row && typeof row.key === 'string' &&
          Object.hasOwn(row, 'value'))) return rows;
      } catch {
        // An unavailable cache must not take down database-backed reads.
      }
      return load();
    }

    const app = think.app;
    const {handle} = this.config;
    let entry = warmOptions.get(app);
    if (!entry || entry.key !== key || entry.handle !== handle) {
      entry = {key, handle};
      const current = entry;
      current.rows = Promise.resolve()
        .then(() => this.select())
        .catch(error => {
          if (warmOptions.get(app) === current) warmOptions.delete(app);
          throw error;
        });
      warmOptions.set(app, current);
    }

    return entry.rows;
  }

  async invalidateOptionsCache() {
    invalidateOptions();
    const cache = think.config?.('optionsCache');
    if (typeof cache === 'function') {
      try {
        await cache({action: 'invalidate', key: this.optionsCacheKey()});
      } catch (cause) {
        throw new Error('Options were changed, but cache invalidation failed', {cause});
      }
    }
  }

  async afterAdd(...args) {
    await this.invalidateOptionsCache();
    return super.afterAdd(...args);
  }

  async afterUpdate(...args) {
    await this.invalidateOptionsCache();
    return super.afterUpdate(...args);
  }

  async afterDelete(...args) {
    await this.invalidateOptionsCache();
    return super.afterDelete(...args);
  }

  /**
   * get options
   * @return {} []
   */
  async getOptions(includePrivate = false) {
    const ctx = think.app?.currentContext;
    // Write requests may read their changes back in the same request.
    const state = ctx && !ctx.res.writableEnded && (ctx.method === 'GET' || ctx.method === 'HEAD')
      ? ctx.state
      : null;
    if (state && !state[requestOptions]) {
      const rows = this.getOptionRows().catch(error => {
        if (state[requestOptions] === rows) delete state[requestOptions];
        throw error;
      });
      state[requestOptions] = rows;
    }
    const data = await (state ? state[requestOptions] : this.select());
    const ret = {};
    data.forEach(item => {
      ret[item.key] = item.value;
    });
    if (!includePrivate) {
      delete ret.jwt_secret;
      delete ret.comment_jwt_secret;
      delete ret.comment_schema_version;
      delete ret.ai_credentials;
      for (const key of Object.keys(ret)) {
        if (key.startsWith(CREDENTIAL_PREFIX)) delete ret[key];
      }
    }

    // comment type
    if (think.isEmpty(ret)) {
      return {};
    }

    Object.assign(ret, localeSettings.publicSettings(localeSettings.decode(ret[localeSettings.SETTINGS_KEY])));

    if (ret.comment && think.isString(ret.comment)) {
      ret.comment = JSON.parse(ret.comment);
    }
    const comment = {...(ret.comment || {})};
    if (!includePrivate) delete comment.smtpPass;
    Reflect.deleteProperty(comment, 'name');
    Reflect.deleteProperty(comment, 'type');
    ret.comment = {
      audit: false,
      forceLogin: false,
      pageSize: 10,
      locale: 'auto',
      ipQps: 60,
      commentSorting: 'latest',
      dark: false,
      meta: ['nick', 'mail', 'link'],
      requiredMeta: [],
      wordLimit: 0,
      emoji: true,
      reaction: false,
      imageUploader: true,
      highlighter: true,
      texRenderer: true,
      search: true,
      noCopyright: false,
      noRss: false,
      forbiddenWords: [],
      disallowIPList: [],
      likeIncMax: 1,
      levels: [],
      avatarProxy: '',
      ...comment
    };
    ret.captcha = captcha.settings(ret);
    if (!includePrivate) ret.captcha = captcha.publicSettings(ret.captcha);
    // upload settings
    if (ret.upload && think.isString(ret.upload)) {
      ret.upload = JSON.parse(ret.upload);
    }
    if (!ret.upload) {
      ret.upload = {type: 'local'};
    }
    if (ret.push_sites && think.isString(ret.push_sites)) {
      ret.push_sites = JSON.parse(ret.push_sites);
    }
    if (!ret.push_sites) {
      ret.push_sites = {};
    }
    if (ret.rssImportList && think.isString(ret.rssImportList)) {
      ret.rssImportList = JSON.parse(ret.rssImportList);
    }
    if (!ret.rssImportList) {
      ret.rssImportList = [];
    }
    return ret;
  }
  /**
   * update options
   * @return {} []
   */
  async updateOptions(key, value) {
    const data = think.isObject(key) ? think.extend({}, key) : {[key]: value};
    if (Object.hasOwn(data, 'locale')) {
      data.locale = localeSettings.encode(data.locale);
    }
    const promises = [];
    for (const key in data) {
      const value = data[key];
      if (key === localeSettings.SETTINGS_KEY) continue;
      const exist = await this.where({key: key}).count('key');
      let p;
      if (Number(exist) > 0) {
        p = this.where({key: key}).update({value: value});
      } else {
        p = this.add({key, value});
      }
      promises.push(p);
    }
    await Promise.all(promises);
    if (data[localeSettings.SETTINGS_KEY]) {
      await this.setCredentialValue(localeSettings.SETTINGS_KEY, data[localeSettings.SETTINGS_KEY]);
    }
    await this.getOptions();

    // if `auto_summary` is changed, then rebuild all summaries of posts
    if (typeof data.auto_summary !== 'undefined') {
      const postModel = think.model('post');
      // doesn't wait for return
      await postModel.updateAllPostSummaries();
    }
  }

  async ensureOption(key, value) {
    try {
      await this.add({key, value});
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    const row = await this.where({key}).find();
    return row.value;
  }

  async getCredentialValue(key) {
    const row = await this.where({key}).field('key,value').find();
    return row && row.key ? row.value : undefined;
  }

  async setCredentialValue(key, value) {
    // Each credential has its own primary-key row, so writes for different plugins cannot overwrite each other.
    const updated = await this.where({key}).update({value});
    if (Number(updated) > 0) return;
    try {
      await this.add({key, value});
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // Another worker inserted this key after our update attempt.
      await this.where({key}).update({value});
    }
  }

  async deleteCredentialValue(key) {
    await this.where({key}).delete();
  }
};

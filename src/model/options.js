const localeSettings = require('../service/i18n-settings');
const captcha = require('../service/captcha');
const {CREDENTIAL_PREFIX} = require('../ai/store');

const requestOptions = Symbol('requestOptions');
const warmOptions = new WeakMap();
const publicKeys = [
  'title', 'description', 'keywords', 'logo_url', 'miitbeian', 'site_url', 'theme',
  'navigation', 'postsListSize', 'frontPage', 'feedFullText', 'post_permalink', 'page_permalink'
];
const publicActions = {
  index: new Set(['index', 'opensearch', 'rss', 'sitemap']),
  post: new Set(['index', 'list', 'detail', 'page', 'attachment', 'archive', 'tag', 'cate', 'search'])
};

function warmOptionsTTL(ctx) {
  const seconds = Number(process.env.FIREKYLIN_PUBLIC_OPTIONS_CACHE_TTL || 0);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  if (!Object.hasOwn(publicActions, ctx.controller) || !publicActions[ctx.controller].has(ctx.action) ||
      ctx.headers.cookie || ctx.headers.authorization || Object.hasOwn(ctx.query, 'preview')) {
    return 0;
  }
  return Math.min(seconds, 300) * 1000;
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

  async getOptionRows(ctx) {
    const ttl = warmOptionsTTL(ctx);
    if (!ttl || this.config.reuseDB || Object.keys(this.options).length) return this.select();
    const {handle, host, port, database, path, user, schema} = this.config;

    const app = think.app;
    const key = JSON.stringify([host, port, database, path, user, schema, this.tableName, ttl]);
    let entry = warmOptions.get(app);
    if (!entry || entry.key !== key || entry.handle !== handle || entry.expires <= Date.now()) {
      entry = {key, handle, expires: Infinity};
      const current = entry;
      current.rows = Promise.resolve()
        .then(() => this.select({field: 'key,value', where: {key: ['IN', publicKeys]}}))
        .then(rows => {
          // A case-insensitive collation can return a key with a different spelling.
          if (rows.some(row => !publicKeys.includes(row.key))) {
            if (warmOptions.get(app) === current) warmOptions.delete(app);
            return null;
          }
          current.expires = Date.now() + ttl;
          return rows;
        })
        .catch(error => {
          if (warmOptions.get(app) === current) warmOptions.delete(app);
          throw error;
        });
      warmOptions.set(app, current);
    }

    const cached = await entry.rows;
    if (cached === null) return this.select();
    // Keep private and extension settings fresh, including when the Widget asks for
    // the JWT secret. Preserve the existing getOptions result for all consumers.
    const fresh = await this.select({field: 'key,value', where: {key: ['NOT IN', publicKeys]}});
    return [...cached, ...fresh];
  }

  afterAdd(...args) {
    if (think.app) warmOptions.delete(think.app);
    return super.afterAdd(...args);
  }

  afterUpdate(...args) {
    if (think.app) warmOptions.delete(think.app);
    return super.afterUpdate(...args);
  }

  afterDelete(...args) {
    if (think.app) warmOptions.delete(think.app);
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
      state[requestOptions] = this.getOptionRows(ctx).catch(error => {
        delete state[requestOptions];
        throw error;
      });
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

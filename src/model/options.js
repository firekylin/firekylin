const localeSettings = require('../service/i18n-settings');
const captcha = require('../service/captcha');
const {CREDENTIAL_PREFIX} = require('../ai/store');

const {optionsCache, optionsWritten} = require('../service/options-cache');

function isDuplicateKey(error) {
  return ['ER_DUP_ENTRY', '23505', 'SQLITE_CONSTRAINT', 'SQLITE_CONSTRAINT_PRIMARYKEY'].includes(error.code) ||
    /duplicate key|unique constraint|UNIQUE constraint failed/i.test(error.message || '');
}

module.exports = class extends think.Model {
  get pk() {
    return 'key';
  }

  async getCachedOptionValues() {
    const {host, port, user, database, path, socketPath, prefix} = this.config || {};
    const key = JSON.stringify([host, port, user, database, path, socketPath, prefix]);
    for (;;) {
      const cache = think[optionsCache] ||= new Map();
      if (!cache.has(key)) {
        cache.set(key, this.select({field: 'key,value'}).then(rows =>
          Object.freeze(Object.fromEntries(rows.map(({key, value}) => [key, value])))));
      }
      try {
        const values = await cache.get(key);
        // A write may invalidate the snapshot while its query is in flight.
        if (cache === think[optionsCache]) return values;
      } catch (error) {
        if (cache === think[optionsCache]) {
          cache.delete(key);
          throw error;
        }
      }
    }
  }

  async getOptionValues(keys) {
    if (!keys.length) return {};
    const values = await this.getCachedOptionValues();
    return Object.fromEntries(keys.filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]));
  }

  afterAdd(...args) {
    optionsWritten();
    return super.afterAdd(...args);
  }

  afterUpdate(...args) {
    optionsWritten();
    return super.afterUpdate(...args);
  }

  afterDelete(...args) {
    optionsWritten();
    return super.afterDelete(...args);
  }

  async getPermalinkOptions() {
    return this.getOptionValues(['post_permalink', 'page_permalink']);
  }

  /**
   * get options
   * @return {} []
   */
  async getOptions(includePrivate = false) {
    const ret = {...await this.getCachedOptionValues()};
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
    return this.getCredentialValue(key);
  }

  async getCredentialValue(key) {
    const values = await this.getCachedOptionValues();
    return Object.hasOwn(values, key) ? values[key] : undefined;
  }

  async setCredentialValue(key, value) {
    // Each credential has its own primary-key row, so writes for different plugins cannot overwrite each other.
    const updated = await this.where({key}).update({value});
    if (Number(updated) > 0) {
      await this.getCachedOptionValues();
      return;
    }
    try {
      await this.add({key, value});
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // Another worker inserted this key after our update attempt.
      await this.where({key}).update({value});
    }
    await this.getCachedOptionValues();
  }

  async deleteCredentialValue(key) {
    await this.where({key}).delete();
    await this.getCachedOptionValues();
  }
};

const fs = require('fs');
const path = require('path');
const Base = require('./base');
const {mediaKind} = require('../../../service/media-kind');
const {loadReferences} = require('../../../service/media-references');
const {removeRemoteMedia, shareRemoteObject} = require('../../../service/media-upload');

const unlink = think.promisify(fs.unlink, fs);

function getAttachment(options) {
  if (typeof options === 'string') {
    try {
      options = JSON.parse(options);
    } catch {
      return {};
    }
  }
  return options?.attachment || {};
}

function parseAttachment(row) {
  const attachment = getAttachment(row.options);
  return Object.assign({}, row, {
    attachment,
    mediaKind: mediaKind(attachment),
    url: `/attachment/${encodeURIComponent(row.pathname)}.html`
  });
}

module.exports = class extends Base {
  constructor(...args) {
    super(...args);
    this.modelInstance = this.model('post').setRelation(false).where({type: firekylin.POST_ATTACHMENT});
  }

  async getAction() {
    if (this.id) {
      const item = await this.modelInstance.where({id: this.id}).find();
      if (think.isEmpty(item)) return this.fail('ATTACHMENT_NOT_EXIST');
      if (this.userInfo.type !== firekylin.USER_ADMIN && Number(item.user_id) !== Number(this.userInfo.id)) {
        return this.fail('USER_NO_PERMISSION');
      }
      const parsed = parseAttachment(item);
      await this.addReferences([parsed]);
      return this.success(parsed);
    }

    const where = {};
    if (this.get('images') === '1') where.options = ['like', '%image/%'];
    if (this.userInfo.type !== firekylin.USER_ADMIN) where.user_id = this.userInfo.id;
    const keyword = String(this.get('keyword') || '').trim();
    if (keyword) where.title = ['like', `%${keyword}%`];
    const pageSize = Math.min(Math.max(Number(this.get('pageSize')) || 24, 1), 100);
    const page = Math.max(Number.parseInt(this.get('page'), 10) || 1, 1);
    const items = (await this.modelInstance.where(where)
      .field('id,user_id,title,pathname,create_time,update_time,options')
      .order('create_time DESC')
      .select()).map(parseAttachment);
    await this.addReferences(items);
    const filtered = items.filter(item =>
      (this.get('unlinked') !== '1' || !item.references.length) &&
      (!this.get('kind') || item.mediaKind === this.get('kind')));
    const result = {count: filtered.length, currentPage: page, numsPerPage: pageSize,
      totalPages: Math.ceil(filtered.length / pageSize), data: filtered.slice((page - 1) * pageSize, page * pageSize)};
    return this.success(result);
  }

  async addReferences(items) {
    await loadReferences(name => this.model(name), items, firekylin);
    // Count all references, but do not reveal another author's private content.
    if (this.userInfo.type !== firekylin.USER_ADMIN) {
      for (const item of items) {
        item.references = item.references.map(reference => reference.ownerId === Number(this.userInfo.id)
          ? reference : {type: reference.type, title: '其他内容引用'});
      }
    }
  }

  async deleteAction() {
    if (!this.id) return this.fail('PARAMS_ERROR');
    const item = await this.modelInstance.where({id: this.id}).find();
    if (think.isEmpty(item)) return this.fail('ATTACHMENT_NOT_EXIST');
    if (this.userInfo.type !== firekylin.USER_ADMIN && item.user_id !== this.userInfo.id) {
      return this.fail('USER_NO_PERMISSION');
    }

    const parsed = parseAttachment(item);
    await this.addReferences([parsed]);
    if (parsed.references.length) return this.fail('该资源仍有关联内容，请先移除内容中的引用。');
    const attachment = parsed.attachment;
    if (attachment.storage === 'local') {
      await this.removeLocalFile(attachment);
    } else if (!await this.isRemoteObjectShared(item.id, attachment)) {
      const {upload: config} = await this.model('options').getOptions();
      try {
        await removeRemoteMedia({attachment, config});
      } catch (error) {
        if (error.code === 'MEDIA_STORAGE_MISMATCH') {
          return this.fail('无法确认该资源的原存储位置，请检查上传设置。');
        }
        return this.fail('远程文件删除失败，请检查存储权限后重试。');
      }
    }
    const rows = await this.model('post').where({id: item.id, type: firekylin.POST_ATTACHMENT}).delete();
    return this.success({affectedRows: rows});
  }

  async isRemoteObjectShared(id, attachment) {
    const others = await this.model('post').setRelation(false)
      .where({id: ['!=', id], type: firekylin.POST_ATTACHMENT})
      .field('options')
      .select();
    return others.some(row => shareRemoteObject(attachment, getAttachment(row.options)));
  }

  async removeLocalFile(attachment) {
    if (attachment.storage !== 'local' || !attachment.url) return;
    let relative = String(attachment.url).replace(/^https?:\/\/[^/]+/i, '');
    relative = relative
      .replace(/^\/?uploads\//, '')
      .replace(/^\/?(?:static\/)?upload\//, '');
    const root = path.resolve(think.UPLOAD_PATH);
    const target = path.resolve(root, relative);
    if (target === root || !target.startsWith(root + path.sep)) return;
    try { await unlink(target) } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
};

const fs = require('fs');
const path = require('path');
const upyun = require('upyun');
const Base = require('./base');

const readFileAsync = think.promisify(fs.readFile);
module.exports = class extends Base {
  createClient({upyunBucket, operater, password}) {
    const service = new upyun.Service(upyunBucket, operater, password);
    return new upyun.Client(service);
  }

  // 导入方法
  async uploadMethod(filename, config, onStored) {
    const {upyunPrefix, file} = config;
    let savePath = this.getSavePath(filename, upyunPrefix);
    if (!path.extname(savePath)) {
      savePath += path.extname(file.name);
    }

    const fileData = await readFileAsync(filename);
    const resp = await this.createClient(config).putFile(savePath, fileData);
    if (resp !== true && typeof resp !== 'object') {
      throw new Error(resp);
    }

    onStored?.(savePath);
    return `${this.getRemoteBaseUrl(config)}/${savePath}`;
  }

  getRemoteBaseUrl({upyunOrigin}) {
    return this.getAbsOrigin(upyunOrigin);
  }

  async remove(key, config) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(key)) {
      throw new Error('Invalid Upyun object key');
    }
    // The SDK returns false for a missing object and rejects other request errors.
    await this.createClient(config).deleteFile(key);
  }

  // 执行方法
  async run(file, config, onStored) {
    return this.uploadMethod(file, config, onStored);
  }
};

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const util = require('node:util');

test('media deletion rechecks references and never removes a referenced file', async() => {
  const originalLoad = Module._load;
  const oldThink = global.think;
  const oldFirekylin = global.firekylin;
  global.think = {promisify: util.promisify, isEmpty: value => !value || !Object.keys(value).length};
  global.firekylin = {POST_ATTACHMENT: 2, USER_ADMIN: 1};
  try {
    Module._load = function(name, parent, main) {
      if (name === './base' && parent.filename.endsWith('/admin/api/attachment.js')) {
        return class {};
      }
      return originalLoad.call(this, name, parent, main);
    };
    const Controller = require('../../src/controller/admin/api/attachment');
    const controller = Object.create(Controller.prototype);
    controller.id = 9;
    controller.userInfo = {id: 1, type: 1};
    controller.modelInstance = {
      where() {
        return this;
      },
      async find() {
      return {id: 9, user_id: 1, pathname: 'file', options: '{}'};
      }
    };
    controller.addReferences = async items => {
      items[0].references = [{type: 'article', id: 10}];
    };
    controller.removeLocalFile = () => assert.fail('referenced file must not be deleted');
    controller.fail = message => ({error: message});
    assert.match((await controller.deleteAction()).error, /关联内容/);
  } finally {
    Module._load = originalLoad;
    global.think = oldThink;
    global.firekylin = oldFirekylin;
  }
});

test('media deletion keeps the record on remote failure and keeps a shared object until the last record', async() => {
  const originalLoad = Module._load;
  const oldThink = global.think;
  const oldFirekylin = global.firekylin;
  const operations = [];
  const base = 'https://media.example.test';
  const config = {type: 's3'};
  global.think = {
    promisify: util.promisify,
    isEmpty: value => !value || !Object.keys(value).length,
    service: () => ({
      getRemoteBaseUrl: async() => base,
      async remove(key) {
        operations.push(key);
        if (operations.length === 1) throw new Error('Permission denied');
      }
    })
  };
  global.firekylin = {POST_ATTACHMENT: 2, USER_ADMIN: 1};
  try {
    Module._load = function(name, parent, main) {
      if (name === './base' && parent.filename.endsWith('/admin/api/attachment.js')) {
        return class {};
      }
      return originalLoad.call(this, name, parent, main);
    };
    const Controller = require('../../src/controller/admin/api/attachment');
    const controller = Object.create(Controller.prototype);
    controller.userInfo = {id: 1, type: 1};
    const attachment = {storage: 's3', url: base + '/cover.png'};
    const records = [9, 10].map(id => ({
      id, user_id: 1, pathname: String(id), options: JSON.stringify({attachment})
    }));
    controller.modelInstance = {
      where: ({id}) => ({find: async() => records.find(row => row.id === id)})
    };
    controller.model = type => {
      if (type === 'options') return {getOptions: async() => ({upload: config})};
      return {
        setRelation() {
          return this;
        },
        where({id}) {
          this.id = id;
          return this;
        },
        field() {
          return this;
        },
        async select() {
          return records.filter(row => row.id !== this.id[1]);
        },
        async delete() {
          operations.push(this.id);
          records.splice(records.findIndex(row => row.id === this.id), 1);
          return 1;
        }
      };
    };
    controller.addReferences = async items => {
      items[0].references = [];
    };
    controller.fail = error => ({error});
    controller.success = data => data;
    controller.id = 9;
    assert.deepEqual(await controller.deleteAction(), {affectedRows: 1});
    assert.deepEqual(operations, [9]);
    operations.length = 0;

    controller.id = 10;
    assert.match((await controller.deleteAction()).error, /远程文件删除失败/);
    assert.equal(records.length, 1);
    assert.deepEqual(await controller.deleteAction(), {affectedRows: 1});
    assert.deepEqual(operations, ['cover.png', 'cover.png', 10]);
  } finally {
    Module._load = originalLoad;
    global.think = oldThink;
    global.firekylin = oldFirekylin;
  }
});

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

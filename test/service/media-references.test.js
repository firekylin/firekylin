'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {referencesFor, containsUrl} = require('../../src/service/media-references');
const constants = {POST_ARTICLE: 0, POST_PAGE: 1, POST_ATTACHMENT: 2};
const attachment = {id: 9, attachment: {url: 'https://cdn.example/file.zip'}};

test('finds article, page, comment and custom content references including explicit attachment IDs', () => {
  const posts = [
    {id: 1, type: 0, markdown_content: '[file](https://cdn.example/file.zip)'},
    {id: 2, type: 1, options: JSON.stringify({attachmentIds: [9]})},
    {id: 3, type: 3, options: {say: {mediaUrl: attachment.attachment.url}}}
  ];
  const comments = [{id: 4, post_id: 1, comment: '<a href="https://cdn.example/file.zip">file</a>'}];
  assert.deepEqual(referencesFor(attachment, posts, comments, constants).map(item => item.type),
    ['article', 'page', 'other', 'comment']);
  assert.equal(referencesFor(attachment, [], [], constants).length, 0);
  assert.equal(referencesFor(attachment, posts.slice(1), [], constants).length, 2);
});

test('matches URLs with query parameters but avoids longer filename prefixes', () => {
  assert.equal(containsUrl('https://cdn.example/file.zip.old', attachment.attachment.url), false);
  assert.equal(containsUrl('https://cdn.example/file.zip?download=1', attachment.attachment.url), true);
  assert.equal(containsUrl('anything', ''), false);
});

test('attachment page links protect files in both content and comments', () => {
  const item = {...attachment, url: '/attachment/resource.html'};
  const posts = [{id: 1, type: 0, markdown_content: '[file](/attachment/resource.html)'}];
  const comments = [{id: 2, post_id: 1, comment: '<a href="https://blog.example/attachment/resource.html">file</a>'}];
  assert.deepEqual(referencesFor(item, posts, comments, constants).map(reference => reference.type),
    ['article', 'comment']);
  assert.equal(referencesFor(item, [{id: 3, content: '/attachment/resource.html.old'}], [], constants).length, 0);
});

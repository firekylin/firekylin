'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {mediaKind} = require('../../src/service/media-kind');
const {createAttachment} = require('../../src/service/media-attachment');

test('classifies media, archives, documents and unknown files', () => {
  for (const [file, expected] of [
    [{mime: 'image/png'}, 'image'], [{mime: 'audio/ogg'}, 'audio'],
    [{mime: 'video/mp4'}, 'video'], [{name: 'backup.7z'}, 'archive'],
    [{mime: 'application/zip'}, 'archive'], [{name: 'report.docx'}, 'document'],
    [{mime: 'application/pdf'}, 'document'], [{name: 'unknown.bin'}, 'other']
  ]) assert.equal(mediaKind(file), expected);
});

test('persists explicit AI provenance without guessing historical filenames', async() => {
  for (const aiGenerated of [undefined, true]) {
    let row;
    await createAttachment({url: '/ai-test.png', file: {name: 'ai-test.png', aiGenerated}, storage: 'local', userId: 1}, {
      getModel: () => ({
        addPost: async value => {
          row = value;
          return {id: 1};
        }
      }),
      now: () => '2026-12-01 12:00:00', uuid: () => 'test'
    });
    assert.equal(JSON.parse(row.options).attachment.aiGenerated, aiGenerated);
  }
});

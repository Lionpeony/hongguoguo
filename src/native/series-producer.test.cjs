const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseProducerPayload } = require('./series-producer');

test('producer author maps to name and valid media id', () => {
  assert.deepEqual(
    parseProducerPayload({ code: 0, data: [{ book_id: '123', media_id: '456', author: '红果制作' }] }, '123'),
    { id: '456', name: '红果制作' },
  );
  assert.deepEqual(
    parseProducerPayload({ code: 0, data: [{ book_id: 123, media_id: 'bad', author: '厂牌' }] }, '123'),
    { id: '', name: '厂牌' },
  );
});

test('invalid or missing producer rows return null', () => {
  assert.equal(parseProducerPayload({ code: 1, data: [] }, '123'), null);
  assert.equal(parseProducerPayload({ code: 0, data: [{ book_id: '999', author: 'x' }] }, '123'), null);
  assert.equal(parseProducerPayload({ code: 0, data: [{ book_id: '123', author: '  ' }] }, '123'), null);
  assert.equal(parseProducerPayload(null, '123'), null);
});

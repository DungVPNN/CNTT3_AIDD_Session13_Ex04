import {after, before, describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './server-helper.js';

// Regression test for finding #1 in docs/agent-review.md:
// POST /api/bookings accepted and stored a multi-MB body.
// Limit agreed in docs/reviews/review-report.md: 64 KB for the whole body.

const MAX_BODY_BYTES = 64 * 1024;
const VIETNAMESE = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;

const valid = {
  roomId: 1,
  owner: 'Nam',
  title: 'Họp thử',
  date: '2030-06-10',
  startTime: '09:00',
  endTime: '10:00',
};

describe('POST /api/bookings - giới hạn kích thước body', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(async () => {
    await server.stop();
  });

  const post = (payload) => server.api('/api/bookings', {method: 'POST', body: JSON.stringify(payload)});

  it('từ chối body vài MB bằng 413, báo tiếng Việt và không lưu lịch', async () => {
    const hugeTitle = 'A'.repeat(2 * 1024 * 1024);
    const payload = {...valid, title: hugeTitle, date: '2030-06-11'};
    const bodySize = Buffer.byteLength(JSON.stringify(payload));
    assert.ok(bodySize > MAX_BODY_BYTES);

    const res = await post(payload);
    assert.equal(res.status, 413);
    assert.equal(typeof res.body.error, 'string');
    assert.match(res.body.error, VIETNAMESE);

    const list = (await server.api('/api/bookings?owner=Nam')).body;
    const saved = list.find((booking) => booking.date === '2030-06-11' && booking.startTime === '09:00');
    assert.equal(saved, undefined, 'không được lưu lịch có body vượt giới hạn');

    const health = await server.api('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
  });

  it('vẫn nhận body nằm trong giới hạn 64 KB', async () => {
    const payload = {...valid, title: 'B'.repeat(60_000), date: '2030-06-12'};
    const bodySize = Buffer.byteLength(JSON.stringify(payload));
    assert.ok(bodySize < MAX_BODY_BYTES, `body thử phải nhỏ hơn giới hạn, đang là ${bodySize}`);

    const res = await post(payload);
    assert.equal(res.status, 201);
    assert.equal(res.body.ok, true);
  });

  it('vẫn nhận lịch hợp lệ bình thường', async () => {
    const res = await post({...valid, date: '2030-06-13'});
    assert.equal(res.status, 201);
    assert.equal(res.body.ok, true);
  });
});

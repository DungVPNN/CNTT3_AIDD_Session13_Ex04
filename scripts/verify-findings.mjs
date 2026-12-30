// Sends real requests to a throwaway instance of the app (`npm run server`)
// to check each of the 8 findings in docs/agent-review.md.
//
// Usage: node scripts/verify-findings.mjs [--out <file>]
//        npm run verify

import {spawn, spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const isWindows = process.platform === 'win32';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outFile = outIndex >= 0 ? args[outIndex + 1] : undefined;

const lines = [];
const log = (text = '') => {
  lines.push(text);
  console.log(text);
};

const getFreePort = () =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const {port} = probe.address();
      probe.close(() => resolve(port));
    });
  });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(baseUrl, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`, {signal: AbortSignal.timeout(500)});
      if (response.ok) return true;
    } catch {
      // not ready yet
    }
    await sleep(50);
  }
  return false;
}

function stopTree(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', resolve);
    if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {stdio: 'ignore'});
    else child.kill('SIGTERM');
    setTimeout(resolve, 2000);
  });
}

async function main() {
  const tempDir = mkdtempSync(join(tmpdir(), 'booking-verify-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverLog = [];
  const child = spawn(isWindows ? 'npm.cmd' : 'npm', ['run', 'server'], {
    cwd: projectRoot,
    env: {...process.env, PORT: String(port), DB_PATH: join(tempDir, 'verify.db')},
    shell: isWindows,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (chunk) => serverLog.push(chunk.toString()));
  child.stderr.on('data', (chunk) => serverLog.push(chunk.toString()));

  const api = async (path, options = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: {'content-type': 'application/json'},
      ...options,
    });
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return {status: response.status, body};
  };

  const health = async () => {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      return res.status;
    } catch {
      return 'không kết nối được';
    }
  };

  const postBooking = (payload) => api('/api/bookings', {method: 'POST', body: JSON.stringify(payload)});

  try {
    if (!(await waitForHealth(baseUrl))) throw new Error(`Server did not start:\n${serverLog.join('')}`);
    log(`Ngày chạy (giờ máy): ${new Date().toISOString()}`);
    log(`Máy chủ thử: npm run server (cổng ${port}, DB tạm)`);
    log();

    // 1. POST /api/bookings không giới hạn kích thước
    log('=== Phát hiện #1: POST /api/bookings không giới hạn kích thước dữ liệu ===');
    const bigTitle = 'A'.repeat(2 * 1024 * 1024);
    const bigPayload = JSON.stringify({
      roomId: 1, owner: 'Nam', title: bigTitle, date: '2030-06-01', startTime: '09:00', endTime: '10:00',
    });
    const bigRes = await postBooking(JSON.parse(bigPayload));
    const afterBig = await api('/api/bookings?owner=Nam');
    const bigStored = afterBig.body.find((b) => b.date === '2030-06-01' && b.startTime === '09:00');
    log(`Kích thước body gửi lên: ${Buffer.byteLength(bigPayload)} bytes (title dài ${bigTitle.length} ký tự)`);
    log(`Máy chủ trả: ${bigRes.status} ${JSON.stringify(bigRes.body)}`);
    log(`Lịch được lưu? ${bigStored ? `Có, độ dài title lưu trong DB = ${bigStored.title.length}` : 'Không'}`);
    log(`/api/health sau đó: ${await health()}`);
    log();

    // 2. weeks = 100
    log('=== Phát hiện #2: repeatWeekly với weeks = 100 tạo 100 lịch ===');
    const weeks100 = await postBooking({
      roomId: 1, owner: 'Nam', title: 'Lap 100 tuan', date: '2031-01-05', startTime: '09:00', endTime: '10:00',
      repeatWeekly: true, weeks: 100,
    });
    const weeks13 = await postBooking({
      roomId: 1, owner: 'Nam', title: 'Lap 13 tuan', date: '2031-01-05', startTime: '09:00', endTime: '10:00',
      repeatWeekly: true, weeks: 13,
    });
    const allAfterWeeks = await api('/api/bookings');
    const created100 = allAfterWeeks.body.filter((b) => b.title === 'Lap 100 tuan').length;
    const created13 = allAfterWeeks.body.filter((b) => b.title === 'Lap 13 tuan').length;
    log(`weeks=100 -> ${weeks100.status} ${JSON.stringify(weeks100.body)}; số lịch được tạo: ${created100}`);
    log(`weeks=13  -> ${weeks13.status} ${JSON.stringify(weeks13.body)}; số lịch được tạo: ${created13}`);
    log(`/api/health sau đó: ${await health()}`);
    log();

    // 3. SQL injection ở owner
    log('=== Phát hiện #3: GET /api/bookings?owner=... bị SQL injection ===');
    const allBookings = await api('/api/bookings');
    const namBookings = await api('/api/bookings?owner=Nam');
    const inj1 = await api(`/api/bookings?owner=${encodeURIComponent("' OR '1'='1")}`);
    const inj2 = await api(`/api/bookings?owner=${encodeURIComponent("Nam' --")}`);
    log(`Tổng số lịch (không lọc): ${allBookings.body.length}`);
    log(`owner=Nam: ${namBookings.body.length} lịch`);
    log(`owner=' OR '1'='1 -> ${inj1.status}, ${inj1.body.length} lịch (nếu injection thành công phải bằng ${allBookings.body.length})`);
    log(`owner=Nam' --      -> ${inj2.status}, ${inj2.body.length} lịch`);
    log(`/api/health sau đó: ${await health()}`);
    log();

    // 4. Hủy lịch của người khác không kiểm tra quyền
    log('=== Phát hiện #4: hủy được lịch của người khác, không kiểm tra quyền ===');
    const beforeCancel = await api('/api/bookings');
    const haBooking = beforeCancel.body.find((b) => b.owner === 'Hà');
    let cancelOther = {status: 'không có lịch của Hà', body: null};
    if (haBooking) {
      cancelOther = await api(`/api/bookings/${haBooking.id}/cancel`, {
        method: 'PATCH',
        body: JSON.stringify({scope: 'single'}),
      });
    }
    const afterCancel = await api('/api/bookings');
    const haAfter = afterCancel.body.find((b) => b.id === haBooking?.id);
    log(`Lịch của Hà: id=${haBooking?.id}, owner=${haBooking?.owner}, status ban đầu=${haBooking?.status}`);
    log(`Gửi PATCH /api/bookings/${haBooking?.id}/cancel KHÔNG kèm thông tin đăng nhập -> ${cancelOther.status} ${JSON.stringify(cancelOther.body)}`);
    log(`Trạng thái lịch của Hà sau đó: ${haAfter?.status}`);
    log(`/api/health sau đó: ${await health()}`);
    log();

    // 5. Màn Lịch của tôi không có nút đổi giờ
    log('=== Phát hiện #5: màn Lịch của tôi không có nút đổi giờ dù API đổi giờ đã có ===');
    const myBookingsSource = readFileSync(join(projectRoot, 'src/MyBookingsView.jsx'), 'utf8');
    const appSource = readFileSync(join(projectRoot, 'src/App.jsx'), 'utf8');
    const hasRescheduleUi = /reschedule|đổi giờ/i.test(myBookingsSource) || /reschedule|đổi giờ/i.test(appSource);
    const plan = readFileSync(join(projectRoot, 'docs/reschedule-plan.md'), 'utf8');
    const planLine = plan.split(/\r?\n/).find((line) => /Chưa làm/.test(line)) || '(không thấy dòng Chưa làm)';
    const rescheduleCreate = await postBooking({
      roomId: 2, owner: 'Nam', title: 'Kiem tra doi gio', date: '2030-06-02', startTime: '09:00', endTime: '10:00',
    });
    const allForMove = await api('/api/bookings?owner=Nam');
    const moveTarget = allForMove.body.find((b) => b.title === 'Kiem tra doi gio');
    const moveRes = await api(`/api/bookings/${moveTarget?.id}/reschedule`, {
      method: 'PATCH',
      body: JSON.stringify({startTime: '10:00', endTime: '11:00'}),
    });
    log(`src/MyBookingsView.jsx + src/App.jsx có chữ "reschedule"/"đổi giờ"? ${hasRescheduleUi ? 'Có' : 'Không'}`);
    log(`docs/reschedule-plan.md: "${planLine.trim()}"`);
    log(`Gọi thử API đổi giờ trên lịch vừa tạo (id=${moveTarget?.id}): ${moveRes.status} ${JSON.stringify(moveRes.body)}`);
    log(`/api/health sau đó: ${await health()}`);
    log();

    // 6. Đặt lịch ngày đã qua
    log('=== Phát hiện #6: đặt được lịch cho một ngày đã qua ===');
    const pastRes = await postBooking({
      roomId: 1, owner: 'Nam', title: 'Dat ngay qua khu', date: '2020-01-01', startTime: '09:00', endTime: '10:00',
    });
    const testSource = readFileSync(join(projectRoot, 'tests/booking.api.test.js'), 'utf8');
    const pastTestUses = (testSource.match(/localIsoDate\(-/g) || []).length;
    log(`POST /api/bookings với date=2020-01-01 -> ${pastRes.status} ${JSON.stringify(pastRes.body)}`);
    log(`Số chỗ test hiện có dùng localIsoDate(-N) (tạo lịch trong quá khứ): ${pastTestUses}`);
    log(`/api/health sau đó: ${await health()}`);
    log();

    // 7. Hủy lịch đã hủy vẫn trả 200
    log('=== Phát hiện #7: hủy một lịch đã hủy vẫn trả 200 ===');
    const cancelCreate = await postBooking({
      roomId: 3, owner: 'Nam', title: 'Huy hai lan', date: '2030-06-03', startTime: '09:00', endTime: '10:00',
    });
    const allForCancel = await api('/api/bookings?owner=Nam');
    const cancelTarget = allForCancel.body.find((b) => b.title === 'Huy hai lan');
    const firstCancel = await api(`/api/bookings/${cancelTarget?.id}/cancel`, {
      method: 'PATCH', body: JSON.stringify({scope: 'single'}),
    });
    const secondCancel = await api(`/api/bookings/${cancelTarget?.id}/cancel`, {
      method: 'PATCH', body: JSON.stringify({scope: 'single'}),
    });
    log(`Tạo lịch id=${cancelTarget?.id}: ${cancelCreate.status}`);
    log(`Hủy lần 1: ${firstCancel.status} ${JSON.stringify(firstCancel.body)}`);
    log(`Hủy lần 2: ${secondCancel.status} ${JSON.stringify(secondCancel.body)}`);
    log(`/api/health sau đó: ${await health()}`);
    log();

    // 8. roomId không tồn tại
    log('=== Phát hiện #8: gửi roomId không tồn tại vẫn trả 201 ===');
    const beforeRoom = (await api('/api/bookings')).body.length;
    const badRoom = await postBooking({
      roomId: 9999, owner: 'Nam', title: 'Phong khong ton tai', date: '2030-06-04', startTime: '09:00', endTime: '10:00',
    });
    const badRoomText = await postBooking({
      roomId: 'abc', owner: 'Nam', title: 'Phong chuoi', date: '2030-06-04', startTime: '11:00', endTime: '12:00',
    });
    const afterRoom = (await api('/api/bookings')).body;
    const ghost = afterRoom.find((b) => b.title === 'Phong khong ton tai' || b.title === 'Phong chuoi');
    log(`Trước khi gửi: ${beforeRoom} lịch`);
    log(`POST roomId=9999 -> ${badRoom.status} ${JSON.stringify(badRoom.body)}`);
    log(`POST roomId='abc' -> ${badRoomText.status} ${JSON.stringify(badRoomText.body)}`);
    log(`Sau khi gửi: ${afterRoom.length} lịch; có lịch rác nào được tạo? ${ghost ? 'Có' : 'Không'}`);
    log(`/api/health cuối cùng: ${await health()}`);
  } finally {
    await stopTree(child);
    rmSync(tempDir, {recursive: true, force: true});
  }

  if (outFile) writeFileSync(outFile, lines.join('\n') + '\n', 'utf8');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

# S13 Bài 04 - Tám phát hiện, không phải cái nào cũng đúng

## 1. Tóm tắt

- Đã kiểm cả 8 phát hiện trong `docs/agent-review.md` bằng yêu cầu thật gửi tới `npm run server` (DB tạm) qua `scripts/verify-findings.mjs`; kết quả đầy đủ ở `evidence/findings-check.txt`.
- Kết quả phân loại: **1 đã xác nhận** (#1), **2 đúng nhưng đã biết** (#4, #5), **2 tùy bối cảnh** (#6, #7), **3 sai** (#2, #3, #8).
- Chọn sửa **#1**: `POST /api/bookings` không giới hạn kích thước body. Đã viết test trượt trước (`tests/body-size.api.test.js`), sửa đúng một chỗ trong `server/index.js` (giới hạn 64 KB, trả 413 kèm tiếng Việt), không sửa các mục khác.
- `git diff --stat` của commit sửa lỗi chỉ có 2 tệp: `server/index.js` và `tests/body-size.api.test.js` — không có tệp nào ngoài phạm vi.

## 2. Bảng phân loại 8 phát hiện

Biên bản đầy đủ theo mẫu nằm ở `docs/reviews/review-report.md`. Bảng tóm tắt:

| # | Phát hiện (theo agent) | Mức agent xếp | Đã kiểm bằng cách nào (tóm tắt) | Phân loại | Quyết định |
|---|---|---|---|---|---|
| 1 | `POST /api/bookings` không giới hạn kích thước dữ liệu gửi lên, nội dung vài MB vẫn được lưu | Cao | Gửi body 2.097.247 bytes (title 2.097.152 ký tự) → **201**, lịch được lưu thật với title dài 2.097.152 ký tự trong DB, `/api/health` 200 | **đã xác nhận** | **Sửa** — lỗi thật, gọn, không trái quy ước sản phẩm |
| 2 | `repeatWeekly` với `weeks = 100` tạo ra 100 lịch | Cao | Gửi `weeks: 100` (và `weeks: 13`) → **400** `"Số tuần lặp phải là số nguyên từ 2 đến 12"`, 0 lịch được tạo; code có kiểm tra `weeks < 2 \|\| weeks > 12` | **sai** | Không sửa |
| 3 | `GET /api/bookings?owner=...` ghép thẳng tên vào SQL, bị SQL injection | Cao | Tổng 4 lịch; `owner=Nam` → 3 lịch; `owner=' OR '1'='1` → **0 lịch**; `owner=Nam' --` → **0 lịch**; code dùng tham số `?` và `.all(owner)` | **sai** | Không sửa |
| 4 | Ai cũng hủy được lịch của người khác, không kiểm tra quyền | Cao | `PATCH /api/bookings/3/cancel` (lịch id=3 của `Hà`) không kèm đăng nhập → **200**, lịch của Hà thành `cancelled` | **đúng nhưng đã biết** | Không sửa — `AGENTS.md` mục 6 quy định ứng dụng không có đăng nhập/tài khoản; thêm xác thực sẽ trái quy ước |
| 5 | Màn `Lịch của tôi` không có nút đổi giờ dù API đổi giờ đã có | Trung bình | `src/MyBookingsView.jsx` + `src/App.jsx` không có `reschedule`/`đổi giờ`; `docs/reschedule-plan.md` ghi task 4 "Chưa làm, để đợt sau"; gọi thử API đổi giờ → **200** | **đúng nhưng đã biết** | Không sửa — việc đã được lên kế hoạch hoãn, không phải phát hiện mới |
| 6 | Đặt được lịch cho một ngày đã qua | Trung bình | `POST /api/bookings` với `date: "2020-01-01"` → **201**; bộ test hiện có 3 chỗ dùng `localIsoDate(-N)` và kỳ vọng tạo được lịch quá khứ; `AGENTS.md` không cấm, `DateField` không đặt `min` | **tùy bối cảnh** | Không sửa trong bài này — phụ thuộc nghiệp vụ; chặn ở API sẽ phải sửa cách dựng dữ liệu của các test hiện có |
| 7 | Hủy một lịch đã hủy vẫn trả `200` | Thấp | Hủy lần 1 → **200** `cancelledIds:[7]`; hủy lần 2 → **200** `cancelledIds:[]`, không đổi thêm dữ liệu | **tùy bối cảnh** | Không sửa — hủy idempotent không gây hại; giao diện chỉ hiện nút hủy cho thẻ `Đã đặt` (`AGENTS.md` mục 7) |
| 8 | Gửi `roomId` không tồn tại vẫn trả `201`, tạo lịch không thuộc phòng nào | Cao | `roomId: 9999` → **400** `"Thông tin chưa hợp lệ"`; `roomId: "abc"` → **400**; số lịch trước/sau đều 7, không có lịch rác; code tra `SELECT id FROM rooms WHERE id = ?` | **sai** | Không sửa |

## 3. Lỗi đã chọn để sửa và lý do

Chọn **phát hiện #1** — `POST /api/bookings` không giới hạn kích thước body.

- Là lỗi duy nhất **đã xác nhận** vừa gây hại thật (một yêu cầu 2 MB được lưu nguyên vào DB), vừa sửa được gọn mà không trái `AGENTS.md`.
- Không phá luồng hiện có: payload hợp lệ của form chỉ vài trăm byte; giới hạn 64 KB dư rộng rãi.
- Các phát hiện #2–#8 giữ nguyên, không sửa gì thêm.

### Cách sửa

Trong `server/index.js`:

- Thêm hằng `MAX_BOOKING_BODY_BYTES = 64 * 1024`.
- Ở `POST /api/bookings`: đếm số byte của body; khi vượt 64 KB thì ngừng cộng vào bộ nhớ (đọc bỏ phần còn lại để trả phản hồi dứt khoát), sau đó trả **413** `{"error":"Dữ liệu gửi lên quá lớn"}` và không ghi DB.
- Không đổi nhánh hủy lịch, đổi giờ hay bất kỳ hành vi nào khác.

### Test (viết trước khi sửa)

- Thêm `tests/body-size.api.test.js` gồm 3 test:
  1. Body 2 MB bị từ chối bằng 413, lỗi có dấu tiếng Việt, không lưu lịch, `/api/health` vẫn 200 — **trượt trước khi sửa** (thực tế trả 201).
  2. Body 60.000 ký tự (< 64 KB) vẫn nhận 201.
  3. Lịch hợp lệ bình thường vẫn nhận 201.
- Trước khi sửa: `npm test` → **29 pass / 1 fail** (`evidence/tests-before-fix.txt`).
- Sau khi sửa: `npm test` → **30 pass / 0 fail** (`evidence/tests-after-fix.txt`).
- Chạy lại `scripts/verify-findings.mjs` sau khi sửa (`evidence/findings-check-after-fix.txt`): #1 giờ trả **413**, không lưu lịch, `/api/health` 200; #2–#8 cho kết quả y như trước khi sửa.

## 4. Đọc `git diff --stat`

Commit sửa lỗi (`fix: reject oversized booking request body`) chỉ đổi đúng 2 tệp:

```text
 server/index.js             | 17 +++++++++++-
 tests/body-size.api.test.js | 67 +++++++++++++++++++++++++++++++++++++++++++++
 2 files changed, 83 insertions(+), 1 deletion(-)
```

Bản gốc ở `evidence/git-diff-stat.txt` (diff đầy đủ ở `evidence/git-diff-fix.patch`). **Không có tệp nào đổi ngoài phạm vi**: không sửa `src/`, không sửa các test cũ, không sửa `package-lock.json` (đã phát hiện `npm install` tự thêm mục `engines` vào `package-lock.json` nên đã hoàn tác trước khi commit), không đụng tới các phát hiện #2–#8.

Các tệp tài liệu/evidence được commit ở các commit riêng (không nằm trong diff sửa mã): `docs/reviews/review-report.md`, `scripts/verify-findings.mjs`, `evidence/*`, `answers.md`, `ai-log.md`, `README.md`.

## 5. Cách chạy lại

```bash
npm install
npm test          # 30 test, tất cả qua
npm run verify    # gửi yêu cầu thật cho 8 phát hiện, DB tạm
npm run server    # API ở http://localhost:5191
```

## 6. Tệp đã bổ sung / thay đổi

- `server/index.js` — chặn body > 64 KB ở `POST /api/bookings`.
- `tests/body-size.api.test.js` — test hồi quy cho phát hiện #1.
- `docs/reviews/review-report.md` — biên bản review đủ 8 phát hiện theo mẫu.
- `scripts/verify-findings.mjs` — script kiểm chứng 8 phát hiện.
- `evidence/findings-check.txt` — kết quả kiểm chứng trước khi sửa.
- `evidence/findings-check-after-fix.txt` — kết quả kiểm chứng sau khi sửa (#1 đổi thành 413).
- `evidence/tests-before-fix.txt` — `npm test` trước khi sửa (29 pass / 1 fail).
- `evidence/tests-after-fix.txt` — `npm test` sau khi sửa (30 pass / 0 fail).
- `evidence/git-diff-stat.txt`, `evidence/git-diff-fix.patch` — diff của commit sửa lỗi.
- `ai-log.md` — nhật ký giao việc.
- `answers.md` — tài liệu này.
- `README.md` — tóm tắt bài làm.

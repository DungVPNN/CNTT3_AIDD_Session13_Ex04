# S13 Bài 04 - Tám phát hiện, không phải cái nào cũng đúng

Bài làm nằm trong thư mục `ex04/app` của gói bài tập.

- `docs/reviews/review-report.md` — biên bản review đủ 8 phát hiện theo mẫu, kèm lỗi chọn sửa và lý do.
- `answers.md` — tóm tắt phân loại, cách kiểm, cách sửa và `git diff --stat`.
- `ai-log.md` — nhật ký giao việc cho agent.
- `evidence/` — kết quả kiểm chứng 8 phát hiện, kết quả `npm test` trước/sau, diff sửa lỗi.
- `scripts/verify-findings.mjs` — gửi yêu cầu thật tới `npm run server` (DB tạm) để kiểm 8 phát hiện.
- `server/index.js` — chỉ sửa phát hiện #1 (giới hạn body `POST /api/bookings` 64 KB, trả 413 tiếng Việt).
- `tests/body-size.api.test.js` — test hồi quy cho phát hiện #1.

Chạy nhanh:

```bash
npm install
npm test
npm run verify
npm run server
```

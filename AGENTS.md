# AGENTS.md

Dự án: hệ thống đặt phòng khách sạn theo kiến trúc microservices (6 service, nhiều ngôn ngữ), chạy bằng Docker Compose.

## Đọc trước khi làm bất cứ việc gì

1. `PROJECT_CONTEXT.md`: đặc tả dự án (kiến trúc, nghiệp vụ, dữ liệu, concurrency, Docker, thứ tự thực hiện).
2. `docs/api-contract.md`: chuẩn cuối cùng cho mọi chi tiết API (trường, kiểu dữ liệu, mã lỗi, header).

Hai file này là nguồn sự thật duy nhất. Không dựa vào phỏng đoán hay kiến thức chung về "cách làm thông thường".

## Luật quan trọng nhất

- **KHÔNG dùng framework cho 6 service backend** (Flask, FastAPI, Django, Spring, Express, Gin, Echo, Fiber, Laravel, Symfony, Slim...). Chỉ dùng thư viện chuẩn cho HTTP server.
- Giao diện `web` được dùng React + Vite + Tailwind, nhưng **cấm** framework có phần server (Next.js, Nuxt, Remix...). Chi tiết ở mục 11 của `PROJECT_CONTEXT.md`.
- Chỉ được thêm: driver database và client Redis. **JWT tự cài** bằng HMAC-SHA256. Cần thư viện khác thì **hỏi người dùng trước**.
- Đúng ngôn ngữ từng service: gateway (Go), auth (PHP), hotel (Python), booking (Java), payment (Go), otp (Python), web (React + Vite + Tailwind, JavaScript). Không đổi.
- Mỗi service có database riêng. **Không truy cập database của service khác**, chỉ gọi REST API.
- API phải khớp `docs/api-contract.md` từng trường, từng mã lỗi. Cần đổi API thì sửa file đó trước và báo người dùng.
- SQL luôn dùng tham số, không nối chuỗi. Không ghi mật khẩu, OTP, bí mật vào log hay commit.
- Tiền là số nguyên VND. Lỗi trả đúng dạng `{"error": "...", "code": "...", "details": {}}`.

## Cách làm việc

- Mỗi lần chỉ làm **một nhiệm vụ nhỏ** do người dùng giao, không tự mở rộng phạm vi.
- **Chạy thử thật trước khi báo xong**: build, khởi động, gọi API bằng `curl` hoặc chạy test, rồi báo kết quả thật. Không nói "xong" khi chưa chạy.
- Phần nhạy cảm (saga, transaction, concurrency, JWT, OTP) phải có comment tiếng Việt ngắn giải thích logic và có test.
- Không chạy lệnh phá huỷ (`rm -rf`, `docker compose down -v`, `git reset --hard`, `git push --force`) khi chưa được người dùng đồng ý.
- Không tự commit hoặc push trừ khi được yêu cầu.
- Gặp điều chưa rõ hoặc mâu thuẫn giữa các file thì **hỏi người dùng**, không tự đoán.
- Kết thúc mỗi nhiệm vụ, báo ngắn gọn: đã làm gì, đã kiểm tra thế nào, còn thiếu gì, có điểm nào cần người dùng quyết định.

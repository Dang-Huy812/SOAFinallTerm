# Giao diện Web đặt phòng khách sạn

Ứng dụng web giao diện đơn trang (SPA) phục vụ luồng người dùng: Khách (GUEST), Đối tác (PARTNER) và Quản trị viên (ADMIN).

## Công nghệ & Kiến trúc

- **Ngôn ngữ & Thư viện**: React 18, React Router v6, Tailwind CSS, Vite.
- **Mô hình hoạt động**: Ứng dụng web tĩnh (Client-Side Rendering). Toàn bộ mã nguồn được build ra file tĩnh HTML, CSS, JavaScript và được phục vụ bởi máy chủ Nginx. Mọi logic nghiệp vụ và dữ liệu đều do 6 backend microservices đảm nhiệm qua REST API.
- **Xác nhận kiến trúc**: **Hoàn toàn KHÔNG sử dụng bất kỳ framework hay thư viện server-side nào** (không có Next.js, Nuxt, Remix, SvelteKit, Express hay server runtime riêng).

### Danh mục phụ thuộc (Dependencies trong `package.json`)

**Dependencies chính (Runtime - Client-side only):**
- `react` (`^18.3.1`): Thư viện xây dựng giao diện người dùng.
- `react-dom` (`^18.3.1`): Cầu nối React với trình duyệt.
- `react-router-dom` (`^6.28.0`): Định tuyến phía client (SPA routing).

**DevDependencies (Công cụ biên dịch tĩnh):**
- `vite` (`^5.4.11`): Bundler và máy chủ phát triển cục bộ.
- `@vitejs/plugin-react` (`^4.3.4`): Plugin hỗ trợ JSX/Fast Refresh cho Vite.
- `tailwindcss` (`^3.4.17`): Tiện ích CSS utility-first.
- `postcss` (`^8.4.49`), `autoprefixer` (`^10.4.20`): Xử lý tiền tố CSS tự động.

---

## Hướng dẫn khởi chạy

### 1. Chạy trong môi trường Docker (Khuyến nghị cho toàn hệ thống)

Giao diện web được đóng gói trong container `web` (chạy Nginx) và liên kết với API Gateway qua cổng `3000`:

```bash
# Khởi chạy toàn bộ hệ thống gồm microservices, CSDL và web
docker compose up -d --build

# Hoặc chỉ build và chạy riêng service web
docker compose up -d --build web
```

Truy cập ứng dụng tại: `http://localhost:3000`

### 2. Chạy môi trường phát triển cục bộ (`npm run dev`)

Yêu cầu máy đã cài Node.js (v18 trở lên):

```bash
# Di chuyển vào thư mục web
cd web

# Cài đặt thư viện
npm install

# Khởi động môi trường dev
npm run dev
```

Vite dev server sẽ lắng nghe tại `http://localhost:5173`. Các yêu cầu `/api/*` được tự động proxy sang API Gateway (`http://localhost:8080`) theo cấu hình trong `vite.config.js`.

### 3. Build kiểm tra sản phẩm tĩnh

```bash
npm run build
```

Kết quả build sẽ nằm trong thư mục `dist/` sẵn sàng phục vụ bởi Nginx.

# AutoTicket Enterprise v2 🚀

> **Hệ Thống In Phiếu Tiếp Nhận Dịch Vụ Công Không Chạm (Enterprise Cloud IoT)**
> Tên miền triển khai: **`https://kioskp.lamthutuc.vn`**
> Kiến trúc Hybrid: **Supabase** (Database) &bull; **Render** (Backend API) &bull; **Vercel** (Frontend Hub) &bull; **EMQX Cloud** (IoT Broker) &bull; **Windows Agent** (RAW ESC/POS Spooler)

---

## 📌 THÔNG TIN XÁC THỰC EMQX CLOUD

Broker Cluster: `y79b12d1.ala.eu-central-1.emqxsl.com`
- **Cổng MQTTS (Kiosk Windows):** `8883` (TLS v1.3)
- **Cổng WSS (Web / Mobile):** `8084` (WebSocket Secure `/mqtt`)

### Danh sách Tài khoản & Mật khẩu:
1. **Trạm Kiosk & Admin Control Hub:**
   - **Username:** `kiosk_backend_user`
   - **Password:** `DF6C4483BB7327C287@Ki`
2. **Người Dân (Smartphone WebClient):**
   - **Username:** `mobile_web_user`
   - **Password:** `DFE595ADD90DF7B#kI`

---

## 🌟 TÍNH NĂNG ĐẶC BIỆT TRÊN SUBDOMAIN `kioskp.lamthutuc.vn`

1. **Home Page Trực tiếp (`/`):**
   - Mặc định truy cập `kioskp.lamthutuc.vn` sẽ vào thẳng giao diện người dân, không cần qua thư mục `client` hay các menu demo cũ.
   - Nút bấm **3D nổi bật: "QUÉT MÃ QR TẠI KIOSK"** kích hoạt camera quét mã trực tiếp trên trình duyệt (hỗ trợ Zalo browser, Safari, Chrome).
2. **Nhận Diện QR Có Cấu Trúc Độc Quyền:**
   - Chỉ chấp nhận mã QR của trạm Kiosk (chứa đầy đủ `kid`, `ts`, `nonce`, `sig`).
   - Tự động từ chối mã QR rác (Zalo, Wi-Fi, danh thiếp...).
3. **Cơ Chế Timeout Tự Hủy 60 Giây (Bảo Mật Tối Đa):**
   - Mở camera quét QR sau **60s** không quét sẽ tự động tắt camera và trở về trang chủ.
   - Nhận diện QR xong, nếu công dân không bấm in hoặc không tương tác sau **60s**, hệ thống tự hủy phiên và trở về trang chủ.
4. **Bảo Mật Giao Diện Quản Trị (Zero Admin Exposure):**
   - Loại bỏ hoàn toàn thư mục và đường dẫn công khai `/admin` để tránh lộ diện hệ thống.
   - Quản trị viên truy cập thông qua **Icon User 3D** nổi bật trên góc thanh header và nhập mật khẩu quản trị (`DF6C4483BB7327C287@Ki`).

---

## 🛠️ HƯỚNG DẪN TRIỂN KHAI CLOUD TỪNG BƯỚC

### BƯỚC 1: TẠO CƠ SỞ DỮ LIỆU TRÊN SUPABASE (supabase.com)
1. Đăng nhập [supabase.com](https://supabase.com) &rarr; Tạo **New Project**.
2. Vào mục **SQL Editor** &rarr; Sao chép toàn bộ nội dung file [`supabase_schema.sql`](./supabase_schema.sql) và dán vào.
3. Bấm **Run** để khởi tạo 3 bảng: `kiosks`, `print_logs`, `telemetry_logs` (Hoàn toàn sạch, 0 data demo).
4. Vào **Project Settings** &rarr; **Database** &rarr; Lấy **Connection string (URI)** để dùng ở Bước 2.

---

### BƯỚC 2: CHẠY BACKEND TRÊN RENDER (render.com)
1. Đăng nhập [render.com](https://render.com) &rarr; Tạo **New Web Service** &rarr; Chọn Repository GitHub.
2. Cấu hình:
   - **Name:** `autoticket-backend`
   - **Region:** `Singapore`
   - **Root Directory:** `server`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
3. Biến môi trường (**Environment Variables**):
   - `PORT`: `10000`
   - `NODE_ENV`: `production`
   - `CORS_ORIGIN`: `*`
   - `DATABASE_URL`: *(Dán chuỗi Connection String của Supabase)*
4. Sau khi deploy, Render cấp URL dạng: `https://autoticket-backend.onrender.com`

---

### BƯỚC 3: CHẠY FRONTEND TRÊN VERCEL (vercel.com)
1. Đăng nhập [vercel.com](https://vercel.com) &rarr; Import Repository GitHub.
2. Cấu hình:
   - **Framework Preset:** `Other`
   - **Root Directory:** `frontend` (hoặc để `./`)
3. Bấm **Deploy**. Vercel cấp URL hoặc bạn gán Custom Domain: `kioskp.lamthutuc.vn`.
4. Mở `https://kioskp.lamthutuc.vn` &rarr; Bấm **Icon User 3D** trên header &rarr; Nhập mật khẩu quản trị để vào Admin Hub &rarr; Vào tab **Cài Đặt Cloud & API** điền URL Render Backend.

---

### BƯỚC 4: TRIỂN KHAI TRẠM KIOSK (WINDOWS AGENT)
1. Mở PowerShell Administrator trên máy Kiosk:
   ```powershell
   Set-ExecutionPolicy Bypass -Scope Process -Force
   cd C:\path\to\KIOSK_PRINTER_VER2\deploy
   .\install_kiosk.ps1 -KioskId "HN-HK-01" -Agency "Công an Phường Hàng Bài" -StationName "Kiosk 01"
   ```
2. Cài đặt Extension vào Chrome/Edge:
   - Mở `edge://extensions` &rarr; Bật **Developer mode** &rarr; Bấm **Load unpacked** &rarr; Chọn thư mục `extension/`.
3. Kiểm tra: Khi màn hình mở chi tiết hồ sơ `G01...`, Kiosk Agent lập tức nhận dữ liệu và sẵn sàng in khi người dân quét mã!

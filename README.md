# VNeID AutoTicket Enterprise v2 🚀

> **Hệ Thống In Phiếu Tiếp Nhận Dịch Vụ Công Tự Động Không Chạm (Enterprise Cloud IoT)**
> Kiến trúc Hybrid: **Supabase** (Database) &bull; **Render** (Backend API) &bull; **Vercel** (Frontend Hub) &bull; **EMQX Cloud** (IoT Broker) &bull; **Windows Agent** (RAW ESC/POS Spooler)

---

## 📌 THÔNG TIN XÁC THỰC EMQX CLOUD

Broker: `y79b12d1.ala.eu-central-1.emqxsl.com`
- **Cổng MQTTS (Kiosk PC):** `8883` (TLS v1.3)
- **Cổng WSS (Web / Mobile):** `8084` (WebSocket Secure `/mqtt`)

### Danh sách Tài khoản & Mật khẩu:
1. **Trạm Kiosk & Admin Control Hub:**
   - **Username:** `kiosk_backend_user`
   - **Password:** `DF6C4483BB7327C287@Ki`
2. **Người Dân (Smartphone WebClient):**
   - **Username:** `mobile_web_user`
   - **Password:** `DFE595ADD90DF7B#kI`

---

## 🛠️ HƯỚNG DẪN TRIỂN KHAI CLOUD TỪNG BƯỚC

### BƯỚC 1: TẠO CƠ SỞ DỮ LIỆU TRÊN SUPABASE (supabase.com)
1. Đăng nhập [supabase.com](https://supabase.com) và tạo một **New Project**.
2. Vào mục **SQL Editor** trong thanh menu bên trái.
3. Mở file [`supabase_schema.sql`](./supabase_schema.sql), sao chép toàn bộ nội dung và dán vào SQL Editor.
4. Bấm **Run** để khởi tạo 3 bảng: `kiosks`, `print_logs`, `telemetry_logs` cùng đầy đủ RLS Policies và Triggers.
5. Vào **Project Settings** &rarr; **Database** &rarr; Tìm mục **Connection string** (URI):
   ```
   postgresql://postgres.[YOUR-REF]:[YOUR-PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres
   ```
   *(Lưu lại chuỗi này để cấu hình cho Render ở Bước 2)*

---

### BƯỚC 2: CHẠY BACKEND TRÊN RENDER (render.com)
1. Đăng nhập [render.com](https://render.com) &rarr; Bấm **New** &rarr; Chọn **Web Service**.
2. Kết nối tới Repository GitHub của bạn.
3. Điền các thông số:
   - **Name:** `vneid-autoticket-backend`
   - **Region:** `Singapore` (tốc độ cao nhất về Việt Nam)
   - **Runtime:** `Node`
   - **Root Directory:** `server`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
4. Tại mục **Environment Variables**, thêm:
   - `PORT`: `10000`
   - `NODE_ENV`: `production`
   - `CORS_ORIGIN`: `*`
   - `DATABASE_URL`: *(Dán chuỗi Connection String của Supabase đã lấy ở Bước 1)*
5. Bấm **Deploy Web Service**. Sau khi hoàn tất, bạn sẽ nhận được URL Backend, ví dụ:
   ```
   https://vneid-autoticket-backend.onrender.com
   ```

---

### BƯỚC 3: CHẠY FRONTEND TRÊN VERCEL (vercel.com)
1. Đăng nhập [vercel.com](https://vercel.com) &rarr; Bấm **Add New** &rarr; **Project**.
2. Chọn Repository GitHub `KIOSK_PRINTER_VER2`.
3. Cấu hình triển khai:
   - **Framework Preset:** `Other`
   - **Root Directory:** `frontend` *(hoặc để trống vì đã có `vercel.json` ở thư mục gốc)*
4. Bấm **Deploy**. Sau 30 giây, Vercel sẽ cấp domain, ví dụ:
   ```
   https://vneid-autoticket.vercel.app
   ```
5. Mở trang quản trị: `https://vneid-autoticket.vercel.app/admin.html`
   - Bấm vào icon **Bánh răng (Settings)** ở góc phải trên thanh header.
   - Nhập URL Backend Render của bạn vào mục **Backend API URL**.
   - Bấm **Lưu Cấu Hình**.

---

### BƯỚC 4: TRIỂN KHAI TRẠM KIOSK (WINDOWS AGENT)
1. Mở PowerShell với quyền Administrator trên máy tính Kiosk:
   ```powershell
   Set-ExecutionPolicy Bypass -Scope Process -Force
   cd C:\path\to\KIOSK_PRINTER_VER2\deploy
   .\install_kiosk.ps1 -KioskId "HN-HK-01" -Agency "Công an Phường Hàng Bài" -StationName "Kiosk 01"
   ```
2. Cài đặt tiện ích mở rộng Scraper vào trình duyệt Microsoft Edge hoặc Google Chrome:
   - Mở `edge://extensions` hoặc `chrome://extensions` &rarr; Bật **Developer mode**.
   - Bấm **Load unpacked** &rarr; Chọn thư mục `extension/`.
3. Kiểm tra: Khi mở chi tiết hồ sơ `G01...`, Kiosk sẽ tự động bắt dữ liệu và đồng bộ lên Cloud!

---

## 📂 CẤU TRÚC THƯ MỤC DỰ ÁN

```
KIOSK_PRINTER_VER2/
├── frontend/                # Mã nguồn Web Frontend triển khai trên Vercel
│   ├── admin.html           # Trung tâm Giám sát Grid & Xưởng Tem Nhãn QR Studio
│   ├── admin.js             # Logic WSS, Chart.js, Render REST API
│   ├── client.html          # Giao diện Smartphone người dân (Mobile-first, Haptic)
│   ├── client.js            # Paho MQTT WSS, Idempotent UUID, Rada Animation
│   ├── config.js            # Cấu hình EMQX Cloud Credentials & API URL
│   ├── index.html           # Landing page định tuyến
│   └── vercel.json          # Clean routing rewrites cho Vercel
├── server/                  # Mã nguồn Backend API triển khai trên Render.com
│   ├── server.js            # Native Node.js RESTful API, HMAC Verification
│   ├── db-adapter.js        # Adapter hỗ trợ Supabase PostgreSQL & SQLite
│   ├── database.js          # SQLite driver cục bộ
│   └── package.json         # Khai báo dependency (pg pool)
├── kiosk-agent/             # C# .NET 8 Background Agent chạy ngầm trên Kiosk
│   ├── Program.cs           # Host headless service
│   ├── EscPosPrinter.cs     # Win32 winspool.drv RAW Driver, Code128, Zero-Memory
│   ├── MqttService.cs       # MQTTnet TLS 8883, Last Will (LWT), Heartbeat
│   ├── SecurityValidator.cs # HMAC-SHA256, Sliding Window (<60s), Nonce Ring-Buffer
│   ├── LocalWsServer.cs     # WebSocket cục bộ ws://127.0.0.1:8765 nhận data
│   └── appsettings.json     # Cấu hình tham số trạm & mật khẩu EMQX
├── extension/               # Chrome/Edge Extension Scraper
│   ├── manifest.json        # Manifest V3
│   ├── content.js           # MutationObserver bóc tách hồ sơ DVC G01...
│   ├── popup.html & .js     # Kiểm tra trạng thái kết nối agent
├── deploy/                  # Công cụ đóng gói & triển khai
│   ├── install_kiosk.ps1    # Script tự động hóa cài Kiosk Windows trong 60 giây
│   ├── emqx_acl.conf        # Quy tắc Access Control List cho EMQX Cloud
│   ├── Dockerfile           # Đóng gói container cho WebServer
│   └── docker-compose.yml   # Chạy đa container nội bộ
├── test/                    # Bộ kiểm thử tự động
│   ├── security_test.js     # Audit 7 tầng bảo mật (Node.js)
│   ├── security_test.py     # Audit 7 tầng bảo mật (Python)
│   └── load_test.js         # Benchmark chịu tải 500 Kiosks + 2000 Clients
├── supabase_schema.sql      # Script tạo Database sạch trên Supabase
├── render.yaml              # File cấu hình Blueprint Render.com
└── vercel.json              # File cấu hình Vercel ở thư mục gốc
```

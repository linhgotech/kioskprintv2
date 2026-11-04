# HƯỚNG DẪN KIỂM THỬ & VẬN HÀNH HỆ THỐNG VNeID AUTOTICKET V2

## 1. KHỞI CHẠY MÔI TRƯỜNG PHÁT TRIỂN & DEMO

### 1.1. Chạy WebServer & Admin Hub
```bash
cd server
npm start
# Hoặc: node server.js
```
- **Admin Control Hub:** `http://localhost:3000/admin`
- **Mobile Citizen Client:** `http://localhost:3000/k`
- **Database SQLite:** Tự động tạo tại `server/vneid_kiosk.db`

### 1.2. Chạy Kiểm Thử Bảo Mật (Security Audit)
```bash
# Bằng Node.js:
node test/security_test.js

# Hoặc bằng Python:
python test/security_test.py
```
**Tiêu chí đạt:** 100% test cases Pass (HMAC tampering, Replay attack, Sliding window expiration, Cross-tenant isolation).

### 1.3. Chạy Kiểm Thử Chịu Tải (Load & Stress Benchmark)
```bash
node test/load_test.js
```
**Chỉ tiêu SLA:**
- Xử lý đồng thời 500 Kiosks và 2.000 yêu cầu in.
- Độ trễ P95: $\le 300\text{ms}$.
- Độ trễ P99: $\le 500\text{ms}$.
- Khả năng lọc trùng Idempotency: 100% phát hiện và ngăn chặn Replay Attack.

---

## 2. QUY TRÌNH TRIỂN KHAI TRẠM KIOSK THỰC TẾ

1. Mở PowerShell với quyền Administrator trên máy tính Kiosk:
```powershell
Set-ExecutionPolicy Bypass -Scope Process -Force
.\deploy\install_kiosk.ps1 -KioskId "HN-HK-01" -Agency "Công an Phường Hàng Bài" -StationName "Kiosk 01"
```
2. Cài đặt tiện ích mở rộng Scraper vào trình duyệt Google Chrome hoặc Microsoft Edge:
   - Mở `edge://extensions` hoặc `chrome://extensions`.
   - Bật **Developer mode** (Chế độ dành cho nhà phát triển).
   - Chọn **Load unpacked** (Tải tiện ích đã giải nén) và trỏ tới thư mục `extension/`.
3. Mở trang Dịch vụ công hoặc Một cửa, mở chi tiết hồ sơ `G01...`:
   - Tiện ích mở rộng sẽ tự động bóc tách dữ liệu DOM và đẩy qua `ws://127.0.0.1:8765`.
   - Kiosk Background Agent đồng bộ dữ liệu lên EMQX Cloud.
   - Quét mã QR trên tem dán bằng điện thoại và bấm **"IN PHIẾU TIẾP NHẬN"**.
   - Máy in nhiệt USB lập tức nhả phiếu tiếp nhận hồ sơ.

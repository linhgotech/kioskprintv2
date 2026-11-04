# ĐẶC TẢ GIẢI THUẬT BẢO MẬT CẤP CAO - VNeID AUTOTICKET ENTERPRISE V2

## 1. MÔ HÌNH TOÁN HỌC & BẢO VỆ 4 TẦNG

```
[Mã QR Động / Kiosk URL]
  │ (Kèm Signed Token: kid + ts + nonce + HMAC-SHA256)
  ▼
[WebClient Mobile] ──(Payload Ký số + Idempotency UUID)──► [EMQX Cloud (ACL Gated)]
  │
  ▼
[Windows Silent Agent]
  • Xác thực HMAC Signature (Fixed-time Compare)
  • Kiểm tra Sliding Window (|ts - now| <= 60s)
  • Lọc trùng Nonce (Ring-Buffer LRU O(1))
  • In RAW ESC/POS qua winspool.drv -> Zero-Memory Wiped
```

---

## 2. CHI TIẾT CÁC TẦNG GIẢI THUẬT

### 2.1. Mã QR Ký Số Thời Gian (Time-Bound HMAC-SHA256 Signed QR)
- **Cấu trúc URL:**
  `https://lamthutuc.vn/k?kid={kiosk_id}&ts={timestamp}&nonce={random_hex}&sig={signature}`
- **Công thức sinh chữ ký:**
  $$\text{sig} = \text{HMAC-SHA256}(\text{kid} \mathbin{\Vert} \text{ts} \mathbin{\Vert} \text{nonce}, \text{StationSecretKey})$$
- **Cơ chế xác thực:**
  1. Kiểm tra sliding window: $|\text{ts} - \text{now}| \le 60\text{ giây}$.
  2. Tính chữ ký kỳ vọng $\text{sig}_{\text{expected}}$ bằng `StationSecretKey`.
  3. So sánh chuỗi nhị phân hằng thời gian (`CryptographicOperations.FixedTimeEquals` hoặc `crypto.timingSafeEqual`) nhằm triệt tiêu hoàn toàn nguy cơ **Timing Attack**.

---

### 2.2. Chống Tấn Công Phát Lại (Anti-Replay Attack & Idempotency Ring-Buffer)
- Mỗi yêu cầu in từ WebClient bắt buộc chứa `req_id` (UUIDv4 ngẫu nhiên) và `client_timestamp`.
- Windows Agent duy trì một **Ring-Buffer** bộ nhớ kích thước $N = 1024$ slot.
- Thuật toán kiểm tra:
  ```csharp
  lock (_ringBufferLock) {
      for (int i = 0; i < _nonceRingBuffer.Length; i++) {
          if (_nonceRingBuffer[i] == reqId) {
              return false; // Phát hiện Replay Attack -> Hủy lệnh
          }
      }
      _nonceRingBuffer[_ringBufferIndex] = reqId;
      _ringBufferIndex = (_ringBufferIndex + 1) % _nonceRingBuffer.Length;
      return true;
  }
  ```
- Nếu phát hiện trùng lặp: Ngay lập tức gửi trả mã `DUPLICATE_REJECTED`, tuyệt đối không gửi byte in xuống máy in nhiệt.

---

### 2.3. Phân Quyền & Cô Lập Đa Trạm (Multi-Tenant MQTT ACL Enforcement)
Hệ thống áp dụng chính sách **Zero-Trust** thông qua EMQX ACL:
- Role `kiosk_backend_user`:
  - **Subscribe:** `vneid/{kid}/print/request`
  - **Publish:** `vneid/{kid}/session/current`, `vneid/{kid}/print/response`, `vneid/{kid}/telemetry`
- Role `mobile_web_user`:
  - **Subscribe:** `vneid/{kid}/session/current`, `vneid/{kid}/print/response`
  - **Publish:** `vneid/{kid}/print/request`
- Tất cả truy cập đọc chéo giữa Kiosk A và Kiosk B đều bị EMQX Broker chặn ở tầng giao thức.

---

### 2.4. Tiêu Hủy Dữ Liệu Bộ Nhớ Tuyệt Đối (Zero-Data Retention)
Tuân thủ nghiêm ngặt **Nghị định 13/2023/NĐ-CP** về Bảo vệ dữ liệu cá nhân:
1. Không ghi Họ tên, CCCD, Số điện thoại vào bất kỳ tệp log, cơ sở dữ liệu hay bộ nhớ đệm ổ cứng nào.
2. Ngay sau khi lệnh in qua `WritePrinter` hoàn thành, vùng đệm RAM được ghi đè cưỡng bức bằng byte rỗng `0x00`:
  ```csharp
  public static unsafe void ZeroMemoryBuffer(byte[]? buffer) {
      if (buffer == null || buffer.Length == 0) return;
      fixed (byte* p = buffer) {
          for (int i = 0; i < buffer.Length; i++) {
              p[i] = 0x00;
          }
      }
      Array.Clear(buffer, 0, buffer.Length);
  }
  ```
3. Xóa rỗng các thuộc tính chuỗi trong `DossierPayload.ZeroSensitiveFields()`.

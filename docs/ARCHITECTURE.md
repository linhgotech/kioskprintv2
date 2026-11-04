# KIẾN TRÚC HỆ THỐNG VNeID AUTOTICKET ENTERPRISE V2

## 1. TỔNG QUAN KIẾN TRÚC TOÀN DIỆN (SYSTEM TOPOLOGY)

Hệ thống **VNeID AutoTicket Enterprise v2** vận hành theo mô hình phân tán **Edge-Cloud Hybrid**:

```
+---------------------------------------------------------------------------------+
|                                 EDGE LAYER (TRẠM KIOSK)                        |
|                                                                                 |
|  +---------------------------+        Localhost WS        +------------------+  |
|  | Kiosk Browser (Edge/Chrome) | ───────────────────────► | Kiosk Background |  |
|  | - Màn hình Một Cửa / DVC  |      (ws://127.0.0.1:8765) | Agent (.NET 8)   |  |
|  | - DOM Scraper Extension   |                            | - Nonce Cache    |  |
|  +---------------------------+                            | - HMAC Engine    |  |
|                                                           +--------┬---------+  |
|                                                                    │            |
|                                                                    │ winspool   |
|                                                                    ▼ (RAW ESC)  |
|                                                           +------------------+  |
|                                                           | Máy In Nhiệt USB |  |
|                                                           | (XP-N160I, TM-T) |  |
|                                                           +------------------+  |
+----------------------------------------┬----------------------------------------+
                                         │
                                         │ MQTTS TLS (Port 8883)
                                         ▼
+---------------------------------------------------------------------------------+
|                       CLOUD IOT BROKER (EMQX ENTERPRISE)                        |
|                       y79b12d1.ala.eu-central-1.emqxsl.com                      |
|                                                                                 |
|   Topics:                                                                       |
|   - vneid/{kid}/session/current  (QoS 1, Retain True)                           |
|   - vneid/{kid}/print/request    (QoS 1, Retain False)                          |
|   - vneid/{kid}/print/response   (QoS 1, Retain False)                          |
|   - vneid/{kid}/telemetry        (QoS 0, Retain True, LWT Enabled)              |
+-------------------┬----------------------------------------┬--------------------+
                    │                                        │
                    │ WSS (Port 8084)                        │ WSS / REST API
                    ▼                                        ▼
+---------------------------------------+  +--------------------------------------+
|       SMARTPHONE CỦA CÔNG DÂN         |  |      ADMIN CONTROL HUB & SERVER      |
|  - Trình duyệt Mobile (Safari/Chrome) |  |  - Dashboard Giám Sát Real-time      |
|  - Quét mã QR Ký số HMAC              |  |  - Xưởng Tem Nhãn & QR Studio        |
|  - Giao diện In Không Chạm            |  |  - Thống kê sản lượng SQLite / PG    |
+---------------------------------------+  +--------------------------------------+
```

---

## 2. ĐẶC TẢ GIAO THỨC MQTT & HIERARCHY

### Topic 1: `vneid/{kiosk_id}/session/current`
- **Mục đích:** Đồng bộ dữ liệu hồ sơ đang hiển thị trên màn hình Kiosk lên điện thoại.
- **QoS:** `1` (At least once).
- **Retain:** `true` (Xóa khi hoàn tất phiên bằng cách publish payload rỗng).
- **Payload Schema:**
```json
{
  "dossier_code": "G01.234.567-89",
  "citizen_name": "NGUYỄN VĂN AN",
  "cccd": "001099******",
  "phone": "0912***678",
  "agency": "Công an Phường Hàng Bài, Q. Hoàn Kiếm, TP. Hà Nội",
  "timestamp": 1730700000000
}
```

### Topic 2: `vneid/{kiosk_id}/print/request`
- **Mục đích:** WebClient gửi lệnh in vé tiếp nhận xuống Kiosk.
- **QoS:** `1`.
- **Retain:** `false`.
- **Payload Schema:**
```json
{
  "req_id": "c7a829f0-2d88-4e31-92f4-8a4369e8b981",
  "kiosk_id": "HN-HK-01",
  "dossier_code": "G01.234.567-89",
  "client_timestamp": 1730700005,
  "source": "MOBILE_WEB",
  "auth": {
    "ts": "1730700000",
    "nonce": "3fa98e01b7a2d4",
    "sig": "9f83a...b8c3"
  }
}
```

### Topic 3: `vneid/{kiosk_id}/print/response`
- **Mục đích:** Phản hồi kết quả in từ Kiosk lên Cloud cho WebClient và Admin Hub.
- **QoS:** `1`.
- **Retain:** `false`.
- **Payload Schema:**
```json
{
  "req_id": "c7a829f0-2d88-4e31-92f4-8a4369e8b981",
  "kiosk_id": "HN-HK-01",
  "status": "SUCCESS",
  "latency_ms": 118,
  "error_msg": null,
  "timestamp": 1730700006000
}
```

### Topic 4: `vneid/{kiosk_id}/telemetry`
- **Mục đích:** Giám sát nhịp tim (Heartbeat) và tình trạng ngoại vi trạm.
- **QoS:** `0`.
- **Retain:** `true`.
- **LWT (Last Will and Testament):** Đăng ký payload `{"status":"OFFLINE","kiosk_id":"..."}` khi đứt kết nối đột ngột.
- **Payload Schema:**
```json
{
  "kiosk_id": "HN-HK-01",
  "status": "ONLINE",
  "station_name": "Kiosk 01 - Tiếp nhận Hồ sơ Dịch vụ công",
  "paper_status": "OK",
  "latency_ms": 32,
  "timestamp": 1730700000000
}
```

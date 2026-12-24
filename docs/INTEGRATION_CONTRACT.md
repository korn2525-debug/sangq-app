# SangQ Partner Connector ("ปลั๊กกลาง" เชื่อมต่อ SangQ กับ SangChill และแอปอื่น)

เอกสารนี้สรุป **สัญญามาตรฐาน (Canonical Contract)** สำหรับเชื่อมต่อ **SangQ (สั่งคิว)** กับ **SangChill (`smart-land-shop-88`)** และแอปพันธมิตรอื่นในอนาคต (เช่น แอปร้านน้ำ, ระบบเดลิเวอรี่, ระบบบัญชี) โดยยึดมาตรฐาน:
- **CloudEvents v1.0** (โครงสร้าง Event กลาง)
- **Standard Webhooks** (`webhook-id`, `webhook-timestamp`, `webhook-signature` ด้วย **HMAC-SHA256**)
- **Zero-Trust Secret Isolation** (เก็บความลับใน `Script Properties` และ `PRIVATE_SETTING_KEYS`)

---

## 1. ขาเข้า (Inbound: แอปพันธมิตร → SangQ)

ส่ง `HTTP POST` ไปที่ **Google Apps Script Web App URL** ของร้าน (`Content-Type: text/plain;charset=utf-8` หรือ `application/json`) รองรับ **3 รูปแบบ**:

### แบบ A: CloudEvents v1.0 (`standard_webhook` — แนะนำสำหรับแอปใหม่)
ประมวลผลผ่าน `handleCloudEventOrderConfirmed(event)` ใน `gas/Code.gs`
```json
{
  "specversion": "1.0",
  "id": "evt_ORD-123456_order_confirmed",
  "type": "order.confirmed",
  "source": "https://sangchill.web.app",
  "time": "2026-12-24T14:00:00.000Z",
  "data": {
    "orderId": "ORD-123456",
    "shopId": "shop-001",
    "villageId": "smartland-newstyle",
    "customer": { "name": "สมชาย", "houseNo": "88/12", "phoneLast4": "5678" },
    "fulfillment": { "type": "delivery", "timeSlot": "12:00-12:30", "dropOffOption": "วางหน้าบ้าน", "note": "" },
    "payment": { "method": "promptpay", "paid": true },
    "items": [
      { "sku": "M001", "name": "กะเพราหมูสับ", "options": ["ไข่ดาว", "เผ็ดน้อย"], "qty": 1, "unitPrice": 60 }
    ],
    "deliveryFee": 10,
    "discountTotal": 0,
    "grandTotal": 70
  }
}
```
**Response:**
```json
{ "ok": true, "data": { "order_id": "ORD-20261224-140000-12", "queue_no": "Q-005", "status": "pending" } }
```

### แบบ B: SangQ Native (`sangq_gas` adapter)
```json
{
  "action": "createOrder",
  "table_no": "SANGCHILL",
  "order_type": "sangchill",
  "client_request_id": "ORD-123456",
  "external_order_id": "ORD-123456",
  "customer_name": "สมชาย",
  "phone_last4": "5678",
  "prepaid": true,
  "payment_method": "transfer",
  "items": [
    { "menu_id": "M001", "menu_name": "กะเพราหมูสับ", "selected_options": ["ไข่ดาว"], "qty": 1, "unit_price": 60 }
  ]
}
```

### แบบ C: Reverse Status & Payment Sync (`syncOrderStatusFromSangChill`)
เมื่อฝั่ง SangChill อัปเดตสถานะ (`ready`, `completed`, `cancelled`) หรือยืนยันการชำระเงิน จะยิง `POST` เข้า `Code.gs` ด้วย `action: "syncOrderStatusFromSangChill"` พร้อมลายเซ็น **HMAC-SHA256** (`webhook_id`, `webhook_timestamp`, `webhook_signature` ตรวจ `±300s` + Idempotency Cache; รองรับ `secret` เดิมเป็น fallback ชั่วคราว):
```json
{
  "action": "syncOrderStatusFromSangChill",
  "order_id": "ORD-20261224-140000-12",
  "sangchill_order_id": "ORD-123456",
  "status": "completed",
  "paid": true,
  "payment_method": "transfer",
  "void_reason": "",
  "webhook_id": "evt_sync_ORD-123456_1798095433000",
  "webhook_timestamp": "1798095433",
  "webhook_signature": "v1,<base64(HMAC-SHA256)>"
}
```
> **กฎป้องกัน Loop:** `syncOrderStatusFromSangChill` ต้อง **ห้าม** เรียก `notifySangChillWebhook` หรือ `dispatchPartnerWebhooks` กลับออกไป
> **Outbound Retry ฝั่ง SangQ:** หาก `dispatchPartnerWebhooks` ส่งไม่สำเร็จ ระบบจะเก็บลง `PARTNER_WEBHOOK_RETRY_QUEUE` เพื่อ Retry ผ่าน `processPartnerWebhookRetries` (Backoff 1, 5, 15 นาที สูงสุด 3 ครั้ง) หรือเรียกผ่าน `action: "retryPartnerWebhooks"`

---

## 2. ขาออก (Outbound: SangQ → SangChill / แอปพันธมิตร)

จัดการผ่านหน้า **เจ้าของร้าน (Admin) > ตั้งค่าปลั๊กอิน / เชื่อมแอปอื่น** (`PartnerConnectorModal.tsx`) เก็บความลับใน `Script Properties` (`PARTNER_WEBHOOKS_JSON`, `SANGCHILL_WEBHOOK_URL`, `SANGCHILL_WEBHOOK_SECRET`) แบบ Zero-Trust ไม่รั่วผ่าน `?action=getMenu`

### Endpoint เป้าหมายฝั่ง SangChill
- `https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/partnerWebhook` *(Gateway กลาง)*
- `https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook` *(Endpoint เดิมของ SangQ ชี้มาที่ Gateway เดียวกัน)*

### HTTP Headers (Standard Webhooks HMAC-SHA256)
- `webhook-id`: `evt_<order_id>_<status>_<timestamp_ms>` (ใช้ทำ Idempotency ที่ `integration_inbox`)
- `webhook-timestamp`: Unix timestamp (วินาที) — ต้องอยู่ภายใน **±300 วินาที (5 นาที)**
- `webhook-signature`: `v1,<base64(HMAC-SHA256(secret, "${webhook-id}.${webhook-timestamp}.${rawBody}"))>`

### Payload ที่ส่งออก
```json
{
  "source": "sangq",
  "order_id": "ORD-20261224-140000-12",
  "external_order_id": "ORD-20261224-140000-12",
  "queue_no": "Q-005",
  "status": "ready",
  "order_type": "sangchill",
  "table_no": "SANGCHILL",
  "void_reason": ""
}
```

### สถานะที่ทริกเกอร์ และการแมปฝั่ง SangChill
| สถานะที่ SangQ ส่งออก (`status`) | สถานะใน SangChill (`orders.status`) | คำอธิบาย |
| :--- | :--- | :--- |
| `cooking` | `preparing` | เริ่มปรุง |
| `ready` | `ready_for_pickup` | อาหารพร้อมรับ / ใส่ถุงแล้ว |
| `completed` | `completed` | ลูกค้ารับถุงแล้ว / แคชเชียร์ปิดบิล |
| `cancelled` | `cancelled` | ยกเลิกทั้งบิล หรือยกเลิกรายจานจนหมดบิล |

---

## 3. One-Click Pairing Handshake (`SangChill ⇄ SangQ`)

ดูรายละเอียดสเปกเต็มที่ [ONE_CLICK_PAIRING_SPEC.md](./ONE_CLICK_PAIRING_SPEC.md)
- ฝั่ง SangQ เรียก `completeSangChillPairing` ใน `gas/Code.gs` ส่ง `{ pairToken, sangqApiUrl, sangqShopName, source: "sangq" }` ไปที่ `https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/completePairing`
- เมื่อสำเร็จ `Code.gs` จะบันทึก `webhookUrl`, `webhookSecret`, `SANGCHILL_SHOP_ID`, `SANGCHILL_SHOP_NAME`, `SANGCHILL_PAIRED_AT` ลง `Script Properties` ทันที

---

## 4. การตรวจสอบความสอดคล้องของสัญญา (Contract Verification)
รันคำสั่งนี้ในโปรเจกต์เพื่อตรวจสอบความถูกต้องของ HMAC-SHA256 และความสอดคล้องข้ามโปรเจกต์ (`SangQ ⇄ SangChill`):
```bash
npm run verify:contract
```

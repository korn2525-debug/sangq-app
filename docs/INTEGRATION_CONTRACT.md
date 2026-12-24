# SangQ Partner Connector ("ปลั๊กกลาง" เชื่อมต่อ SangQ กับ SangChill และแอปอื่น)

เอกสารนี้สรุปสัญญามาตรฐานสำหรับเชื่อมต่อ **SangQ (สั่งคิว)** กับ **SangChill (`smart-land-shop-88`)** และแอปพันธมิตรอื่นในอนาคต (เช่น แอปร้านน้ำ, ระบบเดลิเวอรี่, ระบบบัญชี)

---

## 1. ขาเข้า (Inbound: แอปพันธมิตร → SangQ)

ส่ง `HTTP POST` ไปที่ **Google Apps Script Web App URL** ของร้าน (`Content-Type: text/plain;charset=utf-8` หรือ `application/json`) รองรับ **2 รูปแบบ**:

### แบบ A: CloudEvents v1.0 (`standard_webhook` — แนะนำสำหรับแอปใหม่)
```json
{
  "specversion": "1.0",
  "id": "evt_ORD-123456_order_confirmed",
  "type": "order.confirmed",
  "source": "https://sangchill.web.app",
  "time": "2026-12-24T14:00:00.000Z",
  "data": {
    "orderId": "ORD-123456",
    "customer": { "name": "สมชาย", "houseNo": "88/12", "phoneLast4": "5678" },
    "fulfillment": { "type": "delivery", "timeSlot": "12:00-12:30", "dropOffOption": "วางหน้าบ้าน", "note": "" },
    "payment": { "method": "promptpay", "paid": true },
    "items": [
      { "sku": "M001", "name": "กะเพราหมูสับ", "options": ["ไข่ดาว", "เผ็ดน้อย"], "qty": 1, "unitPrice": 60 }
    ],
    "discountTotal": 0,
    "grandTotal": 60
  }
}
```
**Response:**
```json
{ "ok": true, "external_order_id": "ORD-20261224-140000-12", "queue_no": "Q-005", "data": { ... } }
```

### แบบ B: SangQ Native (`sangq_gas` adapter)
```json
{
  "action": "createOrder",
  "table_no": "SANGCHILL",
  "order_type": "sangchill",
  "customer_name": "สมชาย",
  "phone_last4": "5678",
  "prepaid": true,
  "client_request_id": "evt_ORD-123456",
  "items": [
    { "menu_id": "M001", "menu_name": "กะเพราหมูสับ", "selected_options": ["ไข่ดาว"], "qty": 1, "unit_price": 60 }
  ]
}
```

---

## 2. ขาออก (Outbound: SangQ → SangChill / แอปพันธมิตร)

จัดการผ่านหน้า **เจ้าของร้าน (Admin) > ตั้งค่าปลั๊กอิน / เชื่อมแอปอื่น** (เก็บความลับใน `Script Properties` แบบ Zero-Trust ไม่รั่วผ่าน `?action=getMenu`)

### HTTP Headers (Standard Webhooks HMAC-SHA256)
- `webhook-id`: `evt_<order_id>_<status>_<timestamp_ms>`
- `webhook-timestamp`: Unix timestamp (วินาที)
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

### สถานะที่ทริกเกอร์
- `cooking` (เริ่มปรุง)
- `ready` (อาหารพร้อมรับ / ใส่ถุงแล้ว)
- `completed` (ลูกค้ารับถุงแล้ว / แคชเชียร์ปิดบิล)
- `cancelled` (ยกเลิกทั้งบิล หรือยกเลิกรายจานจนหมดบิล)

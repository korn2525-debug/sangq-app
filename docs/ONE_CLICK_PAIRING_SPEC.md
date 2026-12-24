# สเปกเชื่อมต่อ 1 คลิก (One-Click Pairing Handshake) — สำหรับฝั่ง SangChill

เอกสารนี้คือสเปกสั้นๆ สำหรับนำไปสร้าง Cloud Functions 2 ตัว + อัปเดตการ์ดตั้งค่าฝั่ง **SangChill (`smart-land-shop-88`)** เพื่อให้จับคู่กับ **SangQ** (รองรับได้ 10–100+ ร้านโดยไม่สับสนกัน) ใน 1 คลิก

---

## 1. Cloud Function #1: `createPairingToken` (Auth: เจ้าของร้าน / Super Admin)
- **Method:** `POST` (Callable หรือ HTTPS + ตรวจ Firebase Auth token ว่าเป็นเจ้าของ `shopId` นั้น)
- **Request:**
  ```json
  { "shopId": "shop-001" }
  ```
- **สิ่งที่ทำ:**
  1. สุ่ม `pairToken` แบบใช้ครั้งเดียว (เช่น `PAIR-` + 16 ตัวอักษรสุ่ม)
  2. สุ่ม `webhookSecret` ใหม่ (`sq_` + 32 hex chars) หรือใช้ของเดิมถ้ามีอยู่แล้ว
  3. บันทึกลง Firestore คอลเลกชัน `integration_pairing_tokens/{pairToken}`:
     ```json
     {
       "shopId": "shop-001",
       "shopName": "ร้านตามสั่งอร่อยชิล",
       "webhookSecret": "sq_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
       "expiresAt": "<now + 5 minutes>",
       "used": false
     }
     ```
- **Response:**
  ```json
  {
    "ok": true,
    "pairToken": "PAIR-9F4K2A8C1D7E",
    "expiresInSec": 300,
    "pairUrl": "https://sangq-bdea1.web.app/?role=admin&pairToken=PAIR-9F4K2A8C1D7E&pairShopName=%E0%B8%A3%E0%B9%89%E0%B8%B2%E0%B8%99..."
  }
  ```

---

## 2. Cloud Function #2: `completePairing` (Server-to-Server จาก SangQ `Code.gs`)
- **URL:** `https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/completePairing`
- **Method:** `POST` (`Content-Type: application/json`)
- **Request ที่ SangQ (`Code.gs`) ยิงเข้ามา:**
  ```json
  {
    "pairToken": "PAIR-9F4K2A8C1D7E",
    "sangqApiUrl": "https://script.google.com/macros/s/.../exec",
    "sangqShopName": "ร้านตามสั่งอร่อยชิล",
    "source": "sangq"
  }
  ```
- **สิ่งที่ทำ (ใน Firestore Transaction):**
  1. อ่าน `integration_pairing_tokens/{pairToken}`
  2. ตรวจว่า: มีเอกสารอยู่จริง, `used === false`, และยังไม่หมดอายุ (`expiresAt > now`) — ถ้าไม่ผ่านตอบ `HTTP 400` `{ "ok": false, "error": "รหัสจับคู่ไม่ถูกต้องหรือหมดอายุแล้ว (5 นาที)" }`
  3. ตรวจว่า `sangqApiUrl` ขึ้นต้นด้วย `https://script.google.com/macros/s/`
  4. มาร์ก `used: true` (ใช้ซ้ำไม่ได้)
  5. อัปเดต `shop_integrations/{shopId}`:
     ```json
     {
       "shopId": "shop-001",
       "sangq": {
         "enabled": true,
         "apiUrl": "<sangqApiUrl>",
         "webhookSecret": "<webhookSecret>",
         "sangqShopName": "<sangqShopName>",
         "pairedAt": "<serverTimestamp>"
       }
     }
     ```
- **Response กลับไปให้ SangQ (`Code.gs` เก็บลง Script Properties ทันที ไม่ส่งออกหน้าเว็บ):**
  ```json
  {
    "ok": true,
    "shopId": "shop-001",
    "shopName": "ร้านตามสั่งอร่อยชิล",
    "webhookUrl": "https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook",
    "webhookSecret": "sq_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
  }
  ```

---

## 3. อัปเดตหน้าตาการ์ดฝั่ง SangChill ให้เป็นคู่สี A / B สัมพันธ์กับ SangQ
- **แถบสถานะด้านบน:** `🟢 เชื่อมต่อแล้ว · SangChill ⇄ SangQ` (หรือ `🟡 รอจับคู่`)
- **ปุ่มหลัก 1 คลิก:** **`🔗 เชื่อมต่อกับ SangQ ใน 1 คลิก`**
  - กดแล้วเรียก `createPairingToken(shopId)` → แสดงรหัส **`PAIR-XXXX`** (คัดลอกได้) พร้อมปุ่ม **`เปิดหน้า SangQ เพื่อกดยืนยัน`** (`pairUrl`)
- **โหมดกรอกเอง (คู่สีตรงกับฝั่ง SangQ เป๊ะ):**
  - **🔵 ช่อง A:** วางลิงก์จากช่อง **🔵 A** ฝั่ง SangQ (`SangQ Apps Script Web App URL`)
  - **🟢 ช่อง B:** คีย์เชื่อมต่อ (`Webhook Secret`) + ปุ่ม **`สุ่มคีย์`** / **`คัดลอก B`** สำหรับนำไปวางช่อง **🟢 B** ฝั่ง SangQ
- **ปุ่มดึงเมนู:** **`📥 ดึงเมนูจาก SangQ เข้าหน้าร้าน`** (คงไว้เหมือนเดิม)

# AGENTS.md — SangQ (`sangq-bdea1`)

คำแนะนำสำหรับ AI Coding Agents ที่ทำงานในโปรเจกต์ **สั่งคิว (SangQ POS)**

---

## 1. ภาพรวมโปรเจกต์และ Tech Stack
- **ชื่อระบบ:** สั่งคิว (SangQ) — ระบบ POS ร้านอาหารตามสั่ง (หน้าลูกค้า, จอครัว Dark KDS, แคชเชียร์, เจ้าของร้าน)
- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + `lucide-react`
- **Backend:** Google Apps Script (`gas/Code.gs`) เชื่อมต่อกับ Google Sheets (Web App URL)
- **Hosting:** Firebase Hosting (`https://sangq-bdea1.web.app`, project `sangq-bdea1`)
- **Linter & Typecheck:** `oxlint` + `tsc -b`

---

## 2. โครงสร้างไฟล์สำคัญ
- `gas/Code.gs` — Backend ทั้งหมดบน Google Apps Script (`doGet`, `doPost`, `createOrder`, `handleCloudEventOrderConfirmed`, `sendSignedStandardWebhook`, `dispatchPartnerWebhooks`, `completeSangChillPairing`, `syncOrderStatusFromSangChill`)
- `src/services/api.ts` — TypeScript API client & types สำหรับเรียก Apps Script Web App
- `src/components/` — Views หลัก (`CustomerView.tsx`, `KitchenView.tsx`, `CashierView.tsx`, `AdminView.tsx`, `PartnerConnectorModal.tsx`, `QueueBoardView.tsx`)
- `src/utils/` — `promptpay.ts`, `rawbt.ts` (พิมพ์ใบเสร็จ/ใบปะถุง 58mm), `orderAudit.ts`, `sound.ts`, `ticketCard.ts`
- `docs/INTEGRATION_CONTRACT.md` — สัญญากลาง (Canonical Contract) สำหรับเชื่อมต่อกับ SangChill และแอปพันธมิตร
- `docs/ONE_CLICK_PAIRING_SPEC.md` — สเปก One-Click Pairing Handshake ระหว่าง SangChill ⇄ SangQ

---

## 3. คำสั่งที่ใช้บ่อย (Commands)
```bash
npm run dev              # รัน Vite dev server
npm run lint             # รัน oxlint ตรวจสอบโค้ด
npm run build            # รัน tsc -b && vite build
npm run verify:contract  # ตรวจสอบความสอดคล้องของ Integration Contract (HMAC + Cross-repo parity)
npm run verify:gas       # ยิงเช็ก GAS Web App จริงว่าตอบ HTTP 200 OK (ไม่ติด 403)
npm run deploy:gas       # Push + Deploy gas/Code.gs ผ่าน clasp และรัน verify:gas ต่อทันที
```

---

## 4. กฎเหล็กการเชื่อมต่อกับ SangChill และแอปพันธมิตร
1. **ยึด `docs/INTEGRATION_CONTRACT.md` เป็น Source of Truth:**
   - **Inbound (แอปอื่น → SangQ):** รองรับทั้ง **CloudEvents v1.0** (`specversion: "1.0"`, `type: "order.confirmed"` ผ่าน `handleCloudEventOrderConfirmed`) และ **SangQ Native** (`action: "createOrder"`, `table_no: "SANGCHILL"`, `order_type: "sangchill"`)
   - **Outbound (SangQ → SangChill / แอปพันธมิตร):** ยิงผ่าน `dispatchPartnerWebhooks` → `sendSignedStandardWebhook` พร้อม Headers `webhook-id`, `webhook-timestamp`, `webhook-signature` (`v1,<base64(HMAC-SHA256)>`)
   - **สถานะที่ส่งออก:** `cooking`, `ready`, `completed`, `cancelled` (ต้องตรงกับ `PARTNER_STATUS_MAP` ฝั่ง SangChill)
2. **Zero-Trust Secret Isolation:**
   - ความลับทั้งหมด (`SANGCHILL_WEBHOOK_SECRET`, `SANGCHILL_WEBHOOK_URL`, `PARTNER_WEBHOOKS_JSON`) ต้องเก็บใน `PropertiesService.getScriptProperties()` และตั้งค่า `PRIVATE_SETTING_KEYS` เท่านั้น **ห้ามส่ง Secret ออกผ่าน `?action=getMenu` หรือ Public API เด็ดขาด** (ใช้ `has_secret: boolean` แทน)
3. **One-Click Pairing:**
   - `completeSangChillPairing` ใน `gas/Code.gs` ยิง `POST` ไปยัง `https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/completePairing` เพื่อแลก `pairToken` เป็น `webhookUrl` + `webhookSecret` แล้วบันทึกลง Script Properties ทันที
4. **ห้ามสร้าง Webhook Loop:**
   - ฟังก์ชัน `syncOrderStatusFromSangChill` รับอัปเดตสถานะ/การชำระเงินจาก SangChill (ตรวจ `secret`) — **ห้ามเรียก `notifySangChillWebhook` หรือ `dispatchPartnerWebhooks` ภายในฟังก์ชันนี้โดยเด็ดขาด**
5. **Auth & PIN Guard:**
   - Action ฝั่ง Admin/Cashier/Kitchen ใน `gas/Code.gs` ต้องผ่าน `verifyStaffPin` ตาม Role ที่กำหนดเสมอ

---

## 5. Checklist ก่อนจบงานเมื่อแก้ไขส่วน Integration หรือ `gas/Code.gs`
1. อัปเดต `docs/INTEGRATION_CONTRACT.md` (ทั้งฝั่ง SangQ และ SangChill หากมีผลกระทบข้ามระบบ)
2. รัน `npm run verify:contract` ให้ผ่านทุกข้อ
3. รัน `npm run lint` และ `npm run build` ให้ผ่านโดยไม่มี error

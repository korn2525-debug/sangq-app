# สั่งคิว (SangQ) · สั่งคิวตามสั่ง POS

ระบบแอปสำหรับร้านอาหารตามสั่งระดับพรีเมียม (React 19 + TypeScript + Vite + Tailwind CSS v4 + Google Apps Script + Firebase Hosting)

## หน้าจอแยกตามอุปกรณ์จริง
- **ลูกค้า (มือถือจอเล็ก):** เมนูแนะนำจากเชฟ + แถบหมวดหมู่ + ตารางรูปอาหาร 2 คอลัมน์ + หน้าต่างปุ่มเลือกครบในหน้าเดียว + นับถอยหลังคิวสด (`เหลืออีก X คิว`) + Cart Upsell เครื่องดื่ม
- **ครัว (iPad โหมดมืด — Dark KDS):** ลดแสงจ้าหน้าเตา, แถบรวมรอปรุง (All-Day Batch), จับเวลาสด, เสียงแจ้งเตือน, จอไม่ดับอัตโนมัติ
- **แคชเชียร์ (iPad แบ่ง 2 ฝั่ง):** ผังโต๊ะ, โหมดสั่งแทนลูกค้าหน้าร้าน, ปุ่มธนบัตรด่วนคิดเงินทอน, สร้าง **PromptPay QR จริง (EMVCo)** ตามยอดบิล, พิมพ์ใบเสร็จ 58mm
- **เจ้าของร้าน (PC / iPad):** แดชบอร์ด KPI ยอดขาย, สวิตช์ปิดเมนูและสต็อกวัตถุดิบ (86 Mode), ส่งออก CSV

---

## วิธี Deploy ขึ้น Firebase Hosting (`sangq-bdea1`)

### 1. โคลนโปรเจกต์ลงเครื่อง
```bash
git clone https://github.com/korn2525-debug/sangq-app.git
cd sangq-app
npm install
```

### 2. เชื่อมต่อ Google Apps Script Web App URL
คัดลอกไฟล์ `.env.example` เป็น `.env`:
```bash
cp .env.example .env
```
แล้ววาง Web App URL ที่ได้จากการ Deploy Apps Script ใน Google Sheets:
```env
VITE_APPS_SCRIPT_URL=https://script.google.com/macros/s/YOUR_DEPLOY_ID/exec
VITE_SHOP_NAME=สั่งคิว · ตามสั่งต้นตำรับ
VITE_PROMPTPAY_ID=0812345678
```
*(หรือข้ามขั้นตอนนี้แล้วเข้าไปวาง URL ในหน้า **เจ้าของร้าน (PC)** ของแอปได้เลย)*

### 3. Build และ Deploy ขึ้น Firebase (`https://sangq-bdea1.web.app`)
ไฟล์ `firebase.json` และ `.firebaserc` ผูกกับโปรเจกต์ **`sangq-bdea1`** ไว้เรียบร้อยแล้ว แค่รัน:
```bash
npm install -g firebase-tools
firebase login
npm run build
firebase deploy
```

---

## ลิงก์ QR Code สำหรับใช้งานจริงในร้าน
- **ลูกค้าโต๊ะ 1:** `https://sangq-bdea1.web.app/?table=T1` *(ซ่อนแถบพนักงานอัตโนมัติ)*
- **ลูกค้าโต๊ะ 2:** `https://sangq-bdea1.web.app/?table=T2`
- **สั่งกลับบ้าน / จองคิว:** `https://sangq-bdea1.web.app/?table=TAKEAWAY`
- **จอครัว (iPad):** `https://sangq-bdea1.web.app/?role=kitchen`
- **จอแคชเชียร์ (iPad):** `https://sangq-bdea1.web.app/?role=cashier`
- **จอเจ้าของร้าน (PC/iPad):** `https://sangq-bdea1.web.app/?role=admin`

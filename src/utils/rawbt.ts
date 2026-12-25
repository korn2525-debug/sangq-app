import type { Order, OrderItem, ShopSettings, TableInfo } from '../types';
import { buildPromptPayPayload } from './promptpay';

export interface PreBillPrintParams {
  shopName: string;
  promptpayId: string;
  channelLabel: string;
  billTitle: string;
  queues: string[];
  items: OrderItem[];
  boxFee: number;
  discountAmount?: number;
  grandTotal: number;
  qrDataUrl?: string;
  mode?: 'prebill' | 'receipt';
  paymentMethod?: 'cash' | 'transfer';
  cashReceived?: number;
  changeAmount?: number;
  isSangChill?: boolean;
  orderRef?: string;
  paidBy?: string;
  externalOrderId?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryTime?: string;
  dropOffOption?: string;
  paymentLabel?: string;
  deliveryFee?: number;
}

interface NormalizedReceiptItem {
  qty: number;
  menuName: string;
  subtotal: number;
  optionsText: string;
  noteText: string;
}

interface NormalizedReceiptData {
  isReceipt: boolean;
  isSangChill: boolean;
  discountAmount: number;
  deliveryFee: number;
  totalQty: number;
  queueHeadline: string;
  externalOrderBadge: string;
  shortRef: string;
  riderLines: string[];
  paymentBanner: string;
  items: NormalizedReceiptItem[];
  timeText: string;
}

function formatShortRef(orderRef?: string): string {
  if (!orderRef) return '';
  const clean = String(orderRef).trim();
  const parts = clean.split('-');
  if (parts.length >= 3) {
    return `${parts[parts.length - 2]}-${parts[parts.length - 1]}`;
  }
  return clean.slice(-10);
}

function normalizeReceiptData(params: PreBillPrintParams): NormalizedReceiptData {
  const isReceipt = params.mode === 'receipt';
  const isSangChill = Boolean(
    params.isSangChill ||
      params.channelLabel.includes('สั่งชิล') ||
      params.billTitle.includes('สั่งชิล')
  );
  const discountAmount = Math.max(0, Number(params.discountAmount) || 0);
  const deliveryFee = Math.max(0, Number(params.deliveryFee) || 0);
  const queueHeadline = params.queues.filter(Boolean).join(', ') || params.billTitle;
  const rawExt = String(params.externalOrderId || '').trim();
  const externalOrderBadge = rawExt ? (rawExt.startsWith('#') ? rawExt : `#${rawExt}`) : '';
  const shortRef = formatShortRef(params.orderRef);
  const timeText = new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });

  let legacyDeliveryInfo = '';
  const items: NormalizedReceiptItem[] = params.items.map((it) => {
    let rawNote = String(it.note || '').trim();
    const tagMatch = rawNote.match(/^\s*\[([^\]]+)\]\s*(.*)$/);
    if (tagMatch) {
      if (!legacyDeliveryInfo && tagMatch[1].trim()) {
        legacyDeliveryInfo = tagMatch[1].trim();
      }
      rawNote = (tagMatch[2] || '').trim();
    }

    // Filter out noisy default option label "มาตรฐาน" to save 58mm paper
    const meaningfulOptions = (it.selected_options || [])
      .map((s) => String(s).trim())
      .filter((s) => s.length > 0 && s !== 'มาตรฐาน');

    return {
      qty: it.qty,
      menuName: it.menu_name,
      subtotal: it.subtotal,
      optionsText: meaningfulOptions.join(', '),
      noteText: rawNote,
    };
  });

  const riderLines: string[] = [];
  if (params.customerName?.trim()) riderLines.push(`ผู้สั่ง: ${params.customerName.trim()}`);
  if (params.deliveryAddress?.trim()) riderLines.push(`ส่งที่: ${params.deliveryAddress.trim()}`);
  if (params.customerPhone?.trim()) riderLines.push(`โทร: ${params.customerPhone.trim()}`);
  if (params.deliveryTime?.trim()) riderLines.push(`เวลา: ${params.deliveryTime.trim()}`);
  if (params.dropOffOption?.trim()) riderLines.push(`จุดวาง: ${params.dropOffOption.trim()}`);
  if (riderLines.length === 0 && legacyDeliveryInfo) {
    riderLines.push(legacyDeliveryInfo);
  }

  const cleanPayLabel = String(params.paymentLabel || '').trim();
  const paymentBanner = isReceipt
    ? cleanPayLabel
      ? `✓ ${cleanPayLabel} — ไม่ต้องเก็บเงิน`
      : '✓ จ่ายแล้ว — ไม่ต้องเก็บเงินลูกค้า'
    : cleanPayLabel
    ? `${cleanPayLabel} · เก็บ ฿${params.grandTotal.toFixed(2)}`
    : `💰 เก็บเงินลูกค้า ฿${params.grandTotal.toFixed(2)}`;

  const totalQty = items.reduce((sum, it) => sum + it.qty, 0);

  return {
    isReceipt,
    isSangChill,
    discountAmount,
    deliveryFee,
    totalQty,
    queueHeadline,
    externalOrderBadge,
    shortRef,
    riderLines,
    paymentBanner,
    items,
    timeText,
  };
}

export function maskPromptPayId(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-xxx-${digits.slice(6)}`;
  }
  if (digits.length === 13) {
    return `${digits.slice(0, 3)}-xxxx-xx-${digits.slice(9)}`;
  }
  return raw;
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/**
 * Builds standard ESC/POS native QR Code bytes (GS ( k, Model 2, Size 6, ECC M)
 * for crisp, instant scanning on 58mm Bluetooth thermal printers via RawBT.
 */
function buildEscPosQrBytes(payload: string): Uint8Array {
  const encoder = new TextEncoder();
  const data = encoder.encode(payload);
  const storeLen = data.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;

  const chunks: number[][] = [
    [0x1b, 0x61, 0x01], // Center align
    [0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00], // QR Model 2
    [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06], // Module size 6 (~34mm on 58mm paper)
    [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31], // Error correction Level M
    [0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30, ...Array.from(data)], // Store QR data
    [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30], // Print QR
    [0x0a], // Line feed
    [0x1b, 0x61, 0x00], // Left align
  ];

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  chunks.forEach((c) => {
    out.set(c, offset);
    offset += c.length;
  });
  return out;
}

/**
 * Formats a 58mm Receipt / Rider Delivery Slip with native ESC/POS PromptPay QR Code
 * and triggers the Android RawBT Bluetooth Printer Intent WITHOUT navigating away from the PWA.
 */
export function printPreBillViaRawBT(params: PreBillPrintParams): {
  ok: boolean;
  reason: 'launched' | 'ios_unsupported';
} {
  if (isIOSDevice()) {
    return { ok: false, reason: 'ios_unsupported' };
  }

  const norm = normalizeReceiptData(params);
  const line = '--------------------------------';
  const doubleLine = '================================';

  const topRows: string[] = [
    '',
    params.shopName,
    norm.isSangChill
      ? '*** ใบปะถุงไรเดอร์ · แอปสั่งชิล ***'
      : norm.isReceipt
      ? '*** ใบเสร็จรับเงิน (ชำระแล้ว) ***'
      : '*** ใบแจ้งยอด (รอชำระเงิน) ***',
    `คิว: ${norm.queueHeadline}`,
  ];

  if (norm.isSangChill) {
    if (norm.externalOrderBadge) {
      topRows.push(`ออเดอร์: ${norm.externalOrderBadge}`);
    }
    topRows.push(doubleLine);
    norm.riderLines.forEach((rl) => topRows.push(rl));
    topRows.push(`[${norm.paymentBanner}]`);
    topRows.push(doubleLine);
  } else {
    topRows.push(`[${params.channelLabel}] ${params.billTitle}`);
  }

  topRows.push(norm.timeText + (norm.shortRef ? ` · #${norm.shortRef}` : ''));
  if (norm.isReceipt && params.paidBy) {
    topRows.push(`ผู้รับเงิน: ${params.paidBy}`);
  }
  topRows.push(line);

  norm.items.forEach((it) => {
    const checkPrefix = norm.isSangChill ? '[ ] ' : '';
    topRows.push(`${checkPrefix}${it.qty}x ${it.menuName}  ${it.subtotal}บ.`);
    if (it.optionsText) {
      topRows.push(`   (${it.optionsText})`);
    }
    if (it.noteText) {
      topRows.push(`   * ${it.noteText}`);
    }
  });

  if (params.boxFee > 0) {
    topRows.push(`ค่ากล่องกลับบ้าน  ${params.boxFee}บ.`);
  }
  if (norm.deliveryFee > 0) {
    topRows.push(`ค่าส่ง  ${norm.deliveryFee}บ.`);
  }
  if (norm.discountAmount > 0) {
    topRows.push(`ส่วนลดท้ายบิล  -${norm.discountAmount}บ.`);
  }

  topRows.push(line);
  topRows.push(`รวมทั้งหมด: ${norm.totalQty} ชิ้น (${norm.items.length} รายการ)`);
  topRows.push(
    `${norm.isReceipt ? 'ยอดสุทธิ' : norm.isSangChill ? 'ยอดเก็บปลายทาง' : 'ยอดที่ต้องโอน'}: ${params.grandTotal.toFixed(2)} บาท`
  );
  if (norm.isReceipt) {
    topRows.push(`ชำระโดย: ${params.paymentMethod === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์'}`);
    if (params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0) {
      topRows.push(`รับเงิน: ${(params.cashReceived || 0).toFixed(2)} บาท`);
      topRows.push(`เงินทอน: ${(params.changeAmount || 0).toFixed(2)} บาท`);
    }
  } else {
    topRows.push('สแกน QR พร้อมเพย์ด้านล่างเพื่อชำระเงิน');
  }
  topRows.push('');

  const footerRows: string[] = norm.isSangChill
    ? [line, 'ขอบคุณที่ใช้บริการ สั่งชิล (SangChill)', 'อร่อยทันใจ ส่งตรงถึงหน้าบ้าน', '\n\n\n']
    : [
        line,
        'ไม่อยากมายืนรอคิว? สั่งล่วงหน้าผ่าน',
        '"สั่งชิล (SangChill)" ส่งถึงหน้าบ้าน',
        'sangq-bdea1.web.app/?source=sangchill',
        'ขอบคุณที่อุดหนุนครับ',
        '\n\n\n',
      ];

  const bottomRows: string[] = norm.isReceipt
    ? footerRows
    : [
        `บัญชี: ${params.shopName}`,
        `พร้อมเพย์: ${maskPromptPayId(params.promptpayId)}`,
        `ยอดโอนอัตโนมัติ: ${params.grandTotal.toFixed(2)} บาท`,
        ...footerRows,
      ];

  const encoder = new TextEncoder();
  const topBytes = encoder.encode(topRows.join('\n') + '\n');
  const qrPayload = norm.isReceipt ? '' : buildPromptPayPayload(params.promptpayId, params.grandTotal);
  const qrBytes = norm.isReceipt ? new Uint8Array(0) : buildEscPosQrBytes(qrPayload);
  const bottomBytes = encoder.encode(bottomRows.join('\n'));

  const combined = new Uint8Array(topBytes.length + qrBytes.length + bottomBytes.length);
  combined.set(topBytes, 0);
  combined.set(qrBytes, topBytes.length);
  combined.set(bottomBytes, topBytes.length + qrBytes.length);

  let binary = '';
  combined.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  const base64 = btoa(binary);

  // Trigger custom URL scheme via detached anchor (target="_blank") so the main PWA tab NEVER unloads or gets stuck
  const anchor = document.createElement('a');
  anchor.href = `rawbt:base64,${base64}`;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    anchor.remove();
  }, 1500);

  return { ok: true, reason: 'launched' };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Prints the 58mm Receipt / Rider Delivery Slip inside an isolated hidden iframe so tablet PWAs
 * never get trapped in a full-page Print Preview / Save PDF screen with no Back button.
 */
export function printPreBillViaIframe(params: PreBillPrintParams): void {
  const existing = document.getElementById('sangq-print-iframe');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'sangq-print-iframe';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    window.print();
    return;
  }

  const norm = normalizeReceiptData(params);
  const itemsHtml = norm.items
    .map((it) => {
      const checkBox = norm.isSangChill ? '<span class="chk">☐</span> ' : '';
      const opts = it.optionsText ? `<div class="opt">${escapeHtml(it.optionsText)}</div>` : '';
      const note = it.noteText ? `<div class="note">* ${escapeHtml(it.noteText)}</div>` : '';
      return `
        <div class="row">
          <span class="item-name">${checkBox}${it.qty}x ${escapeHtml(it.menuName)}</span>
          <span class="item-price">${it.subtotal}</span>
        </div>
        ${opts}
        ${note}
      `;
    })
    .join('');

  const boxFeeHtml =
    params.boxFee > 0
      ? `<div class="row"><span>ค่ากล่องกลับบ้าน</span><span>${params.boxFee}</span></div>`
      : '';
  const deliveryFeeHtml =
    norm.deliveryFee > 0
      ? `<div class="row"><span>ค่าส่ง</span><span>${norm.deliveryFee}</span></div>`
      : '';
  const discountHtml =
    norm.discountAmount > 0
      ? `<div class="row"><span>ส่วนลดท้ายบิล</span><span>-${norm.discountAmount}</span></div>`
      : '';

  const riderLinesHtml = norm.riderLines
    .map((rl, idx) => `<div class="${idx <= 1 ? 'rider-addr' : 'rider-sub'}">${escapeHtml(rl)}</div>`)
    .join('');

  const riderBoxHtml = norm.isSangChill
    ? `
      ${norm.externalOrderBadge ? `<div class="center ext-id">ออเดอร์ ${escapeHtml(norm.externalOrderBadge)}</div>` : ''}
      <div class="rider-box">
        ${riderLinesHtml}
        <div class="rider-pay ${norm.isReceipt ? 'paid' : 'cod'}">
          ${escapeHtml(norm.paymentBanner)}
        </div>
      </div>
    `
    : `<div class="center meta">[${escapeHtml(params.channelLabel)}] ${escapeHtml(params.billTitle)}</div>`;

  const paidInfoHtml = norm.isReceipt
    ? `
      <div class="row"><span>ชำระโดย</span><span>${params.paymentMethod === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์'}</span></div>
      ${
        params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0
          ? `<div class="row"><span>รับเงิน</span><span>฿${(params.cashReceived || 0).toFixed(2)}</span></div>
             <div class="row"><span>เงินทอน</span><span>฿${(params.changeAmount || 0).toFixed(2)}</span></div>`
          : ''
      }
      ${params.paidBy ? `<div class="row"><span>ผู้รับเงิน</span><span>${escapeHtml(params.paidBy)}</span></div>` : ''}
    `
    : '';

  const qrHtml =
    !norm.isReceipt && params.qrDataUrl
      ? `
      <div class="qr-box">
        <div class="qr-title">สแกน QR พร้อมเพย์เพื่อชำระเงิน</div>
        <img id="qr-img" src="${params.qrDataUrl}" alt="PromptPay QR" />
        <div class="qr-amount">ยอดโอน: ฿${params.grandTotal.toFixed(2)}</div>
        <div class="qr-id">พร้อมเพย์: ${escapeHtml(maskPromptPayId(params.promptpayId))}</div>
      </div>
    `
      : '';

  const footerHtml = norm.isSangChill
    ? `<div class="thanks">ขอบคุณที่ใช้บริการ สั่งชิล (SangChill)</div>
       <div class="footer">อร่อยทันใจ ส่งตรงถึงหน้าบ้าน</div>`
    : `<div class="footer">
         ไม่อยากมายืนรอคิว? คราวหน้าสั่งล่วงหน้า<br />
         ส่งถึงหน้าบ้านผ่าน "สั่งชิล (SangChill)"<br />
         sangq-bdea1.web.app/?source=sangchill
       </div>
       <div class="thanks">ขอบคุณที่อุดหนุนครับ</div>`;

  doc.open();
  doc.write(`<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>${norm.isSangChill ? 'ใบปะถุงไรเดอร์' : norm.isReceipt ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งยอด'} ${escapeHtml(norm.queueHeadline)}</title>
  <style>
    @page { size: 58mm auto; margin: 2mm; }
    * { box-sizing: border-box; }
    body {
      width: 54mm;
      margin: 0 auto;
      padding: 4mm 0 2mm;
      font-family: "Sarabun", "Prompt", "Tahoma", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 11px;
      color: #000;
      background: #fff;
      line-height: 1.42;
    }
    .center { text-align: center; }
    .shop { font-size: 14px; font-weight: 700; line-height: 1.5; padding-top: 1mm; }
    .sub { font-size: 11px; font-weight: 700; margin-top: 1px; }
    .queue-big { font-size: 20px; font-weight: 800; letter-spacing: 0.5px; margin: 3px 0 2px; line-height: 1.25; }
    .ext-id { font-size: 11px; font-weight: 700; margin-bottom: 2px; }
    .meta { font-size: 9.5px; margin-top: 2px; color: #222; }
    .rider-box { border: 1.5px solid #000; border-radius: 4px; padding: 4px 6px; margin: 5px 0; text-align: left; }
    .rider-addr { font-size: 11.5px; font-weight: 800; line-height: 1.38; }
    .rider-sub { font-size: 10.5px; font-weight: 600; line-height: 1.38; }
    .rider-pay { font-size: 11px; font-weight: 800; margin-top: 4px; padding-top: 3px; border-top: 1px dashed #000; text-align: center; }
    hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; margin: 3px 0; }
    .item-name { flex: 1; word-break: break-word; font-weight: 600; }
    .chk { font-size: 12px; }
    .item-price { font-weight: 700; white-space: nowrap; }
    .opt { font-size: 9.5px; padding-left: 10px; color: #222; }
    .note { font-size: 10px; font-weight: 700; padding-left: 10px; margin-bottom: 2px; }
    .count-row { display: flex; justify-content: space-between; font-size: 10px; font-weight: 700; margin-bottom: 2px; }
    .total { display: flex; justify-content: space-between; font-size: 14px; font-weight: 800; margin: 3px 0; }
    .qr-box { text-align: center; margin: 5px 0; }
    .qr-title { font-size: 10px; font-weight: 700; margin-bottom: 3px; }
    .qr-box img { width: 34mm; height: 34mm; display: block; margin: 0 auto; padding: 2mm; background: #fff; border: 1px solid #ddd; }
    .qr-amount { font-size: 11px; font-weight: 700; margin-top: 3px; }
    .qr-id { font-size: 9.5px; }
    .footer { text-align: center; font-size: 9.5px; margin-top: 3px; }
    .thanks { text-align: center; font-size: 11px; font-weight: 700; margin-top: 4px; }
  </style>
</head>
<body>
  <div class="center shop">${escapeHtml(params.shopName)}</div>
  <div class="center sub">${
    norm.isSangChill
      ? '🛵 ใบปะถุงไรเดอร์ · แอปสั่งชิล'
      : norm.isReceipt
      ? 'ใบเสร็จรับเงิน (ชำระเงินแล้ว)'
      : 'ใบแจ้งยอด (รอชำระเงิน)'
  }</div>
  <div class="center queue-big">${escapeHtml(norm.queueHeadline)}</div>
  ${riderBoxHtml}
  <div class="center meta">${escapeHtml(norm.timeText)}${norm.shortRef ? ` · #${escapeHtml(norm.shortRef)}` : ''}</div>
  <hr />
  ${itemsHtml}
  ${boxFeeHtml}
  ${deliveryFeeHtml}
  ${discountHtml}
  <hr />
  <div class="count-row">
    <span>รวมทั้งหมด</span>
    <span>${norm.totalQty} ชิ้น (${norm.items.length} รายการ)</span>
  </div>
  <div class="total">
    <span>${norm.isReceipt ? 'ยอดสุทธิ' : norm.isSangChill ? 'ยอดเก็บปลายทาง' : 'ยอดที่ต้องโอน'}</span>
    <span>฿${params.grandTotal.toFixed(2)}</span>
  </div>
  ${paidInfoHtml}
  ${qrHtml}
  <hr />
  ${footerHtml}
</body>
</html>`);
  doc.close();

  const cleanup = () => {
    setTimeout(() => {
      iframe.remove();
      window.focus();
    }, 300);
  };

  const triggerPrint = () => {
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    win.addEventListener('afterprint', cleanup, { once: true });
    win.focus();
    win.print();
    // Safety fallback cleanup in case afterprint does not fire on some tablet browsers
    setTimeout(() => {
      if (document.body.contains(iframe)) iframe.remove();
    }, 60000);
  };

  const qrImg = doc.getElementById('qr-img') as HTMLImageElement | null;
  if (qrImg && !qrImg.complete) {
    qrImg.onload = triggerPrint;
    qrImg.onerror = triggerPrint;
  } else {
    setTimeout(triggerPrint, 80);
  }
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Renders a crisp 58mm thermal PNG (384px wide @ 203 DPI standard) with generous Thai tone-mark padding,
 * Rider Delivery Slip layout for SangChill, and PromptPay QR with clean quiet zone.
 */
export async function shareOrDownloadPreBillPng(
  params: PreBillPrintParams
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const norm = normalizeReceiptData(params);
  const width = 384; // Standard 58mm thermal printer pixel width (203 DPI)
  const padX = 20;
  const thaiFont = '"Sarabun", "Prompt", "Tahoma", sans-serif';

  const itemRows = norm.items.map((it) => {
    const prefix = norm.isSangChill ? '☐ ' : '';
    return {
      left: `${prefix}${it.qty}x ${it.menuName}`.slice(0, 27),
      right: `${it.subtotal}`,
      opt: it.optionsText ? it.optionsText.slice(0, 38) : '',
      note: it.noteText ? `* ${it.noteText}`.slice(0, 38) : '',
    };
  });

  const extOrderHeight = norm.isSangChill && norm.externalOrderBadge ? 22 : 0;
  const riderBoxInnerHeight = norm.riderLines.length * 22 + 34;
  const riderBoxHeight = norm.isSangChill ? extOrderHeight + riderBoxInnerHeight + 18 : 24;
  const qrHeight = !norm.isReceipt && params.qrDataUrl ? 256 : 0;
  const paidInfoHeight = norm.isReceipt
    ? 24 +
      (params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0 ? 44 : 0) +
      (params.paidBy ? 22 : 0)
    : 0;
  const itemsHeight = itemRows.reduce(
    (h, r) => h + 24 + (r.opt ? 18 : 0) + (r.note ? 19 : 0) + 4,
    0
  );
  const boxFeeHeight = params.boxFee > 0 ? 24 : 0;
  const deliveryFeeHeight = norm.deliveryFee > 0 ? 24 : 0;
  const discountHeight = norm.discountAmount > 0 ? 24 : 0;
  const footerHeight = norm.isSangChill ? 66 : 104;
  const height =
    180 +
    riderBoxHeight +
    itemsHeight +
    boxFeeHeight +
    deliveryFeeHeight +
    discountHeight +
    paidInfoHeight +
    qrHeight +
    footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 'cancelled';

  // Pure white paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Generous top padding so Thai tone marks (ไม้โท/ไม้ตรี) NEVER clip at top edge
  let y = 48;
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';

  // Shop Name
  ctx.font = `bold 21px ${thaiFont}`;
  ctx.fillText(params.shopName, width / 2, y);
  y += 26;

  // Slip Type Subtitle
  ctx.font = `bold 15px ${thaiFont}`;
  ctx.fillText(
    norm.isSangChill
      ? '🛵 ใบปะถุงไรเดอร์ · แอปสั่งชิล'
      : norm.isReceipt
      ? 'ใบเสร็จรับเงิน (ชำระเงินแล้ว)'
      : 'ใบแจ้งยอด (รอชำระเงิน)',
    width / 2,
    y
  );
  y += 32;

  // Big Queue Number for fast bag pickup
  ctx.font = `bold 28px ${thaiFont}`;
  ctx.fillText(norm.queueHeadline, width / 2, y);
  y += 14;

  // Rider Delivery Box (SangChill) or Channel/Table line
  if (norm.isSangChill) {
    if (norm.externalOrderBadge) {
      y += 6;
      ctx.font = `bold 15px ${thaiFont}`;
      ctx.fillStyle = '#000000';
      ctx.textAlign = 'center';
      ctx.fillText(`ออเดอร์ ${norm.externalOrderBadge}`, width / 2, y);
      y += 12;
    }
    const boxTop = y;
    const boxH = norm.riderLines.length * 22 + 38;
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(padX, boxTop, width - padX * 2, boxH);
    ctx.restore();

    let innerY = boxTop + 22;
    ctx.fillStyle = '#000000';
    norm.riderLines.forEach((rl, idx) => {
      ctx.textAlign = norm.riderLines.length === 1 ? 'center' : 'left';
      ctx.font = idx <= 1 ? `bold 14px ${thaiFont}` : `13px ${thaiFont}`;
      const xPos = norm.riderLines.length === 1 ? width / 2 : padX + 10;
      ctx.fillText(rl.slice(0, 36), xPos, innerY);
      innerY += 22;
    });

    if (norm.riderLines.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padX + 8, innerY - 12);
      ctx.lineTo(width - padX - 8, innerY - 12);
      ctx.stroke();
      ctx.restore();
      innerY += 4;
    }

    ctx.textAlign = 'center';
    ctx.font = `bold 14px ${thaiFont}`;
    ctx.fillText(norm.paymentBanner.slice(0, 34), width / 2, innerY);
    y = boxTop + boxH + 18;
  } else {
    y += 10;
    ctx.font = `14px ${thaiFont}`;
    ctx.fillText(`[${params.channelLabel}] ${params.billTitle}`, width / 2, y);
    y += 20;
  }

  // Timestamp + Short Ref
  ctx.fillStyle = '#333333';
  ctx.font = `12px ${thaiFont}`;
  ctx.fillText(
    `${norm.timeText}${norm.shortRef ? ` · #${norm.shortRef}` : ''}`,
    width / 2,
    y
  );
  y += 16;

  const drawDashedLine = () => {
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.restore();
    y += 20;
  };

  drawDashedLine();

  // Items
  ctx.fillStyle = '#000000';
  itemRows.forEach((row) => {
    ctx.font = `bold 15px ${thaiFont}`;
    ctx.textAlign = 'left';
    ctx.fillText(row.left, padX, y);
    ctx.textAlign = 'right';
    ctx.fillText(row.right, width - padX, y);
    y += 20;

    if (row.opt) {
      ctx.textAlign = 'left';
      ctx.font = `12px ${thaiFont}`;
      ctx.fillStyle = '#333333';
      ctx.fillText(`  ${row.opt}`, padX, y);
      ctx.fillStyle = '#000000';
      y += 18;
    }
    if (row.note) {
      ctx.textAlign = 'left';
      ctx.font = `bold 12px ${thaiFont}`;
      ctx.fillStyle = '#000000';
      ctx.fillText(`  ${row.note}`, padX, y);
      y += 19;
    }
    y += 4;
  });

  if (params.boxFee > 0) {
    ctx.font = `15px ${thaiFont}`;
    ctx.textAlign = 'left';
    ctx.fillText('ค่ากล่องกลับบ้าน', padX, y);
    ctx.textAlign = 'right';
    ctx.font = `bold 15px ${thaiFont}`;
    ctx.fillText(`${params.boxFee}`, width - padX, y);
    y += 24;
  }

  if (norm.deliveryFee > 0) {
    ctx.font = `15px ${thaiFont}`;
    ctx.textAlign = 'left';
    ctx.fillText('ค่าส่ง', padX, y);
    ctx.textAlign = 'right';
    ctx.font = `bold 15px ${thaiFont}`;
    ctx.fillText(`${norm.deliveryFee}`, width - padX, y);
    y += 24;
  }

  if (norm.discountAmount > 0) {
    ctx.font = `15px ${thaiFont}`;
    ctx.textAlign = 'left';
    ctx.fillText('ส่วนลดท้ายบิล', padX, y);
    ctx.textAlign = 'right';
    ctx.font = `bold 15px ${thaiFont}`;
    ctx.fillText(`-${norm.discountAmount}`, width - padX, y);
    y += 24;
  }

  drawDashedLine();

  // Total Piece Count
  ctx.font = `bold 13px ${thaiFont}`;
  ctx.textAlign = 'left';
  ctx.fillText('รวมทั้งหมด', padX, y);
  ctx.textAlign = 'right';
  ctx.fillText(`${norm.totalQty} ชิ้น (${norm.items.length} รายการ)`, width - padX, y);
  y += 24;

  // Grand Total
  ctx.font = `bold 20px ${thaiFont}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    norm.isReceipt ? 'ยอดสุทธิ' : norm.isSangChill ? 'ยอดเก็บปลายทาง' : 'ยอดที่ต้องโอน',
    padX,
    y
  );
  ctx.textAlign = 'right';
  ctx.fillText(`฿${params.grandTotal.toFixed(2)}`, width - padX, y);
  y += 24;

  if (norm.isReceipt) {
    ctx.font = `14px ${thaiFont}`;
    ctx.textAlign = 'left';
    ctx.fillText('ชำระโดย', padX, y);
    ctx.textAlign = 'right';
    ctx.font = `bold 14px ${thaiFont}`;
    ctx.fillText(params.paymentMethod === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์', width - padX, y);
    y += 22;

    if (params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0) {
      ctx.font = `14px ${thaiFont}`;
      ctx.textAlign = 'left';
      ctx.fillText('รับเงิน', padX, y);
      ctx.textAlign = 'right';
      ctx.fillText(`฿${(params.cashReceived || 0).toFixed(2)}`, width - padX, y);
      y += 20;

      ctx.textAlign = 'left';
      ctx.fillText('เงินทอน', padX, y);
      ctx.textAlign = 'right';
      ctx.font = `bold 15px ${thaiFont}`;
      ctx.fillText(`฿${(params.changeAmount || 0).toFixed(2)}`, width - padX, y);
      y += 22;
    }

    if (params.paidBy) {
      ctx.font = `12px ${thaiFont}`;
      ctx.fillStyle = '#333333';
      ctx.textAlign = 'left';
      ctx.fillText('ผู้รับเงิน', padX, y);
      ctx.textAlign = 'right';
      ctx.fillText(params.paidBy, width - padX, y);
      ctx.fillStyle = '#000000';
      y += 20;
    }
  }

  // PromptPay QR with crisp Quiet Zone
  if (!norm.isReceipt && params.qrDataUrl) {
    y += 4;
    ctx.textAlign = 'center';
    ctx.font = `bold 14px ${thaiFont}`;
    ctx.fillText('สแกน QR พร้อมเพย์เพื่อชำระเงิน', width / 2, y);
    y += 10;

    const qrImg = await loadImage(params.qrDataUrl);
    if (qrImg) {
      const qrSize = 184;
      const qz = 8;
      const boxX = (width - (qrSize + qz * 2)) / 2;
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#DDDDDD';
      ctx.lineWidth = 1;
      ctx.fillRect(boxX, y, qrSize + qz * 2, qrSize + qz * 2);
      ctx.strokeRect(boxX, y, qrSize + qz * 2, qrSize + qz * 2);
      ctx.restore();
      ctx.drawImage(qrImg, boxX + qz, y + qz, qrSize, qrSize);
      y += qrSize + qz * 2 + 18;
    }

    ctx.font = `bold 16px ${thaiFont}`;
    ctx.fillText(`ยอดโอน: ฿${params.grandTotal.toFixed(2)}`, width / 2, y);
    y += 20;

    ctx.font = `13px ${thaiFont}`;
    ctx.fillText(`พร้อมเพย์: ${maskPromptPayId(params.promptpayId)}`, width / 2, y);
    y += 16;
  }

  drawDashedLine();

  // Footer
  ctx.textAlign = 'center';
  if (norm.isSangChill) {
    ctx.font = `bold 14px ${thaiFont}`;
    ctx.fillStyle = '#000000';
    ctx.fillText('ขอบคุณที่ใช้บริการ สั่งชิล (SangChill)', width / 2, y);
    y += 18;
    ctx.font = `12px ${thaiFont}`;
    ctx.fillStyle = '#333333';
    ctx.fillText('อร่อยทันใจ ส่งตรงถึงหน้าบ้าน', width / 2, y);
  } else {
    ctx.font = `12px ${thaiFont}`;
    ctx.fillStyle = '#222222';
    ctx.fillText('ไม่อยากมายืนรอคิว? คราวหน้าสั่งล่วงหน้า', width / 2, y);
    y += 18;
    ctx.fillText('ส่งถึงหน้าบ้านผ่าน "สั่งชิล (SangChill)"', width / 2, y);
    y += 18;
    ctx.fillText('sangq-bdea1.web.app/?source=sangchill', width / 2, y);
    y += 24;

    ctx.font = `bold 15px ${thaiFont}`;
    ctx.fillStyle = '#000000';
    ctx.fillText('ขอบคุณที่อุดหนุนครับ', width / 2, y);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return 'cancelled';

  const prefix = norm.isSangChill
    ? 'SangChill-RiderSlip'
    : norm.isReceipt
    ? 'SangQ-Receipt'
    : 'SangQ-PreBill';
  const safeQueue = (params.queues[0] || 'bill').replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `${prefix}-${safeQueue}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  // Prefer native Share Sheet on tablets/mobile (sends straight to Bluetooth printer apps without leaving PWA)
  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        title: `${norm.isSangChill ? 'ใบปะถุงไรเดอร์' : norm.isReceipt ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งยอด'} ${norm.queueHeadline}`,
        text: `${norm.isReceipt ? 'ยอดสุทธิ' : 'ยอดชำระ'} ฿${params.grandTotal.toFixed(2)}`,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to PNG download if Share API fails
    }
  }

  // Fallback: direct PNG download via temporary blob URL (never replaces current PWA page)
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);

  return 'downloaded';
}

export function buildPreBillParamsFromOrder(
  order: Order,
  tables: TableInfo[],
  settings: ShopSettings
): PreBillPrintParams {
  const isSangChill = order.order_type === 'sangchill';
  const channelLabel = isSangChill
    ? 'สั่งชิล (SangChill)'
    : order.order_type === 'takeaway'
    ? 'สั่งกลับบ้าน'
    : 'ทานที่ร้าน';
  const billTitle =
    order.order_type === 'dine_in'
      ? tables.find((t) => t.table_id === order.table_no)?.table_name || order.table_no
      : order.queue_no;

  return {
    shopName: settings.shop_name,
    promptpayId: settings.promptpay_id,
    channelLabel,
    billTitle,
    queues: [order.queue_no],
    items: order.items,
    boxFee: 0,
    discountAmount: order.discount_amount || 0,
    grandTotal: order.total_price,
    mode: order.payment_status === 'paid' ? 'receipt' : 'prebill',
    paymentMethod: order.payment_method === 'cash' ? 'cash' : 'transfer',
    isSangChill,
    orderRef: order.order_id,
    paidBy: order.paid_by,
    externalOrderId: order.external_order_id,
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    deliveryAddress: order.delivery_address,
    deliveryTime: order.delivery_time,
    dropOffOption: order.drop_off_option,
    paymentLabel: order.payment_label,
    deliveryFee: order.delivery_fee,
  };
}

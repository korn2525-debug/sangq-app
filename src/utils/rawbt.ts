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
 * Formats a 58mm Pre-bill with native ESC/POS PromptPay QR Code locked to grandTotal
 * and triggers the Android RawBT Bluetooth Printer Intent WITHOUT navigating away from the PWA.
 */
export function printPreBillViaRawBT(params: PreBillPrintParams): {
  ok: boolean;
  reason: 'launched' | 'ios_unsupported';
} {
  if (isIOSDevice()) {
    return { ok: false, reason: 'ios_unsupported' };
  }

  const isReceipt = params.mode === 'receipt';
  const discountAmount = Math.max(0, Number(params.discountAmount) || 0);
  const line = '--------------------------------';
  const topRows: string[] = [
    params.shopName,
    isReceipt ? '*** ใบเสร็จรับเงิน (ชำระแล้ว) ***' : '*** ใบแจ้งยอด (รอชำระเงิน) ***',
    `[${params.channelLabel}] ${params.billTitle}`,
    `คิว: ${params.queues.join(', ')}`,
    new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }),
    line,
  ];

  params.items.forEach((it) => {
    topRows.push(`${it.qty}x ${it.menu_name}  ${it.subtotal}บ.`);
    if (it.selected_options.length > 0) {
      topRows.push(`   (${it.selected_options.join(', ')})`);
    }
    if (it.note) {
      topRows.push(`   * ${it.note}`);
    }
  });

  if (params.boxFee > 0) {
    topRows.push(`ค่ากล่องกลับบ้าน  ${params.boxFee}บ.`);
  }
  if (discountAmount > 0) {
    topRows.push(`ส่วนลดท้ายบิล  -${discountAmount}บ.`);
  }

  topRows.push(line);
  topRows.push(`${isReceipt ? 'ยอดสุทธิ' : 'ยอดที่ต้องโอน'}: ${params.grandTotal.toFixed(2)} บาท`);
  if (isReceipt) {
    topRows.push(`ชำระโดย: ${params.paymentMethod === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์'}`);
    if (params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0) {
      topRows.push(`รับเงิน: ${(params.cashReceived || 0).toFixed(2)} บาท`);
      topRows.push(`เงินทอน: ${(params.changeAmount || 0).toFixed(2)} บาท`);
    }
  } else {
    topRows.push('สแกน QR พร้อมเพย์ด้านล่างเพื่อชำระเงิน');
  }
  topRows.push('');

  const bottomRows: string[] = isReceipt
    ? [
        line,
        'ไม่อยากมายืนรอคิว? สั่งล่วงหน้าผ่าน',
        '"สั่งชิล (SangChill)" ส่งถึงหน้าบ้าน',
        'sangq-bdea1.web.app/?source=sangchill',
        'ขอบคุณที่อุดหนุนครับ',
        '\n\n\n',
      ]
    : [
        `บัญชี: ${params.shopName}`,
        `พร้อมเพย์: ${maskPromptPayId(params.promptpayId)}`,
        `ยอดโอนอัตโนมัติ: ${params.grandTotal.toFixed(2)} บาท`,
        line,
        'ไม่อยากมายืนรอคิว? สั่งล่วงหน้าผ่าน',
        '"สั่งชิล (SangChill)" ส่งถึงหน้าบ้าน',
        'sangq-bdea1.web.app/?source=sangchill',
        '\n\n\n',
      ];

  const encoder = new TextEncoder();
  const topBytes = encoder.encode(topRows.join('\n') + '\n');
  const qrPayload = isReceipt ? '' : buildPromptPayPayload(params.promptpayId, params.grandTotal);
  const qrBytes = isReceipt ? new Uint8Array(0) : buildEscPosQrBytes(qrPayload);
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
 * Prints the 58mm Pre-bill inside an isolated hidden iframe so tablet PWAs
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

  const isReceipt = params.mode === 'receipt';
  const discountAmount = Math.max(0, Number(params.discountAmount) || 0);
  const timeText = new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
  const itemsHtml = params.items
    .map((it) => {
      const opts = it.selected_options.length ? ` (${it.selected_options.join(', ')})` : '';
      const note = it.note ? `<div class="note">* ${escapeHtml(it.note)}</div>` : '';
      return `
        <div class="row">
          <span class="item-name">${it.qty}x ${escapeHtml(it.menu_name)}${escapeHtml(opts)}</span>
          <span class="item-price">${it.subtotal}</span>
        </div>
        ${note}
      `;
    })
    .join('');

  const boxFeeHtml =
    params.boxFee > 0
      ? `<div class="row"><span>ค่ากล่องกลับบ้าน</span><span>${params.boxFee}</span></div>`
      : '';
  const discountHtml =
    discountAmount > 0
      ? `<div class="row"><span>ส่วนลดท้ายบิล</span><span>-${discountAmount}</span></div>`
      : '';

  const paidInfoHtml = isReceipt
    ? `
      <div class="row"><span>ชำระโดย</span><span>${params.paymentMethod === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์'}</span></div>
      ${
        params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0
          ? `<div class="row"><span>รับเงิน</span><span>฿${(params.cashReceived || 0).toFixed(2)}</span></div>
             <div class="row"><span>เงินทอน</span><span>฿${(params.changeAmount || 0).toFixed(2)}</span></div>`
          : ''
      }
    `
    : '';

  const qrHtml =
    !isReceipt && params.qrDataUrl
      ? `
      <div class="qr-box">
        <div class="qr-title">สแกน QR พร้อมเพย์เพื่อชำระเงิน</div>
        <img id="qr-img" src="${params.qrDataUrl}" alt="PromptPay QR" />
        <div class="qr-amount">ยอดโอน: ฿${params.grandTotal.toFixed(2)}</div>
        <div class="qr-id">พร้อมเพย์: ${escapeHtml(maskPromptPayId(params.promptpayId))}</div>
      </div>
    `
      : '';

  doc.open();
  doc.write(`<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>${isReceipt ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งยอด'} ${escapeHtml(params.billTitle)}</title>
  <style>
    @page { size: 58mm auto; margin: 2mm; }
    * { box-sizing: border-box; }
    body {
      width: 54mm;
      margin: 0 auto;
      padding: 2mm 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Prompt", sans-serif;
      font-size: 11px;
      color: #000;
      background: #fff;
      line-height: 1.35;
    }
    .center { text-align: center; }
    .shop { font-size: 14px; font-weight: 700; }
    .sub { font-size: 11px; font-weight: 700; margin-top: 2px; }
    .meta { font-size: 10px; margin-top: 2px; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; margin: 3px 0; }
    .item-name { flex: 1; word-break: break-word; }
    .item-price { font-weight: 600; white-space: nowrap; }
    .note { font-size: 10px; padding-left: 8px; margin-bottom: 3px; }
    .total { display: flex; justify-content: space-between; font-size: 14px; font-weight: 700; margin: 4px 0; }
    .qr-box { text-align: center; margin: 6px 0; }
    .qr-title { font-size: 10px; font-weight: 700; margin-bottom: 4px; }
    .qr-box img { width: 36mm; height: 36mm; display: block; margin: 0 auto; padding: 1.5mm; background: #fff; }
    .qr-amount { font-size: 11px; font-weight: 700; margin-top: 4px; }
    .qr-id { font-size: 10px; }
    .footer { text-align: center; font-size: 9.5px; margin-top: 4px; }
    .thanks { text-align: center; font-size: 11px; font-weight: 700; margin-top: 6px; }
  </style>
</head>
<body>
  <div class="center shop">${escapeHtml(params.shopName)}</div>
  <div class="center sub">${isReceipt ? 'ใบเสร็จรับเงิน (ชำระเงินแล้ว)' : 'ใบแจ้งยอด (รอชำระเงิน)'}</div>
  <div class="center meta">[${escapeHtml(params.channelLabel)}] ${escapeHtml(params.billTitle)}</div>
  <div class="center meta">คิว: ${escapeHtml(params.queues.join(', '))}</div>
  <div class="center meta">${escapeHtml(timeText)}</div>
  <hr />
  ${itemsHtml}
  ${boxFeeHtml}
  ${discountHtml}
  <hr />
  <div class="total">
    <span>${isReceipt ? 'ยอดสุทธิ' : 'ยอดที่ต้องโอน'}</span>
    <span>฿${params.grandTotal.toFixed(2)}</span>
  </div>
  ${paidInfoHtml}
  ${qrHtml}
  <hr />
  <div class="footer">
    ไม่อยากมายืนรอคิว? คราวหน้าสั่งล่วงหน้า<br />
    ส่งถึงหน้าบ้านผ่าน "สั่งชิล (SangChill)"<br />
    sangq-bdea1.web.app/?source=sangchill
  </div>
  <div class="thanks">ขอบคุณที่อุดหนุนครับ</div>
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
 * Renders a crisp 58mm thermal pre-bill PNG (384px wide @ 203 DPI standard) with PromptPay QR
 * and opens the native tablet Share Sheet (Web Share API) to send directly to any printer app,
 * or falls back to PNG download on desktop. Never navigates away from the PWA.
 */
export async function shareOrDownloadPreBillPng(
  params: PreBillPrintParams
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const isReceipt = params.mode === 'receipt';
  const discountAmount = Math.max(0, Number(params.discountAmount) || 0);
  const width = 384; // Standard 58mm thermal printer pixel width (203 DPI)
  const padX = 20;

  // Pre-calculate item lines to determine exact canvas height
  const itemRows: { left: string; right: string; sub?: string }[] = params.items.map((it) => {
    const subParts: string[] = [];
    if (it.selected_options.length > 0) subParts.push(it.selected_options.join(', '));
    if (it.note) subParts.push(`* ${it.note}`);
    return {
      left: `${it.qty}x ${it.menu_name}`.slice(0, 26),
      right: `${it.subtotal}`,
      sub: subParts.length ? subParts.join(' · ').slice(0, 38) : undefined,
    };
  });

  const qrHeight = !isReceipt && params.qrDataUrl ? 260 : 0;
  const paidInfoHeight = isReceipt
    ? params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0
      ? 72
      : 28
    : 0;
  const itemsHeight = itemRows.reduce((h, r) => h + (r.sub ? 44 : 26), 0);
  const boxFeeHeight = params.boxFee > 0 ? 26 : 0;
  const discountHeight = discountAmount > 0 ? 26 : 0;
  const height = 215 + itemsHeight + boxFeeHeight + discountHeight + paidInfoHeight + qrHeight + 125;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 'cancelled';

  // Pure white paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  let y = 34;
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';

  // Header
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText(params.shopName, width / 2, y);
  y += 24;

  ctx.font = 'bold 16px sans-serif';
  ctx.fillText(isReceipt ? 'ใบเสร็จรับเงิน (ชำระเงินแล้ว)' : 'ใบแจ้งยอด (รอชำระเงิน)', width / 2, y);
  y += 22;

  ctx.font = '14px sans-serif';
  ctx.fillText(`[${params.channelLabel}] ${params.billTitle}`, width / 2, y);
  y += 20;

  ctx.font = '13px sans-serif';
  ctx.fillText(`คิว: ${params.queues.join(', ')}`, width / 2, y);
  y += 18;

  ctx.fillStyle = '#333333';
  ctx.font = '12px sans-serif';
  ctx.fillText(new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }), width / 2, y);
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
    ctx.font = '15px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(row.left, padX, y);
    ctx.textAlign = 'right';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(row.right, width - padX, y);
    y += 20;

    if (row.sub) {
      ctx.textAlign = 'left';
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#333333';
      ctx.fillText(`  ${row.sub}`, padX, y);
      ctx.fillStyle = '#000000';
      y += 18;
    } else {
      y += 6;
    }
  });

  if (params.boxFee > 0) {
    ctx.font = '15px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ค่ากล่องกลับบ้าน', padX, y);
    ctx.textAlign = 'right';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`${params.boxFee}`, width - padX, y);
    y += 24;
  }

  if (discountAmount > 0) {
    ctx.font = '15px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ส่วนลดท้ายบิล', padX, y);
    ctx.textAlign = 'right';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`-${discountAmount}`, width - padX, y);
    y += 24;
  }

  drawDashedLine();

  // Grand Total
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(isReceipt ? 'ยอดสุทธิ' : 'ยอดที่ต้องโอน', padX, y);
  ctx.textAlign = 'right';
  ctx.fillText(`฿${params.grandTotal.toFixed(2)}`, width - padX, y);
  y += 26;

  if (isReceipt) {
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ชำระโดย', padX, y);
    ctx.textAlign = 'right';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(params.paymentMethod === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์', width - padX, y);
    y += 22;

    if (params.paymentMethod === 'cash' && (params.cashReceived || 0) > 0) {
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('รับเงิน', padX, y);
      ctx.textAlign = 'right';
      ctx.fillText(`฿${(params.cashReceived || 0).toFixed(2)}`, width - padX, y);
      y += 20;

      ctx.textAlign = 'left';
      ctx.fillText('เงินทอน', padX, y);
      ctx.textAlign = 'right';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(`฿${(params.changeAmount || 0).toFixed(2)}`, width - padX, y);
      y += 24;
    }
  }

  // PromptPay QR
  if (!isReceipt && params.qrDataUrl) {
    ctx.textAlign = 'center';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('สแกน QR พร้อมเพย์เพื่อชำระเงิน', width / 2, y);
    y += 10;

    const qrImg = await loadImage(params.qrDataUrl);
    if (qrImg) {
      const qrSize = 196;
      ctx.drawImage(qrImg, (width - qrSize) / 2, y, qrSize, qrSize);
      y += qrSize + 18;
    }

    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`ยอดโอน: ฿${params.grandTotal.toFixed(2)}`, width / 2, y);
    y += 20;

    ctx.font = '13px sans-serif';
    ctx.fillText(`พร้อมเพย์: ${maskPromptPayId(params.promptpayId)}`, width / 2, y);
    y += 18;
  }

  drawDashedLine();

  // Footer
  ctx.textAlign = 'center';
  ctx.font = '12px sans-serif';
  ctx.fillStyle = '#222222';
  ctx.fillText('ไม่อยากมายืนรอคิว? คราวหน้าสั่งล่วงหน้า', width / 2, y);
  y += 18;
  ctx.fillText('ส่งถึงหน้าบ้านผ่าน "สั่งชิล (SangChill)"', width / 2, y);
  y += 18;
  ctx.fillText('sangq-bdea1.web.app/?source=sangchill', width / 2, y);
  y += 26;

  ctx.font = 'bold 15px sans-serif';
  ctx.fillStyle = '#000000';
  ctx.fillText('ขอบคุณที่อุดหนุนครับ', width / 2, y);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return 'cancelled';

  const prefix = isReceipt ? 'SangQ-Receipt' : 'SangQ-PreBill';
  const safeQueue = (params.queues[0] || 'bill').replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `${prefix}-${safeQueue}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  // Prefer native Share Sheet on tablets/mobile (sends straight to Bluetooth printer apps without leaving PWA)
  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        title: `${params.mode === 'receipt' ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งยอด'} ${params.billTitle}`,
        text: `${params.mode === 'receipt' ? 'ยอดสุทธิ' : 'ยอดโอน'} ฿${params.grandTotal.toFixed(2)}`,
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
  const channelLabel =
    order.order_type === 'sangchill'
      ? 'แอปสั่งชิล'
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
  };
}

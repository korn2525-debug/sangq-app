import type { OrderItem } from '../types';
import { buildPromptPayPayload } from './promptpay';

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
 * and triggers the Android RawBT Bluetooth Printer Intent.
 */
export function printPreBillViaRawBT(params: {
  shopName: string;
  promptpayId: string;
  channelLabel: string;
  billTitle: string;
  queues: string[];
  items: OrderItem[];
  boxFee: number;
  grandTotal: number;
}): void {
  const line = '--------------------------------';
  const topRows: string[] = [
    params.shopName,
    '*** ใบแจ้งยอด (รอชำระเงิน) ***',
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

  topRows.push(line);
  topRows.push(`ยอดที่ต้องโอน: ${params.grandTotal.toFixed(2)} บาท`);
  topRows.push('สแกน QR พร้อมเพย์ด้านล่างเพื่อชำระเงิน');
  topRows.push('');

  const bottomRows: string[] = [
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
  const qrPayload = buildPromptPayPayload(params.promptpayId, params.grandTotal);
  const qrBytes = buildEscPosQrBytes(qrPayload);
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
  window.location.href = `rawbt:base64,${base64}`;
}

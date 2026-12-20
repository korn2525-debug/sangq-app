import type { OrderItem } from '../types';

/**
 * Formats a 58mm thermal receipt (32 chars/line) and triggers Android RawBT Bluetooth Printer Intent.
 * Works with low-cost 58mm Bluetooth thermal printers on Android tablets/phones via the RawBT app.
 */
export function buildRawBtReceiptText(params: {
  shopName: string;
  channelLabel: string;
  billTitle: string;
  queues: string[];
  items: OrderItem[];
  boxFee: number;
  grandTotal: number;
}): string {
  const line = '--------------------------------';
  const rows: string[] = [
    params.shopName,
    `[${params.channelLabel}] ${params.billTitle}`,
    `คิว: ${params.queues.join(', ')}`,
    new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }),
    line,
  ];

  params.items.forEach((it) => {
    rows.push(`${it.qty}x ${it.menu_name}  ${it.subtotal}บ.`);
    if (it.selected_options.length > 0) {
      rows.push(`   (${it.selected_options.join(', ')})`);
    }
    if (it.note) {
      rows.push(`   * ${it.note}`);
    }
  });

  if (params.boxFee > 0) {
    rows.push(`ค่ากล่องกลับบ้าน  ${params.boxFee}บ.`);
  }

  rows.push(line);
  rows.push(`รวมทั้งสิ้น: ${params.grandTotal} บาท`);
  rows.push(line);
  rows.push('ไม่อยากมายืนรอคิว?');
  rows.push('คราวหน้าสั่งล่วงหน้าส่งถึงหน้าบ้าน');
  rows.push('ผ่านแอป "สั่งชิล (SangChill)"');
  rows.push('https://sangq-bdea1.web.app/?source=sangchill');
  rows.push('\n\n\n');

  return rows.join('\n');
}

export function printViaRawBT(receiptText: string): void {
  // Encode UTF-8 string to base64 for RawBT Intent URI
  const bytes = new TextEncoder().encode(receiptText);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  const base64 = btoa(binary);
  window.location.href = `rawbt:base64,${base64}`;
}

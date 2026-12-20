import type { Order } from '../types';

/**
 * Renders a luxury Michelin-style Queue Ticket image on HTML5 Canvas and triggers PNG download.
 * Lets customers save their queue ticket to their phone gallery in case they close the browser.
 */
export function downloadQueueTicketPng(order: Order, shopName: string, channelLabel: string): void {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 840;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Obsidian luxury background
  ctx.fillStyle = '#1A1715';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Antique gold double frame
  ctx.strokeStyle = '#C6A26B';
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);
  ctx.strokeStyle = '#4B3C27';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(36, 36, canvas.width - 72, canvas.height - 72);

  // Header
  ctx.fillStyle = '#C6A26B';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SANGQ · บัตรคิวอาหารตามสั่ง', canvas.width / 2, 95);

  ctx.fillStyle = '#FAF7F2';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText(shopName, canvas.width / 2, 145);

  // Channel pill
  ctx.fillStyle = '#2B2520';
  ctx.fillRect(170, 175, 300, 44);
  ctx.fillStyle = '#E5C99B';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText(channelLabel, canvas.width / 2, 205);

  // Giant Queue Number
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 124px sans-serif';
  ctx.fillText(order.queue_no, canvas.width / 2, 365);

  // Customer info / total
  ctx.fillStyle = '#E5C99B';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText(`ยอดรวม ฿${order.total_price} (${order.items.length} รายการ)`, canvas.width / 2, 430);

  // Divider
  ctx.strokeStyle = '#3A3229';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, 470);
  ctx.lineTo(560, 470);
  ctx.stroke();

  // Order items list (up to 4 lines)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#E6DFD5';
  ctx.font = '22px sans-serif';
  order.items.slice(0, 4).forEach((it, i) => {
    const label = `${it.qty}x ${it.menu_name}`.slice(0, 32);
    ctx.fillText(label, 84, 520 + i * 42);
    ctx.textAlign = 'right';
    ctx.fillText(`฿${it.subtotal}`, 556, 520 + i * 42);
    ctx.textAlign = 'left';
  });

  // Growth Hack Footer
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9E968C';
  ctx.font = '18px sans-serif';
  ctx.fillText('ไม่อยากมายืนรอคิว? คราวหน้าสั่งล่วงหน้าผ่าน "สั่งชิล"', canvas.width / 2, 740);
  ctx.fillStyle = '#C6A26B';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('https://sangq-bdea1.web.app', canvas.width / 2, 775);

  const link = document.createElement('a');
  link.download = `SangQ-${order.queue_no}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

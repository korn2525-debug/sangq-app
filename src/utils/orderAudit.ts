import type { Order, OrderAuditAction, OrderStatus } from '../types';

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'รอยืนยัน',
  cooking: 'กำลังปรุง',
  ready: 'พร้อมเสิร์ฟ',
  completed: 'เสร็จสิ้น',
  cancelled: 'ยกเลิก (Void)',
};

export const ORDER_AUDIT_LABELS: Record<OrderAuditAction, string> = {
  paid: 'รับชำระเงิน',
  void: 'ยกเลิกบิล (Void)',
  partial_void: 'ยกเลิกบางรายการ',
  restore_void: 'กู้คืนบิล (Undo Void)',
  change_payment: 'เปลี่ยนวิธีชำระเงิน',
};

export function isVoidAfterCooking(order: Order): boolean {
  if (order.status !== 'cancelled') return false;
  if (order.void_prev_status === 'cooking' || order.void_prev_status === 'ready') return true;
  return Boolean(order.cooking_started_ms && !order.void_by?.includes('ลูกค้า'));
}

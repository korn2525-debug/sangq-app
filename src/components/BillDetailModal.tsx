import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  Clock,
  FileText,
  Printer,
  RotateCcw,
  Share2,
  Smartphone,
  Tag,
  UserCheck,
  X,
} from 'lucide-react';
import type { Order, ShopSettings, TableInfo } from '../types';
import { VOID_REASONS } from '../data/seedData';
import {
  isVoidAfterCooking,
  ORDER_AUDIT_LABELS,
  ORDER_STATUS_LABELS,
} from '../utils/orderAudit';
import {
  buildPreBillParamsFromOrder,
  isIOSDevice,
  printPreBillViaIframe,
  printPreBillViaRawBT,
  shareOrDownloadPreBillPng,
} from '../utils/rawbt';

interface BillDetailModalProps {
  order: Order | null;
  tables: TableInfo[];
  settings: ShopSettings;
  onClose: () => void;
  onRestoreVoidOrder?: (orderId: string, reason?: string) => Promise<boolean>;
  onChangePaymentMethod?: (
    orderId: string,
    nextMethod: 'cash' | 'transfer',
    reason?: string
  ) => Promise<boolean>;
  onVoidOrder?: (orderId: string, reason: string) => Promise<boolean>;
  onNotify?: (msg: string) => void;
}

function formatBkkTime(ms?: number, fallbackStr?: string): string {
  if (ms && Number.isFinite(ms)) {
    return new Date(ms).toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'Asia/Bangkok',
    });
  }
  return fallbackStr ? String(fallbackStr).slice(11, 19) || String(fallbackStr) : '-';
}

export const BillDetailModal: React.FC<BillDetailModalProps> = ({
  order,
  tables,
  settings,
  onClose,
  onRestoreVoidOrder,
  onChangePaymentMethod,
  onVoidOrder,
  onNotify,
}) => {
  const [busy, setBusy] = useState(false);
  const [voidPanelOpen, setVoidPanelOpen] = useState(false);
  const [voidReasonInput, setVoidReasonInput] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const isIOS = useMemo(() => isIOSDevice(), []);

  if (!order) return null;

  const isVoid = order.status === 'cancelled';
  const voidAfterCook = isVoidAfterCooking(order);
  const channelLabel =
    order.order_type === 'sangchill'
      ? 'แอปสั่งชิล'
      : order.order_type === 'takeaway'
      ? 'กลับบ้าน'
      : `ทานร้าน · ${tables.find((t) => t.table_id === order.table_no)?.table_name || order.table_no}`;

  const rawItemsTotal = order.items.reduce((sum, it) => sum + it.subtotal, 0);
  const printParams = buildPreBillParamsFromOrder(order, tables, settings);

  const notify = (msg: string) => {
    setActionMsg(msg);
    onNotify?.(msg);
  };

  const handleSharePng = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await shareOrDownloadPreBillPng(printParams);
      if (res === 'shared') notify('แชร์รูปใบเสร็จ 58mm เรียบร้อย');
      else if (res === 'downloaded') notify('ดาวน์โหลดรูปใบเสร็จ 58mm (PNG) แล้ว');
    } finally {
      setBusy(false);
    }
  };

  const handleIframePrint = () => {
    printPreBillViaIframe(printParams);
    notify('เปิดหน้าพิมพ์ใบเสร็จ 58mm แล้ว');
  };

  const handleRawBt = () => {
    const res = printPreBillViaRawBT(printParams);
    if (!res.ok && res.reason === 'ios_unsupported') {
      notify('iOS ไม่รองรับ RawBT — ใช้ปุ่มแชร์ PNG หรือพิมพ์ 58mm แทนครับ');
      return;
    }
    notify('ส่งข้อมูลไปยัง RawBT แล้ว');
  };

  const handleRestore = async () => {
    if (!onRestoreVoidOrder || busy) return;
    setBusy(true);
    try {
      const ok = await onRestoreVoidOrder(order.order_id);
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleSwapPayment = async () => {
    if (!onChangePaymentMethod || busy) return;
    const nextMethod = order.payment_method === 'cash' ? 'transfer' : 'cash';
    setBusy(true);
    try {
      await onChangePaymentMethod(order.order_id, nextMethod);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVoid = async (reason: string) => {
    if (!onVoidOrder || !reason.trim() || busy) return;
    setBusy(true);
    try {
      const ok = await onVoidOrder(order.order_id, reason.trim());
      if (ok) {
        setVoidPanelOpen(false);
        setVoidReasonInput('');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#E7E0D6] w-full max-w-lg rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto text-[#1A1715] shadow-2xl animate-sheet">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E7E0D6]">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold tabular ${
                  isVoid ? 'bg-red-100 text-red-700 line-through' : 'bg-[#1A1715] text-[#E5C99B]'
                }`}
              >
                {order.queue_no}
              </span>
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-[#FAF8F4] border border-[#E7E0D6]">
                {channelLabel}
              </span>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  isVoid
                    ? 'bg-red-600 text-white'
                    : order.status === 'completed' || order.payment_status === 'paid'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {ORDER_STATUS_LABELS[order.status] || order.status}
              </span>
              {voidAfterCook && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> Void หลังเริ่มปรุง
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#756C63] tabular truncate">{order.order_id}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-[#F8F5F0] text-[#756C63] shrink-0"
            aria-label="ปิดรายละเอียดบิล"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Timeline Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-2.5">
            <div className="text-[#756C63] flex items-center gap-1">
              <Clock className="w-3 h-3 text-[#9A6F38]" /> สั่งเมื่อ
            </div>
            <div className="font-bold tabular mt-0.5">{formatBkkTime(order.created_ms, order.created_at)}</div>
          </div>
          <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-2.5">
            <div className="text-[#756C63]">เริ่มปรุง</div>
            <div className="font-bold tabular mt-0.5">
              {order.cooking_started_ms ? formatBkkTime(order.cooking_started_ms) : '-'}
            </div>
          </div>
          <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-2.5">
            <div className="text-[#756C63]">พร้อมเสิร์ฟ</div>
            <div className="font-bold tabular mt-0.5">
              {order.ready_ms ? formatBkkTime(order.ready_ms) : '-'}
            </div>
          </div>
          <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-2.5">
            <div className="text-[#756C63]">{isVoid ? 'ยกเลิกเมื่อ' : 'ชำระ / อัปเดต'}</div>
            <div className="font-bold tabular mt-0.5">
              {isVoid
                ? formatBkkTime(order.void_at, order.updated_at)
                : formatBkkTime(order.paid_at, order.updated_at)}
            </div>
          </div>
        </div>

        {/* Void Reason Banner */}
        {isVoid && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 text-xs space-y-1">
            <div className="font-bold text-red-800 flex items-center gap-1.5">
              <Ban className="w-4 h-4 shrink-0" />
              เหตุผลยกเลิก: {order.void_reason || 'ไม่ระบุ'}
            </div>
            <div className="text-red-700 flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>ผู้ทำรายการ: {order.void_by || 'ไม่ระบุ'}</span>
              {order.void_prev_status && (
                <span>สถานะก่อนยกเลิก: {ORDER_STATUS_LABELS[order.void_prev_status] || order.void_prev_status}</span>
              )}
            </div>
          </div>
        )}

        {/* Itemized Breakdown */}
        <div className="rounded-2xl border border-[#E7E0D6] overflow-hidden">
          <div className="bg-[#FAF8F4] px-3.5 py-2 border-b border-[#E7E0D6] text-xs font-bold flex items-center justify-between">
            <span>รายการอาหาร ({order.items.length} รายการ)</span>
            <span className="text-[#756C63] font-normal">ยอดอาหาร ฿{rawItemsTotal}</span>
          </div>
          {order.items.length === 0 ? (
            <div className="p-4 text-center text-xs text-[#756C63]">ไม่มีรายการอาหาร</div>
          ) : (
            <div className="divide-y divide-[#EFEAE2] max-h-52 overflow-y-auto">
              {order.items.map((it, idx) => (
                <div key={`${it.item_id || it.menu_id}-${idx}`} className="px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-bold flex flex-wrap items-center gap-1.5">
                      <span>
                        {it.qty}× {it.menu_name}
                      </span>
                      {it.is_custom && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                          นอกเมนู
                        </span>
                      )}
                    </div>
                    {it.selected_options.length > 0 && (
                      <div className="text-[11px] text-[#756C63]">{it.selected_options.join(', ')}</div>
                    )}
                    {it.note && <div className="text-[11px] text-amber-800">* {it.note}</div>}
                  </div>
                  <div className="text-right shrink-0 tabular">
                    <div className="font-bold">฿{it.subtotal}</div>
                    {it.qty > 1 && <div className="text-[10px] text-[#756C63]">@฿{it.unit_price}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Totals Footer */}
          <div className="bg-[#FAF8F4] px-3.5 py-2.5 border-t border-[#E7E0D6] space-y-1 text-xs">
            {(order.discount_amount || 0) > 0 && (
              <div className="flex items-center justify-between text-amber-800 font-semibold">
                <span className="flex items-center gap-1">
                  <Tag className="w-3.5 h-3.5" /> ส่วนลดท้ายบิล
                </span>
                <span className="tabular">-฿{order.discount_amount}</span>
              </div>
            )}
            <div className="flex items-center justify-between font-bold text-sm">
              <span>{isVoid ? 'มูลค่าบิลที่ยกเลิก' : 'ยอดสุทธิ'}</span>
              <span className={`tabular ${isVoid ? 'line-through text-[#756C63]' : 'text-[#9A6F38]'}`}>
                ฿{order.total_price.toFixed(2)}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#756C63] pt-0.5">
              <span className="flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                {order.payment_status === 'paid'
                  ? `ชำระแล้ว (${order.payment_method === 'cash' ? 'เงินสด' : 'PromptPay'})`
                  : 'ยังไม่ชำระเงิน'}
              </span>
              {order.paid_by && (
                <span className="flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-[#9A6F38]" />
                  รับเงินโดย: {order.paid_by}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Audit Trail */}
        {order.audit_trail && order.audit_trail.length > 0 && (
          <div className="rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] p-3.5 space-y-2">
            <div className="text-xs font-bold flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-[#9A6F38]" />
              ประวัติการแก้ไข &amp; Audit Trail ({order.audit_trail.length})
            </div>
            <div className="space-y-1.5 max-h-32 overflow-y-auto text-[11px]">
              {order.audit_trail.map((entry, idx) => (
                <div key={`${entry.action}-${entry.at}-${idx}`} className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-bold text-[#1A1715]">
                      {ORDER_AUDIT_LABELS[entry.action] || entry.action}
                    </span>{' '}
                    <span className="text-[#756C63]">โดย {entry.by}</span>
                    {entry.detail && <div className="text-[#756C63]">{entry.detail}</div>}
                  </div>
                  <span className="text-[#756C63] tabular shrink-0">{formatBkkTime(entry.at)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Inline Void Form when initiated from modal */}
        {voidPanelOpen && !isVoid && onVoidOrder && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-red-800">เลือกเหตุผลการยกเลิกบิล:</div>
            <div className="flex flex-wrap gap-1.5">
              {VOID_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmVoid(r)}
                  className="px-2.5 py-1.5 rounded-xl bg-white border border-red-200 text-xs font-semibold text-red-800 hover:bg-red-100 pressable"
                >
                  {r}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={voidReasonInput}
                onChange={(e) => setVoidReasonInput(e.target.value)}
                placeholder="หรือพิมพ์เหตุผลอื่น..."
                className="flex-1 px-3 py-1.5 rounded-xl bg-white border border-red-200 text-xs focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                disabled={busy || !voidReasonInput.trim()}
                onClick={() => void handleConfirmVoid(voidReasonInput)}
                className="px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold disabled:opacity-40 pressable"
              >
                ยืนยัน Void
              </button>
            </div>
          </div>
        )}

        {actionMsg && (
          <div className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
            {actionMsg}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#E7E0D6]">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSharePng()}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 pressable"
          >
            <Share2 className="w-3.5 h-3.5" />
            แชร์ 58mm (PNG)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleIframePrint}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs font-semibold flex items-center gap-1.5 pressable"
          >
            <Printer className="w-3.5 h-3.5 text-[#9A6F38]" />
            พิมพ์ 58mm
          </button>
          {!isIOS && (
            <button
              type="button"
              disabled={busy}
              onClick={handleRawBt}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#F4EDE2] border border-[#DFC9A6] text-[#8A5F2A] text-xs font-semibold flex items-center gap-1.5 pressable"
            >
              <Smartphone className="w-3.5 h-3.5" />
              RawBT
            </button>
          )}

          {order.payment_status === 'paid' && !isVoid && onChangePaymentMethod && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSwapPayment()}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-bold flex items-center gap-1.5 pressable"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              สลับเป็น{order.payment_method === 'cash' ? ' PromptPay' : 'เงินสด'}
            </button>
          )}

          {isVoid && onRestoreVoidOrder && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRestore()}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 pressable"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              กู้คืนบิล (Undo Void)
            </button>
          )}

          {!isVoid && onVoidOrder && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setVoidPanelOpen((v) => !v)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-1.5 pressable"
            >
              <Ban className="w-3.5 h-3.5" />
              ยกเลิกบิล (Void)
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

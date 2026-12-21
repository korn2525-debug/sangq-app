import React, { useMemo, useState } from 'react';
import { Banknote, Ban, Eye, Printer, QrCode, Search, Share2, Smartphone, X } from 'lucide-react';
import type { Order, TableInfo } from '../types';
import { isVoidAfterCooking } from '../utils/orderAudit';
import { isIOSDevice } from '../utils/rawbt';

interface CashierPaidHistoryPaneProps {
  orders: Order[];
  tables: TableInfo[];
  onShareReceiptPng: (order: Order) => Promise<void>;
  onPrintReceiptIframe: (order: Order) => void;
  onPrintReceiptRawBT: (order: Order) => void;
  onInspectOrder?: (order: Order) => void;
}

function getTodayBkkKey(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
}

function getOrderBkkDateKey(order: Order): string {
  const ms = order.created_ms || (order.created_at ? Date.parse(order.created_at) : 0);
  if (!ms || !Number.isFinite(ms)) return getTodayBkkKey();
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
}

export const CashierPaidHistoryPane: React.FC<CashierPaidHistoryPaneProps> = ({
  orders,
  tables,
  onShareReceiptPng,
  onPrintReceiptIframe,
  onPrintReceiptRawBT,
  onInspectOrder,
}) => {
  const [methodFilter, setMethodFilter] = useState<'all' | 'cash' | 'transfer' | 'void'>('all');
  const [query, setQuery] = useState<string>('');
  const isIOS = useMemo(() => isIOSDevice(), []);
  const todayKey = useMemo(() => getTodayBkkKey(), []);

  const paidToday = useMemo(
    () =>
      orders
        .filter(
          (o) =>
            o.payment_status === 'paid' &&
            o.status !== 'cancelled' &&
            getOrderBkkDateKey(o) === todayKey
        )
        .sort((a, b) => (b.created_ms || 0) - (a.created_ms || 0)),
    [orders, todayKey]
  );

  const voidToday = useMemo(
    () =>
      orders
        .filter((o) => o.status === 'cancelled' && getOrderBkkDateKey(o) === todayKey)
        .sort((a, b) => (b.void_at || b.created_ms || 0) - (a.void_at || a.created_ms || 0)),
    [orders, todayKey]
  );

  const cashTotal = useMemo(
    () => paidToday.filter((o) => o.payment_method === 'cash').reduce((s, o) => s + o.total_price, 0),
    [paidToday]
  );
  const transferTotal = useMemo(
    () => paidToday.filter((o) => o.payment_method !== 'cash').reduce((s, o) => s + o.total_price, 0),
    [paidToday]
  );
  const voidTotal = useMemo(
    () => voidToday.reduce((s, o) => s + o.total_price, 0),
    [voidToday]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const baseList =
      methodFilter === 'void'
        ? voidToday
        : paidToday.filter((o) => {
            if (methodFilter === 'cash' && o.payment_method !== 'cash') return false;
            if (methodFilter === 'transfer' && o.payment_method === 'cash') return false;
            return true;
          });

    if (!q) return baseList;
    return baseList.filter((o) => {
      const tableName = tables.find((t) => t.table_id === o.table_no)?.table_name || o.table_no;
      return (
        o.queue_no.toLowerCase().includes(q) ||
        tableName.toLowerCase().includes(q) ||
        (o.void_reason || '').toLowerCase().includes(q) ||
        (o.void_by || '').toLowerCase().includes(q) ||
        (o.paid_by || '').toLowerCase().includes(q) ||
        o.items.some((i) => i.menu_name.toLowerCase().includes(q))
      );
    });
  }, [paidToday, voidToday, methodFilter, query, tables]);

  return (
    <div className="p-4 space-y-3.5">
      {/* Daily Cash / Transfer / Void Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-3">
          <div className="text-[11px] text-[#756C63]">บิลที่ปิดแล้ววันนี้</div>
          <div className="text-base font-bold tabular text-[#1A1715]">
            {paidToday.length} บิล · ฿{(cashTotal + transferTotal).toFixed(0)}
          </div>
        </div>
        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
          <div className="text-[11px] text-emerald-800 flex items-center gap-1">
            <Banknote className="w-3 h-3" /> เงินสด
          </div>
          <div className="text-base font-bold tabular text-emerald-900">฿{cashTotal.toFixed(0)}</div>
        </div>
        <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-3">
          <div className="text-[11px] text-sky-800 flex items-center gap-1">
            <QrCode className="w-3 h-3" /> โอนพร้อมเพย์
          </div>
          <div className="text-base font-bold tabular text-sky-900">฿{transferTotal.toFixed(0)}</div>
        </div>
        <div className="rounded-xl bg-red-50/70 border border-red-200 p-3">
          <div className="text-[11px] text-red-800 flex items-center gap-1">
            <Ban className="w-3 h-3" /> ยกเลิก (Void)
          </div>
          <div className="text-base font-bold tabular text-red-900">
            {voidToday.length} บิล · ฿{voidTotal.toFixed(0)}
          </div>
        </div>
      </div>

      {/* Filter & Search */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'ทั้งหมด' },
              { id: 'cash', label: 'เงินสด' },
              { id: 'transfer', label: 'พร้อมเพย์' },
              { id: 'void', label: `ยกเลิก (${voidToday.length})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setMethodFilter(f.id)}
              className={`min-h-[40px] px-3 py-1.5 rounded-full text-xs font-semibold border pressable ${
                methodFilter === f.id
                  ? f.id === 'void'
                    ? 'bg-red-700 text-white border-red-700'
                    : 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                  : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[170px]">
          <Search className="w-3.5 h-3.5 text-[#9E968C] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ค้นหาคิว, โต๊ะ, เมนู, เหตุผล Void..."
            className="w-full min-h-[40px] pl-8 pr-8 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs focus:outline-none focus:border-[#9A6F38]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#756C63]"
              aria-label="ล้างคำค้นหา"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Paid / Void Orders List */}
      {filtered.length === 0 ? (
        <div className="py-12 text-center text-xs text-[#756C63] bg-[#FAF8F4] rounded-2xl border border-[#E7E0D6]">
          {methodFilter === 'void' ? 'ยังไม่มีบิลยกเลิก (Void) ในวันนี้' : 'ยังไม่มีบิลที่ชำระเงินแล้วในวันนี้'}
        </div>
      ) : (
        <div className="space-y-2.5 max-h-[470px] overflow-y-auto pr-1">
          {filtered.map((o) => {
            const isVoid = o.status === 'cancelled';
            const voidAfterCook = isVoidAfterCooking(o);
            const tableName =
              o.order_type === 'sangchill'
                ? 'แอปสั่งชิล'
                : o.order_type === 'takeaway'
                ? 'สั่งกลับบ้าน'
                : tables.find((t) => t.table_id === o.table_no)?.table_name || o.table_no;
            const timeLabel = o.created_ms
              ? new Date(o.created_ms).toLocaleTimeString('th-TH', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: 'Asia/Bangkok',
                })
              : o.created_at.slice(11, 16);

            return (
              <div
                key={o.order_id}
                className={`rounded-2xl border p-3.5 space-y-2 ${
                  isVoid ? 'bg-red-50/50 border-red-200' : 'bg-[#FAF8F4] border-[#E7E0D6]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-bold tabular ${
                        isVoid ? 'bg-red-100 text-red-800 line-through' : 'bg-[#1A1715] text-[#E5C99B]'
                      }`}
                    >
                      {o.queue_no}
                    </span>
                    <span className="font-bold text-xs text-[#1A1715]">{tableName}</span>
                    <span className="text-[11px] text-[#756C63] tabular">{timeLabel}</span>
                    {!isVoid && o.paid_by && (
                      <span className="text-[10px] text-[#756C63]">· {o.paid_by}</span>
                    )}
                    {isVoid && o.void_by && (
                      <span className="text-[10px] text-red-700 font-semibold">· โดย {o.void_by}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {voidAfterCook && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                        หลังเริ่มปรุง
                      </span>
                    )}
                    {(o.discount_amount || 0) > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                        ลด -฿{o.discount_amount}
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        isVoid
                          ? 'bg-red-600 text-white'
                          : o.payment_method === 'cash'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {isVoid ? 'ยกเลิก (Void)' : o.payment_method === 'cash' ? 'เงินสด' : 'พร้อมเพย์'}
                    </span>
                    <span className={`font-bold text-sm tabular ${isVoid ? 'line-through text-[#756C63]' : 'text-[#9A6F38]'}`}>
                      ฿{o.total_price}
                    </span>
                  </div>
                </div>

                {isVoid && (
                  <div className="text-xs font-semibold text-red-700">
                    เหตุผล: {o.void_reason || 'ไม่ระบุ'}
                  </div>
                )}

                <div className="text-xs text-[#756C63]">
                  {o.items.map((it) => `${it.qty}×${it.menu_name}`).join(', ')}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {onInspectOrder && (
                    <button
                      type="button"
                      onClick={() => onInspectOrder(o)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#1A1715] text-[#E5C99B] text-[11px] font-bold flex items-center gap-1 pressable"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      รายละเอียด / แก้ไข
                    </button>
                  )}
                  {!isVoid && (
                    <>
                      <button
                        type="button"
                        onClick={() => void onShareReceiptPng(o)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 pressable"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        แชร์ใบเสร็จ (PNG)
                      </button>
                      <button
                        type="button"
                        onClick={() => onPrintReceiptIframe(o)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-[#E7E0D6] text-[#1A1715] text-[11px] font-semibold flex items-center gap-1 pressable"
                      >
                        <Printer className="w-3.5 h-3.5 text-[#9A6F38]" />
                        พิมพ์ 58mm
                      </button>
                      {!isIOS && (
                        <button
                          type="button"
                          onClick={() => onPrintReceiptRawBT(o)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#F4EDE2] border border-[#DFC9A6] text-[#8A5F2A] text-[11px] font-semibold flex items-center gap-1 pressable"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          RawBT
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

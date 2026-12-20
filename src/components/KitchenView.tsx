import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  Flame,
  Lock,
  RotateCcw,
  ShoppingBag,
  SlidersHorizontal,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { BillRequest, BusyMode, OptionItem, Order, OrderStatus, TableInfo } from '../types';
import { playKitchenChime, requestWakeLock } from '../utils/sound';

interface KitchenViewProps {
  orders: Order[];
  options: OptionItem[];
  tables: TableInfo[];
  busyMode: BusyMode;
  billRequests?: Record<string, BillRequest>;
  onChangeBusyMode: (mode: BusyMode) => Promise<void>;
  onToggleOption: (optionId: string, nextAvail: boolean) => Promise<void>;
  onToggleOrderItemDone: (orderId: string, itemIndex: number) => Promise<void>;
  onUpdateStatus: (orderId: string, status: OrderStatus) => Promise<void>;
}

export const KitchenView: React.FC<KitchenViewProps> = ({
  orders,
  options,
  tables,
  busyMode,
  billRequests = {},
  onChangeBusyMode,
  onToggleOption,
  onToggleOrderItemDone,
  onUpdateStatus,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundOn, setSoundOn] = useState(true);
  const [quick86Open, setQuick86Open] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [channelFilter, setChannelFilter] = useState<'all' | 'dine_in' | 'takeaway' | 'sangchill'>('all');
  const prevPendingRef = useRef<number>(0);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    let wakeLock: WakeLockSentinel | null = null;
    requestWakeLock().then((wl) => {
      wakeLock = wl;
    });
    return () => {
      clearInterval(timer);
      wakeLock?.release().catch(() => {});
    };
  }, []);

  const allActiveOrders = useMemo(
    () => orders.filter((o) => ['pending', 'cooking', 'ready'].includes(o.status)),
    [orders]
  );

  // Recently completed orders for 1-tap Undo / Recall back into Kitchen Display
  const recentlyCompletedOrders = useMemo(
    () => orders.filter((o) => o.status === 'completed').slice(-8).reverse(),
    [orders]
  );

  // Latest timestamp of any order that has already reached ready/completed (used to detect overtaken queues)
  const latestFinishedOrderMs = useMemo(() => {
    let maxMs = 0;
    orders.forEach((o) => {
      if ((o.status === 'ready' || o.status === 'completed') && (o.created_ms || 0) > maxMs) {
        maxMs = o.created_ms || 0;
      }
    });
    return maxMs;
  }, [orders]);

  const activeOrders = useMemo(() => {
    if (channelFilter === 'all') return allActiveOrders;
    return allActiveOrders.filter((o) => o.order_type === channelFilter);
  }, [allActiveOrders, channelFilter]);

  const pendingCount = allActiveOrders.filter((o) => o.status === 'pending').length;
  const cookingCount = allActiveOrders.filter((o) => o.status === 'cooking').length;
  const readyCount = allActiveOrders.filter((o) => o.status === 'ready').length;
  const dineInCount = allActiveOrders.filter((o) => o.order_type === 'dine_in').length;
  const takeawayCount = allActiveOrders.filter((o) => o.order_type === 'takeaway').length;
  const sangchillCount = allActiveOrders.filter((o) => o.order_type === 'sangchill').length;

  useEffect(() => {
    if (soundOn && pendingCount > prevPendingRef.current) {
      playKitchenChime();
    }
    prevPendingRef.current = pendingCount;
  }, [pendingCount, soundOn]);

  // All-Day Batch Counter counts ONLY unchecked (remaining) dishes so chef sees exact workload
  const batchCounts = useMemo(() => {
    const map: Record<string, number> = {};
    allActiveOrders
      .filter((o) => o.status !== 'ready')
      .forEach((o) => {
        const doneSet = new Set(o.done_item_indices || []);
        o.items.forEach((it, idx) => {
          if (doneSet.has(idx)) return;
          map[it.menu_name] = (map[it.menu_name] || 0) + it.qty;
          it.selected_options.forEach((opt) => {
            if (opt.includes('ไข่')) {
              map[opt] = (map[opt] || 0) + it.qty;
            }
          });
        });
      });
    return Object.entries(map);
  }, [allActiveOrders]);

  const getTableName = (id: string) => {
    const found = tables.find((t) => t.table_id === id);
    if (!found) return id;
    return found.zone && found.zone !== 'กลับบ้าน' ? `${found.zone} · ${found.table_name}` : found.table_name;
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Top KDS Header */}
      <div className="bg-[#1C1A18] border border-[#2E2A26] rounded-2xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Flame className="w-5 h-5 text-[#E5A95C]" />
              <h1 className="text-lg font-bold text-[#F5F1EB]">จอหน้าเตา · Dark KDS (iPad)</h1>
              <button
                type="button"
                onClick={() => {
                  setSoundOn((s) => !s);
                  if (!soundOn) playKitchenChime();
                }}
                className="text-xs px-2.5 py-1 rounded-full bg-[#2A2520] text-[#DFC08D] border border-[#3F372E] flex items-center gap-1.5 pressable"
              >
                {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{soundOn ? 'เสียงเปิด' : 'เสียงปิด'}</span>
              </button>
              <button
                type="button"
                onClick={() => setQuick86Open((v) => !v)}
                className="text-xs px-2.5 py-1 rounded-full bg-[#2A2520] text-amber-300 border border-amber-500/30 flex items-center gap-1.5 pressable"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>แจ้งของหมด (86)</span>
              </button>
              <button
                type="button"
                onClick={() => setUndoOpen(true)}
                className="text-xs px-2.5 py-1 rounded-full bg-[#2A2520] text-[#F5F1EB] border border-[#3F372E] flex items-center gap-1.5 pressable"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#E5C99B]" />
                <span>คิวที่เพิ่งปิด ({recentlyCompletedOrders.length})</span>
              </button>
            </div>

            {/* Busy Mode 1-Tap Switcher */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[#9E968C] flex items-center gap-1 mr-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                สถานะหน้าร้าน:
              </span>
              {(
                [
                  { id: 'normal', label: 'ปกติ', activeCls: 'bg-emerald-600 text-white' },
                  { id: 'busy', label: 'ยุ่ง (+20 นาที)', activeCls: 'bg-amber-600 text-white' },
                  { id: 'paused', label: 'พักรับกลับบ้าน', activeCls: 'bg-red-600 text-white' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeBusyMode(m.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold pressable ${
                    busyMode === m.id ? m.activeCls : 'bg-[#11100F] border border-[#2E2A26] text-[#9E968C]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {batchCounts.length > 0 ? (
                <>
                  <span className="text-[#9E968C] mr-1">เหลือรอปรุง:</span>
                  {batchCounts.map(([name, count]) => (
                    <span
                      key={name}
                      className="px-2.5 py-1 rounded-lg bg-[#11100F] border border-[#2E2A26] text-[#F5F1EB] font-semibold tabular"
                    >
                      {name} ×{count}
                    </span>
                  ))}
                </>
              ) : (
                <span className="text-[#9E968C]">เคลียร์คิวหน้าเตาครบทุกจานแล้ว</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <div className="px-3.5 py-2 rounded-xl bg-[#11100F] border border-[#2E2A26] text-center min-w-[70px]">
              <div className="text-[#9E968C]">รอผัด</div>
              <div className="text-base font-bold text-[#E5A95C] tabular">{pendingCount}</div>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-[#11100F] border border-[#2E2A26] text-center min-w-[70px]">
              <div className="text-[#9E968C]">กำลังผัด</div>
              <div className="text-base font-bold text-amber-400 tabular">{cookingCount}</div>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-[#11100F] border border-[#2E2A26] text-center min-w-[70px]">
              <div className="text-[#9E968C]">พร้อมเสิร์ฟ</div>
              <div className="text-base font-bold text-emerald-400 tabular">{readyCount}</div>
            </div>
          </div>
        </div>

        {/* 3-Channel Filter Strip */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#2E2A26]">
          <button
            type="button"
            onClick={() => setChannelFilter('all')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold pressable ${
              channelFilter === 'all'
                ? 'bg-[#E5C99B] text-[#11100F]'
                : 'bg-[#11100F] border border-[#2E2A26] text-[#9E968C]'
            }`}
          >
            ทั้งหมด ({allActiveOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setChannelFilter('dine_in')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
              channelFilter === 'dine_in'
                ? 'bg-sky-600 text-white'
                : 'bg-[#11100F] border border-[#2E2A26] text-[#9E968C]'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>ทานที่ร้าน ({dineInCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setChannelFilter('takeaway')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
              channelFilter === 'takeaway'
                ? 'bg-amber-600 text-white'
                : 'bg-[#11100F] border border-[#2E2A26] text-[#9E968C]'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>กลับบ้าน / ใส่ถุง ({takeawayCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setChannelFilter('sangchill')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
              channelFilter === 'sangchill'
                ? 'bg-emerald-600 text-white'
                : 'bg-[#11100F] border border-[#2E2A26] text-[#9E968C]'
            }`}
          >
            <span>แอปสั่งชิล ({sangchillCount})</span>
          </button>
        </div>
      </div>

      {/* Ticket Grid */}
      {activeOrders.length === 0 ? (
        <div className="bg-[#1C1A18] border border-[#2E2A26] rounded-2xl p-12 text-center text-sm text-[#9E968C]">
          ไม่มีคิวค้างในหมวดนี้
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
          {activeOrders.map((order) => {
            const elapsedSec = Math.max(0, Math.floor((nowMs - (order.created_ms || nowMs)) / 1000));
            const mins = Math.floor(elapsedSec / 60);
            const mm = String(mins).padStart(2, '0');
            const ss = String(elapsedSec % 60).padStart(2, '0');
            const isTakeaway = order.order_type === 'takeaway';
            const isSangChill = order.order_type === 'sangchill';
            const timerColor = mins >= 15 ? 'text-red-400' : mins >= 8 ? 'text-amber-300' : 'text-[#E5C99B]';

            // Per-item completion calculation
            const totalItems = order.items.length;
            const doneSet = new Set(
              (order.done_item_indices || []).filter((i) => i >= 0 && i < totalItems)
            );
            const doneCount = order.status === 'ready' ? totalItems : doneSet.size;
            const remainingCount = Math.max(0, totalItems - doneCount);
            const isMultiItem = totalItems > 1;
            const progressPct = totalItems > 0 ? Math.round((doneCount / totalItems) * 100) : 0;

            // Detect if a newer queue already finished while this order is still cooking/pending
            const isOvertaken =
              (order.status === 'pending' || order.status === 'cooking') &&
              (order.created_ms || 0) > 0 &&
              latestFinishedOrderMs > (order.created_ms || 0);
            const hasBillReq = Boolean(billRequests[order.table_no]);

            // Lock closing a multi-dish order during cooking until all items are checked off
            const isLockedUntilComplete =
              order.status === 'cooking' && isMultiItem && remainingCount > 0;

            const actionMeta = {
              pending: {
                btn: 'เริ่มปรุง (Start)',
                next: 'cooking' as OrderStatus,
                cls: 'bg-[#C6A26B] text-[#11100F] hover:bg-[#D5B582]',
              },
              cooking: {
                btn: isLockedUntilComplete
                  ? `เหลืออีก ${remainingCount} จาน (ติ๊กให้ครบก่อนปิดคิว)`
                  : isTakeaway || isSangChill
                  ? `ครบทุกจาน (${doneCount}/${totalItems}) · พร้อมใส่ถุงรับ`
                  : `ครบทุกจาน (${doneCount}/${totalItems}) · พร้อมเสิร์ฟโต๊ะ`,
                next: 'ready' as OrderStatus,
                cls: isLockedUntilComplete
                  ? 'bg-[#26221E] text-[#9E968C] border border-[#3A332C] cursor-not-allowed'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500',
              },
              ready: {
                btn: isTakeaway || isSangChill ? 'ลูกค้ารับถุงแล้ว' : 'เสิร์ฟครบถึงโต๊ะแล้ว',
                next: 'completed' as OrderStatus,
                cls: 'bg-[#2A2622] text-[#F5F1EB] border border-[#3E3832]',
              },
            }[order.status as 'pending' | 'cooking' | 'ready'];

            return (
              <article
                key={order.order_id}
                className={`bg-[#1C1A18] border rounded-2xl overflow-hidden flex flex-col ${
                  isOvertaken ? 'border-amber-500/60' : 'border-[#2E2A26]'
                }`}
              >
                {/* Header */}
                <div
                  className={`px-4 py-3 flex items-center justify-between ${
                    isSangChill
                      ? 'bg-emerald-800 text-white'
                      : isTakeaway
                      ? 'bg-amber-700 text-white'
                      : 'bg-sky-900/90 text-white border-b border-sky-700/40'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-base tabular">{order.queue_no}</span>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-black/30 font-semibold flex items-center gap-1">
                      {isSangChill ? (
                        <>
                          <ShoppingBag className="w-3 h-3" />
                          <span>แอปสั่งชิล · ใส่ถุง</span>
                        </>
                      ) : isTakeaway ? (
                        <>
                          <ShoppingBag className="w-3 h-3" />
                          <span>กลับบ้าน · ใส่ถุง</span>
                        </>
                      ) : (
                        <>
                          <UtensilsCrossed className="w-3 h-3" />
                          <span>ทานที่ร้าน · {getTableName(order.table_no)}</span>
                        </>
                      )}
                    </span>
                  </div>
                  <span className={`font-mono text-sm font-bold tabular flex items-center gap-1 ${timerColor}`}>
                    <Clock className="w-3.5 h-3.5" />
                    {mm}:{ss}
                  </span>
                </div>

                {/* Progress Strip & Overtaken / Check-Bill Alert */}
                {(isMultiItem || isOvertaken || hasBillReq) && (
                  <div className="px-4 pt-3 pb-1 space-y-1.5 bg-[#161412] border-b border-[#2A2622]">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                      <span className="font-semibold text-[#E5C99B] tabular">
                        เสร็จแล้ว {doneCount} / {totalItems} จาน
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {hasBillReq && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[11px] font-bold">
                            ลูกค้าขอเช็กบิลแล้ว
                          </span>
                        )}
                        {isOvertaken && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[11px] font-bold">
                            คิวหลังเสิร์ฟก่อนแล้ว · เร่งทำต่อ
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#2A2622] overflow-hidden">
                      <div
                        style={{ width: `${progressPct}%` }}
                        className="h-full bg-emerald-500 transition-all duration-200"
                      />
                    </div>
                  </div>
                )}

                {/* Per-Item Check-off List */}
                <div className="p-3.5 space-y-2 flex-1">
                  {order.items.map((item, idx) => {
                    const isItemDone = order.status === 'ready' || doneSet.has(idx);
                    return (
                      <button
                        key={`${order.order_id}-${idx}`}
                        type="button"
                        disabled={order.status === 'ready'}
                        onClick={() => onToggleOrderItemDone(order.order_id, idx)}
                        className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-start gap-2.5 pressable ${
                          isItemDone
                            ? 'bg-emerald-950/35 border-emerald-700/40'
                            : 'bg-[#151311] border-[#2E2A26] hover:border-[#C6A26B]/50'
                        }`}
                      >
                        <span className="mt-0.5 shrink-0">
                          {isItemDone ? (
                            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                          ) : (
                            <Circle className="w-5 h-5 text-[#756C63]" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-bold text-sm leading-snug ${
                                isItemDone ? 'line-through text-emerald-300/80' : 'text-[#F5F1EB]'
                              }`}
                            >
                              {item.qty}× {item.menu_name}
                            </span>
                            {isItemDone && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold shrink-0">
                                เสร็จแล้ว
                              </span>
                            )}
                          </div>
                          {item.selected_options.length > 0 && (
                            <div
                              className={`text-xs mt-0.5 ${
                                isItemDone ? 'text-[#756C63] line-through' : 'text-[#9E968C]'
                              }`}
                            >
                              {item.selected_options.join(' · ')}
                            </div>
                          )}
                          {item.note && (
                            <div className="mt-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
                              ! {item.note}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Action Footer (Protected by Partial-Serve Lock) */}
                <div className="p-3 border-t border-[#2E2A26] bg-[#161412]">
                  <button
                    type="button"
                    disabled={isLockedUntilComplete}
                    onClick={() => onUpdateStatus(order.order_id, actionMeta.next)}
                    className={`w-full py-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 pressable ${actionMeta.cls}`}
                  >
                    {isLockedUntilComplete && <Lock className="w-3.5 h-3.5 shrink-0" />}
                    <span>{actionMeta.btn}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Quick Sub-Option 86 Modal for Chef */}
      {quick86Open && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setQuick86Open(false)}
        >
          <div className="bg-[#1C1A18] border border-[#3A3124] w-full max-w-md rounded-2xl p-5 space-y-4 text-[#F5F1EB]">
            <div className="flex items-center justify-between border-b border-[#2E2A26] pb-3">
              <h3 className="font-bold text-base">แจ้งวัตถุดิบหมดหน้าเตา (Sub-Option 86)</h3>
              <button type="button" onClick={() => setQuick86Open(false)} className="p-1 text-[#9E968C]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {options
                .filter((o) => ['เนื้อสัตว์', 'ไข่'].includes(o.group_name))
                .map((o) => (
                  <button
                    key={o.option_id}
                    type="button"
                    onClick={() => onToggleOption(o.option_id, !o.is_available)}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between pressable ${
                      o.is_available
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-red-500/15 border-red-500/40 text-red-300 line-through'
                    }`}
                  >
                    <span>{o.label}</span>
                    <span>{o.is_available ? 'มีของ' : 'หมด'}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Undo / Recall Recently Closed Tickets Modal */}
      {undoOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setUndoOpen(false)}
        >
          <div className="bg-[#1C1A18] border border-[#3A3124] w-full max-w-md rounded-2xl p-5 space-y-4 text-[#F5F1EB]">
            <div className="flex items-center justify-between border-b border-[#2E2A26] pb-3">
              <div>
                <h3 className="font-bold text-base">คิวที่เพิ่งปิด (ดึงกลับเข้าจอครัว)</h3>
                <p className="text-xs text-[#9E968C]">กดดึงกลับได้ทันทีหากเผลอกดปิดบิลก่อนเสิร์ฟครบ</p>
              </div>
              <button type="button" onClick={() => setUndoOpen(false)} className="p-1 text-[#9E968C]">
                <X className="w-4 h-4" />
              </button>
            </div>

            {recentlyCompletedOrders.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#9E968C]">ยังไม่มีคิวที่ปิดไปล่าสุด</div>
            ) : (
              <div className="space-y-2.5 max-h-80 overflow-y-auto">
                {recentlyCompletedOrders.map((o) => (
                  <div
                    key={o.order_id}
                    className="p-3 rounded-xl bg-[#11100F] border border-[#2E2A26] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-sm tabular text-[#E5C99B]">
                        {o.queue_no} · {getTableName(o.table_no)}
                      </div>
                      <div className="text-xs text-[#9E968C] truncate">
                        {o.items.map((it) => `${it.qty}×${it.menu_name}`).join(', ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await onUpdateStatus(o.order_id, 'cooking');
                        setUndoOpen(false);
                      }}
                      className="px-3 py-2 rounded-lg bg-[#C6A26B] text-[#11100F] text-xs font-bold flex items-center gap-1 shrink-0 pressable"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>ดึงกลับ</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

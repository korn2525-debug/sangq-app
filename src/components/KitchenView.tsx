import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Clock, Flame, ShoppingBag, SlidersHorizontal, UtensilsCrossed, Volume2, VolumeX, X } from 'lucide-react';
import type { BusyMode, OptionItem, Order, OrderStatus, TableInfo } from '../types';
import { playKitchenChime, requestWakeLock } from '../utils/sound';

interface KitchenViewProps {
  orders: Order[];
  options: OptionItem[];
  tables: TableInfo[];
  busyMode: BusyMode;
  onChangeBusyMode: (mode: BusyMode) => Promise<void>;
  onToggleOption: (optionId: string, nextAvail: boolean) => Promise<void>;
  onUpdateStatus: (orderId: string, status: OrderStatus) => Promise<void>;
}

export const KitchenView: React.FC<KitchenViewProps> = ({
  orders,
  options,
  tables,
  busyMode,
  onChangeBusyMode,
  onToggleOption,
  onUpdateStatus,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundOn, setSoundOn] = useState(true);
  const [quick86Open, setQuick86Open] = useState(false);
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

  const batchCounts = useMemo(() => {
    const map: Record<string, number> = {};
    allActiveOrders
      .filter((o) => o.status !== 'ready')
      .forEach((o) => {
        o.items.forEach((it) => {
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

  const getTableName = (id: string) => tables.find((t) => t.table_id === id)?.table_name || id;

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Top KDS Header & Channel Filter */}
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
                  <span className="text-[#9E968C] mr-1">รวมรอปรุง:</span>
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

            const actionMeta = {
              pending: {
                btn: 'เริ่มปรุง (Start)',
                next: 'cooking' as OrderStatus,
                cls: 'bg-[#C6A26B] text-[#11100F] hover:bg-[#D5B582]',
              },
              cooking: {
                btn: isTakeaway || isSangChill ? 'ปรุงเสร็จ · พร้อมใส่ถุงรับ' : 'ปรุงเสร็จ · พร้อมเสิร์ฟโต๊ะ',
                next: 'ready' as OrderStatus,
                cls: 'bg-emerald-600 text-white hover:bg-emerald-500',
              },
              ready: {
                btn: isTakeaway || isSangChill ? 'ลูกค้ารับถุงแล้ว' : 'เสิร์ฟถึงโต๊ะแล้ว',
                next: 'completed' as OrderStatus,
                cls: 'bg-[#2A2622] text-[#F5F1EB] border border-[#3E3832]',
              },
            }[order.status as 'pending' | 'cooking' | 'ready'];

            return (
              <article
                key={order.order_id}
                className="bg-[#1C1A18] border border-[#2E2A26] rounded-2xl overflow-hidden flex flex-col"
              >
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

                <div className="p-4 space-y-3 flex-1">
                  {order.items.map((item, idx) => (
                    <div
                      key={`${order.order_id}-${idx}`}
                      className="pb-3 border-b border-[#2E2A26] last:border-0 last:pb-0"
                    >
                      <div className="font-bold text-base text-[#F5F1EB]">
                        {item.qty}× {item.menu_name}
                      </div>
                      {item.selected_options.length > 0 && (
                        <div className="text-xs text-[#9E968C] mt-0.5">
                          {item.selected_options.join(' · ')}
                        </div>
                      )}
                      {item.note && (
                        <div className="mt-2 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
                          ! {item.note}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="p-3 border-t border-[#2E2A26] bg-[#161412]">
                  <button
                    type="button"
                    onClick={() => onUpdateStatus(order.order_id, actionMeta.next)}
                    className={`w-full py-3 rounded-xl text-sm font-bold pressable ${actionMeta.cls}`}
                  >
                    {actionMeta.btn}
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
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Circle,
  Clock,
  Coffee,
  Flame,
  Lock,
  Pin,
  RotateCcw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  BillRequest,
  BusyMode,
  MenuItem,
  OptionItem,
  Order,
  OrderItem,
  OrderStatus,
  RunnerCall,
  TableInfo,
} from '../types';
import { playKitchenChime, playOverdueAlertChime, requestWakeLock } from '../utils/sound';

interface KitchenViewProps {
  orders: Order[];
  menus: MenuItem[];
  options: OptionItem[];
  tables: TableInfo[];
  busyMode: BusyMode;
  avgPrepMin: number;
  billRequests?: Record<string, BillRequest>;
  runnerCalls?: Record<string, RunnerCall>;
  rushOrderIds?: string[];
  serverDisconnected?: string | null;
  busyOrderIds?: Record<string, boolean>;
  onChangeBusyMode: (mode: BusyMode) => Promise<void>;
  onToggleMenu: (menuId: string, nextAvail: boolean) => Promise<void>;
  onToggleOption: (optionId: string, nextAvail: boolean) => Promise<void>;
  onToggleOrderItemDone: (orderId: string, itemIndex: number) => Promise<void>;
  onMarkOrderItemsDone: (orderId: string, itemIndices: number[]) => Promise<void>;
  onUpdateStatus: (orderId: string, status: OrderStatus) => Promise<void>;
  onToggleRushOrder: (orderId: string) => void;
  onCallRunner: (order: Order) => void;
}

interface BatchSummaryItem {
  key: string;
  label: string;
  count: number;
  isEgg: boolean;
  isDrink: boolean;
  orderIds: string[];
}

export const KitchenView: React.FC<KitchenViewProps> = ({
  orders,
  menus,
  options,
  tables,
  busyMode,
  avgPrepMin,
  billRequests = {},
  runnerCalls = {},
  rushOrderIds = [],
  serverDisconnected = null,
  busyOrderIds = {},
  onChangeBusyMode,
  onToggleMenu,
  onToggleOption,
  onToggleOrderItemDone,
  onMarkOrderItemsDone,
  onUpdateStatus,
  onToggleRushOrder,
  onCallRunner,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundOn, setSoundOn] = useState(true);
  const [overdueAlertOn, setOverdueAlertOn] = useState(true);
  const [quick86Open, setQuick86Open] = useState(false);
  const [quick86Tab, setQuick86Tab] = useState<'options' | 'foods' | 'drinks'>('options');
  const [quick86Search, setQuick86Search] = useState('');
  const [undoOpen, setUndoOpen] = useState(false);
  const [channelFilter, setChannelFilter] = useState<'all' | 'dine_in' | 'takeaway' | 'sangchill'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'cooking' | 'ready'>('all');
  const [stationFilter, setStationFilter] = useState<'all' | 'food' | 'drink'>('all');
  const [selectedBatchKey, setSelectedBatchKey] = useState<string | null>(null);
  const [confirmCompleteOrder, setConfirmCompleteOrder] = useState<Order | null>(null);

  const prevPendingRef = useRef<number>(0);
  const alertedOverdueIdsRef = useRef<Set<string>>(new Set());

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

  const drinkMenuLookup = useMemo(() => {
    const set = new Set<string>();
    menus.forEach((m) => {
      if (m.category === 'เครื่องดื่ม') {
        set.add(m.menu_id);
        set.add(m.name);
      }
    });
    return set;
  }, [menus]);

  const isDrinkItem = useCallback(
    (item: OrderItem): boolean =>
      drinkMenuLookup.has(item.menu_id) || drinkMenuLookup.has(item.menu_name),
    [drinkMenuLookup]
  );

  const meatLabels = useMemo(() => {
    const fromOpts = options.filter((o) => o.group_name === 'เนื้อสัตว์').map((o) => o.label);
    return new Set(fromOpts.length > 0 ? fromOpts : ['หมูสับ', 'สันคอหมู', 'สะโพกไก่', 'หมูกรอบ', 'กุ้ง/ทะเล']);
  }, [options]);

  const getItemBatchKey = useCallback(
    (item: OrderItem): string => {
      const meat = item.selected_options.find((opt) => meatLabels.has(opt));
      return meat ? `${item.menu_name} (${meat})` : item.menu_name;
    },
    [meatLabels]
  );

  const allActiveOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          ['pending', 'cooking', 'ready'].includes(o.status) &&
          !(o.order_type === 'sangchill' && o.status === 'pending')
      ),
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

  const pendingCount = allActiveOrders.filter((o) => o.status === 'pending').length;
  const cookingCount = allActiveOrders.filter((o) => o.status === 'cooking').length;
  const readyCount = allActiveOrders.filter((o) => o.status === 'ready').length;
  const dineInCount = allActiveOrders.filter((o) => o.order_type === 'dine_in').length;
  const takeawayCount = allActiveOrders.filter((o) => o.order_type === 'takeaway').length;
  const sangchillCount = allActiveOrders.filter((o) => o.order_type === 'sangchill').length;

  const overdueActiveOrders = useMemo(
    () =>
      allActiveOrders.filter((o) => {
        if (o.status === 'ready') return false;
        const mins = Math.floor(Math.max(0, nowMs - (o.created_ms || nowMs)) / 60000);
        return mins >= 15;
      }),
    [allActiveOrders, nowMs]
  );

  const overdueCount = overdueActiveOrders.length;

  // Audible chime for new orders
  useEffect(() => {
    if (soundOn && pendingCount > prevPendingRef.current) {
      playKitchenChime();
    }
    prevPendingRef.current = pendingCount;
  }, [pendingCount, soundOn]);

  // Distinct audible reminder when an active ticket hits >= 15 mins SLA
  useEffect(() => {
    const activeIds = new Set(allActiveOrders.map((o) => o.order_id));
    alertedOverdueIdsRef.current.forEach((id) => {
      if (!activeIds.has(id)) alertedOverdueIdsRef.current.delete(id);
    });

    let shouldRing = false;
    overdueActiveOrders.forEach((o) => {
      if (!alertedOverdueIdsRef.current.has(o.order_id)) {
        alertedOverdueIdsRef.current.add(o.order_id);
        shouldRing = true;
      }
    });
    if (shouldRing && soundOn && overdueAlertOn) {
      playOverdueAlertChime();
    }
  }, [allActiveOrders, overdueActiveOrders, soundOn, overdueAlertOn]);

  // Station counts across active tickets
  const foodStationCount = useMemo(
    () =>
      allActiveOrders.filter((o) => {
        const doneSet = new Set(o.done_item_indices || []);
        return o.items.some((it, idx) => !isDrinkItem(it) && (o.status === 'ready' || !doneSet.has(idx)));
      }).length,
    [allActiveOrders, isDrinkItem]
  );

  const drinkStationCount = useMemo(
    () =>
      allActiveOrders.filter((o) => {
        const doneSet = new Set(o.done_item_indices || []);
        return o.items.some((it, idx) => isDrinkItem(it) && (o.status === 'ready' || !doneSet.has(idx)));
      }).length,
    [allActiveOrders, isDrinkItem]
  );

  // Protein-aware Batch Counter (groups Menu + Main Meat, separates Eggs & Drinks, tappable to highlight/filter)
  const batchItems = useMemo<BatchSummaryItem[]>(() => {
    const map: Record<string, { label: string; count: number; isEgg: boolean; isDrink: boolean; orderIds: Set<string> }> =
      {};

    allActiveOrders
      .filter((o) => o.status !== 'ready')
      .forEach((o) => {
        const doneSet = new Set(o.done_item_indices || []);
        o.items.forEach((it, idx) => {
          if (doneSet.has(idx)) return;
          const drinkFlag = isDrinkItem(it);
          const batchKey = getItemBatchKey(it);

          if (!map[batchKey]) {
            map[batchKey] = {
              label: batchKey,
              count: 0,
              isEgg: false,
              isDrink: drinkFlag,
              orderIds: new Set<string>(),
            };
          }
          map[batchKey].count += it.qty;
          map[batchKey].orderIds.add(o.order_id);

          it.selected_options.forEach((opt) => {
            if (opt.includes('ไข่')) {
              const eggKey = `ไข่:${opt}`;
              if (!map[eggKey]) {
                map[eggKey] = {
                  label: opt,
                  count: 0,
                  isEgg: true,
                  isDrink: false,
                  orderIds: new Set<string>(),
                };
              }
              map[eggKey].count += it.qty;
              map[eggKey].orderIds.add(o.order_id);
            }
          });
        });
      });

    return Object.entries(map)
      .map(([key, val]) => ({
        key,
        label: val.label,
        count: val.count,
        isEgg: val.isEgg,
        isDrink: val.isDrink,
        orderIds: Array.from(val.orderIds),
      }))
      .sort((a, b) => {
        if (a.isDrink !== b.isDrink) return a.isDrink ? 1 : -1;
        if (a.isEgg !== b.isEgg) return a.isEgg ? 1 : -1;
        return b.count - a.count;
      });
  }, [allActiveOrders, getItemBatchKey, isDrinkItem]);

  const activeBatchFilter = useMemo(
    () => batchItems.find((b) => b.key === selectedBatchKey) || null,
    [batchItems, selectedBatchKey]
  );

  const rushSet = useMemo(() => new Set(rushOrderIds), [rushOrderIds]);

  const visibleOrders = useMemo(() => {
    const filtered = allActiveOrders.filter((o) => {
      if (channelFilter !== 'all' && o.order_type !== channelFilter) return false;
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (activeBatchFilter && !activeBatchFilter.orderIds.includes(o.order_id)) return false;

      if (stationFilter === 'food') {
        const hasFood = o.items.some((it) => !isDrinkItem(it));
        if (!hasFood) return false;
      } else if (stationFilter === 'drink') {
        const hasDrink = o.items.some((it) => isDrinkItem(it));
        if (!hasDrink) return false;
      }
      return true;
    });

    // Priority sort: Rush active tickets first -> pending/cooking FIFO -> ready pickup tickets
    return [...filtered].sort((a, b) => {
      const aReady = a.status === 'ready' ? 1 : 0;
      const bReady = b.status === 'ready' ? 1 : 0;
      if (aReady !== bReady) return aReady - bReady;

      const aRush = rushSet.has(a.order_id) ? 0 : 1;
      const bRush = rushSet.has(b.order_id) ? 0 : 1;
      if (aRush !== bRush) return aRush - bRush;

      return (a.created_ms || 0) - (b.created_ms || 0);
    });
  }, [allActiveOrders, channelFilter, statusFilter, stationFilter, activeBatchFilter, rushSet, isDrinkItem]);

  const soldOutCount = useMemo(
    () => menus.filter((m) => !m.is_available).length + options.filter((o) => !o.is_available).length,
    [menus, options]
  );

  const optionGroups = useMemo(() => {
    const groups: Record<string, OptionItem[]> = {};
    const q = quick86Search.trim().toLowerCase();
    options.forEach((o) => {
      if (q && !o.label.toLowerCase().includes(q) && !o.group_name.toLowerCase().includes(q)) return;
      if (!groups[o.group_name]) groups[o.group_name] = [];
      groups[o.group_name].push(o);
    });
    return Object.entries(groups);
  }, [options, quick86Search]);

  const filteredFoodMenus = useMemo(() => {
    const q = quick86Search.trim().toLowerCase();
    return menus.filter(
      (m) =>
        m.category !== 'เครื่องดื่ม' &&
        (!q || m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q))
    );
  }, [menus, quick86Search]);

  const filteredDrinkMenus = useMemo(() => {
    const q = quick86Search.trim().toLowerCase();
    return menus.filter(
      (m) => m.category === 'เครื่องดื่ม' && (!q || m.name.toLowerCase().includes(q))
    );
  }, [menus, quick86Search]);

  const getTableName = (id: string) => {
    const found = tables.find((t) => t.table_id === id);
    if (!found) return id;
    return found.zone && found.zone !== 'กลับบ้าน' ? `${found.zone} · ${found.table_name}` : found.table_name;
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Top KDS Header */}
      <div className="bg-[#1C1A18] border border-[#2E2A26] rounded-2xl p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-3">
          <div className="space-y-2.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Flame className="w-5 h-5 text-[#E5A95C]" />
              <h1 className="text-lg font-bold text-[#F5F1EB]">จอหน้าเตา · Dark KDS (iPad)</h1>

              <button
                type="button"
                onClick={() => {
                  const next = !soundOn;
                  setSoundOn(next);
                  if (next) playKitchenChime();
                }}
                className="text-xs px-2.5 py-1 rounded-full bg-[#2A2520] text-[#DFC08D] border border-[#3F372E] flex items-center gap-1.5 pressable"
              >
                {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{soundOn ? 'เสียงเปิด' : 'เสียงปิด'}</span>
              </button>

              {soundOn && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !overdueAlertOn;
                    setOverdueAlertOn(next);
                    if (next) playOverdueAlertChime();
                  }}
                  className={`text-xs px-2.5 py-1 rounded-full border flex items-center gap-1.5 pressable ${
                    overdueAlertOn
                      ? 'bg-red-950/50 text-red-200 border-red-500/40'
                      : 'bg-[#1A1816] text-[#9E968C] border-[#2E2A26]'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>{overdueAlertOn ? 'เตือนคิวช้า >15น.' : 'ปิดเตือนคิวช้า'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setQuick86Open((v) => !v)}
                className={`text-xs px-2.5 py-1 rounded-full border flex items-center gap-1.5 pressable ${
                  soldOutCount > 0
                    ? 'bg-red-950/60 text-red-200 border-red-500/50'
                    : 'bg-[#2A2520] text-amber-300 border-amber-500/30'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>แจ้งของหมด (86)</span>
                {soldOutCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-white text-[10px] font-bold tabular">
                    {soldOutCount}
                  </span>
                )}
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

            {/* Protein-Aware Tappable All-Day Batch Summary */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {batchItems.length > 0 ? (
                <>
                  <span className="text-[#9E968C] mr-0.5">รวมยอดค้างผัด (แตะเพื่อไฮไลต์บิล):</span>
                  {batchItems.map((b) => {
                    const isSelected = selectedBatchKey === b.key;
                    return (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() => setSelectedBatchKey((curr) => (curr === b.key ? null : b.key))}
                        className={`px-2.5 py-1 rounded-lg font-semibold tabular flex items-center gap-1 border transition-colors pressable ${
                          isSelected
                            ? 'bg-amber-500 text-[#11100F] border-amber-300'
                            : b.isEgg
                            ? 'bg-[#251E16] border-amber-500/30 text-amber-200 hover:border-amber-400'
                            : b.isDrink
                            ? 'bg-[#13202A] border-sky-500/30 text-sky-200 hover:border-sky-400'
                            : 'bg-[#11100F] border-[#2E2A26] text-[#F5F1EB] hover:border-[#C6A26B]'
                        }`}
                      >
                        {b.isEgg && <span>🍳</span>}
                        {b.isDrink && <Coffee className="w-3 h-3 text-sky-300" />}
                        <span>
                          {b.label} ×{b.count}
                        </span>
                      </button>
                    );
                  })}
                  {activeBatchFilter && (
                    <button
                      type="button"
                      onClick={() => setSelectedBatchKey(null)}
                      className="px-2 py-1 rounded-lg bg-[#2A2520] text-[#E5C99B] border border-[#3F372E] text-[11px] font-semibold flex items-center gap-1 pressable"
                    >
                      <X className="w-3 h-3" />
                      <span>ล้างตัวกรอง</span>
                    </button>
                  )}
                </>
              ) : (
                <span className="text-[#9E968C]">เคลียร์คิวหน้าเตาครบทุกจานแล้ว</span>
              )}
            </div>
          </div>

          {/* Clickable Status KPI Cards + Speed KPI */}
          <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
            <button
              type="button"
              onClick={() => setStatusFilter((s) => (s === 'pending' ? 'all' : 'pending'))}
              className={`px-3.5 py-2 rounded-xl border text-center min-w-[68px] pressable transition-colors ${
                statusFilter === 'pending'
                  ? 'bg-[#2B2318] border-[#E5A95C]'
                  : 'bg-[#11100F] border-[#2E2A26] hover:border-[#4A3F33]'
              }`}
            >
              <div className="text-[#9E968C]">รอผัด</div>
              <div className="text-base font-bold text-[#E5A95C] tabular">{pendingCount}</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((s) => (s === 'cooking' ? 'all' : 'cooking'))}
              className={`px-3.5 py-2 rounded-xl border text-center min-w-[68px] pressable transition-colors ${
                statusFilter === 'cooking'
                  ? 'bg-amber-950/60 border-amber-400'
                  : 'bg-[#11100F] border-[#2E2A26] hover:border-[#4A3F33]'
              }`}
            >
              <div className="text-[#9E968C]">กำลังผัด</div>
              <div className="text-base font-bold text-amber-400 tabular">{cookingCount}</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((s) => (s === 'ready' ? 'all' : 'ready'))}
              className={`px-3.5 py-2 rounded-xl border text-center min-w-[68px] pressable transition-colors ${
                statusFilter === 'ready'
                  ? 'bg-emerald-950/60 border-emerald-400'
                  : 'bg-[#11100F] border-[#2E2A26] hover:border-[#4A3F33]'
              }`}
            >
              <div className="text-[#9E968C]">พร้อมเสิร์ฟ</div>
              <div className="text-base font-bold text-emerald-400 tabular">{readyCount}</div>
            </button>

            <div
              className={`px-3.5 py-2 rounded-xl border text-center min-w-[74px] ${
                overdueCount > 0 ? 'bg-red-950/60 border-red-500/70' : 'bg-[#11100F] border-[#2E2A26]'
              }`}
            >
              <div className={overdueCount > 0 ? 'text-red-300' : 'text-[#9E968C]'}>ช้า &gt;15น.</div>
              <div className={`text-base font-bold tabular ${overdueCount > 0 ? 'text-red-400' : 'text-[#9E968C]'}`}>
                {overdueCount}
              </div>
            </div>

            <div className="px-3.5 py-2 rounded-xl bg-[#11100F] border border-[#2E2A26] text-center min-w-[74px]">
              <div className="text-[#9E968C]">เฉลี่ย/คิว</div>
              <div className="text-base font-bold text-[#DFC08D] tabular">~{avgPrepMin}น.</div>
            </div>
          </div>
        </div>

        {/* Channel + Status + Station Filter Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-3 border-t border-[#2E2A26]">
          {/* Channel Filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setChannelFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold pressable ${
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
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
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
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
                channelFilter === 'takeaway'
                  ? 'bg-amber-600 text-white'
                  : 'bg-[#11100F] border border-[#2E2A26] text-[#9E968C]'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>กลับบ้าน ({takeawayCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setChannelFilter('sangchill')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
                channelFilter === 'sangchill'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-[#11100F] border border-[#2E2A26] text-[#9E968C]'
              }`}
            >
              <span>แอปสั่งชิล ({sangchillCount})</span>
            </button>
          </div>

          {/* Station + Status Filter */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center p-0.5 rounded-xl bg-[#11100F] border border-[#2E2A26] text-xs">
              {(
                [
                  { id: 'all', label: 'ทุกสเตชัน' },
                  { id: 'food', label: `🍳 หน้าเตา (${foodStationCount})` },
                  { id: 'drink', label: `🥤 บาร์น้ำ (${drinkStationCount})` },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStationFilter(st.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold pressable ${
                    stationFilter === st.id ? 'bg-[#2E2A26] text-[#E5C99B]' : 'text-[#9E968C]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="flex items-center p-0.5 rounded-xl bg-[#11100F] border border-[#2E2A26] text-xs">
              {(
                [
                  { id: 'all', label: 'ทุกสถานะ' },
                  { id: 'pending', label: `รอผัด (${pendingCount})` },
                  { id: 'cooking', label: `กำลังผัด (${cookingCount})` },
                  { id: 'ready', label: `พร้อมเสิร์ฟ (${readyCount})` },
                ] as const
              ).map((sf) => (
                <button
                  key={sf.id}
                  type="button"
                  onClick={() => setStatusFilter(sf.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold pressable ${
                    statusFilter === sf.id ? 'bg-[#C6A26B] text-[#11100F]' : 'text-[#9E968C]'
                  }`}
                >
                  {sf.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Ticket Grid */}
      {visibleOrders.length === 0 ? (
        <div className="bg-[#1C1A18] border border-[#2E2A26] rounded-2xl p-12 text-center space-y-2 text-sm text-[#9E968C]">
          <div>ไม่มีคิวค้างในตัวกรองที่เลือก</div>
          {(channelFilter !== 'all' || statusFilter !== 'all' || stationFilter !== 'all' || selectedBatchKey) && (
            <button
              type="button"
              onClick={() => {
                setChannelFilter('all');
                setStatusFilter('all');
                setStationFilter('all');
                setSelectedBatchKey(null);
              }}
              className="px-4 py-1.5 rounded-full bg-[#2A2520] text-[#E5C99B] border border-[#3F372E] text-xs font-semibold pressable"
            >
              แสดงคิวทั้งหมด
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
          {visibleOrders.map((order) => {
            const elapsedSec = Math.max(0, Math.floor((nowMs - (order.created_ms || nowMs)) / 1000));
            const mins = Math.floor(elapsedSec / 60);
            const mm = String(mins).padStart(2, '0');
            const ss = String(elapsedSec % 60).padStart(2, '0');
            const isTakeaway = order.order_type === 'takeaway';
            const isSangChill = order.order_type === 'sangchill';
            const isReady = order.status === 'ready';
            const isOverdue = !isReady && mins >= 15;
            const isRush = rushSet.has(order.order_id);
            const hasRunnerCall = Boolean(runnerCalls[order.order_id]);
            const timerColor = isReady
              ? 'text-emerald-200'
              : mins >= 15
              ? 'text-red-300'
              : mins >= 8
              ? 'text-amber-300'
              : 'text-[#E5C99B]';

            // Per-item completion calculation
            const totalItems = order.items.length;
            const doneSet = new Set(
              (order.done_item_indices || []).filter((i) => i >= 0 && i < totalItems)
            );
            const doneCount = isReady ? totalItems : doneSet.size;
            const remainingCount = Math.max(0, totalItems - doneCount);
            const isMultiItem = totalItems > 1;
            const progressPct = totalItems > 0 ? Math.round((doneCount / totalItems) * 100) : 0;

            // Station item splits
            const drinkIndices = order.items
              .map((it, i) => (isDrinkItem(it) ? i : -1))
              .filter((i) => i >= 0);
            const uncheckedDrinkIndices = drinkIndices.filter((i) => !doneSet.has(i));
            const foodIndices = order.items
              .map((it, i) => (!isDrinkItem(it) ? i : -1))
              .filter((i) => i >= 0);
            const uncheckedFoodIndices = foodIndices.filter((i) => !doneSet.has(i));

            // Detect if a newer queue already finished while this order is still cooking/pending
            const isOvertaken =
              (order.status === 'pending' || order.status === 'cooking') &&
              (order.created_ms || 0) > 0 &&
              latestFinishedOrderMs > (order.created_ms || 0);
            const isPrepaidPickup = order.payment_status === 'paid' && (isTakeaway || isSangChill);
            const isUnpaidCounterPickup =
              order.payment_status === 'unpaid' &&
              (isTakeaway || (isSangChill && order.delivery_channel !== 'village_rider'));
            const isReadyAwaitingCashier = isReady && isUnpaidCounterPickup;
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
                btn: isReadyAwaitingCashier
                  ? `รอแคชเชียร์รับเงิน ฿${order.total_price} (ปิดคิวอัตโนมัติ)`
                  : isSangChill
                  ? order.delivery_channel === 'village_rider'
                    ? 'ส่งมอบถุงให้ไรเดอร์แล้ว'
                    : order.delivery_channel === 'shop_self'
                    ? 'ร้านรับถุงออกส่งแล้ว'
                    : 'ลูกค้ารับถุงแล้ว'
                  : isTakeaway
                  ? 'ลูกค้ารับถุงแล้ว'
                  : 'เสิร์ฟครบถึงโต๊ะแล้ว',
                next: 'completed' as OrderStatus,
                cls: isReadyAwaitingCashier
                  ? 'bg-[#26221E] text-amber-200 border border-amber-500/40 cursor-not-allowed'
                  : 'bg-emerald-700 hover:bg-emerald-600 text-white',
              },
            }[order.status as 'pending' | 'cooking' | 'ready'];

            return (
              <article
                key={order.order_id}
                className={`bg-[#1C1A18] border rounded-2xl overflow-hidden flex flex-col transition-all ${
                  isRush
                    ? 'border-rose-500 ring-2 ring-rose-500/40'
                    : isOverdue
                    ? 'border-red-500/80 ring-1 ring-red-500/40'
                    : isOvertaken
                    ? 'border-amber-500/60'
                    : isReady
                    ? 'border-emerald-600/50'
                    : 'border-[#2E2A26]'
                }`}
              >
                {/* Header */}
                <div
                  className={`px-4 py-3 flex items-center justify-between gap-2 ${
                    isReady
                      ? 'bg-emerald-900/90 text-white border-b border-emerald-700/50'
                      : isSangChill
                      ? 'bg-emerald-800 text-white'
                      : isTakeaway
                      ? 'bg-amber-700 text-white'
                      : 'bg-sky-900/90 text-white border-b border-sky-700/40'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-base tabular shrink-0">{order.queue_no}</span>
                    {order.external_order_id && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-black/40 font-mono font-bold tracking-tight shrink-0">
                        #{order.external_order_id.replace(/^#/, '')}
                      </span>
                    )}
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-black/30 font-semibold flex items-center gap-1 truncate">
                      {isSangChill ? (
                        <>
                          <ShoppingBag className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {order.delivery_channel === 'village_rider'
                              ? 'สั่งชิล · ไรเดอร์มารับ'
                              : order.delivery_channel === 'shop_self'
                              ? 'สั่งชิล · ร้านส่งเอง'
                              : order.delivery_channel === 'pickup'
                              ? 'สั่งชิล · ลูกค้ารับเอง'
                              : 'แอปสั่งชิล · ใส่ถุง'}
                          </span>
                        </>
                      ) : isTakeaway ? (
                        <>
                          <ShoppingBag className="w-3 h-3 shrink-0" />
                          <span className="truncate">กลับบ้าน · ใส่ถุง</span>
                        </>
                      ) : (
                        <>
                          <UtensilsCrossed className="w-3 h-3 shrink-0" />
                          <span className="truncate">{getTableName(order.table_no)}</span>
                        </>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isReady && (
                      <button
                        type="button"
                        onClick={() => onToggleRushOrder(order.order_id)}
                        title={isRush ? 'เอาหมุดคิวด่วนออก' : 'ปักหมุดคิวด่วนขึ้นบนสุด'}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 pressable ${
                          isRush
                            ? 'bg-rose-600 text-white shadow-sm'
                            : 'bg-black/30 text-white/80 hover:bg-black/50'
                        }`}
                      >
                        <Pin className="w-3 h-3" />
                        <span>{isRush ? 'ด่วน' : 'ปักหมุด'}</span>
                      </button>
                    )}
                    <span
                      className={`font-mono text-sm font-bold tabular flex items-center gap-1 px-2 py-0.5 rounded-lg ${
                        isOverdue ? 'bg-red-950/70' : 'bg-black/20'
                      } ${timerColor}`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {mm}:{ss}
                    </span>
                  </div>
                </div>

                {/* Rush / Overdue / Overtaken / Prepaid / Check-Bill / Progress Strip */}
                {(isMultiItem || isRush || isOverdue || isOvertaken || hasBillReq || isPrepaidPickup || isUnpaidCounterPickup || isReady) && (
                  <div className="px-4 pt-2.5 pb-2 space-y-1.5 bg-[#161412] border-b border-[#2A2622]">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                      <span className="font-semibold text-[#E5C99B] tabular">
                        {isReady
                          ? `พร้อมเสิร์ฟครบ ${totalItems} จานแล้ว`
                          : `เสร็จแล้ว ${doneCount} / ${totalItems} จาน`}
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {isPrepaidPickup && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-600/25 text-emerald-300 border border-emerald-500/50 text-[11px] font-bold">
                            ✓ ชำระแล้ว (Prepaid)
                          </span>
                        )}
                        {isUnpaidCounterPickup && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/25 text-amber-200 border border-amber-400/50 text-[11px] font-bold">
                            💵 ยังไม่ชำระ ฿{order.total_price} · รอแคชเชียร์
                          </span>
                        )}
                        {isRush && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-600/25 text-rose-300 border border-rose-500/50 text-[11px] font-bold flex items-center gap-1">
                            <Zap className="w-3 h-3" />
                            คิวด่วนพิเศษ (RUSH)
                          </span>
                        )}
                        {isOverdue && (
                          <span className="px-2 py-0.5 rounded-full bg-red-600/25 text-red-300 border border-red-500/50 text-[11px] font-bold animate-pulse">
                            🔥 เกิน {mins} นาที
                          </span>
                        )}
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
                    {isMultiItem && (
                      <div className="h-1.5 rounded-full bg-[#2A2622] overflow-hidden">
                        <div
                          style={{ width: `${progressPct}%` }}
                          className="h-full bg-emerald-500 transition-all duration-200"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Station Quick Bar (Drink shortcut or Food-done notice) */}
                {!isReady && (uncheckedDrinkIndices.length > 0 || (stationFilter === 'food' && uncheckedFoodIndices.length === 0)) && (
                  <div className="px-3.5 pt-2.5 flex flex-wrap items-center justify-between gap-2">
                    {stationFilter === 'food' && uncheckedFoodIndices.length === 0 && (
                      <span className="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-700/40 text-emerald-300 font-semibold">
                        🍳 งานหน้าเตาครบแล้ว (รอโซนน้ำ)
                      </span>
                    )}
                    {uncheckedDrinkIndices.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onMarkOrderItemsDone(order.order_id, uncheckedDrinkIndices)}
                        className="ml-auto px-2.5 py-1 rounded-lg bg-sky-950/70 hover:bg-sky-900/80 border border-sky-500/40 text-sky-200 text-[11px] font-bold flex items-center gap-1.5 pressable"
                      >
                        <Coffee className="w-3.5 h-3.5 text-sky-300" />
                        <span>✓ เสิร์ฟน้ำครบ ({uncheckedDrinkIndices.length})</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Per-Item Check-off List */}
                <div className="p-3.5 space-y-2 flex-1">
                  {order.items.map((item, idx) => {
                    const isItemDone = isReady || doneSet.has(idx);
                    const drinkFlag = isDrinkItem(item);
                    const itemBatchKey = getItemBatchKey(item);
                    const matchesSelectedBatch =
                      Boolean(selectedBatchKey) &&
                      (selectedBatchKey === itemBatchKey ||
                        (selectedBatchKey?.startsWith('ไข่:') &&
                          item.selected_options.includes(selectedBatchKey.slice(4))));
                    const dimmedByStation =
                      (stationFilter === 'food' && drinkFlag) ||
                      (stationFilter === 'drink' && !drinkFlag);

                    return (
                      <button
                        key={`${order.order_id}-${idx}`}
                        type="button"
                        disabled={isReady}
                        onClick={() => onToggleOrderItemDone(order.order_id, idx)}
                        className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-start gap-2.5 pressable ${
                          matchesSelectedBatch
                            ? 'bg-amber-950/45 border-amber-400 ring-1 ring-amber-400/70'
                            : isItemDone
                            ? 'bg-emerald-950/35 border-emerald-700/40'
                            : drinkFlag
                            ? 'bg-[#121920] border-sky-900/50 hover:border-sky-500/60'
                            : 'bg-[#151311] border-[#2E2A26] hover:border-[#C6A26B]/50'
                        } ${dimmedByStation ? 'opacity-45' : ''}`}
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
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                  drinkFlag
                                    ? 'bg-sky-500/20 text-sky-300'
                                    : 'bg-amber-500/15 text-[#E5C99B]'
                                }`}
                              >
                                {drinkFlag ? '🥤 น้ำ' : '🍳 เตา'}
                              </span>
                              {isItemDone && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold">
                                  เสร็จแล้ว
                                </span>
                              )}
                            </div>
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

                {/* Action Footer (Protected by Partial-Serve Lock + Ready Revert + Runner Call + Offline/Busy Lock + 2-Step Complete Confirm) */}
                <div className="p-3 border-t border-[#2E2A26] bg-[#161412] space-y-2">
                  {(() => {
                    const isOrderBusy = Boolean(busyOrderIds[order.order_id]);
                    const isServerBlocked = Boolean(serverDisconnected);
                    const isPrimaryDisabled =
                      isLockedUntilComplete || isReadyAwaitingCashier || isOrderBusy || isServerBlocked;
                    return (
                      <>
                        {isReady && (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={isOrderBusy || isServerBlocked}
                              onClick={() => onUpdateStatus(order.order_id, 'cooking')}
                              className="py-2 px-2.5 rounded-xl bg-[#26221E] hover:bg-[#332D27] border border-[#3E3832] text-[#E5C99B] text-xs font-bold flex items-center justify-center gap-1.5 pressable disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                              <span>↩ ย้อนกำลังปรุง</span>
                            </button>

                            <button
                              type="button"
                              disabled={isOrderBusy || isServerBlocked}
                              onClick={() => onCallRunner(order)}
                              className={`py-2 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 pressable disabled:opacity-45 disabled:cursor-not-allowed ${
                                hasRunnerCall
                                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                                  : 'bg-[#25211D] hover:bg-[#302A25] border-[#C6A26B]/50 text-[#FAF7F2]'
                              }`}
                            >
                              <BellRing className={`w-3.5 h-3.5 shrink-0 ${hasRunnerCall ? 'animate-bounce' : ''}`} />
                              <span>{hasRunnerCall ? 'เรียกเสิร์ฟซ้ำ' : '🔔 เรียกเสิร์ฟ'}</span>
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={isPrimaryDisabled}
                          onClick={() => {
                            if (actionMeta.next === 'completed') {
                              setConfirmCompleteOrder(order);
                            } else {
                              onUpdateStatus(order.order_id, actionMeta.next);
                            }
                          }}
                          className={`w-full py-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 pressable disabled:opacity-50 disabled:cursor-not-allowed ${actionMeta.cls}`}
                        >
                          {(isLockedUntilComplete || isReadyAwaitingCashier || isServerBlocked) && (
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>
                            {isOrderBusy
                              ? 'กำลังบันทึก...'
                              : isServerBlocked
                              ? 'ขาดการเชื่อมต่อเซิร์ฟเวอร์'
                              : actionMeta.btn}
                          </span>
                        </button>
                      </>
                    );
                  })()}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 2-Step Confirmation Modal before marking Completed (Delivered) */}
      {confirmCompleteOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setConfirmCompleteOrder(null)}
        >
          <div className="bg-[#1C1A18] border border-emerald-500/40 w-full max-w-sm rounded-2xl p-5 space-y-4 text-[#F5F1EB] shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-base text-emerald-300">ยืนยันส่งมอบคิว {confirmCompleteOrder.queue_no}?</h3>
                <p className="text-xs text-[#9E968C] mt-1">
                  ตรวจสอบให้แน่ใจว่าส่งมอบถึงมือลูกค้า/ไรเดอร์จริงแล้วก่อนปิดคิว
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmCompleteOrder(null)}
                className="p-1 text-[#9E968C] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[#141210] border border-[#2E2A26] p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#9E968C]">ช่องทาง</span>
                <span className="font-bold">
                  {confirmCompleteOrder.order_type === 'sangchill'
                    ? `แอปสั่งชิล${confirmCompleteOrder.external_order_id ? ` (#${confirmCompleteOrder.external_order_id.replace(/^#/, '')})` : ''}`
                    : confirmCompleteOrder.order_type === 'takeaway'
                    ? 'กลับบ้าน'
                    : getTableName(confirmCompleteOrder.table_no)}
                </span>
              </div>
              {(confirmCompleteOrder.customer_name || confirmCompleteOrder.delivery_address) && (
                <div className="flex justify-between gap-2">
                  <span className="text-[#9E968C]">ลูกค้า/ที่อยู่</span>
                  <span className="font-bold text-right">
                    {[confirmCompleteOrder.customer_name, confirmCompleteOrder.delivery_address].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#9E968C]">จำนวนอาหาร</span>
                <span className="font-bold">
                  {confirmCompleteOrder.items.reduce((s, it) => s + it.qty, 0)} ชิ้น ({confirmCompleteOrder.items.length} รายการ)
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmCompleteOrder(null)}
                className="py-2.5 rounded-xl bg-[#26221E] border border-[#3E3832] text-xs font-bold text-[#F5F1EB] pressable"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={Boolean(serverDisconnected) || Boolean(busyOrderIds[confirmCompleteOrder.order_id])}
                onClick={async () => {
                  const target = confirmCompleteOrder;
                  setConfirmCompleteOrder(null);
                  await onUpdateStatus(target.order_id, 'completed');
                }}
                className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white pressable disabled:opacity-50"
              >
                ยืนยันส่งมอบแล้ว ✓
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full Kitchen 86 Modal (Options + Food Menus + Drinks) */}
      {quick86Open && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setQuick86Open(false)}
        >
          <div className="bg-[#1C1A18] border border-[#3A3124] w-full max-w-lg rounded-2xl p-5 space-y-4 text-[#F5F1EB]">
            <div className="flex items-center justify-between border-b border-[#2E2A26] pb-3">
              <div>
                <h3 className="font-bold text-base">แจ้งของหมดหน้าเตา (86 Mode ครบชุด)</h3>
                <p className="text-xs text-[#9E968C]">ปิด/เปิดได้ทั้งวัตถุดิบ เมนูอาหาร และเครื่องดื่ม ซิงก์ทันทีทุกหน้าจอ</p>
              </div>
              <button type="button" onClick={() => setQuick86Open(false)} className="p-1 text-[#9E968C]">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search + 3 Tabs */}
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-[#9E968C] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={quick86Search}
                  onChange={(e) => setQuick86Search(e.target.value)}
                  placeholder="ค้นหาวัตถุดิบ เมนูอาหาร หรือเครื่องดื่ม..."
                  className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#11100F] border border-[#2E2A26] text-xs text-[#F5F1EB] placeholder-[#756C63] focus:outline-none focus:border-[#C6A26B]"
                />
                {quick86Search && (
                  <button
                    type="button"
                    onClick={() => setQuick86Search('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9E968C]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#11100F] border border-[#2E2A26] text-xs">
                <button
                  type="button"
                  onClick={() => setQuick86Tab('options')}
                  className={`py-2 rounded-lg font-bold pressable ${
                    quick86Tab === 'options' ? 'bg-[#C6A26B] text-[#11100F]' : 'text-[#9E968C]'
                  }`}
                >
                  วัตถุดิบ ({options.filter((o) => !o.is_available).length}/{options.length})
                </button>
                <button
                  type="button"
                  onClick={() => setQuick86Tab('foods')}
                  className={`py-2 rounded-lg font-bold pressable ${
                    quick86Tab === 'foods' ? 'bg-[#C6A26B] text-[#11100F]' : 'text-[#9E968C]'
                  }`}
                >
                  เมนูอาหาร ({menus.filter((m) => m.category !== 'เครื่องดื่ม' && !m.is_available).length}/
                  {menus.filter((m) => m.category !== 'เครื่องดื่ม').length})
                </button>
                <button
                  type="button"
                  onClick={() => setQuick86Tab('drinks')}
                  className={`py-2 rounded-lg font-bold pressable ${
                    quick86Tab === 'drinks' ? 'bg-[#C6A26B] text-[#11100F]' : 'text-[#9E968C]'
                  }`}
                >
                  เครื่องดื่ม ({menus.filter((m) => m.category === 'เครื่องดื่ม' && !m.is_available).length}/
                  {menus.filter((m) => m.category === 'เครื่องดื่ม').length})
                </button>
              </div>
            </div>

            <div className="max-h-80 overflow-y-auto space-y-4 pr-1">
              {quick86Tab === 'options' &&
                (optionGroups.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#9E968C]">ไม่พบวัตถุดิบที่ค้นหา</div>
                ) : (
                  optionGroups.map(([groupName, groupOpts]) => (
                    <div key={groupName} className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#E5C99B]">
                        {groupName}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {groupOpts.map((o) => (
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
                            <span className="truncate">{o.label}</span>
                            <span className="shrink-0 ml-1">{o.is_available ? 'มีของ' : 'หมด'}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                ))}

              {quick86Tab === 'foods' &&
                (filteredFoodMenus.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#9E968C]">ไม่พบเมนูอาหารที่ค้นหา</div>
                ) : (
                  <div className="space-y-2">
                    {filteredFoodMenus.map((m) => (
                      <button
                        key={m.menu_id}
                        type="button"
                        onClick={() => onToggleMenu(m.menu_id, !m.is_available)}
                        className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-3 pressable ${
                          m.is_available
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                            : 'bg-red-500/15 border-red-500/40 text-red-300'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 text-left">
                          <img
                            src={m.image_url}
                            alt={m.name}
                            className={`w-9 h-9 rounded-lg object-cover shrink-0 ${
                              !m.is_available ? 'grayscale opacity-60' : ''
                            }`}
                          />
                          <div className="min-w-0">
                            <div className={`truncate ${!m.is_available ? 'line-through' : ''}`}>{m.name}</div>
                            <div className="text-[11px] font-normal text-[#9E968C]">
                              {m.category} · ฿{m.base_price}
                            </div>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-black/25 shrink-0">
                          {m.is_available ? 'เปิดขาย' : 'หมดชั่วคราว'}
                        </span>
                      </button>
                    ))}
                  </div>
                ))}

              {quick86Tab === 'drinks' &&
                (filteredDrinkMenus.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#9E968C]">ไม่พบเครื่องดื่มที่ค้นหา</div>
                ) : (
                  <div className="space-y-2">
                    {filteredDrinkMenus.map((m) => (
                      <button
                        key={m.menu_id}
                        type="button"
                        onClick={() => onToggleMenu(m.menu_id, !m.is_available)}
                        className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-3 pressable ${
                          m.is_available
                            ? 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                            : 'bg-red-500/15 border-red-500/40 text-red-300'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 text-left">
                          <img
                            src={m.image_url}
                            alt={m.name}
                            className={`w-9 h-9 rounded-lg object-cover shrink-0 ${
                              !m.is_available ? 'grayscale opacity-60' : ''
                            }`}
                          />
                          <div className="min-w-0">
                            <div className={`truncate ${!m.is_available ? 'line-through' : ''}`}>{m.name}</div>
                            <div className="text-[11px] font-normal text-[#9E968C]">฿{m.base_price}</div>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-black/25 shrink-0">
                          {m.is_available ? 'เปิดขาย' : 'หมดชั่วคราว'}
                        </span>
                      </button>
                    ))}
                  </div>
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

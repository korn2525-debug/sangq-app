import React, { useMemo, useState } from 'react';
import {
  Ban,
  BellRing,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  TrendingUp,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  BillRequest,
  ComboSet,
  MenuItem,
  OptionItem,
  Order,
  RunnerCall,
  ServiceRequest,
  ShopSettings,
  TableInfo,
  TableSessionMeta,
} from '../types';
import { getApiUrl, isLiveApiConnected, setApiUrl } from '../services/api';

interface AdminViewProps {
  menus: MenuItem[];
  combos: ComboSet[];
  options: OptionItem[];
  orders: Order[];
  tables: TableInfo[];
  tableMeta?: Record<string, TableSessionMeta>;
  settings: ShopSettings;
  avgPrepMin: number;
  billRequests?: Record<string, BillRequest>;
  serviceRequests?: Record<string, ServiceRequest>;
  runnerCalls?: Record<string, RunnerCall>;
  rushOrderIds?: string[];
  requireTableCode: boolean;
  requirePrepayTakeaway: boolean;
  onToggleRequireTableCode: () => void;
  onToggleRequirePrepayTakeaway: () => void;
  onToggleMenu: (menuId: string, nextAvail: boolean) => Promise<void>;
  onToggleOption: (optionId: string, nextAvail: boolean) => Promise<void>;
  onAddMenu: (menu: MenuItem) => void;
  onToggleCombo: (comboId: string) => void;
  onSimulateSangChillOrder: () => Promise<void>;
  onReconnectApi: () => Promise<void>;
}

export const AdminView: React.FC<AdminViewProps> = ({
  menus,
  combos,
  options,
  orders,
  tables,
  tableMeta = {},
  settings,
  avgPrepMin,
  billRequests = {},
  serviceRequests = {},
  runnerCalls = {},
  rushOrderIds = [],
  requireTableCode,
  requirePrepayTakeaway,
  onToggleRequireTableCode,
  onToggleRequirePrepayTakeaway,
  onToggleMenu,
  onToggleOption,
  onAddMenu,
  onToggleCombo,
  onSimulateSangChillOrder,
  onReconnectApi,
}) => {
  const [urlInput, setUrlInput] = useState(getApiUrl());
  const [savingUrl, setSavingUrl] = useState(false);
  const [dateScope, setDateScope] = useState<'today' | 'all'>('today');
  const [logFilter, setLogFilter] = useState<'all' | 'dine_in' | 'takeaway' | 'sangchill' | 'cancelled'>('all');
  const [foodCostPct, setFoodCostPct] = useState<number>(42);
  const menuCategories = useMemo(() => {
    const cats = Array.from(new Set(menus.map((m) => m.category).filter(Boolean)));
    return cats.length > 0 ? cats : ['ผัด/ราดข้าว', 'ต้ม/แกง', 'เครื่องดื่ม'];
  }, [menus]);
  const [newMenuName, setNewMenuName] = useState('');
  const [newMenuPrice, setNewMenuPrice] = useState('55');
  const [newMenuCat, setNewMenuCat] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  React.useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const live = isLiveApiConnected();
  const sangChillDeepLink = `${window.location.origin}/?source=sangchill&table=SANGCHILL`;

  const scopedOrders = useMemo(() => {
    if (dateScope === 'all') return orders;
    const todayBkk = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    return orders.filter((o) => {
      const orderDay = new Date(o.created_ms || Date.now()).toLocaleDateString('en-CA', {
        timeZone: 'Asia/Bangkok',
      });
      return orderDay === todayBkk;
    });
  }, [orders, dateScope]);

  const stats = useMemo(() => {
    let cash = 0;
    let transfer = 0;
    let unpaid = 0;
    let dineInSales = 0;
    let takeawaySales = 0;
    let sangchillSales = 0;
    let dineInBills = 0;
    let takeawayBills = 0;
    let sangchillBills = 0;
    let voidCount = 0;

    const dineInMenus: Record<string, number> = {};
    const takeawayMenus: Record<string, number> = {};
    const hourlyCounts: Record<number, number> = {};

    scopedOrders.forEach((o) => {
      if (o.status === 'cancelled') {
        voidCount += 1;
        return;
      }

      const d = new Date(o.created_ms || Date.now());
      const hrStr = d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', hour12: false });
      const hr = parseInt(hrStr, 10);
      if (Number.isFinite(hr)) {
        hourlyCounts[hr] = (hourlyCounts[hr] || 0) + 1;
      }

      if (o.order_type === 'sangchill') {
        sangchillBills += 1;
        sangchillSales += o.total_price;
        o.items.forEach((it) => {
          takeawayMenus[it.menu_name] = (takeawayMenus[it.menu_name] || 0) + it.qty;
        });
      } else if (o.order_type === 'takeaway') {
        takeawayBills += 1;
        takeawaySales += o.total_price;
        o.items.forEach((it) => {
          takeawayMenus[it.menu_name] = (takeawayMenus[it.menu_name] || 0) + it.qty;
        });
      } else {
        dineInBills += 1;
        dineInSales += o.total_price;
        o.items.forEach((it) => {
          dineInMenus[it.menu_name] = (dineInMenus[it.menu_name] || 0) + it.qty;
        });
      }

      if (o.payment_status === 'paid') {
        if (o.payment_method === 'cash') cash += o.total_price;
        else transfer += o.total_price;
      } else {
        unpaid += o.total_price;
      }
    });

    const totalChannelSales = dineInSales + takeawaySales + sangchillSales;
    const dineInPct = totalChannelSales > 0 ? Math.round((dineInSales / totalChannelSales) * 100) : 0;
    const sangchillPct = totalChannelSales > 0 ? Math.round((sangchillSales / totalChannelSales) * 100) : 0;
    const takeawayPct = totalChannelSales > 0 ? Math.max(0, 100 - dineInPct - sangchillPct) : 0;

    const topDineIn = Object.entries(dineInMenus).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const topTakeaway = Object.entries(takeawayMenus).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const maxHourCount = Math.max(1, ...Object.values(hourlyCounts));
    const hoursRange = Array.from({ length: 12 }, (_, i) => i + 10);

    return {
      cash,
      transfer,
      unpaid,
      paidTotal: cash + transfer,
      estProfit: Math.round((cash + transfer) * ((100 - foodCostPct) / 100)),
      dineInSales,
      takeawaySales,
      sangchillSales,
      dineInBills,
      takeawayBills,
      sangchillBills,
      dineInPct,
      takeawayPct,
      sangchillPct,
      voidCount,
      topDineIn,
      topTakeaway,
      hourlyCounts,
      maxHourCount,
      hoursRange,
    };
  }, [scopedOrders, foodCostPct]);

  const filteredOrders = useMemo(() => {
    const rev = [...scopedOrders].reverse();
    if (logFilter === 'all') return rev;
    if (logFilter === 'cancelled') return rev.filter((o) => o.status === 'cancelled');
    return rev.filter((o) => o.order_type === logFilter && o.status !== 'cancelled');
  }, [scopedOrders, logFilter]);

  const getTableName = (id: string) => tables.find((t) => t.table_id === id)?.table_name || id;

  const handleSaveApiUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUrl(true);
    setApiUrl(urlInput);
    await onReconnectApi();
    setSavingUrl(false);
  };

  const selectedAddCategory = newMenuCat || menuCategories[0];

  const handleAddNewMenu = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMenuName.trim()) return;
    onAddMenu({
      menu_id: 'M' + String(menus.length + 1).padStart(3, '0'),
      name: newMenuName.trim(),
      category: selectedAddCategory,
      base_price: Math.max(10, Number(newMenuPrice) || 55),
      image_url: '/images/krapow.jpg',
      is_available: true,
      option_groups: selectedAddCategory === 'เครื่องดื่ม' ? [] : ['ประเภท', 'เนื้อสัตว์', 'ไข่', 'ความเผ็ด'],
    });
    setNewMenuName('');
  };

  const handleExportCsv = () => {
    const header = [
      'queue_no',
      'order_type',
      'table_no',
      'items',
      'status',
      'void_reason',
      'payment_status',
      'payment_method',
      'total_price',
      'created_at',
    ];
    const rows = orders.map((o) => [
      o.queue_no,
      o.order_type === 'sangchill' ? 'สั่งชิล' : o.order_type === 'takeaway' ? 'กลับบ้าน' : 'ทานที่ร้าน',
      o.table_no,
      `"${o.items.map((i) => `${i.qty}x ${i.menu_name}`).join('; ')}"`,
      o.status,
      `"${o.void_reason || ''}"`,
      o.payment_status,
      o.payment_method || '-',
      String(o.total_price),
      o.created_at,
    ]);
    const csv = [header, ...rows].map((r) => r.join(',')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sangq-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E7E0D6]">
        <div>
          <span className="text-xs tracking-widest uppercase text-[#9A6F38] font-semibold">Executive Analytics</span>
          <h1 className="font-serif-lux text-2xl font-bold mt-0.5">แดชบอร์ดเจ้าของร้าน (5-Point Sync)</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {Object.keys(runnerCalls).length > 0 && (
            <span className="px-3 py-1.5 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-900 font-bold flex items-center gap-1.5 animate-pulse">
              <BellRing className="w-3.5 h-3.5 text-emerald-600" />
              ครัวเรียกเสิร์ฟ {Object.keys(runnerCalls).length} คิว
            </span>
          )}
          {(() => {
            const overdueCount = orders.filter(
              (o) =>
                (o.status === 'pending' || o.status === 'cooking') &&
                Math.floor(Math.max(0, nowMs - (o.created_ms || nowMs)) / 60000) >= 15
            ).length;
            return overdueCount > 0 ? (
              <span className="px-3 py-1.5 rounded-full bg-red-100 border border-red-300 text-red-900 font-bold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-red-600" />
                คิวล่าช้า &gt;15น.: {overdueCount}
                {rushOrderIds.length > 0 ? ` · เร่งด่วน ${rushOrderIds.length}` : ''}
              </span>
            ) : rushOrderIds.length > 0 ? (
              <span className="px-3 py-1.5 rounded-full bg-rose-100 border border-rose-300 text-rose-900 font-bold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-rose-600" />
                คิวด่วนในครัว {rushOrderIds.length}
              </span>
            ) : null;
          })()}
          {Object.keys(billRequests).length > 0 && (
            <span className="px-3 py-1.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 font-bold flex items-center gap-1.5 animate-pulse">
              <BellRing className="w-3.5 h-3.5 text-amber-600" />
              รอเช็กบิล {Object.keys(billRequests).length} โต๊ะ
            </span>
          )}
          {Object.keys(serviceRequests).length > 0 && (
            <span className="px-3 py-1.5 rounded-full bg-sky-100 border border-sky-300 text-sky-900 font-bold flex items-center gap-1.5 animate-pulse">
              <BellRing className="w-3.5 h-3.5 text-sky-600" />
              เรียกบริการ {Object.keys(serviceRequests).length} โต๊ะ
            </span>
          )}
          <div className="flex items-center p-0.5 rounded-full bg-[#EFEAE2] border border-[#E7E0D6]">
            <button
              type="button"
              onClick={() => setDateScope('today')}
              className={`px-3 py-1 rounded-full font-semibold ${
                dateScope === 'today' ? 'bg-[#1A1715] text-white' : 'text-[#756C63]'
              }`}
            >
              วันนี้
            </button>
            <button
              type="button"
              onClick={() => setDateScope('all')}
              className={`px-3 py-1 rounded-full font-semibold ${
                dateScope === 'all' ? 'bg-[#1A1715] text-white' : 'text-[#756C63]'
              }`}
            >
              ทั้งหมด
            </button>
          </div>
          <span
            className={`px-3 py-1.5 rounded-full border font-semibold flex items-center gap-1.5 ${
              live
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-[#F4EDE2] text-[#8A5F2A] border-[#DFC9A6]'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {live ? 'เชื่อมต่อ Google Sheets แล้ว' : 'โหมดทดลอง (Demo Mode)'}
          </span>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-1.5 rounded-full bg-[#1A1715] text-[#FAF7F2] font-semibold flex items-center gap-1.5 pressable"
          >
            <Download className="w-3.5 h-3.5" />
            ส่งออก CSV
          </button>
        </div>
      </div>

      {/* 5 KPI Cards (Sales, Profit, Cash/Transfer, Prep Time, Void Count) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white border border-[#E7E0D6] rounded-2xl p-4 shadow-xs">
          <div className="text-xs text-[#756C63]">
            {dateScope === 'today' ? 'ยอดรับจริงวันนี้' : 'ยอดรับจริงทั้งหมด'}
          </div>
          <div className="font-serif-lux text-2xl font-bold tabular mt-1 text-[#9A6F38]">฿{stats.paidTotal}</div>
          <div className="text-[11px] text-[#756C63] mt-0.5">
            สด ฿{stats.cash} · โอน ฿{stats.transfer}
          </div>
        </div>
        <div className="bg-white border border-[#E7E0D6] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#756C63]">
            <span>กำไรเบื้องต้น</span>
            <span className="text-[10px]">ต้นทุน {foodCostPct}%</span>
          </div>
          <div className="font-serif-lux text-2xl font-bold tabular mt-1 text-emerald-700">฿{stats.estProfit}</div>
          <input
            type="range"
            min={20}
            max={70}
            value={foodCostPct}
            onChange={(e) => setFoodCostPct(Number(e.target.value))}
            className="w-full h-1 mt-1.5 accent-[#9A6F38]"
            aria-label="ปรับเปอร์เซ็นต์ต้นทุนวัตถุดิบ"
          />
        </div>
        <div className="bg-white border border-[#E7E0D6] rounded-2xl p-4 shadow-xs">
          <div className="text-xs text-[#756C63]">ยอดค้างจ่ายบนโต๊ะ/คิว</div>
          <div className="font-serif-lux text-2xl font-bold tabular mt-1">฿{stats.unpaid}</div>
          <div className="text-[11px] text-[#756C63] mt-0.5">กำลังทาน / รอรับถุง</div>
        </div>
        <div className="bg-white border border-[#E7E0D6] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center gap-1 text-xs text-[#756C63]">
            <Clock className="w-3.5 h-3.5 text-[#9A6F38]" />
            <span>เวลาปรุงเฉลี่ยหน้าเตา</span>
          </div>
          <div className="font-serif-lux text-2xl font-bold tabular mt-1">{avgPrepMin} นาที</div>
          <div className="text-[11px] text-[#756C63] mt-0.5">ซิงค์ไปหน้าลูกค้า &amp; ทีวี</div>
        </div>
        <div className="bg-white border border-[#E7E0D6] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center gap-1 text-xs text-[#756C63]">
            <Ban className="w-3.5 h-3.5 text-red-600" />
            <span>บิลยกเลิก (Void)</span>
          </div>
          <div className="font-serif-lux text-2xl font-bold tabular mt-1 text-red-700">{stats.voidCount} บิล</div>
          <div className="text-[11px] text-[#756C63] mt-0.5">บันทึกเหตุผลทุกครั้ง</div>
        </div>
      </div>

      {/* End-of-Day Cash Drawer Audit Strip */}
      <div className="bg-[#FAF8F4] border border-[#DFC9A6] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#1A1715] text-[#E5C99B] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-[#1A1715]">
              สรุปกระทบยอดลิ้นชักสิ้นวัน (Cash Drawer Audit · {dateScope === 'today' ? 'วันนี้' : 'ทั้งหมด'})
            </div>
            <div className="text-[11px] text-[#756C63]">
              ตรวจนับเงินสดในลิ้นชักเทียบกับยอดโอนเข้าบัญชีธนาคารพร้อมเพย์
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="px-3.5 py-2 rounded-xl bg-white border border-[#E7E0D6]">
            <div className="text-[10px] text-[#756C63]">เงินสดในลิ้นชัก</div>
            <div className="font-bold text-sm tabular text-emerald-700">฿{stats.cash.toFixed(2)}</div>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-white border border-[#E7E0D6]">
            <div className="text-[10px] text-[#756C63]">ยอดโอนเข้าบัญชี (PromptPay)</div>
            <div className="font-bold text-sm tabular text-[#9A6F38]">฿{stats.transfer.toFixed(2)}</div>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-white border border-[#E7E0D6]">
            <div className="text-[10px] text-[#756C63]">ค้างชำระ / รอเช็กบิล</div>
            <div className="font-bold text-sm tabular text-[#1A1715]">
              ฿{stats.unpaid.toFixed(2)}
              {Object.keys(billRequests).length > 0 && (
                <span className="ml-1.5 text-[10px] text-amber-700">({Object.keys(billRequests).length} โต๊ะรอคิดเงิน)</span>
              )}
            </div>
          </div>
          {(() => {
            const dineInList = tables.filter((t) => t.table_id !== 'TAKEAWAY');
            const activePax = Object.values(tableMeta).reduce((s, m) => s + (m.pax || 0), 0);
            const cleaningCnt = dineInList.filter((t) => tableMeta[t.table_id]?.cleaning).length;
            const occupiedIds = new Set(
              orders
                .filter((o) => o.order_type === 'dine_in' && o.payment_status === 'unpaid' && o.status !== 'cancelled')
                .map((o) => o.table_no)
            );
            return (
              <div className="px-3.5 py-2 rounded-xl bg-white border border-[#E7E0D6]">
                <div className="text-[10px] text-[#756C63]">ผังโต๊ะ ({dineInList.length} โต๊ะ)</div>
                <div className="font-bold text-xs tabular text-[#1A1715] mt-0.5">
                  นั่ง {occupiedIds.size} · รอเก็บ {cleaningCnt}
                  {activePax > 0 ? ` · ${activePax} ท่าน` : ''}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Anti-Prank & PromptPay Security Strip */}
      <div className="bg-white border border-[#E7E0D6] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold flex items-center gap-1.5 text-[#1A1715]">
            <ShieldCheck className="w-4 h-4 text-[#9A6F38]" />
            ระบบกันออเดอร์ผี:
          </span>
          <button
            type="button"
            onClick={onToggleRequireTableCode}
            className={`px-3 py-1.5 rounded-full font-semibold border pressable ${
              requireTableCode
                ? 'bg-[#1A1715] text-[#E5C99B] border-transparent'
                : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
            }`}
          >
            รหัสเปิดโต๊ะ 4 หลัก: {requireTableCode ? 'เปิดอยู่' : 'ปิด'}
          </button>
          <button
            type="button"
            onClick={onToggleRequirePrepayTakeaway}
            className={`px-3 py-1.5 rounded-full font-semibold border pressable ${
              requirePrepayTakeaway
                ? 'bg-amber-600 text-white border-transparent'
                : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
            }`}
          >
            โอนก่อนปรุง (กลับบ้าน): {requirePrepayTakeaway ? 'เปิดอยู่' : 'ปิด'}
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-xs text-[#756C63] bg-[#FAF8F4] px-3 py-1.5 rounded-full border border-[#E7E0D6]">
          <Lock className="w-3.5 h-3.5 text-[#9A6F38]" />
          <span>
            PromptPay: <strong className="text-[#1A1715] tabular">{settings.promptpay_id}</strong> (ล็อกแก้เฉพาะใน Google Sheets)
          </span>
        </div>
      </div>

      {/* 3-Channel Sales Split + Peak Hours */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-[#E7E0D6] rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E7E0D6]">
            <div>
              <h2 className="text-sm font-bold">สัดส่วนยอดขาย 3 ช่องทาง (ทานร้าน · กลับบ้าน · สั่งชิล)</h2>
              <p className="text-xs text-[#756C63]">เปรียบเทียบเมนูขายดีและพฤติกรรมลูกค้าแต่ละช่องทาง</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs font-semibold tabular">
              <span className="text-sky-700">ทานร้าน {stats.dineInPct}%</span>
              <span className="text-amber-700">กลับบ้าน {stats.takeawayPct}%</span>
              <span className="text-emerald-700">สั่งชิล {stats.sangchillPct}%</span>
            </div>
          </div>

          <div className="h-3 rounded-full bg-[#EFEAE2] overflow-hidden flex">
            <div style={{ width: `${stats.dineInPct}%` }} className="bg-sky-600 transition-all" />
            <div style={{ width: `${stats.takeawayPct}%` }} className="bg-amber-500 transition-all" />
            <div style={{ width: `${stats.sangchillPct}%` }} className="bg-emerald-600 transition-all" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-sky-800">
                <span className="flex items-center gap-1.5">
                  <UtensilsCrossed className="w-3.5 h-3.5" />
                  ขายดี · ทานที่ร้าน
                </span>
                <span className="tabular text-[#756C63]">฿{stats.dineInSales} ({stats.dineInBills} บิล)</span>
              </div>
              {stats.topDineIn.length === 0 ? (
                <div className="text-xs text-[#756C63]">ยังไม่มีข้อมูล</div>
              ) : (
                stats.topDineIn.map(([name, qty], i) => (
                  <div key={name} className="flex items-center justify-between text-xs">
                    <span>
                      <strong className="text-[#9A6F38] mr-1">{i + 1}.</strong>
                      {name}
                    </span>
                    <span className="font-bold tabular">{qty} จาน</span>
                  </div>
                ))
              )}
            </div>

            <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-amber-800">
                <span className="flex items-center gap-1.5">
                  <ShoppingBag className="w-3.5 h-3.5" />
                  ขายดี · กลับบ้าน &amp; สั่งชิล
                </span>
                <span className="tabular text-[#756C63]">
                  ฿{stats.takeawaySales + stats.sangchillSales} ({stats.takeawayBills + stats.sangchillBills} บิล)
                </span>
              </div>
              {stats.topTakeaway.length === 0 ? (
                <div className="text-xs text-[#756C63]">ยังไม่มีข้อมูล</div>
              ) : (
                stats.topTakeaway.map(([name, qty], i) => (
                  <div key={name} className="flex items-center justify-between text-xs">
                    <span>
                      <strong className="text-amber-700 mr-1">{i + 1}.</strong>
                      {name}
                    </span>
                    <span className="font-bold tabular">{qty} กล่อง</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Peak Hours + SangChill Integration */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-[#E7E0D6] rounded-2xl p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[#9A6F38]" />
                ช่วงเวลาขายดี (Peak Hours)
              </h2>
              <span className="text-[11px] text-[#756C63]">จำนวนออเดอร์/ชม.</span>
            </div>
            <div className="grid grid-cols-12 gap-1 items-end h-24 pt-2">
              {stats.hoursRange.map((hr) => {
                const cnt = stats.hourlyCounts[hr] || 0;
                const hPct = cnt > 0 ? Math.max(18, Math.round((cnt / stats.maxHourCount) * 100)) : 6;
                return (
                  <div key={hr} className="flex flex-col items-center gap-1 h-full justify-end">
                    <div
                      title={`${hr}:00 — ${cnt} ออเดอร์`}
                      style={{ height: `${hPct}%` }}
                      className={`w-full rounded-t-md ${cnt > 0 ? 'bg-[#9A6F38]' : 'bg-[#EFEAE2]'}`}
                    />
                    <span className="text-[9px] text-[#756C63] tabular">{hr}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* SangChill Integration Card */}
          <div className="bg-emerald-950 text-emerald-50 border border-emerald-800 rounded-2xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                <Sparkles className="w-3.5 h-3.5" />
                <span>เชื่อมต่อแอป สั่งชิล (SangChill)</span>
              </div>
              <button
                type="button"
                onClick={onSimulateSangChillOrder}
                className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold pressable"
              >
                + ทดสอบออเดอร์จากสั่งชิล
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                readOnly
                value={sangChillDeepLink}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-black/30 border border-emerald-800 text-[11px] text-emerald-100 truncate"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(sangChillDeepLink);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 2000);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs flex items-center gap-1 pressable shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedLink ? 'คัดลอกแล้ว' : 'คัดลอก'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Menu Manager + Combo Sets + Bill & Void Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Menu & Quick Add */}
        <div className="lg:col-span-4 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#E7E0D6]">
            <h2 className="text-sm font-bold">จัดการเมนูอาหาร</h2>
            <span className="text-xs text-[#756C63]">เปิด / ปิด / เพิ่ม</span>
          </div>

          <form onSubmit={handleAddNewMenu} className="grid grid-cols-12 gap-1.5 pb-2 border-b border-[#EFEAE2]">
            <input
              type="text"
              value={newMenuName}
              onChange={(e) => setNewMenuName(e.target.value)}
              placeholder="เพิ่มเมนูใหม่..."
              className="col-span-6 px-2.5 py-1.5 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] text-xs focus:outline-none"
            />
            <input
              type="number"
              value={newMenuPrice}
              onChange={(e) => setNewMenuPrice(e.target.value)}
              className="col-span-3 px-2 py-1.5 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] text-xs tabular focus:outline-none"
            />
            <button
              type="submit"
              className="col-span-3 rounded-lg bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold flex items-center justify-center gap-0.5 pressable"
            >
              <Plus className="w-3.5 h-3.5" />
              เพิ่ม
            </button>
            <select
              value={selectedAddCategory}
              onChange={(e) => setNewMenuCat(e.target.value)}
              className="col-span-12 px-2.5 py-1 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] text-[11px] text-[#756C63]"
            >
              {menuCategories.map((cat) => (
                <option key={cat} value={cat}>
                  หมวด: {cat}
                </option>
              ))}
            </select>
          </form>

          <div className="divide-y divide-[#EFEAE2] max-h-72 overflow-y-auto">
            {menus.map((m) => (
              <div key={m.menu_id} className="py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img src={m.image_url} alt={m.name} className="w-8 h-8 rounded-lg object-cover shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{m.name}</div>
                    <div className="text-[11px] text-[#756C63] tabular">฿{m.base_price}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleMenu(m.menu_id, !m.is_available)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold pressable ${
                    m.is_available
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-[#FAF8F4] text-[#756C63] border border-[#E7E0D6]'
                  }`}
                >
                  {m.is_available ? 'เปิดขาย' : 'หมด'}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 86 Mode + Combo Sets */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between pb-2 border-b border-[#E7E0D6]">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#7A232E]" />
                โปรเซ็ตสุดคุ้ม (Combo Sets)
              </h2>
            </div>
            <div className="divide-y divide-[#EFEAE2]">
              {combos.map((c) => (
                <div key={c.combo_id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{c.name}</div>
                    <div className="text-[11px] text-[#7A232E] font-semibold tabular">
                      ฿{c.promo_price} <span className="line-through text-[#756C63]">฿{c.original_price}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleCombo(c.combo_id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold pressable shrink-0 ${
                      c.is_active
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-[#FAF8F4] text-[#756C63] border border-[#E7E0D6]'
                    }`}
                  >
                    {c.is_active ? 'เปิดโปร' : 'ปิด'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between pb-2 border-b border-[#E7E0D6]">
              <h2 className="text-sm font-bold">สต็อกวัตถุดิบ &amp; ตัวเลือก (86 Mode)</h2>
              <span className="text-xs text-[#756C63]">ซิงก์กับหน้าเตา</span>
            </div>
            <div className="divide-y divide-[#EFEAE2] max-h-56 overflow-y-auto">
              {options.map((o) => (
                <div key={o.option_id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold">{o.label}</div>
                    <div className="text-[11px] text-[#756C63] tabular">
                      {o.group_name}
                      {o.extra_price > 0 ? ` +฿${o.extra_price}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleOption(o.option_id, !o.is_available)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold pressable ${
                      o.is_available
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-[#FAF8F4] text-[#756C63] border border-[#E7E0D6]'
                    }`}
                  >
                    {o.is_available ? 'มีของ' : 'ของหมด'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bill & Void Audit Log */}
        <div className="lg:col-span-4 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E7E0D6]">
            <h2 className="text-sm font-bold">ประวัติบิล &amp; Void Log</h2>
            <div className="flex flex-wrap items-center gap-1 text-[10px]">
              {(
                [
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'dine_in', label: 'ทานร้าน' },
                  { id: 'takeaway', label: 'กลับบ้าน' },
                  { id: 'sangchill', label: 'สั่งชิล' },
                  { id: 'cancelled', label: 'ยกเลิก' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLogFilter(f.id)}
                  className={`px-2 py-0.5 rounded-full font-semibold ${
                    logFilter === f.id ? 'bg-[#1A1715] text-white' : 'text-[#756C63] hover:text-[#1A1715]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#EFEAE2] max-h-96 overflow-y-auto">
            {filteredOrders.map((o) => {
              const isVoid = o.status === 'cancelled';
              const isSangChill = o.order_type === 'sangchill';
              const isTake = o.order_type === 'takeaway';
              return (
                <div key={o.order_id} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold tabular">
                      <span className={isVoid ? 'line-through text-red-600' : ''}>{o.queue_no}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          isVoid
                            ? 'bg-red-100 text-red-700'
                            : isSangChill
                            ? 'bg-emerald-100 text-emerald-800'
                            : isTake
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {isVoid
                          ? 'ยกเลิก (Void)'
                          : isSangChill
                          ? 'สั่งชิล'
                          : isTake
                          ? 'กลับบ้าน'
                          : `ทานร้าน · ${getTableName(o.table_no)}`}
                      </span>
                    </div>
                    <div className="text-[#756C63]">
                      {isVoid
                        ? `เหตุผล: ${o.void_reason || 'ไม่ระบุ'}${o.void_by ? ` (${o.void_by})` : ''}`
                        : `${o.items.length} รายการ · ${
                            o.payment_status === 'paid'
                              ? o.payment_method === 'cash'
                                ? 'เงินสด'
                                : 'PromptPay'
                              : 'ยังไม่ชำระ'
                          }${o.paid_by ? ` · ${o.paid_by}` : ''}`}
                    </div>
                  </div>
                  <span className={`font-bold tabular ${isVoid ? 'line-through text-[#756C63]' : ''}`}>
                    ฿{o.total_price}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Apps Script Connection Footer */}
      <form
        onSubmit={handleSaveApiUrl}
        className="bg-white border border-[#E7E0D6] rounded-2xl p-4 flex flex-col md:flex-row md:items-center gap-3 shadow-xs"
      >
        <div className="flex items-center gap-2 shrink-0 text-xs font-bold text-[#1A1715]">
          <Link2 className="w-4 h-4 text-[#9A6F38]" />
          <span>Apps Script Web App URL:</span>
        </div>
        <input
          type="url"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="วางลิงก์ https://script.google.com/macros/s/.../exec"
          className="flex-1 px-3.5 py-2 text-xs rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] focus:outline-none focus:border-[#9A6F38]"
        />
        <button
          type="submit"
          disabled={savingUrl}
          className="px-4 py-2 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold flex items-center justify-center gap-1.5 pressable shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${savingUrl ? 'animate-spin' : ''}`} />
          <span>บันทึกและเชื่อมต่อ</span>
        </button>
      </form>
    </div>
  );
};

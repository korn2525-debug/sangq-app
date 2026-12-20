import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Link2, RefreshCw, ShoppingBag, UtensilsCrossed } from 'lucide-react';
import type { MenuItem, OptionItem, Order, TableInfo } from '../types';
import { getApiUrl, isLiveApiConnected, setApiUrl } from '../services/api';

interface AdminViewProps {
  menus: MenuItem[];
  options: OptionItem[];
  orders: Order[];
  tables: TableInfo[];
  onToggleMenu: (menuId: string, nextAvail: boolean) => Promise<void>;
  onToggleOption: (optionId: string, nextAvail: boolean) => Promise<void>;
  onReconnectApi: () => Promise<void>;
}

export const AdminView: React.FC<AdminViewProps> = ({
  menus,
  options,
  orders,
  tables,
  onToggleMenu,
  onToggleOption,
  onReconnectApi,
}) => {
  const [urlInput, setUrlInput] = useState(getApiUrl());
  const [savingUrl, setSavingUrl] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'dine_in' | 'takeaway'>('all');

  const live = isLiveApiConnected();

  // Compute sales + Dine-in vs Takeaway analytics
  const stats = useMemo(() => {
    let cash = 0;
    let transfer = 0;
    let unpaid = 0;
    let dineInSales = 0;
    let takeawaySales = 0;
    let dineInBills = 0;
    let takeawayBills = 0;

    const dineInMenus: Record<string, number> = {};
    const takeawayMenus: Record<string, number> = {};

    orders.forEach((o) => {
      if (o.status === 'cancelled') return;

      if (o.order_type === 'takeaway') {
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

    const totalChannelSales = dineInSales + takeawaySales;
    const dineInPct = totalChannelSales > 0 ? Math.round((dineInSales / totalChannelSales) * 100) : 0;
    const takeawayPct = totalChannelSales > 0 ? 100 - dineInPct : 0;

    const topDineIn = Object.entries(dineInMenus)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const topTakeaway = Object.entries(takeawayMenus)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    return {
      cash,
      transfer,
      unpaid,
      dineInSales,
      takeawaySales,
      dineInBills,
      takeawayBills,
      dineInPct,
      takeawayPct,
      topDineIn,
      topTakeaway,
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const rev = [...orders].reverse();
    if (logFilter === 'all') return rev;
    return rev.filter((o) => o.order_type === logFilter);
  }, [orders, logFilter]);

  const getTableName = (id: string) => tables.find((t) => t.table_id === id)?.table_name || id;

  const handleSaveApiUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUrl(true);
    setApiUrl(urlInput);
    await onReconnectApi();
    setSavingUrl(false);
  };

  const handleExportCsv = () => {
    const header = [
      'queue_no',
      'order_type',
      'table_no',
      'items',
      'status',
      'payment_status',
      'payment_method',
      'total_price',
      'created_at',
    ];
    const rows = orders.map((o) => [
      o.queue_no,
      o.order_type === 'takeaway' ? 'กลับบ้าน' : 'ทานที่ร้าน',
      o.table_no,
      `"${o.items.map((i) => `${i.qty}x ${i.menu_name}`).join('; ')}"`,
      o.status,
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
    a.download = `sangq-sales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kpis = [
    {
      label: 'ยอดรับจริงวันนี้',
      value: `฿${stats.cash + stats.transfer}`,
      sub: `${orders.filter((o) => o.payment_status === 'paid').length} บิลชำระแล้ว`,
      gold: true,
    },
    { label: 'เงินสดในลิ้นชัก', value: `฿${stats.cash}`, sub: 'ตรวจสอบตอนปิดกะ' },
    { label: 'เงินโอน PromptPay', value: `฿${stats.transfer}`, sub: 'เข้าบัญชีร้าน' },
    {
      label: 'ยอดเปิดโต๊ะ/คิวค้างจ่าย',
      value: `฿${stats.unpaid}`,
      sub: `${orders.filter((o) => o.payment_status === 'unpaid' && o.status !== 'cancelled').length} บิลยังไม่ปิด`,
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E7E0D6]">
        <div>
          <span className="text-xs tracking-widest uppercase text-[#9A6F38] font-semibold">Executive Overview</span>
          <h1 className="font-serif-lux text-2xl font-bold mt-0.5">แดชบอร์ดเจ้าของร้าน</h1>
        </div>
        <div className="flex items-center gap-2 text-xs">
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
            ส่งออก CSV (แยกทานร้าน/กลับบ้าน)
          </button>
        </div>
      </div>

      {/* Apps Script Connection Bar */}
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

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white border border-[#E7E0D6] rounded-2xl p-4 shadow-xs">
            <div className="text-xs text-[#756C63]">{k.label}</div>
            <div className={`font-serif-lux text-3xl font-bold tabular mt-1 ${k.gold ? 'text-[#9A6F38]' : ''}`}>
              {k.value}
            </div>
            <div className="text-xs text-[#756C63] mt-0.5">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Dine-in vs Takeaway Business Insights Panel */}
      <div className="bg-white border border-[#E7E0D6] rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E7E0D6]">
          <div>
            <h2 className="text-sm font-bold">วิเคราะห์ยอดขาย: ทานที่ร้าน vs สั่งกลับบ้าน</h2>
            <p className="text-xs text-[#756C63]">ใช้ดูพฤติกรรมลูกค้าและวางแผนวัตถุดิบ/กล่องกลับบ้าน</p>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold tabular">
            <span className="flex items-center gap-1.5 text-sky-700">
              <UtensilsCrossed className="w-3.5 h-3.5" />
              ทานที่ร้าน ฿{stats.dineInSales} ({stats.dineInPct}%)
            </span>
            <span className="flex items-center gap-1.5 text-amber-700">
              <ShoppingBag className="w-3.5 h-3.5" />
              กลับบ้าน ฿{stats.takeawaySales} ({stats.takeawayPct}%)
            </span>
          </div>
        </div>

        {/* Proportion Bar */}
        <div className="h-3 rounded-full bg-[#EFEAE2] overflow-hidden flex">
          <div style={{ width: `${stats.dineInPct}%` }} className="bg-sky-600 transition-all" />
          <div style={{ width: `${stats.takeawayPct}%` }} className="bg-amber-500 transition-all" />
        </div>

        {/* Top Selling Menus Comparison */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-sky-800">
              <span className="flex items-center gap-1.5">
                <UtensilsCrossed className="w-3.5 h-3.5" />
                เมนูขายดี · นั่งทานที่ร้าน
              </span>
              <span className="tabular text-[#756C63]">{stats.dineInBills} บิล</span>
            </div>
            {stats.topDineIn.length === 0 ? (
              <div className="text-xs text-[#756C63]">ยังไม่มีข้อมูลออเดอร์ทานที่ร้าน</div>
            ) : (
              <div className="space-y-1.5">
                {stats.topDineIn.map(([name, qty], i) => (
                  <div key={name} className="flex items-center justify-between text-xs">
                    <span>
                      <strong className="text-[#9A6F38] mr-1.5">{i + 1}.</strong>
                      {name}
                    </span>
                    <span className="font-bold tabular">{qty} จาน</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-amber-800">
              <span className="flex items-center gap-1.5">
                <ShoppingBag className="w-3.5 h-3.5" />
                เมนูขายดี · สั่งกลับบ้าน / ไรเดอร์
              </span>
              <span className="tabular text-[#756C63]">{stats.takeawayBills} บิล</span>
            </div>
            {stats.topTakeaway.length === 0 ? (
              <div className="text-xs text-[#756C63]">ยังไม่มีข้อมูลออเดอร์กลับบ้าน</div>
            ) : (
              <div className="space-y-1.5">
                {stats.topTakeaway.map(([name, qty], i) => (
                  <div key={name} className="flex items-center justify-between text-xs">
                    <span>
                      <strong className="text-amber-700 mr-1.5">{i + 1}.</strong>
                      {name}
                    </span>
                    <span className="font-bold tabular">{qty} กล่อง</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3-Column Management Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-4 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#E7E0D6]">
            <h2 className="text-sm font-bold">รายการเมนูอาหาร</h2>
            <span className="text-xs text-[#756C63]">เปิด / ปิดขาย</span>
          </div>
          <div className="divide-y divide-[#EFEAE2]">
            {menus.map((m) => (
              <div key={m.menu_id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img src={m.image_url} alt={m.name} className="w-9 h-9 rounded-lg object-cover shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{m.name}</div>
                    <div className="text-xs text-[#756C63] tabular">฿{m.base_price}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleMenu(m.menu_id, !m.is_available)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold pressable ${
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

        <div className="lg:col-span-4 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#E7E0D6]">
            <h2 className="text-sm font-bold">สต็อกวัตถุดิบ (86 Mode)</h2>
            <span className="text-xs text-[#756C63]">ปิดทันทีเมื่อของหมด</span>
          </div>
          <div className="divide-y divide-[#EFEAE2]">
            {options
              .filter((o) => ['เนื้อสัตว์', 'ไข่'].includes(o.group_name))
              .map((o) => (
                <div key={o.option_id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold">{o.label}</div>
                    <div className="text-xs text-[#756C63] tabular">
                      {o.group_name}
                      {o.extra_price > 0 ? ` +฿${o.extra_price}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleOption(o.option_id, !o.is_available)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold pressable ${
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

        <div className="lg:col-span-4 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#E7E0D6]">
            <h2 className="text-sm font-bold">ประวัติบิลวันนี้</h2>
            <div className="flex items-center gap-1 text-[11px]">
              {(
                [
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'dine_in', label: 'ทานร้าน' },
                  { id: 'takeaway', label: 'กลับบ้าน' },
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
              const isTake = o.order_type === 'takeaway';
              return (
                <div key={o.order_id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 font-bold tabular">
                      <span>{o.queue_no}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          isTake ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {isTake ? 'กลับบ้าน' : `ทานร้าน · ${getTableName(o.table_no)}`}
                      </span>
                    </div>
                    <div className="text-[#756C63]">
                      {o.items.length} รายการ ·{' '}
                      {o.payment_status === 'paid'
                        ? o.payment_method === 'cash'
                          ? 'เงินสด'
                          : 'PromptPay'
                        : 'ยังไม่ชำระ'}
                    </div>
                  </div>
                  <span className="font-bold tabular">฿{o.total_price}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { CheckCircle2, Download, Link2, RefreshCw } from 'lucide-react';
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

  const live = isLiveApiConnected();

  let cash = 0;
  let transfer = 0;
  let unpaid = 0;
  orders.forEach((o) => {
    if (o.status === 'cancelled') return;
    if (o.payment_status === 'paid') {
      if (o.payment_method === 'cash') cash += o.total_price;
      else transfer += o.total_price;
    } else {
      unpaid += o.total_price;
    }
  });

  const getTableName = (id: string) => tables.find((t) => t.table_id === id)?.table_name || id;

  const handleSaveApiUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUrl(true);
    setApiUrl(urlInput);
    await onReconnectApi();
    setSavingUrl(false);
  };

  const handleExportCsv = () => {
    const header = ['queue_no', 'table_no', 'status', 'payment_status', 'payment_method', 'total_price', 'created_at'];
    const rows = orders.map((o) => [
      o.queue_no,
      o.table_no,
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
    a.download = `khrua-siam-sales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kpis = [
    {
      label: 'ยอดรับจริงวันนี้',
      value: `฿${cash + transfer}`,
      sub: `${orders.filter((o) => o.payment_status === 'paid').length} บิลชำระแล้ว`,
      gold: true,
    },
    { label: 'เงินสดในลิ้นชัก', value: `฿${cash}`, sub: 'ตรวจสอบตอนปิดกะ' },
    { label: 'เงินโอน PromptPay', value: `฿${transfer}`, sub: 'เข้าบัญชีร้าน' },
    {
      label: 'ยอดเปิดโต๊ะค้างจ่าย',
      value: `฿${unpaid}`,
      sub: `${orders.filter((o) => o.payment_status === 'unpaid' && o.status !== 'cancelled').length} บิลกำลังทาน`,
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
            ส่งออก CSV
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
          placeholder="วางลิงก์ https://script.google.com/macros/s/.../exec เพื่อเชื่อม Google Sheets จริง"
          className="flex-1 px-3.5 py-2 text-xs rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] focus:outline-none focus:border-[#9A6F38]"
        />
        <button
          type="submit"
          disabled={savingUrl}
          className="px-4 py-2 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold flex items-center justify-center gap-1.5 pressable shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${savingUrl ? 'animate-spin' : ''}`} />
          <span>{urlInput.trim() ? 'บันทึกและเชื่อมต่อ' : 'กลับโหมดทดลอง'}</span>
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
            <span className="text-xs text-[#756C63] tabular">{orders.length} ออเดอร์</span>
          </div>
          <div className="divide-y divide-[#EFEAE2] max-h-96 overflow-y-auto">
            {[...orders].reverse().map((o) => (
              <div key={o.order_id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-bold tabular">
                    {o.queue_no} · {getTableName(o.table_no)}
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
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

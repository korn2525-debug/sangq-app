import React, { useEffect, useMemo, useState } from 'react';
import { Banknote, Printer, QrCode, X } from 'lucide-react';
import type { MenuItem, OptionItem, Order, OrderItem, ShopSettings, TableInfo } from '../types';
import { generatePromptPayQrDataUrl } from '../utils/promptpay';
import { ModifierSheet } from './ModifierSheet';

interface CashierViewProps {
  menus: MenuItem[];
  options: OptionItem[];
  tables: TableInfo[];
  orders: Order[];
  settings: ShopSettings;
  onWalkInOrder: (tableNo: string, items: OrderItem[]) => Promise<void>;
  onPayTable: (tableNo: string, method: 'cash' | 'transfer') => Promise<void>;
}

export const CashierView: React.FC<CashierViewProps> = ({
  menus,
  options,
  tables,
  orders,
  settings,
  onWalkInOrder,
  onPayTable,
}) => {
  const [leftMode, setLeftMode] = useState<'tables' | 'walkin'>('tables');
  const [selectedTable, setSelectedTable] = useState<string>('T1');
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [addBoxFee, setAddBoxFee] = useState<boolean>(false);
  const [walkInMenu, setWalkInMenu] = useState<MenuItem | null>(null);
  const [qrOpen, setQrOpen] = useState<boolean>(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const unpaidByTable = useMemo(() => {
    const map: Record<string, Order[]> = {};
    orders.forEach((o) => {
      if (o.payment_status === 'unpaid' && o.status !== 'cancelled') {
        if (!map[o.table_no]) map[o.table_no] = [];
        map[o.table_no].push(o);
      }
    });
    return map;
  }, [orders]);

  const tableOrders = unpaidByTable[selectedTable] || [];
  const subtotal = tableOrders.reduce((s, o) => s + o.total_price, 0);
  const boxFee = addBoxFee && tableOrders.length > 0 ? 10 : 0;
  const grandTotal = subtotal + boxFee;
  const change = cashReceived >= grandTotal ? cashReceived - grandTotal : 0;
  const tableLabel = tables.find((t) => t.table_id === selectedTable)?.table_name || selectedTable;

  useEffect(() => {
    if (qrOpen && grandTotal > 0) {
      generatePromptPayQrDataUrl(settings.promptpay_id, grandTotal).then(setQrDataUrl);
    }
  }, [qrOpen, grandTotal, settings.promptpay_id]);

  const handleSelectTable = (tableId: string) => {
    setSelectedTable(tableId);
    setCashReceived(0);
    setAddBoxFee(tableId === 'TAKEAWAY');
  };

  const handlePay = async (method: 'cash' | 'transfer') => {
    await onPayTable(selectedTable, method);
    setCashReceived(0);
    setAddBoxFee(false);
    setQrOpen(false);
  };

  return (
    <div className="max-w-6xl mx-auto">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANE (iPad 7 cols): Table Map & Walk-in Quick Order */}
        <div className="lg:col-span-7 bg-white border border-[#E7E0D6] rounded-2xl overflow-hidden shadow-xs">
          <div className="p-3.5 border-b border-[#E7E0D6] flex items-center justify-between gap-2 bg-[#FAF8F4]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLeftMode('tables')}
                className={`px-4 py-2 rounded-xl text-xs font-semibold pressable ${
                  leftMode === 'tables'
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                }`}
              >
                ผังโต๊ะ &amp; รอเช็คบิล
              </button>
              <button
                type="button"
                onClick={() => setLeftMode('walkin')}
                className={`px-4 py-2 rounded-xl text-xs font-semibold pressable ${
                  leftMode === 'walkin'
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                }`}
              >
                + สั่งแทนลูกค้าหน้าร้าน
              </button>
            </div>
            <div className="hidden sm:flex items-center gap-3 text-xs text-[#756C63]">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#9A6F38]" />
                รอเช็คบิล
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#DED6CA]" />
                โต๊ะว่าง
              </span>
            </div>
          </div>

          {leftMode === 'tables' ? (
            <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-3">
              {tables.map((t) => {
                const list = unpaidByTable[t.table_id] || [];
                const total = list.reduce((s, o) => s + o.total_price, 0);
                const occupied = list.length > 0;
                const isSelected = selectedTable === t.table_id;

                return (
                  <button
                    key={t.table_id}
                    type="button"
                    onClick={() => handleSelectTable(t.table_id)}
                    className={`text-left rounded-2xl p-4 border pressable ${
                      isSelected
                        ? 'border-[#9A6F38] ring-1 ring-[#9A6F38] bg-white'
                        : 'border-[#E7E0D6] bg-[#FAF8F4]'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <span className="font-bold text-sm">{t.table_name}</span>
                      <span className={`w-2.5 h-2.5 rounded-full ${occupied ? 'bg-[#9A6F38]' : 'bg-[#DED6CA]'}`} />
                    </div>
                    <div className={`text-lg font-bold tabular ${occupied ? 'text-[#1A1715]' : 'text-[#756C63]'}`}>
                      {occupied ? `฿${total}` : 'ว่าง'}
                    </div>
                    <div className="text-xs text-[#756C63] mt-0.5">
                      {occupied ? `${list.length} บิลค้างชำระ` : 'พร้อมรับลูกค้า'}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#756C63]">แตะเมนูเพื่อสั่งเข้าโต๊ะที่เลือก:</span>
                <span className="font-bold text-[#9A6F38]">{tableLabel}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {menus.map((m) => (
                  <button
                    key={m.menu_id}
                    type="button"
                    disabled={!m.is_available}
                    onClick={() => setWalkInMenu(m)}
                    className={`text-left rounded-xl overflow-hidden border border-[#E7E0D6] bg-white pressable ${
                      m.is_available ? '' : 'opacity-40 cursor-not-allowed'
                    }`}
                  >
                    <div className="h-20 bg-[#EFEAE2]">
                      <img src={m.image_url} alt={m.name} className="w-full h-full object-cover" />
                    </div>
                    <div className="p-2.5">
                      <div className="font-bold text-xs truncate">{m.name}</div>
                      <div className="text-xs text-[#9A6F38] font-semibold tabular mt-0.5">฿{m.base_price}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT PANE (iPad 5 cols): Active Bill, Cash Calculator & PromptPay QR */}
        <div className="lg:col-span-5 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-4 shadow-xs">
          {tableOrders.length === 0 ? (
            <div className="py-14 text-center space-y-3">
              <div className="font-serif-lux text-lg font-bold">{tableLabel} ว่างอยู่</div>
              <div className="text-xs text-[#756C63]">
                เลือกโต๊ะที่มีจุดสีทองเพื่อเช็คบิล หรือกดสั่งอาหารแทนลูกค้าหน้าร้าน
              </div>
              <button
                type="button"
                onClick={() => setLeftMode('walkin')}
                className="px-4 py-2 rounded-full bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold pressable"
              >
                + สั่งอาหารให้{tableLabel}
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between pb-3 border-b border-[#E7E0D6]">
                <div>
                  <div className="font-serif-lux font-bold text-xl">{tableLabel}</div>
                  <div className="text-xs text-[#756C63]">{tableOrders.map((o) => o.queue_no).join(' · ')}</div>
                </div>
                <span className="font-serif-lux text-2xl font-bold tabular text-[#9A6F38]">฿{grandTotal}</span>
              </div>

              <div className="space-y-2.5 max-h-52 overflow-y-auto pr-1">
                {tableOrders
                  .flatMap((o) => o.items)
                  .map((it, idx) => (
                    <div key={`${it.menu_id}-${idx}`} className="flex items-start justify-between gap-2 text-xs">
                      <div>
                        <div className="font-bold">
                          {it.qty}× {it.menu_name}
                        </div>
                        {it.selected_options.length > 0 && (
                          <div className="text-[#756C63]">{it.selected_options.join(', ')}</div>
                        )}
                      </div>
                      <span className="font-bold tabular shrink-0">฿{it.subtotal}</span>
                    </div>
                  ))}
              </div>

              {/* Box Fee Toggle */}
              <div className="flex items-center justify-between py-2.5 border-y border-[#E7E0D6] text-xs">
                <span>กล่องพรีเมียมกลับบ้าน (+฿10)</span>
                <button
                  type="button"
                  onClick={() => setAddBoxFee((b) => !b)}
                  className={`px-3 py-1 rounded-full border font-semibold pressable ${
                    addBoxFee
                      ? 'bg-[#F4EDE2] text-[#8A5F2A] border-[#9A6F38]'
                      : 'border-[#E7E0D6] text-[#756C63]'
                  }`}
                >
                  {addBoxFee ? 'บวกแล้ว +฿10' : '+ เพิ่มค่ากล่อง'}
                </button>
              </div>

              {/* Fast Cash Denomination Buttons */}
              <div className="space-y-2">
                <div className="text-xs text-[#756C63]">รับเงินสด (ปุ่มธนบัตรด่วน)</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[grandTotal, 100, 500, 1000].map((amt, i) => (
                    <button
                      key={`${amt}-${i}`}
                      type="button"
                      onClick={() => setCashReceived(amt)}
                      className={`py-2 rounded-xl border text-xs font-semibold tabular pressable ${
                        cashReceived === amt
                          ? 'bg-[#F4EDE2] text-[#8A5F2A] border-[#9A6F38]'
                          : 'border-[#E7E0D6] bg-[#FAF8F4]'
                      }`}
                    >
                      {i === 0 ? 'พอดี' : `฿${amt}`}
                    </button>
                  ))}
                </div>
                {cashReceived > 0 && (
                  <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs">
                    <span>เงินทอน</span>
                    <span
                      className={`font-bold text-base tabular ${
                        cashReceived >= grandTotal ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {cashReceived >= grandTotal ? `฿${change}` : 'รับเงินไม่พอ'}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handlePay('cash')}
                  className="py-3 rounded-xl border border-[#E7E0D6] bg-[#FAF8F4] text-xs font-bold flex items-center justify-center gap-1.5 pressable"
                >
                  <Banknote className="w-4 h-4" />
                  รับเงินสด (ปิดโต๊ะ)
                </button>
                <button
                  type="button"
                  onClick={() => setQrOpen(true)}
                  className="py-3 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-bold flex items-center justify-center gap-1.5 pressable"
                >
                  <QrCode className="w-4 h-4 text-[#E5C99B]" />
                  QR พร้อมเพย์
                </button>
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="w-full py-2.5 rounded-xl text-xs text-[#756C63] hover:text-[#1A1715] border border-dashed border-[#E7E0D6] flex items-center justify-center gap-1.5 pressable"
              >
                <Printer className="w-3.5 h-3.5" />
                พิมพ์ใบเสร็จ / ใบปะถุง (58mm)
              </button>
            </>
          )}
        </div>
      </div>

      {/* Hidden 58mm Thermal Receipt Area (Only visible on window.print()) */}
      <div id="thermal-receipt" className="hidden print:block">
        <div className="text-center font-bold text-sm">{settings.shop_name}</div>
        <div className="text-center text-xs mb-2">
          {tableLabel} · {tableOrders.map((o) => o.queue_no).join(', ')}
        </div>
        <hr className="my-1 border-black border-dashed" />
        {tableOrders
          .flatMap((o) => o.items)
          .map((it, idx) => (
            <div key={idx} className="flex justify-between my-1">
              <span>
                {it.qty}x {it.menu_name}
                {it.selected_options.length ? ` (${it.selected_options.join(', ')})` : ''}
              </span>
              <span>{it.subtotal}</span>
            </div>
          ))}
        {boxFee > 0 && (
          <div className="flex justify-between my-1">
            <span>ค่ากล่องกลับบ้าน</span>
            <span>{boxFee}</span>
          </div>
        )}
        <hr className="my-1 border-black border-dashed" />
        <div className="flex justify-between font-bold text-sm">
          <span>รวมทั้งสิ้น</span>
          <span>฿{grandTotal}</span>
        </div>
        <div className="text-center text-xs mt-3">ขอบคุณที่อุดหนุนครับ</div>
      </div>

      {/* Walk-in Modifier Modal */}
      {walkInMenu && (
        <ModifierSheet
          menu={walkInMenu}
          options={options}
          confirmLabel="ส่งเข้าครัวทันที"
          subtitleOverride={`สั่งเพิ่มให้: ${tableLabel}`}
          onClose={() => setWalkInMenu(null)}
          onConfirm={async (item) => {
            await onWalkInOrder(selectedTable, [item]);
            setWalkInMenu(null);
          }}
        />
      )}

      {/* Real Scannable PromptPay QR Modal */}
      {qrOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrOpen(false);
          }}
        >
          <div className="bg-white border border-[#E7E0D6] w-full max-w-sm rounded-3xl p-6 space-y-4 text-center animate-sheet text-[#1A1715]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[#1A1715] text-[#E5C99B]">
                PromptPay QR
              </span>
              <button
                type="button"
                onClick={() => setQrOpen(false)}
                className="p-1.5 rounded-full bg-[#F8F5F0] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <div className="text-sm font-semibold text-[#756C63]">{tableLabel}</div>
              <div className="font-serif-lux text-3xl font-bold tabular mt-1">฿{grandTotal}</div>
            </div>
            <div className="mx-auto w-52 h-52 bg-white p-2 rounded-2xl border border-[#E7E0D6] flex items-center justify-center">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="PromptPay QR" className="w-full h-full object-contain" />
              ) : (
                <span className="text-xs text-[#756C63]">กำลังสร้าง QR...</span>
              )}
            </div>
            <div className="text-xs text-[#756C63]">
              {settings.shop_name} ({settings.promptpay_id})
              <br />
              สแกนจ่ายยอด ฿{grandTotal} อัตโนมัติด้วยแอปธนาคาร
            </div>
            <button
              type="button"
              onClick={() => handlePay('transfer')}
              className="w-full bg-[#1A1715] hover:bg-[#2D2824] text-[#FAF7F2] rounded-xl py-3 text-sm font-semibold pressable"
            >
              ยืนยันรับยอดโอนแล้ว (ปิดโต๊ะ)
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

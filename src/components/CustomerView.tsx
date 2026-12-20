import React, { useMemo, useRef, useState } from 'react';
import { Plus, ShoppingBag, Sparkles, Tag, Trash2, X } from 'lucide-react';
import type { ComboSet, MenuItem, OptionItem, Order, OrderChannel, OrderItem, ShopSettings, TableInfo } from '../types';
import { ModifierSheet } from './ModifierSheet';

interface CustomerViewProps {
  menus: MenuItem[];
  combos: ComboSet[];
  options: OptionItem[];
  tables: TableInfo[];
  orders: Order[];
  settings: ShopSettings;
  activeTable: string;
  avgPrepMin: number;
  isSangChillSource?: boolean;
  onChangeTable: (tableId: string) => void;
  onSubmitOrder: (tableNo: string, items: OrderItem[], channelOverride?: OrderChannel) => Promise<void>;
  onCancelPendingOrder: (orderId: string) => Promise<void>;
  isSubmitting: boolean;
}

export const CustomerView: React.FC<CustomerViewProps> = ({
  menus,
  combos,
  options,
  tables,
  orders,
  settings,
  activeTable,
  avgPrepMin,
  isSangChillSource = false,
  onChangeTable,
  onSubmitOrder,
  onCancelPendingOrder,
  isSubmitting,
}) => {
  const [cart, setCart] = useState<OrderItem[]>(() => {
    try {
      const saved = localStorage.getItem('khrua_siam_cart');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [activeCategory, setActiveCategory] = useState<string>('ทั้งหมด');
  const [selectedMenu, setSelectedMenu] = useState<MenuItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [lastDineInTable, setLastDineInTable] = useState<string>(
    activeTable !== 'TAKEAWAY' && activeTable !== 'SANGCHILL' ? activeTable : 'T2'
  );

  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const topMenuRef = useRef<HTMLDivElement | null>(null);

  const updateCart = (next: OrderItem[]) => {
    setCart(next);
    localStorage.setItem('khrua_siam_cart', JSON.stringify(next));
  };

  const categories = useMemo(() => Array.from(new Set(menus.map((m) => m.category))), [menus]);
  const activeCombos = useMemo(() => combos.filter((c) => c.is_active), [combos]);

  const signatureMenus = useMemo(() => {
    const badged = menus.filter(
      (m) =>
        m.is_available &&
        (m.badge === 'Signature' || m.badge === 'Michelin Pick' || m.badge === 'แนะนำ')
    );
    if (badged.length > 0) return badged;
    return menus.filter((m) => m.is_available && m.category !== 'เครื่องดื่ม').slice(0, 3);
  }, [menus]);

  const drinkUpsells = useMemo(
    () => menus.filter((m) => m.category === 'เครื่องดื่ม' && m.is_available),
    [menus]
  );

  const activeTableOrders = useMemo(
    () =>
      orders.filter((o) => {
        const matchTable = isSangChillSource
          ? o.order_type === 'sangchill' || o.table_no === 'SANGCHILL'
          : o.table_no === activeTable;
        return matchTable && !['completed', 'cancelled'].includes(o.status);
      }),
    [orders, activeTable, isSangChillSource]
  );

  const totalQty = cart.reduce((s, i) => s + i.qty, 0);
  const totalAmount = cart.reduce((s, i) => s + i.subtotal, 0);

  const scrollToCategory = (cat: string) => {
    setActiveCategory(cat);
    if (cat === 'ทั้งหมด') {
      topMenuRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const el = sectionRefs.current[cat];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const quickAddDrink = (drink: MenuItem) => {
    updateCart([
      ...cart,
      {
        menu_id: drink.menu_id,
        menu_name: drink.name,
        selected_options: [],
        note: '',
        qty: 1,
        unit_price: drink.base_price,
        subtotal: drink.base_price,
      },
    ]);
  };

  const quickAddCombo = (combo: ComboSet) => {
    updateCart([
      ...cart,
      {
        menu_id: combo.combo_id,
        menu_name: combo.name,
        selected_options: combo.items_included,
        note: 'โปรเซ็ตสุดคุ้ม',
        qty: 1,
        unit_price: combo.promo_price,
        subtotal: combo.promo_price,
      },
    ]);
  };

  const handleCheckout = async () => {
    if (!cart.length || isSubmitting) return;
    const channel: OrderChannel = isSangChillSource
      ? 'sangchill'
      : activeTable === 'TAKEAWAY'
      ? 'takeaway'
      : 'dine_in';
    await onSubmitOrder(isSangChillSource ? 'SANGCHILL' : activeTable, cart, channel);
    updateCart([]);
    setCartOpen(false);
  };

  const handleSelectDineInTable = (tableId: string) => {
    setLastDineInTable(tableId);
    onChangeTable(tableId);
  };

  const activeTableLabel = tables.find((t) => t.table_id === activeTable)?.table_name || activeTable;

  return (
    <div className="flex flex-col items-center">
      <div className="w-full max-w-[400px] bg-[#F8F5F0] sm:border border-[#E7E0D6] sm:rounded-[28px] overflow-hidden sm:shadow-xl flex flex-col relative min-h-[calc(100vh-5rem)]">
        {/* SangChill Partner Banner */}
        {isSangChillSource && (
          <div className="bg-emerald-700 text-white px-4 py-2 text-xs font-semibold flex items-center justify-between">
            <span>เชื่อมต่อจากแอป สั่งชิล (SangChill)</span>
            <span className="px-2 py-0.5 rounded-full bg-white/20 text-[11px]">สั่งคิวล่วงหน้า</span>
          </div>
        )}

        {/* Sticky Masthead + Category Strip */}
        <div className="bg-white px-4 pt-4 pb-3 border-b border-[#E7E0D6] sticky top-0 z-20 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#7A232E]" />
                <span className="text-[11px] tracking-widest uppercase text-[#9A6F38] font-semibold">
                  Fine Thai Kitchen
                </span>
              </div>
              <h1 className="font-serif-lux text-lg font-bold text-[#1A1715] leading-tight mt-0.5">
                {settings.shop_name}
              </h1>
            </div>

            {!isSangChillSource && (
              <div className="flex items-center gap-1.5">
                {activeTable !== 'TAKEAWAY' ? (
                  <select
                    value={activeTable}
                    onChange={(e) => handleSelectDineInTable(e.target.value)}
                    aria-label="เลือกโต๊ะ"
                    className="bg-[#F8F5F0] border border-[#E7E0D6] rounded-full px-3 py-1.5 text-xs font-semibold text-[#1A1715] focus:outline-none"
                  >
                    {tables
                      .filter((t) => t.table_id !== 'TAKEAWAY')
                      .map((t) => (
                        <option key={t.table_id} value={t.table_id}>
                          {t.table_name}
                        </option>
                      ))}
                  </select>
                ) : (
                  <span className="px-2.5 py-1.5 rounded-full bg-amber-50 border border-amber-300 text-amber-800 text-xs font-bold">
                    กลับบ้าน
                  </span>
                )}
              </div>
            )}
          </div>

          {/* 2-Way Order Type Pill Toggle */}
          {!isSangChillSource && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F4EFE6] border border-[#E7E0D6]">
              <button
                type="button"
                onClick={() => activeTable === 'TAKEAWAY' && onChangeTable(lastDineInTable)}
                className={`py-1.5 rounded-lg text-xs font-semibold pressable ${
                  activeTable !== 'TAKEAWAY' ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs' : 'text-[#756C63]'
                }`}
              >
                ทานที่ร้าน ({activeTable !== 'TAKEAWAY' ? activeTableLabel : tables.find((t) => t.table_id === lastDineInTable)?.table_name || 'โต๊ะ'})
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeTable !== 'TAKEAWAY') setLastDineInTable(activeTable);
                  onChangeTable('TAKEAWAY');
                }}
                className={`py-1.5 rounded-lg text-xs font-semibold pressable ${
                  activeTable === 'TAKEAWAY' ? 'bg-amber-600 text-white shadow-xs' : 'text-[#756C63]'
                }`}
              >
                สั่งกลับบ้าน / ไรเดอร์
              </button>
            </div>
          )}

          {/* Sticky Category Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {['ทั้งหมด', ...categories].map((cat) => {
              const active = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => scrollToCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border pressable ${
                    active
                      ? 'bg-[#1A1715] text-[#FAF7F2] border-transparent'
                      : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Content */}
        <div ref={topMenuRef} className="p-3.5 space-y-5 flex-1 pb-28 scroll-mt-36">
          {/* Live Order Queue Tracker with Real Prep Time + Safe Cancel */}
          {activeTableOrders.length > 0 &&
            (() => {
              const latest = activeTableOrders[activeTableOrders.length - 1];
              const kitchenActive = orders.filter((o) => o.status === 'pending' || o.status === 'cooking');
              const myIndex = kitchenActive.findIndex((o) => o.order_id === latest.order_id);
              const queuesAhead = latest.status === 'ready' ? 0 : myIndex >= 0 ? myIndex : 0;
              const estMinutes = latest.status === 'ready' ? 0 : Math.max(2, Math.round((queuesAhead + 1) * avgPrepMin));
              const steps = [
                { key: 'pending', label: 'รับคิวแล้ว' },
                { key: 'cooking', label: 'เชฟกำลังปรุง' },
                { key: 'ready', label: 'พร้อมเสิร์ฟ' },
              ];
              const currentIdx = steps.findIndex((s) => s.key === latest.status);

              const statusHeadline =
                latest.status === 'ready'
                  ? 'อาหารพร้อมรับแล้ว!'
                  : latest.status === 'cooking'
                  ? `เชฟกำลังปรุง (~${estMinutes} นาที)`
                  : queuesAhead === 0
                  ? `รอคิวปรุง (~${estMinutes} นาที)`
                  : `รออีก ${queuesAhead} คิว (~${estMinutes} นาที)`;

              return (
                <div className="bg-white border border-[#E7E0D6] rounded-2xl p-3.5 shadow-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2.5 py-0.5 rounded-full bg-[#1A1715] text-[#E5C99B] text-xs font-bold tabular shrink-0">
                        {latest.queue_no}
                      </span>
                      <span className="text-xs font-semibold text-[#1A1715] truncate">{statusHeadline}</span>
                    </div>
                    <span className="text-xs font-bold tabular text-[#9A6F38] shrink-0">฿{latest.total_price}</span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {steps.map((s, idx) => (
                      <div key={s.key}>
                        <div className={`h-1.5 rounded-full ${idx <= currentIdx ? 'bg-[#9A6F38]' : 'bg-[#EAE3D8]'}`} />
                        <div
                          className={`text-[11px] mt-1 ${
                            idx <= currentIdx ? 'font-bold text-[#1A1715]' : 'text-[#756C63]'
                          }`}
                        >
                          {s.label}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Safe Cancel: only allowed while status === 'pending' */}
                  {latest.status === 'pending' && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => onCancelPendingOrder(latest.order_id)}
                        className="text-[11px] text-[#756C63] hover:text-red-600 underline"
                      >
                        ยกเลิกคิวนี้ (ก่อนเชฟเริ่มปรุง)
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

          {/* Chef's Promo Combo Sets */}
          {activeCombos.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-[#7A232E]" />
                  <h2 className="font-serif-lux text-base font-bold text-[#1A1715]">โปรเซ็ตสุดคุ้ม</h2>
                </div>
                <span className="text-[11px] text-[#7A232E] font-semibold">ประหยัดกว่าสั่งแยก</span>
              </div>
              <div className="space-y-2.5">
                {activeCombos.map((c) => (
                  <button
                    key={c.combo_id}
                    type="button"
                    onClick={() => quickAddCombo(c)}
                    className="w-full text-left bg-white border border-[#DFC9A6] rounded-2xl p-2.5 flex items-center gap-3 shadow-xs pressable"
                  >
                    <img src={c.image_url} alt={c.name} className="w-16 h-16 rounded-xl object-cover shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-xs text-[#1A1715] line-clamp-1">{c.name}</div>
                      <div className="text-[11px] text-[#756C63] line-clamp-1 mt-0.5">{c.description}</div>
                      <div className="flex items-center gap-2 mt-1.5">
                        <span className="font-bold text-sm tabular text-[#7A232E]">฿{c.promo_price}</span>
                        <span className="text-[11px] text-[#756C63] line-through tabular">฿{c.original_price}</span>
                      </div>
                    </div>
                    <span className="w-8 h-8 rounded-full bg-[#1A1715] text-[#E5C99B] flex items-center justify-center shrink-0">
                      <Plus className="w-4 h-4" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Chef's Signature Carousel */}
          {signatureMenus.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#9A6F38]" />
                  <h2 className="font-serif-lux text-base font-bold text-[#1A1715]">เมนูแนะนำจากเชฟ</h2>
                </div>
                <span className="text-[11px] text-[#756C63]">เลื่อนดู →</span>
              </div>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {signatureMenus.map((m) => (
                  <button
                    key={m.menu_id}
                    type="button"
                    onClick={() => setSelectedMenu(m)}
                    className="w-44 shrink-0 text-left bg-white border border-[#E7E0D6] rounded-2xl overflow-hidden shadow-xs pressable"
                  >
                    <div className="relative h-28 bg-[#EFEAE2]">
                      <img src={m.image_url} alt={m.name} className="w-full h-full object-cover" />
                      {m.badge && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#7A232E] text-[#FFF8F5]">
                          {m.badge}
                        </span>
                      )}
                    </div>
                    <div className="p-2.5">
                      <div className="font-bold text-xs text-[#1A1715] truncate">{m.name}</div>
                      <div className="flex items-center justify-between mt-1.5">
                        <span className="text-xs font-bold tabular text-[#9A6F38]">฿{m.base_price}</span>
                        <span className="w-6 h-6 rounded-full bg-[#1A1715] text-[#E5C99B] flex items-center justify-center">
                          <Plus className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Grouped 2-Column Photo Menu Sections */}
          {categories.map((cat) => {
            const catMenus = menus.filter((m) => m.category === cat);
            return (
              <div
                key={cat}
                ref={(el) => {
                  sectionRefs.current[cat] = el;
                }}
                className="space-y-2.5 scroll-mt-36"
              >
                <div className="flex items-center justify-between border-b border-[#E7E0D6] pb-1.5">
                  <h2 className="font-serif-lux text-base font-bold text-[#1A1715]">{cat}</h2>
                  <span className="text-[11px] text-[#756C63] tabular">{catMenus.length} รายการ</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {catMenus.map((m) => {
                    const soldOut = !m.is_available;
                    return (
                      <article
                        key={m.menu_id}
                        onClick={() => !soldOut && setSelectedMenu(m)}
                        className={`bg-white border border-[#E7E0D6] rounded-2xl overflow-hidden flex flex-col shadow-xs ${
                          soldOut ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer pressable'
                        }`}
                      >
                        <div className="relative aspect-[4/3] bg-[#EFEAE2] overflow-hidden">
                          <img src={m.image_url} alt={m.name} className="w-full h-full object-cover" />
                          {soldOut ? (
                            <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                              <span className="px-2.5 py-1 rounded-full bg-white text-[#1A1715] text-[11px] font-bold">
                                หมดชั่วคราว
                              </span>
                            </div>
                          ) : (
                            m.badge && (
                              <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#1A1715]/85 text-[#E5C99B]">
                                {m.badge}
                              </span>
                            )
                          )}
                        </div>
                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                          <h3 className="font-bold text-xs text-[#1A1715] leading-snug line-clamp-1">{m.name}</h3>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-sm tabular text-[#1A1715]">฿{m.base_price}</span>
                            <span
                              className={`w-7 h-7 rounded-full flex items-center justify-center ${
                                soldOut ? 'bg-[#EFEAE2] text-[#756C63]' : 'bg-[#1A1715] text-[#E5C99B]'
                              }`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Sticky Floating Cart Bar */}
        {totalQty > 0 && (
          <div className="sticky bottom-0 inset-x-0 p-3 bg-white/95 backdrop-blur border-t border-[#E7E0D6]">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="w-full bg-[#1A1715] hover:bg-[#2D2824] text-[#FAF7F2] rounded-2xl px-4 py-3.5 flex items-center justify-between pressable shadow-lg"
            >
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#C6A26B] text-[#1A1715] font-bold text-xs flex items-center justify-center tabular">
                  {totalQty}
                </span>
                <span className="text-xs font-semibold tracking-wide flex items-center gap-1.5">
                  <ShoppingBag className="w-3.5 h-3.5" />
                  ตรวจสอบรายการ &amp; ส่งครัว
                </span>
              </div>
              <span className="text-sm font-bold tabular text-[#E5C99B]">฿{totalAmount}</span>
            </button>
          </div>
        )}
      </div>

      {selectedMenu && (
        <ModifierSheet
          menu={selectedMenu}
          options={options}
          onClose={() => setSelectedMenu(null)}
          onConfirm={(item) => {
            updateCart([...cart, item]);
            setSelectedMenu(null);
          }}
        />
      )}

      {/* Cart & Upsell Modal */}
      {cartOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCartOpen(false);
          }}
        >
          <div className="bg-white border border-[#E7E0D6] w-full sm:max-w-[400px] rounded-t-3xl sm:rounded-3xl max-h-[88vh] flex flex-col overflow-hidden animate-sheet text-[#1A1715]">
            <div className="px-5 py-4 border-b border-[#E7E0D6] flex items-center justify-between">
              <div>
                <h3 className="font-serif-lux text-lg font-bold">สรุปรายการอาหาร</h3>
                <p className="text-xs text-[#756C63]">
                  {isSangChillSource ? 'สั่งผ่านแอป สั่งชิล' : activeTableLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="p-1.5 rounded-full bg-[#F8F5F0] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              <div className="space-y-3">
                {cart.map((item, idx) => (
                  <div
                    key={`${item.menu_id}-${idx}`}
                    className="flex items-start justify-between gap-2 pb-3 border-b border-[#E7E0D6] last:border-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold">
                        {item.qty}× {item.menu_name}
                      </div>
                      {item.selected_options.length > 0 && (
                        <div className="text-xs text-[#756C63]">{item.selected_options.join(' · ')}</div>
                      )}
                      {item.note && <div className="text-xs text-[#9A6F38] font-semibold mt-0.5">{item.note}</div>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-bold tabular">฿{item.subtotal}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = cart.filter((_, i) => i !== idx);
                          updateCart(next);
                          if (!next.length) setCartOpen(false);
                        }}
                        className="p-1 text-[#756C63] hover:text-red-600"
                        aria-label="ลบรายการ"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {drinkUpsells.length > 0 && (
                <div className="pt-3 border-t border-[#E7E0D6] space-y-2">
                  <div className="text-xs font-bold text-[#9A6F38]">รับเครื่องดื่มเพิ่มไหม? (แตะเพิ่มทันที)</div>
                  <div className="flex gap-2 overflow-x-auto no-scrollbar">
                    {drinkUpsells.map((d) => (
                      <button
                        key={d.menu_id}
                        type="button"
                        onClick={() => quickAddDrink(d)}
                        className="shrink-0 flex items-center gap-2 px-2.5 py-2 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] pressable"
                      >
                        <img src={d.image_url} alt={d.name} className="w-8 h-8 rounded-lg object-cover" />
                        <div className="text-left">
                          <div className="text-xs font-semibold">{d.name}</div>
                          <div className="text-[11px] text-[#9A6F38] font-bold tabular">+฿{d.base_price}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="p-5 border-t border-[#E7E0D6] space-y-3 bg-[#FAF8F4]">
              <div className="flex items-center justify-between text-sm">
                <span className="text-[#756C63]">ยอดรวมทั้งสิ้น</span>
                <span className="text-lg font-bold tabular">฿{totalAmount}</span>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCheckout}
                className="w-full bg-[#1A1715] hover:bg-[#2D2824] disabled:opacity-50 text-[#FAF7F2] rounded-xl py-3.5 text-sm font-semibold pressable"
              >
                {isSubmitting ? 'กำลังส่งออเดอร์เข้าครัว...' : 'ยืนยันส่งออเดอร์เข้าครัว'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

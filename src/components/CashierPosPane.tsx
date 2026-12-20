import React, { useMemo, useRef, useState } from 'react';
import {
  Banknote,
  ChefHat,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  Search,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { HeldPosBill, MenuItem, OrderItem, TableInfo } from '../types';
import { generatePromptPayQrDataUrl } from '../utils/promptpay';
import { maskPromptPayId } from '../utils/rawbt';

const CUSTOM_ITEM_PRESETS = ['ขนมหน้าเคาน์เตอร์', 'ขนมหวาน / ของทานเล่น', 'น้ำอัดลม / น้ำแข็ง', 'ของฝาก / สินค้าหน้าร้าน'];
const CUSTOM_PRICE_PRESETS = [10, 15, 20, 25, 30, 40, 50, 100];

interface CashierPosPaneProps {
  menus: MenuItem[];
  dineInTables: TableInfo[];
  walkInTarget: string;
  onChangeTarget: (target: string) => void;
  posCart: OrderItem[];
  onUpdatePosCart: (next: OrderItem[]) => void;
  posSkipKitchen: boolean;
  onToggleSkipKitchen: (next: boolean) => void;
  heldBills: HeldPosBill[];
  onHoldCurrentBill: () => void;
  onResumeHeldBill: (billId: string) => void;
  onDeleteHeldBill: (billId: string) => void;
  onOpenMenuModifier: (menu: MenuItem) => void;
  onSendPosOrder: () => Promise<void>;
  onInstantCheckoutPos: (method: 'cash' | 'transfer', cashReceived: number, discountAmount: number) => Promise<void>;
  shopName: string;
  promptpayId: string;
  isActionBusy: boolean;
}

export const CashierPosPane: React.FC<CashierPosPaneProps> = ({
  menus,
  dineInTables,
  walkInTarget,
  onChangeTarget,
  posCart,
  onUpdatePosCart,
  posSkipKitchen,
  onToggleSkipKitchen,
  heldBills,
  onHoldCurrentBill,
  onResumeHeldBill,
  onDeleteHeldBill,
  onOpenMenuModifier,
  onSendPosOrder,
  onInstantCheckoutPos,
  shopName,
  promptpayId,
  isActionBusy,
}) => {
  const [activeCat, setActiveCat] = useState<string>('ทั้งหมด');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [customOpen, setCustomOpen] = useState<boolean>(false);
  const [customName, setCustomName] = useState<string>('ขนมหน้าเคาน์เตอร์');
  const [customPrice, setCustomPrice] = useState<string>('20');
  const [customQty, setCustomQty] = useState<number>(1);
  const [customSkipKitchen, setCustomSkipKitchen] = useState<boolean>(true);

  const [instantPayOpen, setInstantPayOpen] = useState<boolean>(false);
  const [instantDiscount, setInstantDiscount] = useState<number>(0);
  const [instantCash, setInstantCash] = useState<number>(0);
  const [instantMethod, setInstantMethod] = useState<'cash' | 'transfer'>('cash');
  const [instantQrUrl, setInstantQrUrl] = useState<string>('');
  const [instantTransferVerified, setInstantTransferVerified] = useState<boolean>(false);

  const quickTapRef = useRef<{ key: string; ts: number }>({ key: '', ts: 0 });

  const categories = useMemo(
    () => Array.from(new Set(menus.map((m) => m.category).filter(Boolean))),
    [menus]
  );

  const filteredMenus = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menus.filter((m) => {
      if (activeCat !== 'ทั้งหมด' && activeCat !== '__CUSTOM__' && m.category !== activeCat) return false;
      if (q && !m.name.toLowerCase().includes(q) && !m.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menus, activeCat, searchQuery]);

  const posTotalQty = posCart.reduce((s, it) => s + it.qty, 0);
  const posSubtotal = posCart.reduce((s, it) => s + it.subtotal, 0);
  const instantNetTotal = Math.max(0, posSubtotal - instantDiscount);
  const instantChange = instantCash >= instantNetTotal ? instantCash - instantNetTotal : 0;

  React.useEffect(() => {
    if (!(instantPayOpen && instantMethod === 'transfer' && instantNetTotal > 0)) return;
    let active = true;
    generatePromptPayQrDataUrl(promptpayId, instantNetTotal).then((url) => {
      if (active) setInstantQrUrl(url);
    });
    return () => {
      active = false;
    };
  }, [instantPayOpen, instantMethod, instantNetTotal, promptpayId]);

  const activeInstantQrUrl =
    instantPayOpen && instantMethod === 'transfer' && instantNetTotal > 0 ? instantQrUrl : '';

  const addItemToPosCart = (item: OrderItem) => {
    const existingIdx = posCart.findIndex(
      (c) =>
        c.menu_id === item.menu_id &&
        c.menu_name === item.menu_name &&
        c.unit_price === item.unit_price &&
        c.note === item.note &&
        c.selected_options.join('|') === item.selected_options.join('|') &&
        Boolean(c.skip_kitchen) === Boolean(item.skip_kitchen)
    );
    const next =
      existingIdx >= 0
        ? posCart.map((c, idx) =>
            idx === existingIdx
              ? { ...c, qty: c.qty + item.qty, subtotal: c.unit_price * (c.qty + item.qty) }
              : c
          )
        : [...posCart, item];
    onUpdatePosCart(next);

    // Smart default: if all items in POS cart are counter/skip-kitchen items, skip kitchen automatically
    const allSkip = next.every((it) => Boolean(it.skip_kitchen));
    onToggleSkipKitchen(allSkip);
  };

  const handleMenuTap = (menu: MenuItem) => {
    if (!menu.is_available) return;
    if (menu.option_groups.length > 0) {
      onOpenMenuModifier(menu);
      return;
    }
    const now = Date.now();
    const tapKey = `menu:${menu.menu_id}`;
    if (quickTapRef.current.key === tapKey && now - quickTapRef.current.ts < 300) return;
    quickTapRef.current = { key: tapKey, ts: now };

    const isDrink = menu.category === 'เครื่องดื่ม';
    addItemToPosCart({
      menu_id: menu.menu_id,
      menu_name: menu.name,
      selected_options: [],
      note: '',
      qty: 1,
      unit_price: menu.base_price,
      subtotal: menu.base_price,
      skip_kitchen: isDrink,
    });
  };

  const handleAddCustomItem = () => {
    const price = Math.max(0, Number(customPrice) || 0);
    const cleanName = customName.trim() || 'สินค้าหน้าร้าน';
    if (price <= 0) return;
    addItemToPosCart({
      menu_id: `CUSTOM-${Math.round(price)}`,
      menu_name: cleanName,
      selected_options: customSkipKitchen ? ['สินค้านอกเมนู'] : ['สินค้านอกเมนู', 'เข้าครัว'],
      note: '',
      qty: customQty,
      unit_price: price,
      subtotal: price * customQty,
      is_custom: true,
      skip_kitchen: customSkipKitchen,
    });
    setCustomQty(1);
    setCustomOpen(false);
    if (activeCat === '__CUSTOM__') setActiveCat('ทั้งหมด');
  };

  const updateCartQty = (idx: number, delta: number) => {
    const target = posCart[idx];
    if (!target) return;
    const nextQty = target.qty + delta;
    if (nextQty <= 0) {
      onUpdatePosCart(posCart.filter((_, i) => i !== idx));
      return;
    }
    onUpdatePosCart(
      posCart.map((it, i) => (i === idx ? { ...it, qty: nextQty, subtotal: it.unit_price * nextQty } : it))
    );
  };

  const appendCashDigit = (digit: string) => {
    const currStr = instantCash > 0 ? String(Math.floor(instantCash)) : '';
    const nextStr = (currStr + digit).slice(0, 6);
    setInstantCash(Number(nextStr) || 0);
  };

  return (
    <div className="p-4 space-y-3.5">
      {/* Order Target Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[#756C63] font-semibold">ปลายทางบิล:</span>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onChangeTarget('TAKEAWAY')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl font-bold border pressable ${
              walkInTarget === 'TAKEAWAY'
                ? 'bg-amber-600 text-white border-transparent'
                : 'bg-white border-[#E7E0D6] text-[#756C63]'
            }`}
          >
            หน้าร้าน / กลับบ้าน
          </button>
          {dineInTables.map((t) => (
            <button
              key={t.table_id}
              type="button"
              onClick={() => onChangeTarget(t.table_id)}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl font-bold border pressable ${
                walkInTarget === t.table_id
                  ? 'bg-[#1A1715] text-[#FAF7F2] border-transparent'
                  : 'bg-white border-[#E7E0D6] text-[#756C63]'
              }`}
            >
              {t.table_name}
            </button>
          ))}
        </div>
      </div>

      {/* Held Bills Strip */}
      {heldBills.length > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-2.5 space-y-2">
          <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1.5">
            <PauseCircle className="w-3.5 h-3.5 text-amber-700" />
            <span>บิลที่พักไว้ ({heldBills.length}) — แตะเพื่อเรียกกลับมาคิดเงินต่อ</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {heldBills.map((hb) => (
              <div
                key={hb.id}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-amber-300 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onResumeHeldBill(hb.id)}
                  className="font-bold text-[#1A1715] flex items-center gap-1 pressable"
                >
                  <PlayCircle className="w-3.5 h-3.5 text-amber-700" />
                  <span>{hb.label}</span>
                  <span className="text-[#9A6F38] tabular">
                    (฿{hb.items.reduce((s, i) => s + i.subtotal, 0)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteHeldBill(hb.id)}
                  className="p-0.5 text-[#756C63] hover:text-red-600"
                  aria-label="ลบบิลที่พักไว้"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search + Custom Counter Item Button */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-[#9E968C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาเมนู เช่น กะเพรา, ชา..."
            className="w-full min-h-[44px] pl-9 pr-8 py-2 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs focus:outline-none focus:border-[#9A6F38]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#756C63]"
              aria-label="ล้างคำค้นหา"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCustomOpen((o) => !o)}
          className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 pressable ${
            customOpen
              ? 'bg-[#9A6F38] text-white border-[#9A6F38]'
              : 'bg-[#F4EDE2] text-[#8A5F2A] border-[#DFC9A6]'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          <span>+ สินค้านอกเมนู / ขนม</span>
        </button>
      </div>

      {/* Category Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {['ทั้งหมด', ...categories].map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => {
              setActiveCat(cat);
              setCustomOpen(false);
            }}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border pressable ${
              activeCat === cat && !customOpen
                ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Custom Counter / Snack Quick Item Builder */}
      {customOpen && (
        <div className="rounded-2xl bg-[#FAF8F4] border-2 border-[#DFC9A6] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-bold text-[#1A1715]">เพิ่มสินค้านอกเมนู / ขนมหน้าเคาน์เตอร์</div>
            <button
              type="button"
              onClick={() => setCustomOpen(false)}
              className="p-1 text-[#756C63]"
              aria-label="ปิด"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CUSTOM_ITEM_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setCustomName(preset)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border pressable ${
                  customName === preset
                    ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                    : 'bg-white text-[#1A1715] border-[#E7E0D6]'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="ชื่อสินค้า เช่น ขนมเปี๊ยะ, ลูกชิ้น..."
              className="min-h-[46px] px-3.5 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs font-semibold focus:outline-none focus:border-[#9A6F38]"
            />
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[#9A6F38]">฿</span>
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={customPrice}
                  onChange={(e) => setCustomPrice(e.target.value)}
                  placeholder="ราคา"
                  className="w-full min-h-[46px] pl-7 pr-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-sm font-bold tabular focus:outline-none focus:border-[#9A6F38]"
                />
              </div>
              <div className="flex items-center border border-[#E7E0D6] rounded-xl bg-white">
                <button
                  type="button"
                  onClick={() => setCustomQty((q) => Math.max(1, q - 1))}
                  className="w-10 h-11 flex items-center justify-center pressable"
                  aria-label="ลดจำนวน"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-7 text-center text-sm font-bold tabular">{customQty}</span>
                <button
                  type="button"
                  onClick={() => setCustomQty((q) => q + 1)}
                  className="w-10 h-11 flex items-center justify-center pressable"
                  aria-label="เพิ่มจำนวน"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CUSTOM_PRICE_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setCustomPrice(String(p))}
                className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border tabular pressable ${
                  Number(customPrice) === p
                    ? 'bg-[#9A6F38] text-white border-[#9A6F38]'
                    : 'bg-white border-[#E7E0D6] text-[#1A1715]'
                }`}
              >
                ฿{p}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex items-center gap-2 text-xs font-semibold text-[#1A1715] cursor-pointer">
              <input
                type="checkbox"
                checked={customSkipKitchen}
                onChange={(e) => setCustomSkipKitchen(e.target.checked)}
                className="w-4 h-4 accent-[#9A6F38]"
              />
              <span>ของหยิบหน้าร้าน (ไม่ต้องส่งขึ้นจอครัว)</span>
            </label>
            <button
              type="button"
              onClick={handleAddCustomItem}
              disabled={(Number(customPrice) || 0) <= 0}
              className="min-h-[48px] px-5 py-2.5 rounded-xl bg-[#1A1715] disabled:opacity-40 text-[#E5C99B] text-xs font-bold pressable"
            >
              + เพิ่มลงตะกร้า (฿{(Math.max(0, Number(customPrice) || 0) * customQty).toFixed(0)})
            </button>
          </div>
        </div>
      )}

      {/* Menu Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[340px] overflow-y-auto pr-1">
        {filteredMenus.map((m) => (
          <button
            key={m.menu_id}
            type="button"
            disabled={!m.is_available}
            onClick={() => handleMenuTap(m)}
            className={`text-left rounded-2xl overflow-hidden border border-[#E7E0D6] bg-white pressable ${
              m.is_available ? 'hover:border-[#9A6F38]' : 'opacity-40 cursor-not-allowed'
            }`}
          >
            <div className="h-20 bg-[#EFEAE2] relative">
              <img src={m.image_url} alt={m.name} className="w-full h-full object-cover" />
              {m.option_groups.length === 0 && m.is_available && (
                <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-full bg-[#1A1715]/85 text-[#E5C99B] text-[10px] font-bold">
                  + แตะเพิ่มเลย
                </span>
              )}
            </div>
            <div className="p-2.5">
              <div className="font-bold text-xs truncate">{m.name}</div>
              <div className="text-xs text-[#9A6F38] font-bold tabular mt-0.5">฿{m.base_price}</div>
            </div>
          </button>
        ))}
      </div>

      {/* POS Quick Cart Footer */}
      {posCart.length > 0 && (
        <div className="rounded-2xl bg-[#FAF8F4] border-2 border-[#1A1715]/15 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#1A1715]">
              <ShoppingBag className="w-4 h-4 text-[#9A6F38]" />
              <span>
                ตะกร้าหน้าร้าน ({posTotalQty} รายการ) ·{' '}
                <span className="text-[#9A6F38] tabular text-sm">฿{posSubtotal}</span>
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onHoldCurrentBill}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold flex items-center gap-1 pressable"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                พักบิล
              </button>
              <button
                type="button"
                onClick={() => onUpdatePosCart([])}
                className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white border border-[#E7E0D6] text-[11px] font-semibold text-red-600 pressable"
              >
                ล้างตะกร้า
              </button>
            </div>
          </div>

          <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
            {posCart.map((it, idx) => (
              <div
                key={`${it.menu_id}-${idx}`}
                className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-[#E7E0D6] text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-bold truncate">{it.menu_name}</div>
                  {it.selected_options.length > 0 && (
                    <div className="text-[11px] text-[#756C63] truncate">{it.selected_options.join(', ')}</div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => updateCartQty(idx, -1)}
                    className="w-8 h-8 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] flex items-center justify-center pressable"
                    aria-label="ลดจำนวน"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-6 text-center font-bold tabular">{it.qty}</span>
                  <button
                    type="button"
                    onClick={() => updateCartQty(idx, 1)}
                    className="w-8 h-8 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] flex items-center justify-center pressable"
                    aria-label="เพิ่มจำนวน"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-12 text-right font-bold tabular">฿{it.subtotal}</span>
                  <button
                    type="button"
                    onClick={() => onUpdatePosCart(posCart.filter((_, i) => i !== idx))}
                    className="p-1 text-[#756C63] hover:text-red-600"
                    aria-label="ลบรายการ"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between text-xs pt-1 border-t border-[#E7E0D6]">
            <label className="flex items-center gap-2 font-semibold text-[#1A1715] cursor-pointer">
              <input
                type="checkbox"
                checked={!posSkipKitchen}
                onChange={(e) => onToggleSkipKitchen(!e.target.checked)}
                className="w-4 h-4 accent-[#1A1715]"
              />
              <ChefHat className="w-3.5 h-3.5 text-[#9A6F38]" />
              <span>ส่งรายการขึ้นจอครัว</span>
            </label>
            <span className="text-[11px] text-[#756C63]">
              {posSkipKitchen ? 'โหมดรับหน้าร้านเลย (ไม่ขึ้นจอครัว)' : 'เข้าคิวครัวปกติ'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={isActionBusy}
              onClick={() => void onSendPosOrder()}
              className="min-h-[50px] py-3 px-3 rounded-xl bg-white border-2 border-[#1A1715] text-[#1A1715] text-xs font-bold pressable"
            >
              {walkInTarget === 'TAKEAWAY' ? 'ส่งเข้าคิว (รอจ่าย)' : `ลงบิลโต๊ะ ${walkInTarget}`}
            </button>
            <button
              type="button"
              disabled={isActionBusy}
              onClick={() => {
                setInstantDiscount(0);
                setInstantCash(0);
                setInstantMethod('cash');
                setInstantTransferVerified(false);
                setInstantPayOpen(true);
              }}
              className="min-h-[50px] py-3 px-3 rounded-xl bg-[#1A1715] text-[#E5C99B] text-xs font-bold flex items-center justify-center gap-1.5 pressable"
            >
              <Banknote className="w-4 h-4" />
              <span>คิดเงินเลย (฿{posSubtotal})</span>
            </button>
          </div>
        </div>
      )}

      {/* POS Instant Checkout Modal (for Walk-in / Counter Snacks) */}
      {instantPayOpen && posCart.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setInstantPayOpen(false)}
        >
          <div className="bg-white border border-[#E7E0D6] w-full max-w-md rounded-3xl p-5 space-y-4 animate-sheet text-[#1A1715] shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-serif-lux text-xl font-bold">คิดเงินหน้าร้านทันที</h3>
                <div className="text-xs text-[#756C63]">
                  {posTotalQty} รายการ · {posSkipKitchen ? 'รับของเลย (ไม่ขึ้นจอครัว)' : 'ส่งคิวเข้าครัวพร้อมจ่าย'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstantPayOpen(false)}
                className="p-2 rounded-full bg-[#FAF8F4] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Discount Row */}
            <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#756C63]">ส่วนลดท้ายบิล</span>
                <div className="flex flex-wrap gap-1">
                  {[0, 10, 20, 50].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setInstantDiscount(d)}
                      className={`px-2.5 py-1 rounded-lg font-bold border pressable ${
                        instantDiscount === d
                          ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                          : 'bg-white border-[#E7E0D6] text-[#756C63]'
                      }`}
                    >
                      {d === 0 ? 'ไม่มี' : `-฿${d}`}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-dashed border-[#DFC9A6]">
                <span className="font-bold">ยอดรับสุทธิ</span>
                <span className="font-serif-lux text-2xl font-bold tabular text-[#9A6F38]">
                  ฿{instantNetTotal.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Payment Method Toggle */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setInstantMethod('cash')}
                className={`min-h-[48px] py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 pressable ${
                  instantMethod === 'cash'
                    ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                    : 'bg-[#FAF8F4] border-[#E7E0D6] text-[#1A1715]'
                }`}
              >
                <Banknote className="w-4 h-4" />
                เงินสด
              </button>
              <button
                type="button"
                onClick={() => setInstantMethod('transfer')}
                className={`min-h-[48px] py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 pressable ${
                  instantMethod === 'transfer'
                    ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                    : 'bg-[#FAF8F4] border-[#E7E0D6] text-[#1A1715]'
                }`}
              >
                <QrCode className="w-4 h-4" />
                QR พร้อมเพย์
              </button>
            </div>

            {instantMethod === 'cash' ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-4 gap-1.5">
                  {[instantNetTotal, 100, 500, 1000].map((amt, i) => (
                    <button
                      key={`${amt}-${i}`}
                      type="button"
                      onClick={() => setInstantCash(amt)}
                      className={`min-h-[44px] py-2 rounded-xl border text-xs font-bold tabular pressable ${
                        instantCash === amt
                          ? 'bg-[#F4EDE2] text-[#8A5F2A] border-[#9A6F38]'
                          : 'bg-[#FAF8F4] border-[#E7E0D6]'
                      }`}
                    >
                      {i === 0 ? 'พอดี' : `฿${amt}`}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[20, 50, 100, 500].map((add) => (
                    <button
                      key={add}
                      type="button"
                      onClick={() => setInstantCash((c) => c + add)}
                      className="min-h-[40px] py-1.5 rounded-xl border border-[#DFC9A6] bg-white text-[11px] font-bold text-[#8A5F2A] tabular pressable"
                    >
                      +฿{add}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        if (k === 'C') setInstantCash(0);
                        else if (k === '⌫') setInstantCash((c) => Math.floor(c / 10));
                        else appendCashDigit(k);
                      }}
                      className="min-h-[46px] rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-base font-bold tabular pressable"
                    >
                      {k}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                  <div>
                    <div className="text-[#756C63]">รับมา ฿{instantCash.toFixed(0)}</div>
                    <div className="font-bold text-emerald-900">เงินทอน</div>
                  </div>
                  <span
                    className={`text-xl font-bold tabular ${
                      instantCash === 0 || instantCash >= instantNetTotal ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {instantCash > 0 && instantCash < instantNetTotal
                      ? `ขาด ฿${(instantNetTotal - instantCash).toFixed(0)}`
                      : `฿${instantChange.toFixed(2)}`}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isActionBusy || (instantCash > 0 && instantCash < instantNetTotal)}
                  onClick={async () => {
                    const tendered = instantCash > 0 ? instantCash : instantNetTotal;
                    await onInstantCheckoutPos('cash', tendered, instantDiscount);
                    setInstantPayOpen(false);
                  }}
                  className="w-full min-h-[52px] rounded-xl bg-[#1A1715] hover:bg-[#2D2824] disabled:opacity-45 text-[#E5C99B] text-sm font-bold pressable"
                >
                  ยืนยันรับเงินสด · ปิดบิล
                </button>
              </div>
            ) : (
              <div className="space-y-3 text-center">
                {activeInstantQrUrl && (
                  <img
                    src={activeInstantQrUrl}
                    alt="PromptPay QR"
                    className="w-44 h-44 mx-auto rounded-2xl border border-[#E7E0D6] p-2 bg-white"
                  />
                )}
                <div className="text-xs text-[#756C63]">
                  {shopName} ({maskPromptPayId(promptpayId)})
                </div>
                <label className="flex items-center gap-2.5 text-left p-3 rounded-xl bg-emerald-50 border border-emerald-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={instantTransferVerified}
                    onChange={(e) => setInstantTransferVerified(e.target.checked)}
                    className="w-4 h-4 accent-emerald-700 shrink-0"
                  />
                  <span className="text-xs font-bold text-emerald-950">
                    ตรวจยอดโอน ฿{instantNetTotal.toFixed(2)} เข้าบัญชีเรียบร้อยแล้ว
                  </span>
                </label>
                <button
                  type="button"
                  disabled={isActionBusy || !instantTransferVerified}
                  onClick={async () => {
                    await onInstantCheckoutPos('transfer', instantNetTotal, instantDiscount);
                    setInstantPayOpen(false);
                  }}
                  className="w-full min-h-[52px] rounded-xl bg-[#1A1715] disabled:opacity-40 text-[#E5C99B] text-sm font-bold pressable"
                >
                  ยืนยันรับยอดโอน · ปิดบิล
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

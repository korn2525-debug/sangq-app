import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  HandHelping,
  Minus,
  Pencil,
  Plus,
  QrCode,
  Receipt,
  RotateCcw,
  Search,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BillRequest,
  BusyMode,
  ComboSet,
  MenuItem,
  OptionItem,
  Order,
  OrderChannel,
  OrderItem,
  ServiceRequest,
  ShopSettings,
  TableInfo,
  TableSessionMeta,
} from '../types';
import { generatePromptPayQrDataUrl } from '../utils/promptpay';
import { maskPromptPayId } from '../utils/rawbt';
import { playKitchenChime, unlockAudio } from '../utils/sound';
import { downloadQueueTicketPng } from '../utils/ticketCard';
import { ModifierSheet } from './ModifierSheet';

const STORAGE_KEY_RECENT_ITEMS = 'sangq_recent_items_v1';
const STORAGE_KEY_CUST_CONTACT = 'sangq_customer_contact_v1';
const SERVICE_PRESETS = [
  'ขอพริกน้ำปลา',
  'ขอช้อนส้อม / ตะเกียบ',
  'ขอน้ำแข็ง / น้ำเปล่าเพิ่ม',
  'ขอทิชชู่ / จานแบ่ง',
  'เรียกพนักงานที่โต๊ะ',
];

interface CustomerViewProps {
  menus: MenuItem[];
  combos: ComboSet[];
  options: OptionItem[];
  tables: TableInfo[];
  orders: Order[];
  settings: ShopSettings;
  activeTable: string;
  avgPrepMin: number;
  busyMode: BusyMode;
  requireTableCode: boolean;
  requirePrepayTakeaway: boolean;
  tableCodes: Record<string, string>;
  tableMeta?: Record<string, TableSessionMeta>;
  billRequests: Record<string, BillRequest>;
  serviceRequests?: Record<string, ServiceRequest>;
  rushOrderIds?: string[];
  isSangChillSource?: boolean;
  onChangeTable: (tableId: string) => void;
  onSubmitOrder: (
    tableNo: string,
    items: OrderItem[],
    channelOverride?: OrderChannel,
    meta?: { customer_name?: string; phone_last4?: string; prepaid?: boolean }
  ) => Promise<void>;
  onCancelPendingOrder: (orderId: string) => Promise<void>;
  onRequestCheckBill: (req: BillRequest) => void;
  onCancelBillRequest: (tableNo: string) => void;
  onRequestService?: (req: ServiceRequest) => void;
  onCancelServiceRequest?: (tableNo: string) => void;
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
  busyMode,
  requireTableCode,
  requirePrepayTakeaway,
  tableCodes,
  tableMeta = {},
  billRequests,
  serviceRequests = {},
  rushOrderIds = [],
  isSangChillSource = false,
  onChangeTable,
  onSubmitOrder,
  onCancelPendingOrder,
  onRequestCheckBill,
  onCancelBillRequest,
  onRequestService,
  onCancelServiceRequest,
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
  const [recentItems, setRecentItems] = useState<OrderItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_RECENT_ITEMS) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [activeCategory, setActiveCategory] = useState<string>('ทั้งหมด');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedMenu, setSelectedMenu] = useState<MenuItem | null>(null);
  const [editingCartIndex, setEditingCartIndex] = useState<number | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState('');
  const [checkBillOpen, setCheckBillOpen] = useState(false);
  const [billPayPref, setBillPayPref] = useState<'cash' | 'transfer'>('transfer');
  const [billQrUrl, setBillQrUrl] = useState('');
  const [cashNote, setCashNote] = useState<string>('จ่ายพอดี');
  const [cashTendered, setCashTendered] = useState<number>(0);
  const [transferTime, setTransferTime] = useState<string>('');
  const [paidThankYou, setPaidThankYou] = useState<{ total: number; method: string; count: number } | null>(null);
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [readyAlertQueues, setReadyAlertQueues] = useState<string[]>([]);

  // Table Service Bell Modal state
  const [serviceOpen, setServiceOpen] = useState(false);
  const [serviceSelected, setServiceSelected] = useState<string[]>(['ขอพริกน้ำปลา']);
  const [serviceNote, setServiceNote] = useState('');

  // Anti-Prank checkout inputs (remembered across repeat visits)
  const [customerName, setCustomerName] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_CUST_CONTACT) || '{}').name || '';
    } catch {
      return '';
    }
  });
  const [phoneLast4, setPhoneLast4] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_CUST_CONTACT) || '{}').phone4 || '';
    } catch {
      return '';
    }
  });
  const [enteredTableCode, setEnteredTableCode] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [prepayQrUrl, setPrepayQrUrl] = useState('');

  const [lastDineInTable, setLastDineInTable] = useState<string>(
    activeTable !== 'TAKEAWAY' && activeTable !== 'SANGCHILL' ? activeTable : 'T2'
  );

  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const topMenuRef = useRef<HTMLDivElement | null>(null);
  const checkoutTapRef = useRef<number>(0);
  const quickAddTapRef = useRef<{ key: string; ts: number }>({ key: '', ts: 0 });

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

  const unpaidTableOrders = useMemo(
    () =>
      orders.filter((o) => {
        const matchTable = isSangChillSource
          ? o.order_type === 'sangchill' || o.table_no === 'SANGCHILL'
          : o.table_no === activeTable;
        return matchTable && o.status !== 'cancelled' && o.payment_status === 'unpaid';
      }),
    [orders, activeTable, isSangChillSource]
  );

  const unpaidTotal = unpaidTableOrders.reduce((s, o) => s + o.total_price, 0);
  const unservedUnpaidCount = unpaidTableOrders.filter((o) => o.status === 'pending' || o.status === 'cooking').length;
  const currentBillKey = isSangChillSource ? 'SANGCHILL' : activeTable;
  const existingBillRequest = billRequests[currentBillKey] || null;
  const existingServiceRequest = serviceRequests[currentBillKey] || null;

  // Detect when any active order transitions to 'ready' -> play chime + vibrate mobile phone + show banner
  const prevOrderStatusRef = useRef<Record<string, string>>(
    Object.fromEntries(activeTableOrders.map((o) => [o.order_id, o.status]))
  );
  useEffect(() => {
    const newlyReady: string[] = [];
    activeTableOrders.forEach((o) => {
      const prevSt = prevOrderStatusRef.current[o.order_id];
      if (o.status === 'ready' && prevSt && prevSt !== 'ready') {
        newlyReady.push(o.queue_no);
      }
    });
    prevOrderStatusRef.current = Object.fromEntries(activeTableOrders.map((o) => [o.order_id, o.status]));
    if (newlyReady.length > 0) {
      playKitchenChime();
      try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate([220, 100, 220, 100, 260]);
        }
      } catch {
        // ignore vibration unsupported
      }
      void Promise.resolve().then(() => {
        setReadyAlertQueues((prev) => Array.from(new Set([...prev, ...newlyReady])));
      });
    }
  }, [activeTableOrders]);

  // Detect when this table's unpaid orders transition to paid so we show a crisp Thank-You card
  const prevUnpaidRef = useRef<{ table: string; ids: string[]; total: number }>({
    table: currentBillKey,
    ids: unpaidTableOrders.map((o) => o.order_id),
    total: unpaidTotal,
  });
  useEffect(() => {
    const prev = prevUnpaidRef.current;
    if (prev.table === currentBillKey && prev.ids.length > 0 && unpaidTableOrders.length === 0) {
      const paidMatches = orders.filter((o) => prev.ids.includes(o.order_id) && o.payment_status === 'paid');
      if (paidMatches.length > 0) {
        const method = paidMatches[0].payment_method === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์';
        setPaidThankYou({ total: prev.total, method, count: paidMatches.length });
        setCheckBillOpen(false);
      }
    }
    prevUnpaidRef.current = {
      table: currentBillKey,
      ids: unpaidTableOrders.map((o) => o.order_id),
      total: unpaidTotal,
    };
  }, [currentBillKey, unpaidTableOrders, unpaidTotal, orders]);

  const isTakeawayMode = isSangChillSource || activeTable === 'TAKEAWAY';
  const isPausedForCustomer = busyMode === 'paused' && isTakeawayMode;

  // Live 86 Sync Guard: check cart items against latest menu & sub-option availability
  const getCartItemConflict = useCallback(
    (item: OrderItem): string | null => {
      const menuMatch = menus.find((m) => m.menu_id === item.menu_id);
      if (menuMatch && !menuMatch.is_available) {
        return `เมนู "${menuMatch.name}" เพิ่งหมดชั่วคราว`;
      }
      const comboMatch = combos.find((c) => c.combo_id === item.menu_id);
      if (comboMatch && !comboMatch.is_active) {
        return `เซ็ต "${comboMatch.name}" ปิดจำหน่ายชั่วคราว`;
      }
      const soldOutOpt = item.selected_options.find((label) => {
        const opt = options.find((o) => o.label === label);
        return opt && !opt.is_available;
      });
      if (soldOutOpt) {
        return `วัตถุดิบ "${soldOutOpt}" เพิ่งหมด (86 Mode)`;
      }
      return null;
    },
    [menus, combos, options]
  );

  const cartConflicts = cart
    .map((item, idx) => ({ idx, item, reason: getCartItemConflict(item) }))
    .filter((entry): entry is { idx: number; item: OrderItem; reason: string } => Boolean(entry.reason));

  const cartQtyByMenu = useMemo(() => {
    const map: Record<string, number> = {};
    cart.forEach((it) => {
      map[it.menu_id] = (map[it.menu_id] || 0) + it.qty;
    });
    return map;
  }, [cart]);

  const availableRecentItems = useMemo(
    () => recentItems.filter((it) => !getCartItemConflict(it)),
    [recentItems, getCartItemConflict]
  );

  const searchedMenus = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return menus.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
    );
  }, [menus, searchQuery]);

  const totalQty = cart.reduce((s, i) => s + i.qty, 0);
  const totalAmount = cart.reduce((s, i) => s + i.subtotal, 0);

  // Generate prepay PromptPay QR if owner enabled "โอนก่อนปรุง"
  useEffect(() => {
    if (cartOpen && isTakeawayMode && requirePrepayTakeaway && totalAmount > 0) {
      generatePromptPayQrDataUrl(settings.promptpay_id, totalAmount).then(setPrepayQrUrl);
    }
  }, [cartOpen, isTakeawayMode, requirePrepayTakeaway, totalAmount, settings.promptpay_id]);

  // Generate Check-Bill PromptPay QR when customer opens Check-Bill sheet
  useEffect(() => {
    if (checkBillOpen && unpaidTotal > 0) {
      generatePromptPayQrDataUrl(settings.promptpay_id, unpaidTotal).then(setBillQrUrl);
    }
  }, [checkBillOpen, unpaidTotal, settings.promptpay_id]);

  // Queue Lookup results (by Queue No e.g. Q-005 OR last 4 phone digits)
  const lookupResults = useMemo(() => {
    const q = lookupQuery.trim().toLowerCase();
    if (!q) return [];
    return orders.filter((o) => {
      if (o.queue_no.toLowerCase().includes(q)) return true;
      return o.items.some((it) => (it.note || '').toLowerCase().includes(q));
    });
  }, [orders, lookupQuery]);

  const scrollToCategory = (cat: string) => {
    setSearchQuery('');
    setActiveCategory(cat);
    if (cat === 'ทั้งหมด') {
      topMenuRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const el = sectionRefs.current[cat];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const isDuplicateQuickTap = (key: string): boolean => {
    const now = Date.now();
    if (quickAddTapRef.current.key === key && now - quickAddTapRef.current.ts < 350) {
      return true;
    }
    quickAddTapRef.current = { key, ts: now };
    return false;
  };

  const quickAddDrink = (drink: MenuItem) => {
    if (isDuplicateQuickTap(`drink:${drink.menu_id}`)) return;
    unlockAudio();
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
    if (isDuplicateQuickTap(`combo:${combo.combo_id}`)) return;
    unlockAudio();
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

  const handleQuickReorder = (item: OrderItem) => {
    if (isDuplicateQuickTap(`reorder:${item.menu_id}:${item.selected_options.join(',')}`)) return;
    unlockAudio();
    if (getCartItemConflict(item)) return;
    updateCart([
      ...cart,
      {
        ...item,
        qty: 1,
        subtotal: item.unit_price,
      },
    ]);
  };

  const handleUpdateCartQty = (idx: number, delta: number) => {
    const target = cart[idx];
    if (!target) return;
    const nextQty = target.qty + delta;
    if (nextQty <= 0) {
      const next = cart.filter((_, i) => i !== idx);
      updateCart(next);
      if (!next.length) setCartOpen(false);
      return;
    }
    const next = cart.map((it, i) =>
      i === idx ? { ...it, qty: nextQty, subtotal: it.unit_price * nextQty } : it
    );
    updateCart(next);
  };

  const handleCheckout = async () => {
    if (!cart.length || isSubmitting) return;
    const now = Date.now();
    if (now - checkoutTapRef.current < 800) return;
    unlockAudio();
    setCheckoutError('');

    if (cartConflicts.length > 0) {
      setCheckoutError(`มี ${cartConflicts.length} รายการที่วัตถุดิบ/เมนูเพิ่งหมด กรุณาแก้ไขหรือลบออกก่อนส่งครัวครับ`);
      return;
    }

    if (isPausedForCustomer) {
      setCheckoutError('ขณะนี้ร้านพักรับออเดอร์กลับบ้านชั่วคราว กรุณารอสักครู่ครับ');
      return;
    }

    // Anti-Prank validation for Takeaway
    if (isTakeawayMode) {
      if (!customerName.trim()) {
        setCheckoutError('กรุณากรอกชื่อเล่นสำหรับเรียกคิวครับ');
        return;
      }
      if (phoneLast4.replace(/\D/g, '').length < 4) {
        setCheckoutError('กรุณากรอกเบอร์โทร 4 ตัวท้าย (เพื่อยืนยันคิวและเช็กสถานะ)');
        return;
      }
      localStorage.setItem(
        STORAGE_KEY_CUST_CONTACT,
        JSON.stringify({ name: customerName.trim(), phone4: phoneLast4.replace(/\D/g, '').slice(-4) })
      );
    }

    // Anti-Prank table code validation for Dine-in (when enabled by owner)
    if (!isTakeawayMode && requireTableCode) {
      const expectedCode = tableCodes[activeTable];
      if (!expectedCode) {
        setCheckoutError('โต๊ะนี้ยังไม่ได้เปิดโต๊ะ กรุณาแจ้งพนักงาน/แคชเชียร์เพื่อรับรหัสเปิดโต๊ะ 4 หลักครับ');
        return;
      }
      if (enteredTableCode.trim() !== expectedCode) {
        setCheckoutError('รหัสเปิดโต๊ะ 4 หลักไม่ถูกต้อง กรุณาสอบถามพนักงานครับ');
        return;
      }
    }

    checkoutTapRef.current = now;
    const channel: OrderChannel = isSangChillSource
      ? 'sangchill'
      : activeTable === 'TAKEAWAY'
      ? 'takeaway'
      : 'dine_in';

    const submittedItems = [...cart];

    // Remember ordered items for 1-Tap Reorder (excluding combos)
    const sig = (it: OrderItem) => `${it.menu_id}|${it.selected_options.join(',')}|${it.note}`;
    const mergedRecent = [...submittedItems.filter((c) => !c.menu_id.startsWith('C')), ...recentItems];
    const deduped: OrderItem[] = [];
    const seen = new Set<string>();
    mergedRecent.forEach((it) => {
      const key = sig(it);
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push({ ...it, qty: 1, subtotal: it.unit_price });
      }
    });
    const finalRecent = deduped.slice(0, 6);
    setRecentItems(finalRecent);
    localStorage.setItem(STORAGE_KEY_RECENT_ITEMS, JSON.stringify(finalRecent));

    // Optimistically close cart immediately so mobile users feel 0ms delay
    updateCart([]);
    setCartOpen(false);

    void onSubmitOrder(isSangChillSource ? 'SANGCHILL' : activeTable, submittedItems, channel, {
      customer_name: isTakeawayMode ? customerName.trim() : undefined,
      phone_last4: isTakeawayMode ? phoneLast4.replace(/\D/g, '').slice(-4) : undefined,
      prepaid: isTakeawayMode && requirePrepayTakeaway,
    });
  };

  const handleSelectDineInTable = (tableId: string) => {
    setLastDineInTable(tableId);
    onChangeTable(tableId);
  };

  const activeTableInfo = tables.find((t) => t.table_id === activeTable);
  const activeTableLabel = activeTableInfo?.table_name || activeTable;
  const activeTableZone =
    activeTableInfo?.zone && activeTableInfo.zone !== 'กลับบ้าน' ? activeTableInfo.zone : '';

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

        {/* Busy / Paused Mode Alert Banner */}
        {busyMode !== 'normal' && (
          <div
            className={`px-4 py-2.5 text-xs font-semibold flex items-center gap-2 ${
              busyMode === 'paused'
                ? 'bg-red-700 text-white'
                : 'bg-amber-100 text-amber-900 border-b border-amber-300'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {busyMode === 'paused'
                ? 'หน้าร้านกำลังเร่งปรุงคิว — พักรับออเดอร์กลับบ้านชั่วคราว'
                : 'ช่วงนี้ลูกค้าหน้าร้านเยอะ อาจรออาหารเพิ่มประมาณ +20 นาทีครับ'}
            </span>
          </div>
        )}

        {/* Table Cleaning Notice Banner */}
        {!isTakeawayMode && tableMeta[activeTable]?.cleaning && unpaidTableOrders.length === 0 && (
          <div className="bg-purple-50 text-purple-900 border-b border-purple-200 px-4 py-2 text-xs font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-purple-600 shrink-0" />
            <span>โต๊ะนี้กำลังทำความสะอาด กรุณารอพนักงานเช็ดโต๊ะสักครู่ครับ</span>
          </div>
        )}

        {/* Sticky Masthead + Search + Category Strip */}
        <div className="bg-white px-4 pt-3.5 pb-3 border-b border-[#E7E0D6] sticky top-0 z-20 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#7A232E]" />
                <span className="text-[11px] tracking-widest uppercase text-[#9A6F38] font-semibold truncate">
                  {activeTableZone || 'Fine Thai Kitchen'}
                </span>
              </div>
              <h1 className="font-serif-lux text-lg font-bold text-[#1A1715] leading-tight mt-0.5 truncate">
                {settings.shop_name}
              </h1>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {!isTakeawayMode && onRequestService && (
                <button
                  type="button"
                  onClick={() => setServiceOpen(true)}
                  className={`px-2 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1 pressable border ${
                    existingServiceRequest
                      ? 'bg-sky-600 text-white border-sky-600 animate-pulse'
                      : 'bg-[#FAF8F4] text-[#1A1715] border-[#E7E0D6]'
                  }`}
                  title="เรียกพนักงาน / ขอพริกน้ำปลา / ช้อนส้อม / น้ำแข็ง"
                >
                  <HandHelping className="w-3 h-3" />
                  <span>{existingServiceRequest ? 'เรียกแล้ว' : 'บริการ'}</span>
                </button>
              )}

              {unpaidTableOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCheckBillOpen(true)}
                  className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1 pressable ${
                    existingBillRequest
                      ? 'bg-amber-600 text-white animate-pulse'
                      : 'bg-[#1A1715] text-[#E5C99B]'
                  }`}
                >
                  {existingBillRequest ? (
                    <BellRing className="w-3 h-3" />
                  ) : (
                    <Receipt className="w-3 h-3 text-[#E5C99B]" />
                  )}
                  <span>{existingBillRequest ? 'รอคิดเงิน' : 'เช็กบิล'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setLookupOpen(true)}
                className="px-2 py-1.5 rounded-full bg-[#FAF8F4] border border-[#E7E0D6] text-[11px] font-semibold text-[#1A1715] flex items-center gap-1 pressable"
                aria-label="เช็กคิว"
              >
                <Search className="w-3 h-3 text-[#9A6F38]" />
                <span>คิว</span>
              </button>

              {!isSangChillSource && activeTable !== 'TAKEAWAY' && (
                <select
                  value={activeTable}
                  onChange={(e) => handleSelectDineInTable(e.target.value)}
                  aria-label="เลือกโต๊ะ"
                  className="bg-[#F8F5F0] border border-[#E7E0D6] rounded-full px-2 py-1.5 text-[11px] font-semibold text-[#1A1715] focus:outline-none max-w-[78px]"
                >
                  {tables
                    .filter((t) => t.table_id !== 'TAKEAWAY')
                    .map((t) => (
                      <option key={t.table_id} value={t.table_id}>
                        {t.table_name}
                      </option>
                    ))}
                </select>
              )}
            </div>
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
                ทานที่ร้าน (
                {activeTable !== 'TAKEAWAY'
                  ? activeTableLabel
                  : tables.find((t) => t.table_id === lastDineInTable)?.table_name || 'โต๊ะ'}
                )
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

          {/* Instant Menu Search Bar */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#9E968C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาเมนู เช่น กะเพรา, ข้าวผัด, ชา..."
              className="w-full pl-8 pr-8 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs text-[#1A1715] placeholder:text-[#9E968C] focus:outline-none focus:border-[#9A6F38]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#756C63] hover:text-[#1A1715]"
                aria-label="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Sticky Category Pills */}
          {!searchQuery.trim() && (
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
          )}
        </div>

        {/* Scrollable Content */}
        <div ref={topMenuRef} className="p-3.5 space-y-5 flex-1 pb-28 scroll-mt-36">
          {/* Ready-to-Serve Push Banner (triggered with chime + vibration) */}
          {readyAlertQueues.length > 0 && (
            <div className="rounded-2xl bg-emerald-600 text-white p-3.5 shadow-md flex items-center justify-between gap-2 animate-pulse">
              <div className="flex items-center gap-2 text-xs font-bold">
                <BellRing className="w-4 h-4 shrink-0" />
                <span>อาหารคิว {readyAlertQueues.join(', ')} พร้อมเสิร์ฟ/รับแล้วครับ!</span>
              </div>
              <button
                type="button"
                onClick={() => setReadyAlertQueues([])}
                className="px-2 py-0.5 rounded-full bg-white/20 text-[11px] font-bold shrink-0"
              >
                รับทราบ
              </button>
            </div>
          )}

          {/* Live Order Queue Tracker + Expandable Items + Save Ticket PNG + SangChill Growth Hack */}
          {activeTableOrders.length > 0 && (() => {
            const kitchenActive = orders.filter((o) => o.status === 'pending' || o.status === 'cooking');
            const busyExtra = busyMode === 'busy' ? 20 : 0;
            const steps = [
              { key: 'pending', label: 'รับคิวแล้ว' },
              { key: 'cooking', label: 'เชฟกำลังปรุง' },
              { key: 'ready', label: 'พร้อมเสิร์ฟ' },
            ];

            return (
              <div className="space-y-3">
                {activeTableOrders.map((order) => {
                  const myIndex = kitchenActive.findIndex((o) => o.order_id === order.order_id);
                  const queuesAhead = order.status === 'ready' ? 0 : myIndex >= 0 ? myIndex : 0;
                  const estMinutes =
                    order.status === 'ready'
                      ? 0
                      : Math.max(2, Math.round((queuesAhead + 1) * avgPrepMin) + busyExtra);
                  const currentIdx = steps.findIndex((s) => s.key === order.status);

                  const totalItems = order.items.length;
                  const doneCount = (order.done_item_indices || []).filter(
                    (idx) => idx >= 0 && idx < totalItems
                  ).length;
                  const progressPct = totalItems > 0 ? Math.round((doneCount / totalItems) * 100) : 0;
                  const isExpanded = Boolean(expandedOrderIds[order.order_id]);

                  const statusHeadline = order.is_syncing
                    ? 'รับออเดอร์แล้ว · กำลังซิงก์กับครัว'
                    : order.status === 'ready'
                    ? 'อาหารพร้อมรับแล้ว!'
                    : order.status === 'cooking'
                    ? `เชฟกำลังปรุง (~${estMinutes} นาที)`
                    : queuesAhead === 0
                    ? `รอคิวปรุง (~${estMinutes} นาที)`
                    : `รออีก ${queuesAhead} คิว (~${estMinutes} นาที)`;

                  const channelLabel =
                    order.order_type === 'sangchill'
                      ? 'สั่งชิล'
                      : order.order_type === 'takeaway'
                      ? 'สั่งกลับบ้าน'
                      : activeTableLabel;

                  const isRushOrder = order.status !== 'ready' && rushOrderIds.includes(order.order_id);

                  return (
                    <div
                      key={order.order_id}
                      className={`bg-white border rounded-2xl p-3.5 shadow-xs space-y-3 ${
                        order.status === 'ready'
                          ? 'border-emerald-400 ring-1 ring-emerald-300'
                          : isRushOrder
                          ? 'border-amber-400 ring-1 ring-amber-300/70'
                          : 'border-[#E7E0D6]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-bold tabular shrink-0 ${
                              order.status === 'ready'
                                ? 'bg-emerald-600 text-white'
                                : 'bg-[#1A1715] text-[#E5C99B]'
                            }`}
                          >
                            {order.queue_no}
                          </span>
                          <span className="text-xs font-semibold text-[#1A1715] truncate">{statusHeadline}</span>
                        </div>
                        <span className="text-xs font-bold tabular text-[#9A6F38] shrink-0">
                          ฿{order.total_price}
                        </span>
                      </div>
                      {isRushOrder && (
                        <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-bold">
                          <Sparkles className="w-3 h-3 text-amber-600" />
                          <span>เชฟกำลังเร่งปรุงคิวนี้ให้เป็นพิเศษ</span>
                        </div>
                      )}

                      <div className="grid grid-cols-3 gap-2">
                        {steps.map((s, idx) => (
                          <div key={s.key}>
                            <div
                              className={`h-1.5 rounded-full ${idx <= currentIdx ? 'bg-[#9A6F38]' : 'bg-[#EAE3D8]'}`}
                            />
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

                      {totalItems > 1 && order.status !== 'ready' && (
                        <div className="rounded-xl bg-[#FAF8F4] border border-[#EAE3D8] px-3 py-2 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-semibold tabular">
                            <span className="text-[#756C63]">ความคืบหน้าอาหารในคิวนี้</span>
                            <span className="text-[#1A1715]">
                              เสร็จแล้ว <strong className="text-emerald-700">{doneCount}</strong>/{totalItems} จาน
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#EAE3D8] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Expandable Queue Item List */}
                      {isExpanded && (
                        <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] p-2.5 space-y-1.5">
                          {order.items.map((it, idx) => {
                            const itemDone =
                              order.status === 'ready' || (order.done_item_indices || []).includes(idx);
                            return (
                              <div key={idx} className="flex items-start justify-between gap-2 text-[11px]">
                                <div className={itemDone ? 'line-through text-[#756C63]' : 'text-[#1A1715]'}>
                                  <span className="font-bold">
                                    {it.qty}× {it.menu_name}
                                  </span>
                                  {it.selected_options.length > 0 && (
                                    <span className="text-[#756C63]"> ({it.selected_options.join(', ')})</span>
                                  )}
                                  {it.note && <span className="text-[#9A6F38]"> · {it.note}</span>}
                                </div>
                                <span className="font-semibold tabular shrink-0">
                                  {itemDone ? '✓ เสร็จ' : `฿${it.subtotal}`}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1.5">
                          {!order.is_syncing && (
                            <button
                              type="button"
                              onClick={() => downloadQueueTicketPng(order, settings.shop_name, channelLabel)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] text-[11px] font-semibold text-[#1A1715] flex items-center gap-1 pressable"
                            >
                              <Download className="w-3 h-3 text-[#9A6F38]" />
                              <span>บัตรคิว</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedOrderIds((prev) => ({
                                ...prev,
                                [order.order_id]: !prev[order.order_id],
                              }))
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] text-[11px] font-semibold text-[#756C63] flex items-center gap-1 pressable"
                          >
                            <span>ดูรายการ ({totalItems})</span>
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                        </div>

                        {order.status === 'pending' && !order.is_syncing && (
                          <button
                            type="button"
                            onClick={() => onCancelPendingOrder(order.order_id)}
                            className="text-[11px] text-[#756C63] hover:text-red-600 underline"
                          >
                            ยกเลิกคิวนี้
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* SangChill Growth Hack Banner */}
                {!isSangChillSource && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="text-[11px] text-emerald-900 leading-snug">
                      <strong>ไม่อยากมายืนรอคิว?</strong> คราวหน้าสั่งล่วงหน้าส่งถึงหน้าบ้านผ่าน{' '}
                      <strong className="text-emerald-700">สั่งชิล</strong>
                    </div>
                    <a
                      href="/?source=sangchill&table=SANGCHILL"
                      className="px-2.5 py-1 rounded-full bg-emerald-700 text-white text-[10px] font-bold shrink-0"
                    >
                      ลองเลย
                    </a>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Unpaid Table Bill & Request Check-Bill Card */}
          {unpaidTableOrders.length > 0 && (
            <div
              className={`rounded-2xl p-3.5 border shadow-xs flex items-center justify-between gap-3 ${
                existingBillRequest
                  ? 'bg-amber-50 border-amber-300'
                  : 'bg-[#FAF8F4] border-[#DFC9A6]'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#1A1715]">
                  {existingBillRequest ? (
                    <>
                      <BellRing className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span className="truncate">แจ้งเรียกคิดเงินแล้ว · พนักงานกำลังมา</span>
                    </>
                  ) : (
                    <>
                      <Receipt className="w-3.5 h-3.5 text-[#9A6F38] shrink-0" />
                      <span>ยอดค้างชำระ ({unpaidTableOrders.length} คิว)</span>
                    </>
                  )}
                </div>
                <div className="text-[11px] text-[#756C63] mt-0.5 tabular">
                  รวมทั้งหมด <strong className="text-[#9A6F38]">฿{unpaidTotal.toFixed(2)}</strong>
                  {existingBillRequest && (
                    <span className="ml-1.5 text-amber-800 font-semibold">
                      · {existingBillRequest.payment_preference === 'transfer' ? 'โอนพร้อมเพย์' : 'เงินสด'}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setCheckBillOpen(true)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 pressable ${
                  existingBillRequest
                    ? 'bg-amber-600 text-white'
                    : 'bg-[#1A1715] text-[#E5C99B]'
                }`}
              >
                {existingBillRequest ? 'ดูบิล / QR' : 'คิดเงิน / เช็กบิล'}
              </button>
            </div>
          )}

          {/* Paid Thank-You Confirmation Card */}
          {paidThankYou && unpaidTableOrders.length === 0 && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-300 p-4 shadow-xs space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-emerald-950">ชำระเงินเรียบร้อยแล้ว · ขอบคุณที่อุดหนุนครับ</div>
                    <div className="text-[11px] text-emerald-800 mt-0.5 tabular">
                      ยอดชำระ <strong>฿{paidThankYou.total.toFixed(2)}</strong> ({paidThankYou.count} คิว · {paidThankYou.method})
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPaidThankYou(null)}
                  className="text-emerald-700 text-xs font-bold px-1"
                  aria-label="ปิด"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* Instant Search Mode Results */}
          {searchQuery.trim() ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-[#E7E0D6] pb-1.5">
                <h2 className="font-serif-lux text-base font-bold text-[#1A1715]">
                  ผลการค้นหา &quot;{searchQuery.trim()}&quot;
                </h2>
                <span className="text-[11px] text-[#756C63] tabular">{searchedMenus.length} เมนู</span>
              </div>
              {searchedMenus.length === 0 ? (
                <div className="bg-white border border-[#E7E0D6] rounded-2xl p-8 text-center space-y-2">
                  <div className="text-xs text-[#756C63]">ไม่พบเมนูที่ค้นหา ลองพิมพ์คำสั้นลงเช่น กะเพรา, หมู, ชา</div>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="px-3.5 py-1.5 rounded-full bg-[#1A1715] text-[#E5C99B] text-xs font-bold pressable"
                  >
                    ดูเมนูทั้งหมด
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {searchedMenus.map((m) => {
                    const soldOut = !m.is_available;
                    const inCartQty = cartQtyByMenu[m.menu_id] || 0;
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
                          {inCartQty > 0 && !soldOut && (
                            <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#9A6F38] text-white text-[10px] font-bold tabular shadow-xs">
                              ×{inCartQty}
                            </span>
                          )}
                          {soldOut && (
                            <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                              <span className="px-2.5 py-1 rounded-full bg-white text-[#1A1715] text-[11px] font-bold">
                                หมดชั่วคราว
                              </span>
                            </div>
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
              )}
            </div>
          ) : (
            <>
              {/* 1-Tap Reorder Strip (Recently Ordered Items) */}
              {availableRecentItems.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <RotateCcw className="w-3.5 h-3.5 text-[#9A6F38]" />
                      <h2 className="font-serif-lux text-base font-bold text-[#1A1715]">สั่งซ้ำเมนูเดิม (1 แตะ)</h2>
                    </div>
                    <span className="text-[11px] text-[#756C63]">จำตัวเลือกเดิมไว้ให้</span>
                  </div>
                  <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
                    {availableRecentItems.map((it, idx) => (
                      <button
                        key={`${it.menu_id}-${idx}`}
                        type="button"
                        onClick={() => handleQuickReorder(it)}
                        className="w-44 shrink-0 text-left bg-white border border-[#DFC9A6] rounded-2xl p-2.5 shadow-xs space-y-1.5 pressable"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-xs text-[#1A1715] truncate">{it.menu_name}</span>
                          <span className="text-xs font-bold tabular text-[#9A6F38] shrink-0">฿{it.unit_price}</span>
                        </div>
                        <div className="text-[10px] text-[#756C63] line-clamp-1">
                          {it.selected_options.length > 0 ? it.selected_options.join(', ') : 'สูตรมาตรฐาน'}
                        </div>
                        <div className="pt-0.5 flex items-center justify-between">
                          <span className="text-[10px] text-[#9A6F38] truncate">{it.note || ''}</span>
                          <span className="px-2 py-0.5 rounded-full bg-[#1A1715] text-[#E5C99B] text-[10px] font-bold shrink-0">
                            + สั่งซ้ำ
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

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
                    {signatureMenus.map((m) => {
                      const inCartQty = cartQtyByMenu[m.menu_id] || 0;
                      return (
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
                            {inCartQty > 0 && (
                              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#9A6F38] text-white text-[10px] font-bold tabular">
                                ×{inCartQty}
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
                      );
                    })}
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
                        const inCartQty = cartQtyByMenu[m.menu_id] || 0;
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
                                <>
                                  {m.badge && (
                                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#1A1715]/85 text-[#E5C99B]">
                                      {m.badge}
                                    </span>
                                  )}
                                  {inCartQty > 0 && (
                                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#9A6F38] text-white text-[10px] font-bold tabular shadow-xs">
                                      ในตะกร้า ×{inCartQty}
                                    </span>
                                  )}
                                </>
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
            </>
          )}
        </div>

        {/* Sticky Floating Cart Bar */}
        {totalQty > 0 && (
          <div className="sticky bottom-0 inset-x-0 p-3 bg-white/95 backdrop-blur border-t border-[#E7E0D6]">
            <button
              type="button"
              onClick={() => {
                setCheckoutError('');
                setCartOpen(true);
              }}
              className={`w-full rounded-2xl px-4 py-3.5 flex items-center justify-between pressable shadow-lg ${
                cartConflicts.length > 0
                  ? 'bg-red-700 hover:bg-red-800 text-white'
                  : 'bg-[#1A1715] hover:bg-[#2D2824] text-[#FAF7F2]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#C6A26B] text-[#1A1715] font-bold text-xs flex items-center justify-center tabular">
                  {totalQty}
                </span>
                <span className="text-xs font-semibold tracking-wide flex items-center gap-1.5">
                  <ShoppingBag className="w-3.5 h-3.5" />
                  {cartConflicts.length > 0
                    ? `มี ${cartConflicts.length} รายการหมด — แตะเพื่อแก้ไข`
                    : 'ตรวจสอบรายการ & ส่งครัว'}
                </span>
              </div>
              <span className="text-sm font-bold tabular text-[#E5C99B]">฿{totalAmount}</span>
            </button>
          </div>
        )}
      </div>

      {/* Modifier Modal (Add new or Edit existing cart item) */}
      {selectedMenu && (
        <ModifierSheet
          menu={selectedMenu}
          options={options}
          initialItem={editingCartIndex !== null ? cart[editingCartIndex] : undefined}
          confirmLabel={editingCartIndex !== null ? 'บันทึกการแก้ไข' : 'เพิ่มลงรายการ'}
          onClose={() => {
            setSelectedMenu(null);
            setEditingCartIndex(null);
          }}
          onConfirm={(item) => {
            unlockAudio();
            if (editingCartIndex !== null) {
              updateCart(cart.map((c, idx) => (idx === editingCartIndex ? item : c)));
              setEditingCartIndex(null);
            } else {
              updateCart([...cart, item]);
            }
            setSelectedMenu(null);
          }}
        />
      )}

      {/* Queue Lookup Modal (by Queue No or last 4 phone digits) */}
      {lookupOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => e.target === e.currentTarget && setLookupOpen(false)}
        >
          <div className="bg-white border border-[#E7E0D6] w-full sm:max-w-[390px] rounded-t-3xl sm:rounded-3xl p-5 space-y-4 animate-sheet text-[#1A1715]">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-lux text-lg font-bold">เช็กสถานะคิวของคุณ</h3>
              <button
                type="button"
                onClick={() => setLookupOpen(false)}
                className="p-1.5 rounded-full bg-[#F8F5F0] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
              placeholder="กรอกเลขคิว เช่น Q-005 หรือเบอร์ 4 ตัวท้าย..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs focus:outline-none focus:border-[#9A6F38]"
            />
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {!lookupQuery.trim() ? (
                <div className="text-xs text-[#756C63] text-center py-4">
                  พิมพ์เลขคิวหรือเบอร์โทร 4 ตัวท้ายเพื่อดูสถานะสดๆ
                </div>
              ) : lookupResults.length === 0 ? (
                <div className="text-xs text-[#756C63] text-center py-4">ไม่พบคิวที่ตรงกับ "{lookupQuery}"</div>
              ) : (
                lookupResults.map((o) => (
                  <div
                    key={o.order_id}
                    className="p-3 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] flex items-center justify-between"
                  >
                    <div>
                      <div className="text-xs font-bold tabular">
                        {o.queue_no} · ฿{o.total_price}
                      </div>
                      <div className="text-[11px] text-[#756C63]">
                        {o.items.map((i) => `${i.qty}×${i.menu_name}`).join(', ')}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#1A1715] text-[#E5C99B]">
                      {o.status === 'ready'
                        ? 'พร้อมรับแล้ว!'
                        : o.status === 'cooking'
                        ? 'กำลังปรุง'
                        : o.status === 'completed'
                        ? 'เสร็จสิ้น'
                        : o.status === 'cancelled'
                        ? 'ยกเลิก'
                        : 'รอคิว'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Cart & Anti-Prank Checkout Modal */}
      {cartOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => e.target === e.currentTarget && setCartOpen(false)}
        >
          <div className="bg-white border border-[#E7E0D6] w-full sm:max-w-[400px] rounded-t-3xl sm:rounded-3xl max-h-[90vh] flex flex-col overflow-hidden animate-sheet text-[#1A1715]">
            <div className="px-5 py-4 border-b border-[#E7E0D6] flex items-center justify-between">
              <div>
                <h3 className="font-serif-lux text-lg font-bold">สรุปรายการอาหาร</h3>
                <p className="text-xs text-[#756C63]">
                  {isSangChillSource ? 'สั่งผ่านแอป สั่งชิล' : `${activeTableZone ? `${activeTableZone} · ` : ''}${activeTableLabel}`}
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
              {cartConflicts.length > 0 && (
                <div className="rounded-2xl bg-red-50 border border-red-300 p-3 flex items-start gap-2 text-xs text-red-900">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">พบ {cartConflicts.length} รายการที่วัตถุดิบ/เมนูเพิ่งหมด</div>
                    <div className="text-[11px] text-red-800 mt-0.5">
                      กรุณากดปุ่ม &quot;แก้ไข&quot; หรือ &quot;ลบ&quot; รายการที่เป็นสีแดงก่อนกดส่งเข้าครัวครับ
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                {cart.map((item, idx) => {
                  const conflictReason = getCartItemConflict(item);
                  const menuObj = menus.find((m) => m.menu_id === item.menu_id);
                  return (
                    <div
                      key={`${item.menu_id}-${idx}`}
                      className={`pb-3 border-b last:border-0 last:pb-0 space-y-2 ${
                        conflictReason ? 'bg-red-50/70 -mx-2 px-2 py-2 rounded-xl border-red-200' : 'border-[#E7E0D6]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold">{item.menu_name}</div>
                          {item.selected_options.length > 0 && (
                            <div className="text-xs text-[#756C63]">{item.selected_options.join(' · ')}</div>
                          )}
                          {item.note && <div className="text-xs text-[#9A6F38] font-semibold mt-0.5">{item.note}</div>}
                          {conflictReason && (
                            <div className="text-[11px] font-bold text-red-700 mt-1">⚠️ {conflictReason}</div>
                          )}
                        </div>
                        <span className="text-sm font-bold tabular shrink-0">฿{item.subtotal}</span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {/* Qty Stepper */}
                        <div className="inline-flex items-center border border-[#E7E0D6] rounded-xl bg-[#FAF8F4]">
                          <button
                            type="button"
                            onClick={() => handleUpdateCartQty(idx, -1)}
                            className="w-7 h-7 flex items-center justify-center text-[#1A1715] pressable"
                            aria-label="ลดจำนวน"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-7 text-center text-xs font-bold tabular">{item.qty}</span>
                          <button
                            type="button"
                            onClick={() => handleUpdateCartQty(idx, 1)}
                            className="w-7 h-7 flex items-center justify-center text-[#1A1715] pressable"
                            aria-label="เพิ่มจำนวน"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {menuObj && menuObj.is_available && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCartIndex(idx);
                                setSelectedMenu(menuObj);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] text-[11px] font-semibold text-[#1A1715] flex items-center gap-1 pressable"
                            >
                              <Pencil className="w-3 h-3 text-[#9A6F38]" />
                              แก้ไข
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const next = cart.filter((_, i) => i !== idx);
                              updateCart(next);
                              if (!next.length) setCartOpen(false);
                            }}
                            className="px-2 py-1 rounded-lg text-[11px] font-semibold text-red-600 hover:bg-red-50 flex items-center gap-1"
                            aria-label="ลบรายการ"
                          >
                            <Trash2 className="w-3 h-3" />
                            ลบ
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Anti-Prank Verification Section */}
              {isTakeawayMode ? (
                <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2.5">
                  <div className="text-xs font-bold text-amber-900">
                    ข้อมูลรับคิวกลับบ้าน (ป้องกันออเดอร์สลับ/ซ้ำ)
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="ชื่อเล่น / ไรเดอร์*"
                      className="px-3 py-2 rounded-xl bg-white border border-amber-200 text-xs focus:outline-none"
                    />
                    <input
                      type="tel"
                      maxLength={4}
                      value={phoneLast4}
                      onChange={(e) => setPhoneLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="เบอร์ 4 ตัวท้าย*"
                      className="px-3 py-2 rounded-xl bg-white border border-amber-200 text-xs tabular focus:outline-none"
                    />
                  </div>
                  {requirePrepayTakeaway && prepayQrUrl && (
                    <div className="pt-2 text-center space-y-1.5 border-t border-amber-200">
                      <div className="text-[11px] font-bold text-amber-900">
                        โหมดโอนก่อนปรุง — สแกนจ่าย ฿{totalAmount} แล้วกดยืนยัน
                      </div>
                      <img
                        src={prepayQrUrl}
                        alt="PromptPay Prepay QR"
                        className="w-36 h-36 mx-auto rounded-xl border border-amber-200 bg-white p-1"
                      />
                    </div>
                  )}
                </div>
              ) : (
                requireTableCode && (
                  <div className="p-3.5 rounded-2xl bg-[#FAF8F4] border border-[#DFC9A6] space-y-2">
                    <div className="text-xs font-bold text-[#1A1715]">กรอกรหัสเปิดโต๊ะ 4 หลัก (จากพนักงาน)</div>
                    <input
                      type="tel"
                      maxLength={4}
                      value={enteredTableCode}
                      onChange={(e) => setEnteredTableCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="รหัสโต๊ะ 4 หลัก เช่น 4821"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs tabular text-center font-bold tracking-widest focus:outline-none"
                    />
                  </div>
                )
              )}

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

            <div className="p-5 border-t border-[#E7E0D6] space-y-2.5 bg-[#FAF8F4]">
              {existingBillRequest && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>โต๊ะนี้กำลังรอเช็กบิล หากสั่งเพิ่ม ยอดเช็กบิลจะอัปเดตอัตโนมัติครับ</span>
                </div>
              )}
              {checkoutError && <div className="text-xs font-semibold text-red-600 text-center">{checkoutError}</div>}
              <div className="flex items-center justify-between text-sm">
                <span className="text-[#756C63]">ยอดรวมทั้งสิ้น</span>
                <span className="text-lg font-bold tabular">฿{totalAmount}</span>
              </div>
              <button
                type="button"
                disabled={isSubmitting || isPausedForCustomer || cartConflicts.length > 0}
                onClick={handleCheckout}
                className="w-full bg-[#1A1715] hover:bg-[#2D2824] disabled:opacity-50 text-[#FAF7F2] rounded-xl py-3.5 text-sm font-semibold pressable"
              >
                {cartConflicts.length > 0
                  ? 'กรุณาแก้ไขรายการที่หมดก่อนสั่ง'
                  : isPausedForCustomer
                  ? 'พักรับออเดอร์กลับบ้านชั่วคราว'
                  : isSubmitting
                  ? 'กำลังส่งออเดอร์เข้าครัว...'
                  : isTakeawayMode && requirePrepayTakeaway
                  ? 'โอนเงินแล้ว · ยืนยันส่งเข้าครัว'
                  : 'ยืนยันส่งออเดอร์เข้าครัว'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Check-Bill / Request Payment Modal */}
      {checkBillOpen && unpaidTableOrders.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center"
          onClick={(e) => e.target === e.currentTarget && setCheckBillOpen(false)}
        >
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl animate-sheet max-h-[88vh] flex flex-col">
            <div className="p-4 border-b border-[#E7E0D6] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#9A6F38]" />
                <div>
                  <h3 className="font-serif-lux text-base font-bold text-[#1A1715]">
                    สรุปยอดเช็กบิล · {isTakeawayMode ? (isSangChillSource ? 'สั่งชิล' : 'สั่งกลับบ้าน') : activeTableLabel}
                  </h3>
                  <div className="text-[11px] text-[#756C63]">
                    รวม {unpaidTableOrders.length} คิว · ค้างชำระทั้งหมด
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCheckBillOpen(false)}
                className="p-1.5 rounded-full bg-[#FAF8F4] text-[#756C63]"
                aria-label="ปิดหน้าต่างเช็กบิล"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4">
              {/* Unserved Dish Guard Warning */}
              {unservedUnpaidCount > 0 && (
                <div className="rounded-2xl bg-rose-50 border border-rose-300 p-3 flex items-start gap-2 text-xs text-rose-900">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">ยังมีอาหาร {unservedUnpaidCount} คิวกำลังปรุงอยู่ในครัว</div>
                    <div className="text-[11px] text-rose-800 mt-0.5">
                      สามารถเช็กบิลล่วงหน้าได้ แต่กรุณาตรวจสอบรายการให้ครบก่อนชำระเงินครับ
                    </div>
                  </div>
                </div>
              )}

              {existingBillRequest && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 p-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                    <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>แจ้งเรียกคิดเงินแล้ว · พนักงานกำลังไปที่โต๊ะครับ</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCancelBillRequest(currentBillKey)}
                    className="text-[11px] text-amber-800 underline shrink-0"
                  >
                    ยกเลิก
                  </button>
                </div>
              )}

              {/* Itemized Bill Summary */}
              <div className="rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] p-3.5 space-y-2.5">
                {unpaidTableOrders.map((ord) => (
                  <div key={ord.order_id} className="space-y-1.5 pb-2 border-b border-dashed border-[#E0D7CA] last:border-0 last:pb-0">
                    <div className="flex items-center justify-between text-[11px] text-[#756C63]">
                      <span className="font-bold text-[#1A1715]">คิว {ord.queue_no}</span>
                      <span>
                        {ord.status === 'completed'
                          ? 'เสิร์ฟแล้ว'
                          : ord.status === 'ready'
                          ? 'พร้อมเสิร์ฟ'
                          : 'กำลังปรุง'}
                      </span>
                    </div>
                    {ord.items.map((it, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1A1715]">
                            {it.qty}x {it.menu_name}
                          </div>
                          {it.selected_options.length > 0 && (
                            <div className="text-[11px] text-[#756C63]">{it.selected_options.join(', ')}</div>
                          )}
                        </div>
                        <span className="font-bold tabular text-[#1A1715] shrink-0">฿{it.subtotal}</span>
                      </div>
                    ))}
                  </div>
                ))}

                <div className="pt-2 border-t border-[#DFC9A6] flex items-center justify-between">
                  <span className="text-xs font-bold text-[#1A1715]">ยอดรวมที่ต้องชำระ</span>
                  <span className="text-xl font-bold tabular text-[#9A6F38]">฿{unpaidTotal.toFixed(2)}</span>
                </div>
              </div>

              {/* Payment Method Preference */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-[#1A1715]">เลือกวิธีชำระเงิน</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBillPayPref('transfer')}
                    className={`p-3 rounded-2xl border text-left transition pressable ${
                      billPayPref === 'transfer'
                        ? 'bg-[#1A1715] text-[#FAF7F2] border-[#1A1715]'
                        : 'bg-white text-[#1A1715] border-[#E7E0D6]'
                    }`}
                  >
                    <QrCode className={`w-4 h-4 mb-1 ${billPayPref === 'transfer' ? 'text-[#E5C99B]' : 'text-[#9A6F38]'}`} />
                    <div className="text-xs font-bold">โอนพร้อมเพย์</div>
                    <div className={`text-[10px] ${billPayPref === 'transfer' ? 'text-[#C6BEB4]' : 'text-[#756C63]'}`}>
                      สแกน QR ได้เลย
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillPayPref('cash')}
                    className={`p-3 rounded-2xl border text-left transition pressable ${
                      billPayPref === 'cash'
                        ? 'bg-[#1A1715] text-[#FAF7F2] border-[#1A1715]'
                        : 'bg-white text-[#1A1715] border-[#E7E0D6]'
                    }`}
                  >
                    <Banknote className={`w-4 h-4 mb-1 ${billPayPref === 'cash' ? 'text-[#E5C99B]' : 'text-emerald-700'}`} />
                    <div className="text-xs font-bold">ชำระเงินสด</div>
                    <div className={`text-[10px] ${billPayPref === 'cash' ? 'text-[#C6BEB4]' : 'text-[#756C63]'}`}>
                      เรียกพนักงานมาเก็บเงิน
                    </div>
                  </button>
                </div>
              </div>

              {/* Cash Banknote Quick-Select (helps staff bring exact change in 1 trip) */}
              {billPayPref === 'cash' && (
                <div className="rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] p-3.5 space-y-2.5">
                  <div className="text-xs font-bold text-[#1A1715]">เตรียมแบงก์อะไรจ่าย? (พนักงานจะได้เตรียมเงินทอนมาให้เลย)</div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { label: 'จ่ายพอดี', amount: unpaidTotal },
                      { label: 'แบงก์ 100', amount: 100 },
                      { label: 'แบงก์ 500', amount: 500 },
                      { label: 'แบงก์ 1,000', amount: 1000 },
                    ].map((opt) => {
                      const disabled = opt.label !== 'จ่ายพอดี' && opt.amount < unpaidTotal;
                      const active = cashNote === opt.label;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            setCashNote(opt.label);
                            setCashTendered(opt.amount);
                          }}
                          className={`py-2 px-3 rounded-xl text-xs font-semibold border pressable disabled:opacity-35 ${
                            active
                              ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                              : 'bg-white text-[#1A1715] border-[#E7E0D6]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  {cashTendered > unpaidTotal && (
                    <div className="text-[11px] font-semibold text-emerald-700 tabular">
                      พนักงานจะเตรียมเงินทอน ฿{(cashTendered - unpaidTotal).toFixed(0)} มาที่โต๊ะให้ทันทีครับ
                    </div>
                  )}
                </div>
              )}

              {/* PromptPay QR Preview + Optional Transfer Time */}
              {billPayPref === 'transfer' && billQrUrl && (
                <div className="rounded-2xl bg-[#FAF8F4] border border-[#DFC9A6] p-4 text-center space-y-2.5">
                  <div className="text-xs font-bold text-[#1A1715]">สแกน QR พร้อมเพย์เพื่อโอนเงิน</div>
                  <img
                    src={billQrUrl}
                    alt="PromptPay Check-Bill QR"
                    className="w-44 h-44 mx-auto rounded-xl border border-[#E7E0D6] bg-white p-1.5"
                  />
                  <div className="text-sm font-bold tabular text-[#9A6F38]">ยอดโอน: ฿{unpaidTotal.toFixed(2)}</div>
                  <div className="text-[11px] text-[#756C63]">
                    บัญชี: {settings.shop_name} · {maskPromptPayId(settings.promptpay_id)}
                  </div>
                  <div className="pt-2 border-t border-[#E7E0D6] text-left space-y-1">
                    <label className="text-[11px] font-semibold text-[#1A1715]">
                      เวลาที่โอนในสลิป (ไม่บังคับ — ช่วยให้ร้านตรวจยอดไวขึ้น)
                    </label>
                    <input
                      type="text"
                      value={transferTime}
                      onChange={(e) => setTransferTime(e.target.value)}
                      placeholder="เช่น 12:15"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs focus:outline-none"
                    />
                    <div className="text-[10px] text-[#756C63]">
                      * กรุณาเก็บสลิปไว้แสดงให้พนักงาน หรือรอพนักงานตรวจยอดเข้าบัญชีครับ
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-[#E7E0D6] bg-[#FAF8F4] space-y-2">
              <button
                type="button"
                onClick={() => {
                  const finalTendered =
                    billPayPref === 'cash' ? (cashTendered >= unpaidTotal ? cashTendered : unpaidTotal) : undefined;
                  onRequestCheckBill({
                    table_no: currentBillKey,
                    table_label: isTakeawayMode
                      ? isSangChillSource
                        ? 'สั่งชิล'
                        : 'สั่งกลับบ้าน'
                      : activeTableLabel,
                    payment_preference: billPayPref,
                    total_amount: unpaidTotal,
                    requested_at: Date.now(),
                    cash_note: billPayPref === 'cash' ? cashNote : undefined,
                    cash_tendered: finalTendered,
                    transfer_time: billPayPref === 'transfer' && transferTime.trim() ? transferTime.trim() : undefined,
                  });
                  setCheckBillOpen(false);
                }}
                className="w-full py-3.5 rounded-xl bg-[#1A1715] hover:bg-[#2D2824] text-[#E5C99B] text-sm font-bold flex items-center justify-center gap-2 pressable"
              >
                <BellRing className="w-4 h-4" />
                <span>
                  {existingBillRequest
                    ? 'ส่งสัญญาณเรียกพนักงานอีกครั้ง'
                    : billPayPref === 'transfer'
                    ? 'โอนแล้ว / เรียกพนักงานตรวจยอด'
                    : `เรียกพนักงานมาเก็บเงินสด (${cashNote})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Table Service Bell Modal (Condiments, Cutlery, Water, Staff Call) */}
      {serviceOpen && !isTakeawayMode && onRequestService && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center"
          onClick={(e) => e.target === e.currentTarget && setServiceOpen(false)}
        >
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl animate-sheet max-h-[85vh] flex flex-col text-[#1A1715]">
            <div className="p-4 border-b border-[#E7E0D6] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HandHelping className="w-4 h-4 text-sky-600" />
                <div>
                  <h3 className="font-serif-lux text-base font-bold">
                    เรียกพนักงาน / ขอของเพิ่ม · {activeTableLabel}
                  </h3>
                  <div className="text-[11px] text-[#756C63]">เลือกสิ่งที่ต้องการ พนักงานจะนำมาให้ที่โต๊ะครับ</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setServiceOpen(false)}
                className="p-1.5 rounded-full bg-[#FAF8F4] text-[#756C63]"
                aria-label="ปิดหน้าต่างบริการ"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4">
              {existingServiceRequest && (
                <div className="rounded-2xl bg-sky-50 border border-sky-300 p-3 flex items-center justify-between gap-2 text-xs">
                  <div className="text-sky-900 font-bold">
                    แจ้งไปแล้ว: {existingServiceRequest.items.join(', ')}
                  </div>
                  <button
                    type="button"
                    onClick={() => onCancelServiceRequest?.(currentBillKey)}
                    className="text-[11px] text-sky-800 underline shrink-0"
                  >
                    ยกเลิก
                  </button>
                </div>
              )}

              <div className="space-y-2">
                <div className="text-xs font-bold text-[#1A1715]">แตะเลือกได้หลายรายการ</div>
                <div className="flex flex-wrap gap-2">
                  {SERVICE_PRESETS.map((preset) => {
                    const active = serviceSelected.includes(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          setServiceSelected((prev) =>
                            prev.includes(preset) ? prev.filter((x) => x !== preset) : [...prev, preset]
                          )
                        }
                        className={`px-3 py-2 rounded-xl text-xs font-semibold border pressable ${
                          active
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-[#FAF8F4] text-[#1A1715] border-[#E7E0D6]'
                        }`}
                      >
                        {preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#1A1715]">หมายเหตุเพิ่มเติม (ถ้ามี)</label>
                <input
                  type="text"
                  value={serviceNote}
                  onChange={(e) => setServiceNote(e.target.value)}
                  placeholder="เช่น ขอน้ำแข็ง 2 แก้ว, ขอพริกป่นเพิ่ม..."
                  className="w-full px-3 py-2.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs focus:outline-none focus:border-sky-600"
                />
              </div>
            </div>

            <div className="p-4 border-t border-[#E7E0D6] bg-[#FAF8F4]">
              <button
                type="button"
                disabled={serviceSelected.length === 0 && !serviceNote.trim()}
                onClick={() => {
                  const finalItems = serviceSelected.length > 0 ? serviceSelected : ['เรียกพนักงานที่โต๊ะ'];
                  onRequestService({
                    table_no: currentBillKey,
                    table_label: activeTableZone ? `${activeTableZone} · ${activeTableLabel}` : activeTableLabel,
                    items: finalItems,
                    note: serviceNote.trim() || undefined,
                    requested_at: Date.now(),
                  });
                  setServiceNote('');
                  setServiceOpen(false);
                }}
                className="w-full py-3.5 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 pressable"
              >
                <BellRing className="w-4 h-4" />
                <span>ส่งสัญญาณเรียกพนักงานที่โต๊ะ</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Banknote,
  Ban,
  BellRing,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  History,
  KeyRound,
  Megaphone,
  Plus,
  Printer,
  QrCode,
  Settings2,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Tag,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  BillRequest,
  HeldPosBill,
  MenuItem,
  OptionItem,
  Order,
  OrderChannel,
  OrderItem,
  PaidReceiptSummary,
  RunnerCall,
  ServiceRequest,
  ShopSettings,
  TableInfo,
  TableSessionMeta,
} from '../types';
import { VOID_REASONS } from '../data/seedData';
import { postRequestSangChillRider, postRequestSlipResubmit } from '../services/api';
import { generatePromptPayQrDataUrl } from '../utils/promptpay';
import {
  buildPreBillParamsFromOrder,
  isIOSDevice,
  maskPromptPayId,
  printPreBillViaIframe,
  printPreBillViaRawBT,
  shareOrDownloadPreBillPng,
  type PreBillPrintParams,
} from '../utils/rawbt';
import { playBillRequestChime, playKitchenChime, requestWakeLock, unlockAudio } from '../utils/sound';
import { BillDetailModal } from './BillDetailModal';
import { CashierPaidHistoryPane } from './CashierPaidHistoryPane';
import { CashierPosPane } from './CashierPosPane';
import { ModifierSheet } from './ModifierSheet';
import { TableManagerModal } from './TableManagerModal';

const STORAGE_KEY_POS_CART = 'sangq_pos_cart_v1';
const STORAGE_KEY_HELD_BILLS = 'sangq_pos_held_bills_v1';

interface CashierViewProps {
  menus: MenuItem[];
  options: OptionItem[];
  tables: TableInfo[];
  tableMeta: Record<string, TableSessionMeta>;
  orders: Order[];
  settings: ShopSettings;
  tableCodes: Record<string, string>;
  billRequests: Record<string, BillRequest>;
  serviceRequests?: Record<string, ServiceRequest>;
  runnerCalls?: Record<string, RunnerCall>;
  rushOrderIds?: string[];
  serverDisconnected?: string | null;
  onOpenTableCode: (tableId: string) => void;
  onUpdateTableMeta: (tableId: string, patch: Partial<TableSessionMeta>) => void;
  onSaveTables: (nextTables: TableInfo[]) => void;
  onWalkInOrder: (
    tableNo: string,
    items: OrderItem[],
    channelOverride?: OrderChannel,
    meta?: {
      paid_immediately?: boolean;
      payment_method?: 'cash' | 'transfer' | '';
      skip_kitchen?: boolean;
      discount_amount?: number;
    }
  ) => Promise<void>;
  onPayTable: (tableNo: string, method: 'cash' | 'transfer', discountAmount?: number) => Promise<boolean>;
  onPaySingleOrder: (orderId: string, method: 'cash' | 'transfer', discountAmount?: number) => Promise<boolean>;
  onVoidOrder: (orderId: string, reason: string) => Promise<boolean>;
  onPartialVoidItem: (orderId: string, itemIndex: number, voidQty: number, reason: string) => Promise<boolean>;
  onRestoreVoidOrder: (orderId: string, reason?: string) => Promise<boolean>;
  onChangePaymentMethod: (orderId: string, nextMethod: 'cash' | 'transfer', reason?: string) => Promise<boolean>;
  requireAdminVoidAfterCook?: boolean;
  onMoveOrMergeTable: (fromTable: string, toTable: string) => Promise<void>;
  onRecallQueue: (order: Order) => void;
  onDismissBillRequest: (tableNo: string) => void;
  onDismissServiceRequest?: (tableNo: string) => void;
  onDismissRunnerCall?: (orderId: string) => void;
  onUpdateOrderStatus?: (orderId: string, status: Order['status']) => Promise<void>;
  staffPin?: string;
}

export const CashierView: React.FC<CashierViewProps> = ({
  menus,
  options,
  tables,
  tableMeta,
  orders,
  settings,
  tableCodes,
  billRequests,
  serviceRequests = {},
  runnerCalls = {},
  rushOrderIds = [],
  serverDisconnected = null,
  onOpenTableCode,
  onUpdateTableMeta,
  onSaveTables,
  onWalkInOrder,
  onPayTable,
  onPaySingleOrder,
  onVoidOrder,
  onPartialVoidItem,
  onRestoreVoidOrder,
  onChangePaymentMethod,
  requireAdminVoidAfterCook = false,
  onMoveOrMergeTable,
  onRecallQueue,
  onDismissBillRequest,
  onDismissServiceRequest,
  onDismissRunnerCall,
  onUpdateOrderStatus,
  staffPin,
}) => {
  const [leftMode, setLeftMode] = useState<'tables' | 'takeaway' | 'walkin' | 'history'>('tables');
  const [takeawaySearch, setTakeawaySearch] = useState<string>('');
  const [reviewingSangChillId, setReviewingSangChillId] = useState<string | null>(null);
  const [dismissedPendingIds, setDismissedPendingIds] = useState<string[]>([]);
  const [rejectReasonInput, setRejectReasonInput] = useState<string>('ของหมด / วัตถุดิบไม่พอ');
  const [pendingBusy, setPendingBusy] = useState<boolean>(false);
  const [ignoredInitialReadyIds] = useState<Set<string>>(
    () => new Set(orders.filter((o) => o.status === 'ready').map((o) => o.order_id))
  );
  const [dismissedReadyIds, setDismissedReadyIds] = useState<string[]>([]);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);
  const [sangchillActionLoading, setSangchillActionLoading] = useState<'slip' | 'rider' | null>(null);
  const [sangchillNotice, setSangchillNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [takeawaySubFilter, setTakeawaySubFilter] = useState<'all' | 'counter' | 'rider_cod'>('all');
  const [zoneFilter, setZoneFilter] = useState<string>('ทั้งหมด');
  const [selectedTable, setSelectedTable] = useState<string>('T1');
  const [selectedTakeawayOrderId, setSelectedTakeawayOrderId] = useState<string | null>(null);
  const [walkInTarget, setWalkInTarget] = useState<string>('TAKEAWAY');
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [numpadOpen, setNumpadOpen] = useState<boolean>(false);
  const [addBoxFee, setAddBoxFee] = useState<boolean>(false);
  const [discountType, setDiscountType] = useState<'none' | 'amount' | 'percent'>('none');
  const [discountInput, setDiscountInput] = useState<number>(0);
  const [splitCount, setSplitCount] = useState<number>(1);
  const [moreToolsOpen, setMoreToolsOpen] = useState<boolean>(false);
  const [walkInMenu, setWalkInMenu] = useState<MenuItem | null>(null);
  const [posCart, setPosCart] = useState<OrderItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_POS_CART) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [posSkipKitchen, setPosSkipKitchen] = useState<boolean>(false);
  const [heldBills, setHeldBills] = useState<HeldPosBill[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_HELD_BILLS) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [lastPaidReceipt, setLastPaidReceipt] = useState<PaidReceiptSummary | null>(null);
  const [qrOpen, setQrOpen] = useState<boolean>(false);
  const [preBillPreviewOpen, setPreBillPreviewOpen] = useState<boolean>(false);
  const [tableManagerOpen, setTableManagerOpen] = useState<boolean>(false);
  const [rawQrDataUrl, setRawQrDataUrl] = useState<string>('');
  const [voidTargetOrder, setVoidTargetOrder] = useState<Order | null>(null);
  const [voidMode, setVoidMode] = useState<'full' | 'partial'>('full');
  const [voidCustomReason, setVoidCustomReason] = useState<string>('');
  const [partialItemIdx, setPartialItemIdx] = useState<number>(0);
  const [partialVoidQty, setPartialVoidQty] = useState<number>(1);
  const [inspectedHistoryOrderId, setInspectedHistoryOrderId] = useState<string | null>(null);
  const [moveModalOpen, setMoveModalOpen] = useState<boolean>(false);
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  const [isSharingBill, setIsSharingBill] = useState<boolean>(false);
  const [isActionBusy, setIsActionBusy] = useState<boolean>(false);
  const actionLockRef = useRef<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const isIOS = useMemo(() => isIOSDevice(), []);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const showPrintNotice = (msg: string) => {
    setPrintNotice(msg);
    setTimeout(() => {
      setPrintNotice((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const dineInTables = useMemo(() => tables.filter((t) => t.table_id !== 'TAKEAWAY'), [tables]);
  const tableZones = useMemo(
    () => Array.from(new Set(dineInTables.map((t) => t.zone || 'โซนทั่วไป'))),
    [dineInTables]
  );
  const filteredDineInTables = useMemo(
    () =>
      zoneFilter === 'ทั้งหมด'
        ? dineInTables
        : dineInTables.filter((t) => (t.zone || 'โซนทั่วไป') === zoneFilter),
    [dineInTables, zoneFilter]
  );

  const unpaidDineInByTable = useMemo(() => {
    const map: Record<string, Order[]> = {};
    orders.forEach((o) => {
      if (o.payment_status === 'unpaid' && o.status !== 'cancelled' && o.order_type === 'dine_in') {
        if (!map[o.table_no]) map[o.table_no] = [];
        map[o.table_no].push(o);
      }
    });
    return map;
  }, [orders]);

  // Individual per-queue unpaid takeaway + sangchill bills
  const unpaidTakeawayOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.payment_status === 'unpaid' &&
          o.status !== 'cancelled' &&
          (o.order_type === 'takeaway' || o.order_type === 'sangchill')
      ),
    [orders]
  );
  const isRiderCodBill = (o: Order) =>
    o.order_type === 'sangchill' &&
    (o.delivery_channel === 'village_rider' || Boolean(o.rider_name));

  const counterUnpaidOrders = useMemo(
    () => unpaidTakeawayOrders.filter((o) => !isRiderCodBill(o)),
    [unpaidTakeawayOrders]
  );
  const riderCodUnpaidOrders = useMemo(
    () => unpaidTakeawayOrders.filter((o) => isRiderCodBill(o)),
    [unpaidTakeawayOrders]
  );
  const baseTakeawayOrders =
    takeawaySubFilter === 'counter'
      ? counterUnpaidOrders
      : takeawaySubFilter === 'rider_cod'
      ? riderCodUnpaidOrders
      : unpaidTakeawayOrders;
  const visibleTakeawayOrders = useMemo(() => {
    const q = takeawaySearch.trim().toLowerCase().replace(/^#/, '');
    if (!q) return baseTakeawayOrders;
    return baseTakeawayOrders.filter(
      (o) =>
        (o.queue_no || '').toLowerCase().includes(q) ||
        (o.external_order_id || '').toLowerCase().replace(/^#/, '').includes(q) ||
        (o.order_id || '').toLowerCase().includes(q) ||
        (o.customer_name || '').toLowerCase().includes(q) ||
        (o.customer_phone || '').toLowerCase().includes(q)
    );
  }, [baseTakeawayOrders, takeawaySearch]);

  const isBillingTakeaway = Boolean(selectedTakeawayOrderId);
  const activeTakeawayOrder = isBillingTakeaway
    ? unpaidTakeawayOrders.find((o) => o.order_id === selectedTakeawayOrderId) || null
    : null;

  const activeBillOrders: Order[] = isBillingTakeaway
    ? activeTakeawayOrder
      ? [activeTakeawayOrder]
      : []
    : unpaidDineInByTable[selectedTable] || [];

  const subtotal = activeBillOrders.reduce((s, o) => s + o.total_price, 0);
  const boxFee = addBoxFee && activeBillOrders.length > 0 ? 10 : 0;
  const rawGross = subtotal + boxFee;
  const discountAmount = useMemo(() => {
    if (discountType === 'none' || discountInput <= 0 || rawGross <= 0) return 0;
    const amt =
      discountType === 'percent' ? Math.round((rawGross * Math.min(100, discountInput)) / 100) : discountInput;
    return Math.min(rawGross, Math.max(0, Math.round(amt)));
  }, [discountType, discountInput, rawGross]);
  const grandTotal = Math.max(0, rawGross - discountAmount);
  const splitAmount = splitCount > 1 ? Math.ceil((grandTotal / splitCount) * 100) / 100 : grandTotal;
  const change = cashReceived >= grandTotal ? cashReceived - grandTotal : 0;

  const billTitle = isBillingTakeaway
    ? activeTakeawayOrder
      ? `${activeTakeawayOrder.order_type === 'sangchill' ? 'สั่งชิล' : 'กลับบ้าน'} · ${activeTakeawayOrder.queue_no}`
      : 'คิวกลับบ้าน'
    : dineInTables.find((t) => t.table_id === selectedTable)?.table_name || selectedTable;

  const paidTodayCount = useMemo(() => {
    const todayKey = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    return orders.filter((o) => {
      if (o.payment_status !== 'paid' || o.status === 'cancelled') return false;
      const ms = o.created_ms || (o.created_at ? Date.parse(o.created_at) : 0);
      const key = ms && Number.isFinite(ms) ? new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }) : todayKey;
      return key === todayKey;
    }).length;
  }, [orders, nowMs]);

  // Always keep PromptPay QR ready (locks to splitAmount when Split Bill is active!)
  const qrDataUrl = splitAmount > 0 ? rawQrDataUrl : '';
  useEffect(() => {
    if (splitAmount > 0) {
      generatePromptPayQrDataUrl(settings.promptpay_id, splitAmount).then(setRawQrDataUrl);
    }
  }, [splitAmount, settings.promptpay_id]);

  const inspectedHistoryOrder = useMemo(
    () => orders.find((o) => o.order_id === inspectedHistoryOrderId) || null,
    [orders, inspectedHistoryOrderId]
  );

  const openVoidModal = (order: Order) => {
    setVoidTargetOrder(order);
    setVoidMode('full');
    setVoidCustomReason('');
    setPartialItemIdx(0);
    setPartialVoidQty(order.items[0]?.qty || 1);
  };

  const handleSubmitVoid = async (reason: string) => {
    if (!voidTargetOrder || !reason.trim() || actionLockRef.current) return;
    actionLockRef.current = true;
    setIsActionBusy(true);
    try {
      const ok =
        voidMode === 'partial'
          ? await onPartialVoidItem(
              voidTargetOrder.order_id,
              partialItemIdx,
              partialVoidQty,
              reason.trim()
            )
          : await onVoidOrder(voidTargetOrder.order_id, reason.trim());
      if (ok) {
        setVoidTargetOrder(null);
        setSelectedTakeawayOrderId(null);
      }
    } finally {
      actionLockRef.current = false;
      setIsActionBusy(false);
    }
  };

  const getPreBillParams = (): PreBillPrintParams => {
    const isSangChillBill = activeTakeawayOrder?.order_type === 'sangchill';
    const primaryOrder = activeBillOrders[0];
    const totalDeliveryFee = activeBillOrders.reduce((s, o) => s + (o.delivery_fee || 0), 0);
    return {
      shopName: settings.shop_name,
      promptpayId: settings.promptpay_id,
      channelLabel: isSangChillBill
        ? 'แอปสั่งชิล'
        : isBillingTakeaway
        ? 'สั่งกลับบ้าน'
        : 'ทานที่ร้าน',
      billTitle,
      queues: activeBillOrders.map((o) => o.queue_no),
      items: activeBillOrders.flatMap((o) => o.items),
      boxFee,
      deliveryFee: totalDeliveryFee,
      discountAmount,
      grandTotal,
      qrDataUrl,
      mode: 'prebill',
      isSangChill: isSangChillBill,
      orderRef: primaryOrder?.order_id,
      externalOrderId: primaryOrder?.external_order_id,
      customerName: primaryOrder?.customer_name,
      customerPhone: primaryOrder?.customer_phone,
      deliveryAddress: primaryOrder?.delivery_address,
      deliveryTime: primaryOrder?.delivery_time,
      dropOffOption: primaryOrder?.drop_off_option,
      paymentLabel: primaryOrder?.payment_label,
    };
  };

  const getPaidReceiptParams = (receipt: PaidReceiptSummary): PreBillPrintParams => ({
    shopName: settings.shop_name,
    promptpayId: settings.promptpay_id,
    channelLabel: receipt.channelLabel,
    billTitle: receipt.billTitle,
    queues: receipt.queues,
    items: receipt.items,
    boxFee: receipt.boxFee,
    deliveryFee: receipt.deliveryFee,
    discountAmount: receipt.discountAmount,
    grandTotal: receipt.grandTotal,
    mode: 'receipt',
    paymentMethod: receipt.method,
    cashReceived: receipt.cashReceived,
    changeAmount: receipt.changeAmount,
    isSangChill: receipt.channelLabel.includes('สั่งชิล'),
    orderRef: receipt.orderRef,
    externalOrderId: receipt.externalOrderId,
    customerName: receipt.customerName,
    customerPhone: receipt.customerPhone,
    deliveryAddress: receipt.deliveryAddress,
    deliveryTime: receipt.deliveryTime,
    dropOffOption: receipt.dropOffOption,
    paymentLabel: receipt.paymentLabel,
  });

  const runReceiptSharePng = async (params: PreBillPrintParams) => {
    if (isSharingBill) return;
    setIsSharingBill(true);
    try {
      const result = await shareOrDownloadPreBillPng(params);
      if (result === 'shared') {
        showPrintNotice('ส่งรูป 58mm เข้าแอปเครื่องพิมพ์เรียบร้อยแล้ว');
      } else if (result === 'downloaded') {
        showPrintNotice('บันทึกรูป 58mm (PNG) ลงเครื่องแล้ว');
      }
    } finally {
      setIsSharingBill(false);
    }
  };

  const runReceiptIframePrint = (params: PreBillPrintParams) => {
    printPreBillViaIframe(params);
    showPrintNotice('ส่งคำสั่งพิมพ์ 58mm แล้ว (หากพิมพ์เสร็จสามารถกดกลับหน้าแคชเชียร์ได้ทันที)');
  };

  const runReceiptRawBtPrint = (params: PreBillPrintParams) => {
    const res = printPreBillViaRawBT(params);
    if (!res.ok && res.reason === 'ios_unsupported') {
      showPrintNotice('iPad/iOS ไม่รองรับ RawBT — กรุณากดปุ่ม "แชร์รูป (PNG)" ส่งเข้าแอปเครื่องพิมพ์แทนครับ');
      return;
    }
    showPrintNotice('ส่งข้อมูลไปที่แอป RawBT แล้ว (หากยังไม่ได้ติดตั้ง RawBT แนะนำใช้ปุ่มแชร์รูป PNG แทน)');
  };

  const handleIframePrint = () => runReceiptIframePrint(getPreBillParams());
  const handleRawBtPrint = () => runReceiptRawBtPrint(getPreBillParams());
  const handleSharePreBillPng = () => runReceiptSharePng(getPreBillParams());

  const updatePosCart = (next: OrderItem[]) => {
    setPosCart(next);
    localStorage.setItem(STORAGE_KEY_POS_CART, JSON.stringify(next));
  };

  const updateHeldBills = (next: HeldPosBill[]) => {
    setHeldBills(next);
    localStorage.setItem(STORAGE_KEY_HELD_BILLS, JSON.stringify(next));
  };

  const handleHoldCurrentBill = () => {
    if (!posCart.length) return;
    const label =
      walkInTarget === 'TAKEAWAY'
        ? `หน้าร้าน #${heldBills.length + 1}`
        : dineInTables.find((t) => t.table_id === walkInTarget)?.table_name || walkInTarget;
    const held: HeldPosBill = {
      id: `HOLD-${Date.now()}`,
      label,
      targetTable: walkInTarget,
      items: posCart,
      discountAmount: 0,
      skipKitchen: posSkipKitchen,
      heldAt: Date.now(),
    };
    updateHeldBills([held, ...heldBills]);
    updatePosCart([]);
    showPrintNotice(`พักบิล "${label}" ไว้ชั่วคราวแล้ว`);
  };

  const handleResumeHeldBill = (billId: string) => {
    const target = heldBills.find((b) => b.id === billId);
    if (!target) return;
    if (posCart.length > 0) {
      handleHoldCurrentBill();
    }
    setWalkInTarget(target.targetTable);
    updatePosCart(target.items);
    setPosSkipKitchen(target.skipKitchen);
    updateHeldBills(heldBills.filter((b) => b.id !== billId));
  };

  const handleDeleteHeldBill = (billId: string) => {
    updateHeldBills(heldBills.filter((b) => b.id !== billId));
  };

  const handleSendPosOrder = async () => {
    if (!posCart.length || actionLockRef.current || isActionBusy) return;
    actionLockRef.current = true;
    setIsActionBusy(true);
    try {
      const itemsToSend = [...posCart];
      const channel: OrderChannel = walkInTarget === 'TAKEAWAY' ? 'takeaway' : 'dine_in';
      updatePosCart([]);
      await onWalkInOrder(walkInTarget, itemsToSend, channel, {
        skip_kitchen: posSkipKitchen,
      });
    } finally {
      actionLockRef.current = false;
      setIsActionBusy(false);
    }
  };

  const handleInstantCheckoutPos = async (
    method: 'cash' | 'transfer',
    cashTendered: number,
    posDiscount: number
  ) => {
    if (!posCart.length || actionLockRef.current || isActionBusy) return;
    actionLockRef.current = true;
    setIsActionBusy(true);
    try {
      const itemsToSend = [...posCart];
      const subtotalAmt = itemsToSend.reduce((s, it) => s + it.subtotal, 0);
      const netAmt = Math.max(0, subtotalAmt - posDiscount);
      const received = method === 'cash' ? (cashTendered > 0 ? cashTendered : netAmt) : netAmt;
      const changeAmt = method === 'cash' && received >= netAmt ? received - netAmt : 0;
      const channel: OrderChannel = walkInTarget === 'TAKEAWAY' ? 'takeaway' : 'dine_in';
      const targetName =
        walkInTarget === 'TAKEAWAY'
          ? 'ขายหน้าร้าน'
          : dineInTables.find((t) => t.table_id === walkInTarget)?.table_name || walkInTarget;

      updatePosCart([]);
      setLastPaidReceipt({
        billTitle: targetName,
        channelLabel: walkInTarget === 'TAKEAWAY' ? 'ขายหน้าร้าน' : 'ทานที่ร้าน',
        queues: ['หน้าร้าน'],
        items: itemsToSend,
        boxFee: 0,
        discountAmount: posDiscount,
        grandTotal: netAmt,
        method,
        cashReceived: received,
        changeAmount: changeAmt,
        paidAt: Date.now(),
      });

      await onWalkInOrder(walkInTarget, itemsToSend, channel, {
        paid_immediately: true,
        payment_method: method,
        skip_kitchen: posSkipKitchen,
        discount_amount: posDiscount > 0 ? posDiscount : undefined,
      });
    } finally {
      actionLockRef.current = false;
      setIsActionBusy(false);
    }
  };

  const handleSelectTable = (tableId: string) => {
    setSelectedTakeawayOrderId(null);
    setSelectedTable(tableId);
    setWalkInTarget(tableId);
    setCashReceived(0);
    setNumpadOpen(false);
    setAddBoxFee(false);
    setDiscountType('none');
    setDiscountInput(0);
    setLastPaidReceipt(null);
  };

  const handleSelectTakeawayOrder = (orderId: string) => {
    const target = unpaidTakeawayOrders.find((o) => o.order_id === orderId);
    setSelectedTakeawayOrderId(orderId);
    setCashReceived(0);
    setNumpadOpen(false);
    setAddBoxFee(target?.order_type !== 'sangchill');
    setDiscountType('none');
    setDiscountInput(0);
    setLastPaidReceipt(null);
  };

  const handleQuickCashTakeaway = async (e: React.MouseEvent, order: Order) => {
    e.stopPropagation();
    if (actionLockRef.current || isActionBusy || serverDisconnected) return;
    actionLockRef.current = true;
    setIsActionBusy(true);
    try {
      const ok = await onPaySingleOrder(order.order_id, 'cash', 0);
      if (ok && selectedTakeawayOrderId === order.order_id) {
        setSelectedTakeawayOrderId(null);
      }
    } finally {
      actionLockRef.current = false;
      setIsActionBusy(false);
    }
  };

  const handlePay = async (method: 'cash' | 'transfer') => {
    if (actionLockRef.current || isActionBusy || activeBillOrders.length === 0 || serverDisconnected) return;
    actionLockRef.current = true;
    setIsActionBusy(true);
    try {
      const received = method === 'cash' ? (cashReceived > 0 ? cashReceived : grandTotal) : grandTotal;
      const changeAmt = method === 'cash' && received >= grandTotal ? received - grandTotal : 0;
      const receiptSnapshot: PaidReceiptSummary = {
        billTitle,
        channelLabel:
          activeTakeawayOrder?.order_type === 'sangchill'
            ? 'แอปสั่งชิล'
            : isBillingTakeaway
            ? 'สั่งกลับบ้าน'
            : 'ทานที่ร้าน',
        queues: activeBillOrders.map((o) => o.queue_no),
        items: activeBillOrders.flatMap((o) => o.items),
        boxFee,
        deliveryFee: activeBillOrders.reduce((s, o) => s + (o.delivery_fee || 0), 0),
        discountAmount,
        grandTotal,
        method,
        cashReceived: received,
        changeAmount: changeAmt,
        paidAt: Date.now(),
        orderRef: activeBillOrders[0]?.order_id,
        externalOrderId: activeBillOrders[0]?.external_order_id,
        customerName: activeBillOrders[0]?.customer_name,
        customerPhone: activeBillOrders[0]?.customer_phone,
        deliveryAddress: activeBillOrders[0]?.delivery_address,
        deliveryTime: activeBillOrders[0]?.delivery_time,
        dropOffOption: activeBillOrders[0]?.drop_off_option,
        paymentLabel: activeBillOrders[0]?.payment_label,
      };

      let paidOk = false;
      if (isBillingTakeaway && activeTakeawayOrder) {
        paidOk = await onPaySingleOrder(activeTakeawayOrder.order_id, method, discountAmount);
        if (paidOk) setSelectedTakeawayOrderId(null);
      } else {
        paidOk = await onPayTable(selectedTable, method, discountAmount);
      }
      if (!paidOk) return;
      setLastPaidReceipt(receiptSnapshot);
      setCashReceived(0);
      setNumpadOpen(false);
      setAddBoxFee(false);
      setDiscountType('none');
      setDiscountInput(0);
      setQrOpen(false);
    } finally {
      actionLockRef.current = false;
      setIsActionBusy(false);
    }
  };

  const [soundOn, setSoundOn] = useState<boolean>(true);
  const [transferVerified, setTransferVerified] = useState<boolean>(false);

  useEffect(() => {
    let wakeLock: WakeLockSentinel | null = null;
    requestWakeLock().then((wl) => {
      wakeLock = wl;
    });
    return () => {
      wakeLock?.release().catch(() => {});
    };
  }, []);

  const activeBillRequests = useMemo(
    () => Object.values(billRequests).sort((a, b) => a.requested_at - b.requested_at),
    [billRequests]
  );

  const activeServiceRequests = useMemo(
    () => Object.values(serviceRequests).sort((a, b) => a.requested_at - b.requested_at),
    [serviceRequests]
  );

  const activeRunnerCalls = useMemo(
    () => Object.values(runnerCalls).sort((a, b) => a.called_at - b.called_at),
    [runnerCalls]
  );

  const prevBillReqKeysRef = useRef<string>(activeBillRequests.map((r) => `${r.table_no}:${r.requested_at}`).join('|'));
  useEffect(() => {
    const sig = activeBillRequests.map((r) => `${r.table_no}:${r.requested_at}`).join('|');
    if (soundOn && activeBillRequests.length > 0 && sig !== prevBillReqKeysRef.current) {
      playBillRequestChime();
    }
    prevBillReqKeysRef.current = sig;
  }, [activeBillRequests, soundOn]);

  const prevServiceReqKeysRef = useRef<string>(
    activeServiceRequests.map((r) => `${r.table_no}:${r.requested_at}`).join('|')
  );
  useEffect(() => {
    const sig = activeServiceRequests.map((r) => `${r.table_no}:${r.requested_at}`).join('|');
    if (soundOn && activeServiceRequests.length > 0 && sig !== prevServiceReqKeysRef.current) {
      playKitchenChime();
    }
    prevServiceReqKeysRef.current = sig;
  }, [activeServiceRequests, soundOn]);

  const prevRunnerCallKeysRef = useRef<string>(
    activeRunnerCalls.map((r) => `${r.order_id}:${r.called_at}`).join('|')
  );
  useEffect(() => {
    const sig = activeRunnerCalls.map((r) => `${r.order_id}:${r.called_at}`).join('|');
    if (soundOn && activeRunnerCalls.length > 0 && sig !== prevRunnerCallKeysRef.current) {
      playKitchenChime();
    }
    prevRunnerCallKeysRef.current = sig;
  }, [activeRunnerCalls, soundOn]);

  // Alert cashier with chime when a new order arrives or a dish becomes ready to serve
  const prevOrderAlertRef = useRef<{ pending: number; ready: number }>({
    pending: orders.filter((o) => o.status === 'pending').length,
    ready: orders.filter((o) => o.status === 'ready').length,
  });
  useEffect(() => {
    const pendingCount = orders.filter((o) => o.status === 'pending').length;
    const readyCount = orders.filter((o) => o.status === 'ready').length;
    if (soundOn && (pendingCount > prevOrderAlertRef.current.pending || readyCount > prevOrderAlertRef.current.ready)) {
      playKitchenChime();
    }
    prevOrderAlertRef.current = { pending: pendingCount, ready: readyCount };
  }, [orders, soundOn]);

  const handleJumpToBillRequest = (req: BillRequest) => {
    if (req.table_no === 'TAKEAWAY' || req.table_no === 'SANGCHILL') {
      setLeftMode('takeaway');
      const match = unpaidTakeawayOrders.find(
        (o) =>
          (req.table_no === 'SANGCHILL' && (o.order_type === 'sangchill' || o.table_no === 'SANGCHILL')) ||
          (req.table_no === 'TAKEAWAY' && o.order_type === 'takeaway')
      );
      if (match) handleSelectTakeawayOrder(match.order_id);
      if (req.payment_preference === 'cash' && req.cash_tendered) {
        setCashReceived(req.cash_tendered);
      }
      return;
    }
    setLeftMode('tables');
    handleSelectTable(req.table_no);
    if (req.payment_preference === 'cash' && req.cash_tendered) {
      setCashReceived(req.cash_tendered);
    }
  };

  const unservedInBillCount = activeBillOrders.filter((o) => o.status === 'pending' || o.status === 'cooking').length;
  const readyToRecallOrder = activeBillOrders.find((o) => o.status === 'ready') || activeBillOrders[0] || null;
  const pendingSangChillOrders = useMemo(
    () => orders.filter((o) => o.order_type === 'sangchill' && o.status === 'pending'),
    [orders]
  );
  const activePendingModalOrder = useMemo(() => {
    if (reviewingSangChillId) {
      return pendingSangChillOrders.find((o) => o.order_id === reviewingSangChillId) || null;
    }
    return pendingSangChillOrders.find((o) => !dismissedPendingIds.includes(o.order_id)) || null;
  }, [pendingSangChillOrders, reviewingSangChillId, dismissedPendingIds]);
  const kitchenReadyPopupOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === 'ready' &&
          !ignoredInitialReadyIds.has(o.order_id) &&
          !dismissedReadyIds.includes(o.order_id)
      ),
    [orders, ignoredInitialReadyIds, dismissedReadyIds]
  );
  const activeKitchenReadyPopup = kitchenReadyPopupOrders[0] || null;

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Cashier-First Gate: Incoming SangChill Orders Waiting for Cashier Accept / Reject */}
      {pendingSangChillOrders.length > 0 && (
        <div
          className={`rounded-2xl border-2 p-3.5 shadow-sm space-y-2 ${
            pendingSangChillOrders.some((o) => Math.floor(Math.max(0, nowMs - (o.created_ms || nowMs)) / 60000) >= 3)
              ? 'bg-rose-50 border-rose-500 animate-pulse'
              : 'bg-amber-50 border-amber-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
              <BellRing className="w-4 h-4 text-amber-700 animate-bounce" />
              <span>
                🛎️ มีออเดอร์ใหม่จากสั่งชิลรอยืนยัน ({pendingSangChillOrders.length} บิล) — กรุณากดรับเพื่อส่งเข้าครัว
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {pendingSangChillOrders.map((ord) => {
              const waitMins = Math.floor(Math.max(0, nowMs - (ord.created_ms || nowMs)) / 60000);
              return (
                <button
                  key={ord.order_id}
                  type="button"
                  onClick={() => setReviewingSangChillId(ord.order_id)}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-amber-300 hover:border-amber-500 shadow-xs text-xs pressable"
                >
                  <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white font-bold tabular">
                    {ord.queue_no}
                  </span>
                  {ord.external_order_id && (
                    <span className="font-mono font-bold text-emerald-800">
                      #{ord.external_order_id.replace(/^#/, '')}
                    </span>
                  )}
                  <span className="font-semibold text-[#1A1715]">฿{ord.total_price}</span>
                  {waitMins >= 3 && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold text-[10px]">
                      รอ {waitMins} น.
                    </span>
                  )}
                  <span className="text-amber-800 font-bold">→ ตรวจสอบ/รับ</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Live Kitchen Runner Call Banner */}
      {activeRunnerCalls.length > 0 && (
        <div className="rounded-2xl bg-emerald-50 border-2 border-emerald-400 p-3.5 shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-900">
            <BellRing className="w-4 h-4 text-emerald-600 animate-bounce" />
            <span>🍳 ครัวเรียกคนเสิร์ฟ / อาหารพร้อมรับหน้าเคาน์เตอร์ ({activeRunnerCalls.length} คิว)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeRunnerCalls.map((call) => (
              <div
                key={call.order_id}
                className="flex flex-wrap items-center gap-2.5 px-3 py-2 rounded-xl bg-white border border-emerald-300 shadow-xs text-xs"
              >
                <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white font-bold tabular">
                  {call.queue_no}
                </span>
                <span className="font-bold text-[#1A1715]">
                  {call.order_type === 'dine_in'
                    ? call.table_label
                    : call.order_type === 'sangchill'
                    ? 'แอปสั่งชิล (ใส่ถุง)'
                    : 'กลับบ้าน (ใส่ถุง)'}
                </span>
                <button
                  type="button"
                  onClick={() => onDismissRunnerCall?.(call.order_id)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold pressable"
                >
                  รับอาหารแล้ว ✓
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Check-Bill Alert Banner */}
      {activeBillRequests.length > 0 && (
        <div className="rounded-2xl bg-amber-50 border-2 border-amber-400 p-3.5 shadow-sm space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
              <BellRing className="w-4 h-4 text-amber-600 animate-bounce" />
              <span>มีลูกค้ากดเรียกคิดเงิน / เช็กบิล ({activeBillRequests.length} รายการ)</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeBillRequests.map((req) => {
              const changeNeeded =
                req.payment_preference === 'cash' && req.cash_tendered && req.cash_tendered > req.total_amount
                  ? req.cash_tendered - req.total_amount
                  : 0;
              return (
                <div
                  key={req.table_no}
                  className="flex flex-wrap items-center gap-2.5 px-3 py-2 rounded-xl bg-white border border-amber-300 shadow-xs"
                >
                  <div className="text-xs space-x-1.5">
                    <span className="font-bold text-[#1A1715]">{req.table_label}</span>
                    <span className="text-[#9A6F38] font-bold tabular">฿{req.total_amount.toFixed(2)}</span>
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800">
                      {req.payment_preference === 'transfer'
                        ? `โอนพร้อมเพย์${req.transfer_time ? ` (${req.transfer_time})` : ''}`
                        : `เงินสด${req.cash_note ? ` · ${req.cash_note}` : ''}`}
                    </span>
                    {changeNeeded > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 tabular">
                        เตรียมทอน ฿{changeNeeded.toFixed(0)}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleJumpToBillRequest(req)}
                    className="px-2.5 py-1 rounded-lg bg-[#1A1715] text-[#E5C99B] text-[11px] font-bold pressable"
                  >
                    เปิดบิลนี้
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismissBillRequest(req.table_no)}
                    className="text-amber-700 hover:text-amber-950 text-xs font-bold px-1"
                    aria-label="ปิดการแจ้งเตือน"
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Live Table Service Request Banner (Condiments, Water, Cutlery, Staff Call) */}
      {activeServiceRequests.length > 0 && (
        <div className="rounded-2xl bg-sky-50 border-2 border-sky-400 p-3.5 shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-sky-900">
            <BellRing className="w-4 h-4 text-sky-600 animate-pulse" />
            <span>ลูกค้าเรียกบริการที่โต๊ะ / ขอของเพิ่ม ({activeServiceRequests.length} โต๊ะ)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeServiceRequests.map((req) => (
              <div
                key={req.table_no}
                className="flex flex-wrap items-center gap-2.5 px-3 py-2 rounded-xl bg-white border border-sky-300 shadow-xs text-xs"
              >
                <span className="font-bold text-[#1A1715]">{req.table_label}</span>
                <div className="flex flex-wrap items-center gap-1">
                  {req.items.map((it) => (
                    <span key={it} className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 text-[10px] font-bold">
                      {it}
                    </span>
                  ))}
                  {req.note && <span className="text-[11px] text-[#756C63]">({req.note})</span>}
                </div>
                <button
                  type="button"
                  onClick={() => onDismissServiceRequest?.(req.table_no)}
                  className="px-2.5 py-1 rounded-lg bg-sky-700 text-white text-[11px] font-bold pressable"
                >
                  จัดส่งแล้ว ✓
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANE */}
        <div className="lg:col-span-7 bg-white border border-[#E7E0D6] rounded-2xl overflow-hidden shadow-xs">
          <div className="p-3.5 border-b border-[#E7E0D6] flex flex-wrap items-center justify-between gap-2 bg-[#FAF8F4]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLeftMode('tables')}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
                  leftMode === 'tables'
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                }`}
              >
                <UtensilsCrossed className="w-3.5 h-3.5" />
                <span>ทานที่ร้าน (ผังโต๊ะ)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setLeftMode('takeaway');
                  if (unpaidTakeawayOrders.length > 0 && !selectedTakeawayOrderId) {
                    handleSelectTakeawayOrder(unpaidTakeawayOrders[0].order_id);
                  }
                }}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 pressable ${
                  leftMode === 'takeaway'
                    ? 'bg-amber-600 text-white'
                    : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>กลับบ้าน / สั่งชิล</span>
                {unpaidTakeawayOrders.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[11px] tabular bg-black/20">
                    {unpaidTakeawayOrders.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setLeftMode('walkin')}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1 pressable ${
                  leftMode === 'walkin'
                    ? 'bg-[#9A6F38] text-white'
                    : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>สั่งหน้าร้าน / ขนม</span>
                {posCart.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[11px] tabular bg-black/20">
                    {posCart.reduce((s, i) => s + i.qty, 0)}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setLeftMode('history')}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1 pressable ${
                  leftMode === 'history'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>บิลวันนี้</span>
                {paidTodayCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[11px] tabular bg-black/15">
                    {paidTodayCount}
                  </span>
                )}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  unlockAudio();
                  if (!soundOn) {
                    setSoundOn(true);
                    playBillRequestChime();
                    showPrintNotice('เปิดเสียงเตือนแคชเชียร์แล้ว');
                  } else {
                    playBillRequestChime();
                    showPrintNotice('ทดสอบเสียงเตือนแคชเชียร์ (ดังปกติ)');
                  }
                }}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border flex items-center gap-1 pressable ${
                  soundOn
                    ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                    : 'bg-white text-[#756C63] border-[#E7E0D6]'
                }`}
                title="แตะเพื่อปลดล็อกและทดสอบเสียงเตือนบนแท็บเล็ต"
              >
                {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{soundOn ? 'ทดสอบเสียง' : 'เปิดเสียง'}</span>
              </button>
              {soundOn && (
                <button
                  type="button"
                  onClick={() => setSoundOn(false)}
                  className="p-1.5 rounded-xl bg-white border border-[#E7E0D6] text-[#756C63] hover:text-red-600 pressable"
                  title="ปิดเสียงเตือนชั่วคราว"
                  aria-label="ปิดเสียงเตือน"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {leftMode === 'tables' && (
            <div className="p-4 space-y-3.5">
              {/* Zone Filter Pills + Table/QR Manager Button */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {['ทั้งหมด', ...tableZones].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setZoneFilter(z)}
                      className={`px-3 py-1 rounded-full text-[11px] font-semibold border pressable ${
                        zoneFilter === z
                          ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                          : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
                      }`}
                    >
                      {z}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setTableManagerOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#DFC9A6] text-[11px] font-bold text-[#8A5F2A] flex items-center gap-1.5 pressable"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>จัดการโต๊ะ / QR</span>
                </button>
              </div>

              {/* 4-Color Status Legend */}
              <div className="flex flex-wrap items-center gap-3 text-[10px] text-[#756C63] px-1">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#DED6CA]" /> ว่าง
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-sky-500" /> รออาหาร
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" /> เสิร์ฟครบ/กำลังทาน
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500" /> เรียกคิดเงิน
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-purple-500" /> รอเก็บโต๊ะ
                </span>
              </div>

              {/* Smart 4-Color Table Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredDineInTables.map((t) => {
                  const list = unpaidDineInByTable[t.table_id] || [];
                  const total = list.reduce((s, o) => s + o.total_price, 0);
                  const occupied = list.length > 0;
                  const isSelected = !isBillingTakeaway && selectedTable === t.table_id;
                  const hasBillReq = Boolean(billRequests[t.table_id]);
                  const meta = tableMeta[t.table_id];
                  const isCleaning = !occupied && Boolean(meta?.cleaning);

                  const totalDishes = list.reduce((s, o) => s + o.items.length, 0);
                  const doneDishes = list.reduce((s, o) => {
                    if (o.status === 'ready' || o.status === 'completed') return s + o.items.length;
                    return s + (o.done_item_indices || []).filter((i) => i >= 0 && i < o.items.length).length;
                  }, 0);
                  const hasCooking = list.some((o) => o.status === 'pending' || o.status === 'cooking');
                  const hasOverdue = list.some(
                    (o) =>
                      (o.status === 'pending' || o.status === 'cooking') &&
                      Math.floor(Math.max(0, nowMs - (o.created_ms || nowMs)) / 60000) >= 15
                  );
                  const hasRush = list.some(
                    (o) => (o.status === 'pending' || o.status === 'cooking') && rushOrderIds.includes(o.order_id)
                  );

                  const earliestMs =
                    meta?.opened_at ||
                    (list.length > 0 ? Math.min(...list.map((o) => o.created_ms || nowMs)) : 0);
                  const dwellMin = occupied && earliestMs > 0 ? Math.max(1, Math.floor((nowMs - earliestMs) / 60000)) : 0;

                  const cardStyle = hasBillReq
                    ? 'border-amber-500 ring-2 ring-amber-400/60 bg-amber-50/80'
                    : isCleaning
                    ? 'border-purple-300 bg-purple-50/70'
                    : occupied && hasOverdue
                    ? 'border-rose-400 bg-rose-50/50'
                    : occupied && hasCooking
                    ? 'border-sky-400 bg-sky-50/50'
                    : occupied
                    ? 'border-emerald-400 bg-emerald-50/50'
                    : 'border-[#E7E0D6] bg-[#FAF8F4]';

                  const selectedRing = isSelected && !hasBillReq ? 'ring-2 ring-[#9A6F38]' : '';

                  return (
                    <div
                      key={t.table_id}
                      onClick={() => {
                        setSplitCount(1);
                        handleSelectTable(t.table_id);
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSplitCount(1);
                          handleSelectTable(t.table_id);
                        }
                      }}
                      className={`text-left rounded-2xl p-3.5 border cursor-pointer transition pressable flex flex-col justify-between gap-2 ${cardStyle} ${selectedRing}`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          <div className="font-bold text-sm truncate">{t.table_name}</div>
                          <div className="text-[10px] text-[#756C63] truncate">
                            {t.zone || 'โซนทั่วไป'} · {t.seats || 4} ที่นั่ง
                          </div>
                        </div>
                        {hasBillReq ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold flex items-center gap-1 animate-pulse shrink-0">
                            <BellRing className="w-2.5 h-2.5" />
                            คิดเงิน
                          </span>
                        ) : isCleaning ? (
                          <span className="px-2 py-0.5 rounded-full bg-purple-600 text-white text-[10px] font-bold shrink-0">
                            รอเก็บโต๊ะ
                          </span>
                        ) : occupied && hasCooking ? (
                          <span
                            className={`px-2 py-0.5 rounded-full text-white text-[10px] font-bold shrink-0 ${
                              hasOverdue ? 'bg-rose-600 animate-pulse' : 'bg-sky-600'
                            }`}
                          >
                            {hasOverdue ? 'ช้า >15น.' : 'รออาหาร'}
                          </span>
                        ) : occupied ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                            เสิร์ฟครบ
                          </span>
                        ) : (
                          <span className="w-2.5 h-2.5 rounded-full bg-[#DED6CA] mt-1 shrink-0" />
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <div className={`text-lg font-bold tabular ${occupied ? 'text-[#1A1715]' : 'text-[#756C63]'}`}>
                            {occupied ? `฿${total}` : isCleaning ? 'รอเช็ดโต๊ะ' : 'ว่าง'}
                          </div>
                          {hasRush && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold shrink-0">
                              <Zap className="w-2.5 h-2.5" /> ด่วน
                            </span>
                          )}
                        </div>

                        {occupied ? (
                          <div className="mt-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#756C63] tabular">
                              {meta?.pax && meta.pax > 0 ? (
                                <span className="inline-flex items-center gap-0.5 font-semibold text-[#1A1715]">
                                  <Users className="w-2.5 h-2.5 text-[#9A6F38]" /> {meta.pax} ท่าน
                                </span>
                              ) : null}
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5" /> {dwellMin} นาที
                              </span>
                              <span>
                                {doneDishes}/{totalDishes} จาน
                              </span>
                            </div>
                            {totalDishes > 0 && hasCooking && (
                              <div className="h-1 w-full rounded-full bg-sky-200 overflow-hidden">
                                <div
                                  className="h-full bg-sky-600 transition-all"
                                  style={{ width: `${Math.round((doneDishes / totalDishes) * 100)}%` }}
                                />
                              </div>
                            )}
                          </div>
                        ) : isCleaning ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateTableMeta(t.table_id, { cleaning: false, pax: 0, opened_at: undefined });
                            }}
                            className="mt-1.5 w-full py-1.5 rounded-lg bg-purple-700 hover:bg-purple-800 text-white text-[11px] font-bold flex items-center justify-center gap-1 pressable"
                          >
                            <Sparkles className="w-3 h-3" />
                            เก็บโต๊ะเสร็จแล้ว
                          </button>
                        ) : (
                          <div className="text-[11px] text-[#756C63] mt-0.5">พร้อมรับลูกค้า</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {leftMode === 'takeaway' && (
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-[#756C63]">คิดเงินแยกทีละคิว (หน้าร้าน / ไรเดอร์ / สั่งชิล)</span>
                <button
                  type="button"
                  onClick={() => {
                    setWalkInTarget('TAKEAWAY');
                    setLeftMode('walkin');
                  }}
                  className="px-3 py-1.5 rounded-full bg-amber-600 text-white text-xs font-semibold pressable"
                >
                  + เปิดบิลกลับบ้านใหม่
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all' as const, label: `ทั้งหมด (${unpaidTakeawayOrders.length})` },
                  { id: 'counter' as const, label: `หน้าร้าน/รับเอง (${counterUnpaidOrders.length})` },
                  { id: 'rider_cod' as const, label: `🛵 รอไรเดอร์ COD (${riderCodUnpaidOrders.length})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTakeawaySubFilter(f.id)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                      takeawaySubFilter === f.id
                        ? f.id === 'rider_cod'
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-[#1A1715] text-[#FAF7F2] border-[#1A1715]'
                        : 'bg-[#FAF8F4] text-[#5C534A] border-[#E7E0D6]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <input
                type="search"
                value={takeawaySearch}
                onChange={(e) => setTakeawaySearch(e.target.value)}
                placeholder="🔍 ค้นหาเลขบิล #SL- / คิว Q- / ชื่อ / เบอร์..."
                className="w-full px-3 py-2 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs text-[#1A1715] placeholder:text-[#9A8F84] focus:outline-none focus:border-[#9A6F38]"
              />

              {visibleTakeawayOrders.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#756C63] bg-[#FAF8F4] rounded-2xl border border-[#E7E0D6]">
                  ยังไม่มีคิวค้างชำระในหมวดนี้ตอนนี้
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {visibleTakeawayOrders.map((order) => {
                    const isSelected = selectedTakeawayOrderId === order.order_id;
                    const isSangChill = order.order_type === 'sangchill';
                    const isRiderCod = isRiderCodBill(order);
                    const isReadyUnpaidCounter = order.status === 'ready' && !isRiderCod;
                    const isRush =
                      (order.status === 'pending' || order.status === 'cooking') &&
                      rushOrderIds.includes(order.order_id);
                    const isOverdue =
                      (order.status === 'pending' || order.status === 'cooking') &&
                      Math.floor(Math.max(0, nowMs - (order.created_ms || nowMs)) / 60000) >= 15;
                    return (
                      <button
                        key={order.order_id}
                        type="button"
                        onClick={() => handleSelectTakeawayOrder(order.order_id)}
                        className={`text-left rounded-2xl p-4 border pressable ${
                          isSelected
                            ? isSangChill
                              ? 'border-emerald-600 ring-1 ring-emerald-600 bg-white'
                              : 'border-amber-600 ring-1 ring-amber-600 bg-white'
                            : isReadyUnpaidCounter
                            ? 'border-amber-400 bg-amber-50/60'
                            : isOverdue
                            ? 'border-rose-400 bg-rose-50/40'
                            : 'border-[#E7E0D6] bg-[#FAF8F4]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-2">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-white text-xs font-bold tabular ${
                                isSangChill ? 'bg-emerald-600' : 'bg-amber-600'
                              }`}
                            >
                              {order.queue_no}{' '}
                              {isSangChill
                                ? isRiderCod
                                  ? '· ไรเดอร์ COD'
                                  : order.delivery_channel === 'shop_self'
                                  ? '· ร้านส่ง COD'
                                  : '· สั่งชิลรับเอง'
                                : ''}
                            </span>
                            {order.external_order_id && (
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                                #{order.external_order_id.replace(/^#/, '')}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            {isRush && (
                              <span className="px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold">
                                ⚡ ด่วน
                              </span>
                            )}
                            <span
                              className={`text-xs font-semibold ${
                                isReadyUnpaidCounter
                                  ? 'text-amber-700 font-bold'
                                  : isRiderCod
                                  ? 'text-violet-700 font-bold'
                                  : isOverdue
                                  ? 'text-rose-600 font-bold'
                                  : 'text-[#756C63]'
                              }`}
                            >
                              {order.status === 'ready'
                                ? isRiderCod
                                  ? '🛵 ไรเดอร์เก็บ COD'
                                  : `🔔 พร้อมรับ · รอเก็บ ฿${order.total_price}`
                                : isOverdue
                                ? 'ช้า >15น.'
                                : order.status === 'cooking'
                                ? 'กำลังผัด'
                                : 'รอคิว'}
                            </span>
                          </div>
                        </div>
                        <div className="text-base font-bold tabular text-[#1A1715]">฿{order.total_price}</div>
                        <div className="text-xs text-[#756C63] mt-0.5 truncate">
                          {order.items.map((i) => `${i.qty}×${i.menu_name}`).join(', ')}
                        </div>
                        {order.rider_name && (
                          <div className="text-[11px] text-violet-700 font-semibold mt-1 truncate">
                            🛵 ไรเดอร์: {order.rider_name}{order.rider_phone ? ` (${order.rider_phone})` : ''}
                            {order.rider_picked_up ? ' • รับของออกจากร้านแล้ว' : ''}
                          </div>
                        )}
                        {isReadyUnpaidCounter && (
                          <div className="mt-2.5 pt-2 border-t border-amber-200/80 flex items-center justify-between gap-2">
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => handleQuickCashTakeaway(e, order)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  handleQuickCashTakeaway(e as unknown as React.MouseEvent, order);
                                }
                              }}
                              className="w-full text-center py-1.5 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                            >
                              💵 รับสดพอดี ฿{order.total_price} (ปิดบิล)
                            </span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {leftMode === 'walkin' && (
            <CashierPosPane
              menus={menus}
              dineInTables={dineInTables}
              walkInTarget={walkInTarget}
              onChangeTarget={setWalkInTarget}
              posCart={posCart}
              onUpdatePosCart={updatePosCart}
              posSkipKitchen={posSkipKitchen}
              onToggleSkipKitchen={setPosSkipKitchen}
              heldBills={heldBills}
              onHoldCurrentBill={handleHoldCurrentBill}
              onResumeHeldBill={handleResumeHeldBill}
              onDeleteHeldBill={handleDeleteHeldBill}
              onOpenMenuModifier={(m) => setWalkInMenu(m)}
              onSendPosOrder={handleSendPosOrder}
              onInstantCheckoutPos={handleInstantCheckoutPos}
              shopName={settings.shop_name}
              promptpayId={settings.promptpay_id}
              isActionBusy={isActionBusy}
            />
          )}

          {leftMode === 'history' && (
            <CashierPaidHistoryPane
              orders={orders}
              tables={dineInTables}
              onShareReceiptPng={(order) =>
                runReceiptSharePng(buildPreBillParamsFromOrder(order, dineInTables, settings))
              }
              onPrintReceiptIframe={(order) =>
                runReceiptIframePrint(buildPreBillParamsFromOrder(order, dineInTables, settings))
              }
              onPrintReceiptRawBT={(order) =>
                runReceiptRawBtPrint(buildPreBillParamsFromOrder(order, dineInTables, settings))
              }
              onInspectOrder={(order) => setInspectedHistoryOrderId(order.order_id)}
            />
          )}
        </div>

        {/* RIGHT PANE */}
        <div className="lg:col-span-5 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-4 shadow-xs">
          {lastPaidReceipt ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-emerald-50 border-2 border-emerald-400 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                    <div>
                      <div className="text-sm font-bold text-emerald-950">
                        ปิดบิลเรียบร้อย · {lastPaidReceipt.billTitle}
                      </div>
                      <div className="text-xs text-emerald-800">
                        ชำระโดย {lastPaidReceipt.method === 'cash' ? 'เงินสด' : 'โอนพร้อมเพย์'} · สุทธิ{' '}
                        <strong className="tabular">฿{lastPaidReceipt.grandTotal.toFixed(2)}</strong>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLastPaidReceipt(null)}
                    className="p-1 text-emerald-800"
                    aria-label="ปิดสรุป"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {lastPaidReceipt.method === 'cash' && (
                  <div className="rounded-xl bg-white border border-emerald-300 px-4 py-3 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] text-[#756C63]">
                        รับเงินสด ฿{lastPaidReceipt.cashReceived.toFixed(2)}
                      </div>
                      <div className="text-xs font-bold text-emerald-900">เงินทอนที่ต้องคืนลูกค้า</div>
                    </div>
                    <div className="font-serif-lux text-3xl font-bold tabular text-emerald-700">
                      ฿{lastPaidReceipt.changeAmount.toFixed(2)}
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    disabled={isSharingBill}
                    onClick={() => void runReceiptSharePng(getPaidReceiptParams(lastPaidReceipt))}
                    className="w-full min-h-[48px] py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 pressable"
                  >
                    <Share2 className="w-4 h-4" />
                    แชร์ใบเสร็จรับเงิน (ชำระแล้ว 58mm PNG)
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => runReceiptIframePrint(getPaidReceiptParams(lastPaidReceipt))}
                      className="min-h-[44px] py-2 rounded-xl bg-white border border-emerald-300 text-xs font-semibold text-emerald-950 flex items-center justify-center gap-1 pressable"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      พิมพ์ใบเสร็จ 58mm
                    </button>
                    <button
                      type="button"
                      onClick={() => runReceiptRawBtPrint(getPaidReceiptParams(lastPaidReceipt))}
                      className="min-h-[44px] py-2 rounded-xl bg-white border border-emerald-300 text-xs font-semibold text-emerald-950 flex items-center justify-center gap-1 pressable"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      {isIOS ? 'RawBT (Android)' : 'RawBT ใบเสร็จ'}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setLastPaidReceipt(null)}
                className="w-full min-h-[48px] rounded-xl bg-[#1A1715] text-[#E5C99B] text-xs font-bold pressable"
              >
                เสร็จสิ้น · คิดบิลถัดไป
              </button>
            </div>
          ) : activeBillOrders.length === 0 ? (
            <div className="py-8 text-center space-y-3.5">
              <div className="font-serif-lux text-lg font-bold">{billTitle} ยังไม่มีบิลค้างชำระ</div>
              {!isBillingTakeaway && tableMeta[selectedTable]?.cleaning && (
                <div className="rounded-2xl bg-purple-50 border border-purple-200 p-3 space-y-2">
                  <div className="text-xs font-bold text-purple-900">โต๊ะนี้อยู่ในสถานะ &quot;รอเก็บโต๊ะ&quot;</div>
                  <button
                    type="button"
                    onClick={() => onUpdateTableMeta(selectedTable, { cleaning: false, pax: 0, opened_at: undefined })}
                    className="px-4 py-2 rounded-xl bg-purple-700 text-white text-xs font-bold inline-flex items-center gap-1.5 pressable"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    เก็บโต๊ะเช็ดสะอาดแล้ว (เปิดเป็นว่าง)
                  </button>
                </div>
              )}
              {!isBillingTakeaway && (
                <div className="space-y-2.5">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#756C63]">ระบุจำนวนลูกค้าที่เข้ามานั่ง (Pax)</div>
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {[1, 2, 3, 4, 5, 6].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() =>
                            onUpdateTableMeta(selectedTable, {
                              pax: n,
                              opened_at: tableMeta[selectedTable]?.opened_at || Date.now(),
                              cleaning: false,
                            })
                          }
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border pressable ${
                            tableMeta[selectedTable]?.pax === n
                              ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                              : 'bg-[#FAF8F4] text-[#1A1715] border-[#E7E0D6]'
                          }`}
                        >
                          {n} ท่าน
                        </button>
                      ))}
                    </div>
                  </div>
                  {tableCodes[selectedTable] ? (
                    <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#F4EDE2] border border-[#DFC9A6] text-xs font-bold text-[#8A5F2A]">
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>รหัสเปิดโต๊ะ: {tableCodes[selectedTable]}</span>
                    </div>
                  ) : null}
                  <div>
                    <button
                      type="button"
                      onClick={() => onOpenTableCode(selectedTable)}
                      className="px-4 py-2 rounded-full bg-[#FAF8F4] border border-[#E7E0D6] text-xs font-semibold text-[#1A1715] inline-flex items-center gap-1.5 pressable"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#9A6F38]" />
                      {tableCodes[selectedTable] ? 'สุ่มรหัสเปิดโต๊ะใหม่' : `เปิดโต๊ะ ${billTitle} (สร้างรหัส 4 หลัก)`}
                    </button>
                  </div>
                </div>
              )}
              <div className="text-xs text-[#756C63]">เลือกโต๊ะทานที่ร้าน หรือคิวกลับบ้านด้านซ้ายเพื่อเช็คบิล</div>
              <button
                type="button"
                onClick={() => setLeftMode('walkin')}
                className="px-4 py-2 rounded-full bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold pressable"
              >
                + กดสั่งอาหารหน้าร้าน
              </button>
            </div>
          ) : (
            <>
              {unservedInBillCount > 0 && (
                <div className="rounded-xl bg-rose-50 border border-rose-300 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-900">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">⚠️ โต๊ะนี้ยังมีอาหาร {unservedInBillCount} คิวกำลังปรุงอยู่ในครัว</div>
                    <div className="text-[11px] text-rose-800 mt-0.5">
                      กรุณาตรวจสอบกับครัวหรือลูกค้าก่อนกดปิดบิลครับ
                    </div>
                  </div>
                </div>
              )}

              {activeTakeawayOrder && isRiderCodBill(activeTakeawayOrder) && (
                  <div className="rounded-xl bg-violet-50 border border-violet-300 px-3 py-2.5 flex items-start gap-2 text-xs text-violet-900">
                    <AlertTriangle className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">
                        🛵 บิลไรเดอร์เก็บเงินปลายทาง (COD)
                        {activeTakeawayOrder.rider_name
                          ? ` — ${activeTakeawayOrder.rider_name}${activeTakeawayOrder.rider_phone ? ` (${activeTakeawayOrder.rider_phone})` : ''}`
                          : ' — รอไรเดอร์รับงาน'}
                      </div>
                      <div className="text-[11px] text-violet-800 mt-0.5">
                        {activeTakeawayOrder.status === 'completed'
                          ? 'ไรเดอร์ส่งถึงบ้านลูกค้าแล้ว — กดรับเงินสดด้านล่างเมื่อไรเดอร์นำเงินมาเคลียร์คืนร้าน'
                          : activeTakeawayOrder.rider_picked_up
                            ? 'ไรเดอร์รับของออกจากร้านแล้ว (กำลังนำไปส่งลูกค้า) — รอรับเงินสดเมื่อไรเดอร์กลับมาเคลียร์'
                            : 'กรุณารอให้ไรเดอร์ส่งของและนำเงินสดกลับมาเคลียร์ก่อนกดปิดบิลครับ'}
                      </div>
                    </div>
                  </div>
                )}

              {activeTakeawayOrder?.order_type === 'sangchill' &&
                (activeTakeawayOrder.slip_image_url ||
                  (activeTakeawayOrder.delivery_channel === 'shop_self' && !activeTakeawayOrder.rider_name)) && (
                  <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] px-3 py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {activeTakeawayOrder.slip_image_url && (
                        <>
                          <button
                            type="button"
                            onClick={() => setSlipPreviewUrl(activeTakeawayOrder.slip_image_url || null)}
                            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-300 text-sky-900 text-xs font-semibold hover:bg-sky-100 pressable"
                          >
                            🧾 ดูสลิปโอนเงิน
                          </button>
                          <button
                            type="button"
                            disabled={sangchillActionLoading !== null}
                            onClick={async () => {
                              setSangchillActionLoading('slip');
                              setSangchillNotice(null);
                              try {
                                await postRequestSlipResubmit(
                                  activeTakeawayOrder.order_id,
                                  'สลิปไม่ชัดเจน กรุณาอัปโหลดใหม่',
                                  staffPin
                                );
                                setSangchillNotice({
                                  type: 'ok',
                                  text: 'ส่งแจ้งเตือนขอสลิปใหม่ไปที่แอปสั่งชิลของลูกค้าแล้ว',
                                });
                              } catch (err) {
                                setSangchillNotice({
                                  type: 'err',
                                  text: err instanceof Error ? err.message : 'ขอสลิปใหม่ไม่สำเร็จ',
                                });
                              } finally {
                                setSangchillActionLoading(null);
                              }
                            }}
                            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50 pressable"
                          >
                            {sangchillActionLoading === 'slip' ? 'กำลังส่ง...' : '⚠️ ขอสลิปใหม่'}
                          </button>
                        </>
                      )}
                      {activeTakeawayOrder.delivery_channel === 'shop_self' && !activeTakeawayOrder.rider_name && (
                        <button
                          type="button"
                          disabled={sangchillActionLoading !== null}
                          onClick={async () => {
                            setSangchillActionLoading('rider');
                            setSangchillNotice(null);
                            try {
                              await postRequestSangChillRider(activeTakeawayOrder.order_id, staffPin);
                              setSangchillNotice({
                                type: 'ok',
                                text: 'ส่งคำขอเรียกไรเดอร์หมู่บ้านไปยัง SangChill แล้ว',
                              });
                            } catch (err) {
                              setSangchillNotice({
                                type: 'err',
                                text: err instanceof Error ? err.message : 'เรียกไรเดอร์ไม่สำเร็จ',
                              });
                            } finally {
                              setSangchillActionLoading(null);
                            }
                          }}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-violet-50 border border-violet-300 text-violet-900 text-xs font-semibold hover:bg-violet-100 disabled:opacity-50 pressable"
                        >
                          {sangchillActionLoading === 'rider' ? 'กำลังเรียกไรเดอร์...' : '🛵 เรียกไรเดอร์มารับ'}
                        </button>
                      )}
                    </div>
                    {sangchillNotice && (
                      <div
                        className={`text-[11px] font-medium ${
                          sangchillNotice.type === 'ok' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {sangchillNotice.text}
                      </div>
                    )}
                  </div>
                )}

              <div className="flex items-center justify-between pb-3 border-b border-[#E7E0D6] gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-serif-lux font-bold text-xl truncate">{billTitle}</span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-semibold shrink-0 ${
                        activeTakeawayOrder?.order_type === 'sangchill'
                          ? 'bg-emerald-100 text-emerald-800'
                          : isBillingTakeaway
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {activeTakeawayOrder?.order_type === 'sangchill'
                        ? 'แอปสั่งชิล'
                        : isBillingTakeaway
                        ? 'กลับบ้าน'
                        : 'ทานที่ร้าน'}
                    </span>
                  </div>
                  <div className="text-xs text-[#756C63] mt-0.5">
                    {activeBillOrders
                      .map((o) =>
                        o.external_order_id
                          ? `${o.queue_no} · #${o.external_order_id.replace(/^#/, '')}`
                          : o.queue_no
                      )
                      .join(' | ')}
                    {!isBillingTakeaway && tableCodes[selectedTable] ? ` · รหัสโต๊ะ ${tableCodes[selectedTable]}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {discountAmount > 0 && (
                    <div className="text-[11px] text-[#756C63] line-through tabular">฿{rawGross}</div>
                  )}
                  <span className="font-serif-lux text-2xl font-bold tabular text-[#9A6F38]">฿{grandTotal}</span>
                </div>
              </div>

              {/* Compact Secondary Tools Drawer Toggle (keeps primary iPad checkout clean & touch-safe) */}
              <div>
                <button
                  type="button"
                  onClick={() => setMoreToolsOpen((o) => !o)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs font-semibold text-[#1A1715] flex items-center justify-between pressable"
                >
                  <span className="flex items-center gap-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#9A6F38]" />
                    <span>จัดการบิล (เรียกคิวซ้ำ · ย้ายโต๊ะ · จำนวนคน · พิมพ์ 58mm · Void)</span>
                  </span>
                  {moreToolsOpen ? <ChevronUp className="w-4 h-4 text-[#756C63]" /> : <ChevronDown className="w-4 h-4 text-[#756C63]" />}
                </button>

                {moreToolsOpen && (
                  <div className="mt-2 p-3 rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] space-y-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {readyToRecallOrder && (
                        <button
                          type="button"
                          onClick={() => onRecallQueue(readyToRecallOrder)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#F4EDE2] text-[#8A5F2A] border border-[#DFC9A6] text-[11px] font-semibold flex items-center gap-1 pressable"
                        >
                          <Megaphone className="w-3.5 h-3.5" />
                          เรียกคิวซ้ำบนทีวี
                        </button>
                      )}
                      {!isBillingTakeaway && (
                        <button
                          type="button"
                          onClick={() => setMoveModalOpen(true)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white text-[#1A1715] border border-[#E7E0D6] text-[11px] font-semibold flex items-center gap-1 pressable"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                          ย้าย / รวมโต๊ะ
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreBillPreviewOpen(true)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white text-[#1A1715] border border-[#E7E0D6] text-[11px] font-semibold flex items-center gap-1 pressable"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#9A6F38]" />
                        ดูตัวอย่าง 58mm
                      </button>
                      <button
                        type="button"
                        onClick={() => openVoidModal(activeBillOrders[activeBillOrders.length - 1])}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-red-50 text-red-700 border border-red-200 text-[11px] font-semibold flex items-center gap-1 pressable"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        ยกเลิกบิล / รายการ (Void)
                      </button>
                    </div>

                    {!isBillingTakeaway && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E7E0D6] text-xs">
                        <span className="text-[#756C63] flex items-center gap-1 font-semibold">
                          <Users className="w-3.5 h-3.5 text-[#9A6F38]" /> จำนวนลูกค้า
                        </span>
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5, 6].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() =>
                                onUpdateTableMeta(selectedTable, {
                                  pax: n,
                                  opened_at: tableMeta[selectedTable]?.opened_at || Date.now(),
                                  cleaning: false,
                                })
                              }
                              className={`w-8 h-8 rounded-lg text-xs font-bold pressable ${
                                tableMeta[selectedTable]?.pax === n
                                  ? 'bg-[#1A1715] text-[#E5C99B]'
                                  : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                              }`}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
                {activeBillOrders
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

              <div className="flex items-center justify-between py-2.5 border-y border-[#E7E0D6] text-xs">
                <span>กล่องพรีเมียมกลับบ้าน (+฿10)</span>
                <button
                  type="button"
                  onClick={() => setAddBoxFee((b) => !b)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-full border font-semibold pressable ${
                    addBoxFee
                      ? 'bg-[#F4EDE2] text-[#8A5F2A] border-[#9A6F38]'
                      : 'border-[#E7E0D6] text-[#756C63]'
                  }`}
                >
                  {addBoxFee ? 'บวกแล้ว +฿10' : '+ เพิ่มค่ากล่อง'}
                </button>
              </div>

              {/* Discount Selector (Amount / Percent / Custom) */}
              <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] px-3 py-2.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#756C63] flex items-center gap-1">
                    <Tag className="w-3.5 h-3.5 text-[#9A6F38]" /> ส่วนลด
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      { label: 'ไม่มี', type: 'none' as const, val: 0 },
                      { label: '-฿10', type: 'amount' as const, val: 10 },
                      { label: '-฿20', type: 'amount' as const, val: 20 },
                      { label: '-฿50', type: 'amount' as const, val: 50 },
                      { label: '-10%', type: 'percent' as const, val: 10 },
                    ].map((opt) => {
                      const active = discountType === opt.type && discountInput === opt.val;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => {
                            setDiscountType(opt.type);
                            setDiscountInput(opt.val);
                          }}
                          className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold border pressable ${
                            active
                              ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                              : 'bg-white border-[#E7E0D6] text-[#756C63]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#756C63]">หรือกรอกส่วนลดเอง (บาท):</span>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={discountType === 'amount' && discountInput > 0 ? discountInput : ''}
                    onChange={(e) => {
                      const v = Math.max(0, Number(e.target.value) || 0);
                      setDiscountType(v > 0 ? 'amount' : 'none');
                      setDiscountInput(v);
                    }}
                    placeholder="0"
                    className="w-24 px-2.5 py-1 rounded-lg bg-white border border-[#E7E0D6] text-right text-xs font-bold tabular focus:outline-none focus:border-[#9A6F38]"
                  />
                </div>
                {discountAmount > 0 && (
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-dashed border-[#DFC9A6] text-emerald-800 font-semibold">
                    <span>หักส่วนลดแล้ว</span>
                    <span className="tabular">-฿{discountAmount} (สุทธิ ฿{grandTotal})</span>
                  </div>
                )}
              </div>

              {/* Split Bill (หารเท่า) — updates PromptPay QR to exact per-person share */}
              <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] px-3 py-2.5 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#756C63]">แยกบิลหารเท่า (Split Bill)</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setSplitCount(n)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold pressable ${
                          splitCount === n
                            ? 'bg-[#1A1715] text-[#E5C99B]'
                            : 'bg-white border border-[#E7E0D6] text-[#756C63]'
                        }`}
                      >
                        {n === 1 ? 'เต็ม' : `÷${n}`}
                      </button>
                    ))}
                  </div>
                </div>
                {splitCount > 1 && (
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-dashed border-[#DFC9A6]">
                    <span className="text-[#8A5F2A] font-semibold">หาร {splitCount} คน (QR ล็อกยอดต่อคน)</span>
                    <span className="font-bold tabular text-[#1A1715]">คนละ ฿{splitAmount.toFixed(2)}</span>
                  </div>
                )}
              </div>

              {/* Upgraded iPad Cash Section: Presets + Additive Banknotes + Toggleable Numpad */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#756C63]">รับเงินสด</span>
                  <div className="flex items-center gap-1.5">
                    {cashReceived > 0 && (
                      <button
                        type="button"
                        onClick={() => setCashReceived(0)}
                        className="px-2 py-1 rounded-lg bg-white border border-[#E7E0D6] text-[11px] font-semibold text-red-600 pressable"
                      >
                        ล้างยอด
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNumpadOpen((o) => !o)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 pressable ${
                        numpadOpen
                          ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                          : 'bg-[#FAF8F4] border-[#E7E0D6] text-[#1A1715]'
                      }`}
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      <span>{numpadOpen ? 'ซ่อนแป้นเลข' : 'กดเลขเอง'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {[grandTotal, 100, 500, 1000].map((amt, i) => (
                    <button
                      key={`${amt}-${i}`}
                      type="button"
                      onClick={() => setCashReceived(amt)}
                      className={`min-h-[46px] py-2 rounded-xl border text-xs font-bold tabular pressable ${
                        cashReceived === amt
                          ? 'bg-[#F4EDE2] text-[#8A5F2A] border-[#9A6F38]'
                          : 'border-[#E7E0D6] bg-[#FAF8F4]'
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
                      onClick={() => setCashReceived((c) => c + add)}
                      className="min-h-[40px] py-1.5 rounded-xl border border-[#DFC9A6] bg-white text-[11px] font-bold text-[#8A5F2A] tabular pressable"
                    >
                      +฿{add}
                    </button>
                  ))}
                </div>

                {numpadOpen && (
                  <div className="grid grid-cols-3 gap-1.5 p-2 rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6]">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => {
                          if (k === 'C') setCashReceived(0);
                          else if (k === '⌫') setCashReceived((c) => Math.floor(c / 10));
                          else {
                            const currStr = cashReceived > 0 ? String(Math.floor(cashReceived)) : '';
                            setCashReceived(Number((currStr + k).slice(0, 6)) || 0);
                          }
                        }}
                        className="min-h-[48px] rounded-xl bg-white border border-[#E7E0D6] text-base font-bold tabular pressable"
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                )}

                {cashReceived > 0 && (
                  <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs">
                    <div>
                      <div className="text-[11px] text-[#756C63] tabular">รับเงินสดมา ฿{cashReceived.toFixed(2)}</div>
                      <div className="font-bold text-[#1A1715]">เงินทอน</div>
                    </div>
                    <span
                      className={`font-bold text-lg tabular ${
                        cashReceived >= grandTotal ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {cashReceived >= grandTotal ? `฿${change.toFixed(2)}` : `ขาด ฿${(grandTotal - cashReceived).toFixed(0)}`}
                    </span>
                  </div>
                )}
              </div>

              {(() => {
                const isRiderCodLocked = Boolean(
                  activeTakeawayOrder &&
                    isRiderCodBill(activeTakeawayOrder) &&
                    activeTakeawayOrder?.status !== 'completed'
                );
                return (
                  <div className="space-y-1.5">
                    {isRiderCodLocked && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                        🔒 ล็อกปุ่มรับเงินชั่วคราว จนกว่าไรเดอร์จะส่งถึงบ้านลูกค้า (completed) และนำเงินสดมาเคลียร์ครับ
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={isActionBusy || isRiderCodLocked || (cashReceived > 0 && cashReceived < grandTotal)}
                        onClick={() => handlePay('cash')}
                        className="min-h-[54px] py-3.5 rounded-xl border-2 border-[#E7E0D6] bg-[#FAF8F4] hover:border-[#9A6F38] disabled:opacity-45 text-xs font-bold flex items-center justify-center gap-1.5 pressable"
                      >
                        <Banknote className="w-4 h-4 text-emerald-700" />
                        รับเงินสด (ปิดบิล)
                      </button>
                      <button
                        type="button"
                        disabled={isActionBusy || isRiderCodLocked}
                        onClick={() => setQrOpen(true)}
                        className="min-h-[54px] py-3.5 rounded-xl bg-[#1A1715] text-[#FAF7F2] disabled:opacity-45 text-xs font-bold flex items-center justify-center gap-1.5 pressable"
                      >
                        <QrCode className="w-4 h-4 text-[#E5C99B]" />
                        QR พร้อมเพย์
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Tablet-Safe Printer Buttons */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isSharingBill}
                  onClick={handleSharePreBillPng}
                  className="w-full min-h-[48px] py-2.5 rounded-xl text-xs text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 flex items-center justify-center gap-1.5 font-bold pressable shadow-xs"
                >
                  <Share2 className="w-4 h-4" />
                  {isSharingBill ? 'กำลังสร้างรูปใบแจ้งยอด...' : 'แชร์รูปใบแจ้งยอด + QR (ส่งเข้าแอปเครื่องพิมพ์)'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleIframePrint}
                    className="min-h-[44px] py-2 rounded-xl text-[11px] text-[#1A1715] bg-[#FAF8F4] hover:border-[#9A6F38] border border-[#E7E0D6] flex items-center justify-center gap-1 font-semibold pressable"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#9A6F38]" />
                    พิมพ์ใบแจ้งยอด + QR
                  </button>
                  <button
                    type="button"
                    onClick={handleRawBtPrint}
                    className={`min-h-[44px] py-2 rounded-xl text-[11px] border flex items-center justify-center gap-1 font-semibold pressable ${
                      isIOS
                        ? 'text-[#756C63] bg-[#F5F2EC] border-[#E7E0D6]'
                        : 'text-[#8A5F2A] bg-[#F4EDE2] border-[#DFC9A6]'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    {isIOS ? 'RawBT (Android เท่านั้น)' : 'พิมพ์ RawBT + QR'}
                  </button>
                </div>
                {printNotice && (
                  <div className="rounded-xl bg-[#FAF8F4] border border-[#DFC9A6] px-3 py-2 text-[11px] text-[#6E4B1F] flex items-center justify-between gap-2">
                    <span>{printNotice}</span>
                    <button
                      type="button"
                      onClick={() => setPrintNotice(null)}
                      className="text-[#9A6F38] font-bold shrink-0"
                      aria-label="ปิดแจ้งเตือน"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Thermal Pre-bill 58mm with PromptPay QR Code & Exact Amount */}
      <div id="thermal-receipt" className="hidden print:block">
        <div className="text-center font-bold text-sm">{settings.shop_name}</div>
        <div className="text-center text-xs font-bold mt-0.5">ใบแจ้งยอด (รอชำระเงิน)</div>
        <div className="text-center text-xs mb-1">
          [{isBillingTakeaway ? 'สั่งกลับบ้าน' : 'ทานที่ร้าน'}] {billTitle}
        </div>
        <div className="text-center text-[10px] mb-2">
          คิว: {activeBillOrders.map((o) => o.queue_no).join(', ')}
        </div>
        <hr className="my-1 border-black border-dashed" />
        {activeBillOrders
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
        {discountAmount > 0 && (
          <div className="flex justify-between my-1">
            <span>ส่วนลดท้ายบิล</span>
            <span>-{discountAmount}</span>
          </div>
        )}
        <hr className="my-1 border-black border-dashed" />
        <div className="flex justify-between font-bold text-sm my-1">
          <span>ยอดที่ต้องโอน</span>
          <span>฿{grandTotal.toFixed(2)}</span>
        </div>
        {qrDataUrl && (
          <div className="text-center my-2 py-1">
            <div className="text-[10px] font-bold mb-1">สแกน QR พร้อมเพย์เพื่อชำระเงิน</div>
            <img
              src={qrDataUrl}
              alt="PromptPay QR"
              style={{ width: '36mm', height: '36mm', margin: '0 auto', display: 'block', padding: '2mm', background: '#fff' }}
            />
            <div className="text-[10px] font-bold mt-1">ยอดโอน: ฿{grandTotal.toFixed(2)}</div>
            <div className="text-[10px]">พร้อมเพย์: {maskPromptPayId(settings.promptpay_id)}</div>
          </div>
        )}
        <hr className="my-2 border-black border-dashed" />
        <div className="text-center text-[10px] leading-snug">
          ไม่อยากมายืนรอคิว? คราวหน้าสั่งล่วงหน้า
          <br />
          ส่งถึงหน้าบ้านผ่าน &quot;สั่งชิล (SangChill)&quot;
          <br />
          sangq-bdea1.web.app/?source=sangchill
        </div>
        <div className="text-center text-xs mt-2">ขอบคุณที่อุดหนุนครับ</div>
      </div>

      {/* 58mm Pre-bill Visual Preview Modal */}
      {preBillPreviewOpen && activeBillOrders.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setPreBillPreviewOpen(false)}
        >
          <div className="bg-[#FAF8F4] border border-[#E7E0D6] w-full max-w-[330px] rounded-3xl p-4 space-y-3 animate-sheet text-[#1A1715] shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setPreBillPreviewOpen(false)}
                className="px-3 py-1.5 rounded-full bg-white border border-[#E7E0D6] text-xs font-bold text-[#1A1715] flex items-center gap-1.5 pressable"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#9A6F38]" />
                <span>กลับหน้าแคชเชียร์</span>
              </button>
              <button
                type="button"
                onClick={() => setPreBillPreviewOpen(false)}
                className="p-1.5 rounded-full bg-white border border-[#E7E0D6] text-[#756C63]"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Paper Slip Simulation */}
            <div className="bg-white border border-dashed border-[#CFC7BC] rounded-xl p-4 font-mono text-[11px] text-black space-y-2 max-h-[55vh] overflow-y-auto">
              <div className="text-center">
                <div className="font-bold text-sm font-sans">{settings.shop_name}</div>
                <div className="font-bold text-xs font-sans mt-0.5">ใบแจ้งยอด (รอชำระเงิน)</div>
                <div className="text-[11px] font-sans">
                  [{isBillingTakeaway ? 'สั่งกลับบ้าน' : 'ทานที่ร้าน'}] {billTitle}
                </div>
                <div className="text-[10px] text-neutral-600">
                  คิว: {activeBillOrders.map((o) => o.queue_no).join(', ')}
                </div>
              </div>
              <hr className="border-black/40 border-dashed" />
              <div className="space-y-1 font-sans">
                {activeBillOrders
                  .flatMap((o) => o.items)
                  .map((it, idx) => (
                    <div key={idx} className="flex justify-between gap-2">
                      <span>
                        {it.qty}x {it.menu_name}
                      </span>
                      <span className="tabular font-semibold">{it.subtotal}</span>
                    </div>
                  ))}
                {boxFee > 0 && (
                  <div className="flex justify-between">
                    <span>ค่ากล่องกลับบ้าน</span>
                    <span className="tabular">{boxFee}</span>
                  </div>
                )}
                {discountAmount > 0 && (
                  <div className="flex justify-between">
                    <span>ส่วนลดท้ายบิล</span>
                    <span className="tabular">-{discountAmount}</span>
                  </div>
                )}
              </div>
              <hr className="border-black/40 border-dashed" />
              <div className="flex justify-between font-bold text-sm font-sans">
                <span>ยอดที่ต้องโอน</span>
                <span className="tabular">฿{grandTotal.toFixed(2)}</span>
              </div>
              {qrDataUrl && (
                <div className="text-center pt-1 space-y-1 font-sans">
                  <div className="text-[10px] font-bold">สแกน QR พร้อมเพย์เพื่อชำระเงิน</div>
                  <img
                    src={qrDataUrl}
                    alt="PromptPay Pre-bill QR"
                    className="w-36 h-36 mx-auto bg-white p-1.5 border border-neutral-200 rounded-lg"
                  />
                  <div className="text-xs font-bold tabular">ยอดโอน: ฿{grandTotal.toFixed(2)}</div>
                  <div className="text-[10px] text-neutral-600">
                    พร้อมเพย์: {maskPromptPayId(settings.promptpay_id)}
                  </div>
                </div>
              )}
              <hr className="border-black/40 border-dashed" />
              <div className="text-center text-[10px] font-sans text-neutral-600 leading-snug">
                ไม่อยากมายืนรอคิว? สั่งล่วงหน้าผ่าน &quot;สั่งชิล&quot;
                <br />
                ขอบคุณที่อุดหนุนครับ
              </div>
            </div>

            {printNotice && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-900">
                {printNotice}
              </div>
            )}

            <div className="space-y-2">
              <button
                type="button"
                disabled={isSharingBill}
                onClick={handleSharePreBillPng}
                className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 pressable"
              >
                <Share2 className="w-3.5 h-3.5" />
                {isSharingBill ? 'กำลังสร้างรูป...' : 'แชร์รูปส่งเข้าแอปเครื่องพิมพ์ (PNG)'}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleIframePrint}
                  className="py-2.5 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold pressable"
                >
                  สั่งพิมพ์ 58mm
                </button>
                <button
                  type="button"
                  onClick={handleRawBtPrint}
                  className="py-2.5 rounded-xl bg-[#F4EDE2] border border-[#DFC9A6] text-[#8A5F2A] text-xs font-semibold pressable"
                >
                  {isIOS ? 'RawBT (Android)' : 'พิมพ์ RawBT'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPreBillPreviewOpen(false)}
                className="w-full py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs font-semibold text-[#756C63] hover:text-[#1A1715] flex items-center justify-center gap-1.5 pressable"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                ปิดตัวอย่าง · กลับหน้าแคชเชียร์
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Walk-in POS Modifier Modal (adds item to POS Cart) */}
      {walkInMenu && (
        <ModifierSheet
          menu={walkInMenu}
          options={options}
          confirmLabel="เพิ่มลงตะกร้า POS"
          subtitleOverride={
            walkInTarget === 'TAKEAWAY'
              ? 'เพิ่มลงตะกร้าหน้าร้าน / กลับบ้าน'
              : `เพิ่มลงตะกร้า: ${dineInTables.find((t) => t.table_id === walkInTarget)?.table_name || walkInTarget}`
          }
          onClose={() => setWalkInMenu(null)}
          onConfirm={(item) => {
            const next = [...posCart, item];
            updatePosCart(next);
            const allSkip = next.every((it) => Boolean(it.skip_kitchen));
            setPosSkipKitchen(allSkip);
            setWalkInMenu(null);
          }}
        />
      )}

      {/* Move / Merge Table Modal */}
      {moveModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setMoveModalOpen(false)}
        >
          <div className="bg-white border border-[#E7E0D6] w-full max-w-xs rounded-3xl p-5 space-y-4 animate-sheet text-[#1A1715]">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-lux text-lg font-bold">ย้าย / รวมบิล {billTitle}</h3>
              <button type="button" onClick={() => setMoveModalOpen(false)} className="p-1 text-[#756C63]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#756C63]">เลือกโต๊ะปลายทาง (หากโต๊ะปลายทางมีบิลอยู่แล้วจะรวมบิลให้ทันที):</p>
            <div className="grid grid-cols-2 gap-2">
              {dineInTables
                .filter((t) => t.table_id !== selectedTable)
                .map((t) => (
                  <button
                    key={t.table_id}
                    type="button"
                    disabled={isActionBusy}
                    onClick={async () => {
                      if (actionLockRef.current) return;
                      actionLockRef.current = true;
                      setIsActionBusy(true);
                      try {
                        await onMoveOrMergeTable(selectedTable, t.table_id);
                        setSelectedTable(t.table_id);
                        setMoveModalOpen(false);
                      } finally {
                        actionLockRef.current = false;
                        setIsActionBusy(false);
                      }
                    }}
                    className="py-2.5 px-3 rounded-xl border border-[#E7E0D6] bg-[#FAF8F4] disabled:opacity-50 text-xs font-bold hover:border-[#9A6F38] pressable"
                  >
                    ไปที่ {t.table_name}
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Void / Partial Void Reason Modal */}
      {voidTargetOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setVoidTargetOrder(null)}
        >
          <div className="bg-white border border-[#E7E0D6] w-full max-w-md rounded-3xl p-5 space-y-3.5 animate-sheet text-[#1A1715] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-lux text-lg font-bold text-red-700">
                ยกเลิกคิว {voidTargetOrder.queue_no}
              </h3>
              <button type="button" onClick={() => setVoidTargetOrder(null)} className="p-1.5 rounded-full bg-[#F8F5F0] text-[#756C63]">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Select queue when table has multiple active orders */}
            {activeBillOrders.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {activeBillOrders.map((ord) => (
                  <button
                    key={ord.order_id}
                    type="button"
                    onClick={() => openVoidModal(ord)}
                    className={`px-2.5 py-1 rounded-full text-xs font-bold border pressable ${
                      voidTargetOrder.order_id === ord.order_id
                        ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                        : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
                    }`}
                  >
                    {ord.queue_no} (฿{ord.total_price})
                  </button>
                ))}
              </div>
            )}

            {/* Mode Toggle: Full Queue Void vs Partial Item Void */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#EFEAE2]">
              <button
                type="button"
                onClick={() => setVoidMode('full')}
                className={`py-2 rounded-lg text-xs font-bold transition ${
                  voidMode === 'full' ? 'bg-red-700 text-white shadow-xs' : 'text-[#756C63]'
                }`}
              >
                ยกเลิกทั้งคิว
              </button>
              <button
                type="button"
                disabled={voidTargetOrder.items.length === 0}
                onClick={() => {
                  setVoidMode('partial');
                  setPartialItemIdx(0);
                  setPartialVoidQty(voidTargetOrder.items[0]?.qty || 1);
                }}
                className={`py-2 rounded-lg text-xs font-bold transition disabled:opacity-40 ${
                  voidMode === 'partial' ? 'bg-[#1A1715] text-[#E5C99B] shadow-xs' : 'text-[#756C63]'
                }`}
              >
                ยกเลิกบางรายการ ({voidTargetOrder.items.length})
              </button>
            </div>

            {requireAdminVoidAfterCook && voidTargetOrder.status !== 'pending' && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                บิลนี้เข้าครัวแล้ว — ระบบจะขอ PIN เจ้าของร้านเพื่อยืนยันการยกเลิก
              </div>
            )}

            {/* Item selector for Partial Void */}
            {voidMode === 'partial' && (
              <div className="space-y-2 rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] p-3">
                <div className="text-[11px] font-bold text-[#756C63]">เลือกรายการที่ต้องการตัดออกจากบิล:</div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {voidTargetOrder.items.map((it, idx) => {
                    const active = partialItemIdx === idx;
                    return (
                      <button
                        key={`${it.menu_id}-${idx}`}
                        type="button"
                        onClick={() => {
                          setPartialItemIdx(idx);
                          setPartialVoidQty(it.qty);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 pressable ${
                          active
                            ? 'bg-red-50 border-red-400 text-red-900 font-bold'
                            : 'bg-white border-[#E7E0D6] text-[#1A1715]'
                        }`}
                      >
                        <span>
                          {it.qty}× {it.menu_name}
                        </span>
                        <span className="tabular shrink-0">฿{it.subtotal}</span>
                      </button>
                    );
                  })}
                </div>
                {voidTargetOrder.items[partialItemIdx] && voidTargetOrder.items[partialItemIdx].qty > 1 && (
                  <div className="flex items-center justify-between pt-2 border-t border-[#E7E0D6] text-xs">
                    <span className="font-semibold text-[#756C63]">จำนวนที่ยกเลิก:</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPartialVoidQty((q) => Math.max(1, q - 1))}
                        className="w-8 h-8 rounded-lg bg-white border border-[#E7E0D6] font-bold pressable"
                      >
                        -
                      </button>
                      <span className="font-bold tabular w-10 text-center">
                        {partialVoidQty} / {voidTargetOrder.items[partialItemIdx].qty}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setPartialVoidQty((q) =>
                            Math.min(voidTargetOrder.items[partialItemIdx]?.qty || 1, q + 1)
                          )
                        }
                        className="w-8 h-8 rounded-lg bg-white border border-[#E7E0D6] font-bold pressable"
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <p className="text-xs text-[#756C63]">เลือกเหตุผลหรือระบุเพิ่มเติม (บันทึกเข้า Void Log ของเจ้าของร้าน):</p>
            <div className="space-y-2">
              {VOID_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  disabled={isActionBusy}
                  onClick={() => void handleSubmitVoid(reason)}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl border border-red-200 bg-red-50/50 disabled:opacity-50 text-xs font-semibold text-red-800 hover:bg-red-100 pressable"
                >
                  {reason}
                </button>
              ))}
            </div>

            <div className="flex gap-2 pt-1 border-t border-[#E7E0D6]">
              <input
                type="text"
                value={voidCustomReason}
                onChange={(e) => setVoidCustomReason(e.target.value)}
                placeholder="หรือพิมพ์เหตุผลอื่นเพิ่มเติม..."
                className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                disabled={isActionBusy || !voidCustomReason.trim()}
                onClick={() => void handleSubmitVoid(voidCustomReason)}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold disabled:opacity-40 pressable shrink-0"
              >
                ยืนยัน Void
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bill Detail & Audit Modal from History Tab */}
      <BillDetailModal
        order={inspectedHistoryOrder}
        tables={dineInTables}
        settings={settings}
        onClose={() => setInspectedHistoryOrderId(null)}
        onRestoreVoidOrder={onRestoreVoidOrder}
        onChangePaymentMethod={onChangePaymentMethod}
        onVoidOrder={onVoidOrder}
        onNotify={showPrintNotice}
      />

      {/* PromptPay QR Modal */}
      {qrOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setQrOpen(false);
              setTransferVerified(false);
            }
          }}
        >
          <div className="bg-white border border-[#E7E0D6] w-full max-w-sm rounded-3xl p-6 space-y-4 text-center animate-sheet text-[#1A1715]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[#1A1715] text-[#E5C99B]">
                PromptPay QR
              </span>
              <button
                type="button"
                onClick={() => {
                  setQrOpen(false);
                  setTransferVerified(false);
                }}
                className="p-1.5 rounded-full bg-[#F8F5F0] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <div className="text-sm font-semibold text-[#756C63]">
                {billTitle}
                {splitCount > 1 ? ` · หาร ${splitCount} คน` : ''}
              </div>
              <div className="font-serif-lux text-3xl font-bold tabular mt-1">฿{splitAmount.toFixed(2)}</div>
              {splitCount > 1 && (
                <div className="text-[11px] text-[#9A6F38] font-semibold mt-0.5 tabular">
                  ยอดเต็ม ฿{grandTotal.toFixed(2)} (สแกนทีละคนจนครบ {splitCount} คน แล้วค่อยกดปิดบิล)
                </div>
              )}
            </div>
            <div className="mx-auto w-52 h-52 bg-white p-2 rounded-2xl border border-[#E7E0D6] flex items-center justify-center">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="PromptPay QR" className="w-full h-full object-contain" />
              ) : (
                <span className="text-xs text-[#756C63]">กำลังสร้าง QR...</span>
              )}
            </div>
            <div className="text-xs text-[#756C63]">
              {settings.shop_name} ({maskPromptPayId(settings.promptpay_id)})
              <br />
              สแกนจ่ายยอด ฿{splitAmount.toFixed(2)} อัตโนมัติด้วยแอปธนาคาร
            </div>
            <label className="flex items-center gap-2.5 text-left p-3 rounded-xl bg-emerald-50 border border-emerald-200 cursor-pointer">
              <input
                type="checkbox"
                checked={transferVerified}
                onChange={(e) => setTransferVerified(e.target.checked)}
                className="w-4 h-4 accent-emerald-700 shrink-0"
              />
              <span className="text-xs font-bold text-emerald-950">
                ตรวจยอดเงินรวม ฿{grandTotal.toFixed(2)} เข้าบัญชีธนาคารเรียบร้อยแล้ว
              </span>
            </label>
            <button
              type="button"
              disabled={!transferVerified || isActionBusy}
              onClick={async () => {
                await handlePay('transfer');
                setTransferVerified(false);
                setSplitCount(1);
              }}
              className="w-full bg-[#1A1715] hover:bg-[#2D2824] disabled:opacity-40 disabled:cursor-not-allowed text-[#FAF7F2] rounded-xl py-3 text-sm font-semibold pressable"
            >
              {transferVerified ? 'ยืนยันรับยอดโอนแล้ว (ปิดบิล)' : 'กรุณาติ๊กยืนยันยอดเข้าบัญชีก่อนปิดบิล'}
            </button>
          </div>
        </div>
      )}

      {/* Slip Lightbox Modal (SangChill transfer slip preview) */}
      {slipPreviewUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setSlipPreviewUrl(null)}
        >
          <div
            className="bg-[#FAF8F4] rounded-2xl max-w-md w-full p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-[#1A1715]">🧾 สลิปโอนเงินจากลูกค้า (สั่งชิล)</span>
              <button
                type="button"
                onClick={() => setSlipPreviewUrl(null)}
                className="p-1.5 rounded-lg hover:bg-[#EFE9DF] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-black/5 border border-[#E7E0D6] max-h-[65vh] flex items-center justify-center">
              <img src={slipPreviewUrl} alt="สลิปโอนเงิน" className="max-h-[65vh] w-auto object-contain" />
            </div>
            <div className="flex gap-2">
              {activeTakeawayOrder?.order_type === 'sangchill' && (
                <button
                  type="button"
                  disabled={sangchillActionLoading !== null}
                  onClick={async () => {
                    setSangchillActionLoading('slip');
                    setSangchillNotice(null);
                    try {
                      await postRequestSlipResubmit(
                        activeTakeawayOrder.order_id,
                        'สลิปไม่ชัดเจน กรุณาอัปโหลดใหม่',
                        staffPin
                      );
                      setSangchillNotice({
                        type: 'ok',
                        text: 'ส่งแจ้งเตือนขอสลิปใหม่ไปที่แอปสั่งชิลของลูกค้าแล้ว',
                      });
                      setSlipPreviewUrl(null);
                    } catch (err) {
                      setSangchillNotice({
                        type: 'err',
                        text: err instanceof Error ? err.message : 'ขอสลิปใหม่ไม่สำเร็จ',
                      });
                    } finally {
                      setSangchillActionLoading(null);
                    }
                  }}
                  className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
                >
                  {sangchillActionLoading === 'slip' ? 'กำลังส่ง...' : '⚠️ ขอสลิปใหม่'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSlipPreviewUrl(null)}
                className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cashier-First Gate Modal: Review, Accept (send to kitchen), or Reject SangChill order */}
      {activePendingModalOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => {
            setDismissedPendingIds((prev) =>
              prev.includes(activePendingModalOrder.order_id) ? prev : [...prev, activePendingModalOrder.order_id]
            );
            setReviewingSangChillId(null);
          }}
        >
          <div
            className="bg-[#FAF8F4] border-2 border-amber-500 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-bold text-base text-[#1A1715]">
                  🛎️ ออเดอร์ใหม่จากสั่งชิล (รอยืนยันก่อนเข้าครัว)
                </h3>
                <p className="text-xs text-[#756C63] mt-0.5">
                  ตรวจสอบรายการ/สลิป แล้วเลือกกดรับส่งเข้าครัว หรือยกเลิกไม่รับออเดอร์
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDismissedPendingIds((prev) =>
                    prev.includes(activePendingModalOrder.order_id) ? prev : [...prev, activePendingModalOrder.order_id]
                  );
                  setReviewingSangChillId(null);
                }}
                className="p-1.5 rounded-lg hover:bg-[#EFE9DF] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-white border border-[#E7E0D6] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-xs font-bold tabular">
                    {activePendingModalOrder.queue_no}
                  </span>
                  {activePendingModalOrder.external_order_id && (
                    <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono font-bold">
                      #{activePendingModalOrder.external_order_id.replace(/^#/, '')}
                    </span>
                  )}
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                    {activePendingModalOrder.delivery_channel === 'village_rider'
                      ? '🛵 ไรเดอร์มารับ'
                      : activePendingModalOrder.delivery_channel === 'shop_self'
                      ? '🏪 ร้านส่งเอง'
                      : '🚶 รับเองที่ร้าน'}
                  </span>
                </div>
                <span className="font-serif-lux text-xl font-bold text-[#9A6F38]">
                  ฿{activePendingModalOrder.total_price}
                </span>
              </div>

              {(activePendingModalOrder.customer_name || activePendingModalOrder.delivery_address) && (
                <div className="text-xs text-[#5C534A]">
                  <strong>ลูกค้า:</strong> {activePendingModalOrder.customer_name || '-'}{' '}
                  {activePendingModalOrder.customer_phone ? `(${activePendingModalOrder.customer_phone})` : ''}
                  {activePendingModalOrder.delivery_address ? ` · ${activePendingModalOrder.delivery_address}` : ''}
                </div>
              )}

              {activePendingModalOrder.payment_label && (
                <div className="text-xs font-semibold text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5">
                  💳 {activePendingModalOrder.payment_label}
                </div>
              )}

              {activePendingModalOrder.slip_image_url && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setSlipPreviewUrl(activePendingModalOrder.slip_image_url || null)}
                    className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-300 text-sky-900 text-xs font-semibold hover:bg-sky-100"
                  >
                    🧾 ดูสลิปโอนเงิน
                  </button>
                  <button
                    type="button"
                    disabled={sangchillActionLoading !== null}
                    onClick={async () => {
                      setSangchillActionLoading('slip');
                      try {
                        await postRequestSlipResubmit(
                          activePendingModalOrder.order_id,
                          'สลิปไม่ชัดเจน กรุณาอัปโหลดใหม่',
                          staffPin
                        );
                        setSangchillNotice({
                          type: 'ok',
                          text: 'ส่งแจ้งเตือนขอสลิปใหม่ไปที่ลูกค้าแล้ว',
                        });
                      } finally {
                        setSangchillActionLoading(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
                  >
                    ⚠️ ขอสลิปใหม่
                  </button>
                </div>
              )}

              {activePendingModalOrder.delivery_channel === 'shop_self' && !activePendingModalOrder.rider_name && (
                <button
                  type="button"
                  disabled={sangchillActionLoading !== null}
                  onClick={async () => {
                    setSangchillActionLoading('rider');
                    try {
                      await postRequestSangChillRider(activePendingModalOrder.order_id, staffPin);
                      setSangchillNotice({
                        type: 'ok',
                        text: 'เปลี่ยนเป็นเรียกไรเดอร์หมู่บ้านมารับแล้ว',
                      });
                    } finally {
                      setSangchillActionLoading(null);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-violet-50 border border-violet-300 text-violet-900 text-xs font-semibold hover:bg-violet-100 disabled:opacity-50"
                >
                  {sangchillActionLoading === 'rider' ? 'กำลังเรียกไรเดอร์...' : '🛵 เปลี่ยนเป็นเรียกไรเดอร์มารับ'}
                </button>
              )}

              <ul className="text-xs text-[#1A1715] space-y-1 max-h-36 overflow-y-auto pt-2 border-t border-[#F0EAE1]">
                {activePendingModalOrder.items.map((it, idx) => (
                  <li key={idx} className="flex justify-between gap-2">
                    <span>
                      <strong>{it.qty}×</strong> {it.menu_name}
                      {it.selected_options?.length ? ` (${it.selected_options.join(', ')})` : ''}
                      {it.note ? ` — ${it.note}` : ''}
                    </span>
                    <span className="tabular font-semibold">฿{it.unit_price * it.qty}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#756C63]">เหตุผลกรณีไม่รับออเดอร์:</div>
              <div className="flex flex-wrap gap-1.5">
                {['ของหมด / วัตถุดิบไม่พอ', 'สลิปไม่ถูกต้อง / ยอดไม่ตรง', 'คิวเต็ม / ปิดเตาชั่วคราว'].map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => setRejectReasonInput(reason)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                      rejectReasonInput === reason
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-white text-[#5C534A] border-[#E7E0D6]'
                    }`}
                  >
                    {reason}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={pendingBusy}
                onClick={async () => {
                  setPendingBusy(true);
                  try {
                    const ok = await onVoidOrder(activePendingModalOrder.order_id, rejectReasonInput);
                    if (ok) {
                      setReviewingSangChillId(null);
                    }
                  } finally {
                    setPendingBusy(false);
                  }
                }}
                className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold hover:bg-rose-100 disabled:opacity-50 pressable"
              >
                {pendingBusy ? 'กำลังบันทึก...' : '❌ ไม่รับ / ยกเลิกออเดอร์'}
              </button>
              <button
                type="button"
                disabled={pendingBusy || !onUpdateOrderStatus}
                onClick={async () => {
                  setPendingBusy(true);
                  try {
                    await onUpdateOrderStatus?.(activePendingModalOrder.order_id, 'cooking');
                    setReviewingSangChillId(null);
                  } finally {
                    setPendingBusy(false);
                  }
                }}
                className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold disabled:opacity-50 pressable"
              >
                {pendingBusy ? 'กำลังส่งเข้าครัว...' : '✅ รับออเดอร์ → ส่งเข้าครัว'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Kitchen Ready Popup Modal (alerts cashier immediately when kitchen marks an order ready) */}
      {activeKitchenReadyPopup && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() =>
            setDismissedReadyIds((prev) =>
              prev.includes(activeKitchenReadyPopup.order_id) ? prev : [...prev, activeKitchenReadyPopup.order_id]
            )
          }
        >
          <div
            className="bg-[#FAF8F4] border-2 border-emerald-500 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <BellRing className="w-5 h-5 animate-bounce" />
                </span>
                <div>
                  <h3 className="font-bold text-base text-emerald-900">🍳 ครัวทำอาหารเสร็จแล้ว!</h3>
                  <p className="text-xs text-[#756C63]">
                    พร้อมเสิร์ฟ / ใส่ถุงส่งลูกค้า (เหลืออีก {kitchenReadyPopupOrders.length} คิว)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setDismissedReadyIds((prev) =>
                    prev.includes(activeKitchenReadyPopup.order_id) ? prev : [...prev, activeKitchenReadyPopup.order_id]
                  )
                }
                className="p-1.5 rounded-lg hover:bg-[#EFE9DF] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-white border border-emerald-200 p-3 space-y-2">
              <div className="flex items-center flex-wrap gap-1.5">
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-xs font-bold tabular">
                  {activeKitchenReadyPopup.queue_no}
                </span>
                {activeKitchenReadyPopup.external_order_id && (
                  <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono font-bold">
                    #{activeKitchenReadyPopup.external_order_id.replace(/^#/, '')}
                  </span>
                )}
                <span className="text-xs font-semibold text-[#1A1715]">
                  {activeKitchenReadyPopup.order_type === 'sangchill'
                    ? 'แอปสั่งชิล'
                    : activeKitchenReadyPopup.order_type === 'takeaway'
                    ? 'กลับบ้าน'
                    : `โต๊ะ ${activeKitchenReadyPopup.table_no}`}
                </span>
                {activeKitchenReadyPopup.customer_name && (
                  <span className="text-xs text-[#756C63]">· {activeKitchenReadyPopup.customer_name}</span>
                )}
              </div>
              <ul className="text-xs text-[#1A1715] space-y-1 max-h-40 overflow-y-auto pt-1 border-t border-[#F0EAE1]">
                {activeKitchenReadyPopup.items.map((it, idx) => (
                  <li key={idx} className="flex justify-between gap-2">
                    <span>
                      <strong>{it.qty}×</strong> {it.menu_name}
                      {it.selected_options?.length ? ` (${it.selected_options.join(', ')})` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const ord = activeKitchenReadyPopup;
                  setDismissedReadyIds((prev) =>
                    prev.includes(ord.order_id) ? prev : [...prev, ord.order_id]
                  );
                  if (ord.order_type === 'sangchill' || ord.order_type === 'takeaway' || ord.table_no === 'TAKEAWAY' || ord.table_no === 'SANGCHILL') {
                    setLeftMode('takeaway');
                    handleSelectTakeawayOrder(ord.order_id);
                  } else {
                    setLeftMode('tables');
                    handleSelectTable(ord.table_no);
                  }
                }}
                className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold pressable"
              >
                เปิดดูบิลนี้
              </button>
              <button
                type="button"
                onClick={() =>
                  setDismissedReadyIds((prev) =>
                    prev.includes(activeKitchenReadyPopup.order_id) ? prev : [...prev, activeKitchenReadyPopup.order_id]
                  )
                }
                className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold pressable"
              >
                รับทราบ (ปิด)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Table Floor Plan & Printable QR Manager Modal */}
      {tableManagerOpen && (
        <TableManagerModal
          tables={tables}
          shopName={settings.shop_name}
          occupiedTableIds={new Set(Object.keys(unpaidDineInByTable))}
          onSaveTables={onSaveTables}
          onClose={() => setTableManagerOpen(false)}
        />
      )}
    </div>
  );
};

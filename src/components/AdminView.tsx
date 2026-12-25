import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BellRing,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  Link2,
  Lock,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  TrendingUp,
  UtensilsCrossed,
  X,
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
import {
  getApiUrl,
  isLiveApiConnected,
  postCompleteSangChillPairing,
  postGetSangChillConfig,
  postSaveSangChillConfig,
  postSetShopName,
  postTestSangChillWebhook,
  setApiUrl,
} from '../services/api';
import { BillDetailModal } from './BillDetailModal';
import { PartnerConnectorModal } from './PartnerConnectorModal';
import { isVoidAfterCooking } from '../utils/orderAudit';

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
  requireAdminVoidAfterCook: boolean;
  onToggleRequireTableCode: () => void;
  onToggleRequirePrepayTakeaway: () => void;
  onToggleRequireAdminVoidAfterCook: () => void;
  onToggleMenu: (menuId: string, nextAvail: boolean) => Promise<void>;
  onToggleOption: (optionId: string, nextAvail: boolean) => Promise<void>;
  onAddMenu: (menu: MenuItem) => void;
  onToggleCombo: (comboId: string) => void;
  onRestoreVoidOrder?: (orderId: string, reason?: string) => Promise<boolean>;
  onChangePaymentMethod?: (
    orderId: string,
    nextMethod: 'cash' | 'transfer',
    reason?: string
  ) => Promise<boolean>;
  onVoidOrder?: (orderId: string, reason: string) => Promise<boolean>;
  onSimulateSangChillOrder: () => Promise<void>;
  onReconnectApi: () => Promise<void>;
  staffPin?: string;
  pendingPairRequest?: { pairToken: string; pairShopName?: string; pairEndpoint?: string } | null;
  onClearPendingPair?: () => void;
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
  requireAdminVoidAfterCook,
  onToggleRequireTableCode,
  onToggleRequirePrepayTakeaway,
  onToggleRequireAdminVoidAfterCook,
  onToggleMenu,
  onToggleOption,
  onAddMenu,
  onToggleCombo,
  onRestoreVoidOrder,
  onChangePaymentMethod,
  onVoidOrder,
  onSimulateSangChillOrder,
  onReconnectApi,
  staffPin,
  pendingPairRequest = null,
  onClearPendingPair,
}) => {
  const [urlInput, setUrlInput] = useState(getApiUrl());
  const [savingUrl, setSavingUrl] = useState(false);
  const [dateScope, setDateScope] = useState<'today' | 'all'>('today');
  const [logFilter, setLogFilter] = useState<
    'all' | 'dine_in' | 'takeaway' | 'sangchill' | 'cancelled' | 'void_after_cook' | 'unpaid' | 'discounted'
  >('all');
  const [logQuery, setLogQuery] = useState<string>('');
  const [inspectedOrderId, setInspectedOrderId] = useState<string | null>(null);
  const [partnerModalOpen, setPartnerModalOpen] = useState(false);
  const [foodCostPct, setFoodCostPct] = useState<number>(42);
  const menuCategories = useMemo(() => {
    const cats = Array.from(new Set(menus.map((m) => m.category).filter(Boolean)));
    return cats.length > 0 ? cats : ['ผัด/ราดข้าว', 'ต้ม/แกง', 'เครื่องดื่ม'];
  }, [menus]);
  const [newMenuName, setNewMenuName] = useState('');
  const [newMenuPrice, setNewMenuPrice] = useState('55');
  const [newMenuCat, setNewMenuCat] = useState('');
  const [copiedApiUrl, setCopiedApiUrl] = useState(false);
  const [scWebhookUrl, setScWebhookUrl] = useState(
    'https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook'
  );
  const [scWebhookSecret, setScWebhookSecret] = useState('');
  const [scHasSecret, setScHasSecret] = useState(false);
  const [scPairedShopName, setScPairedShopName] = useState('');
  const [scPairTokenInput, setScPairTokenInput] = useState('');
  const [scAdvancedOpen, setScAdvancedOpen] = useState(false);
  const [scPairing, setScPairing] = useState(false);
  const [syncingShopName, setSyncingShopName] = useState(false);
  const [syncedShopNameOverride, setSyncedShopNameOverride] = useState('');
  const [scSaving, setScSaving] = useState(false);
  const [scTesting, setScTesting] = useState(false);
  const [scNotice, setScNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  React.useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const live = isLiveApiConnected();
  const activeAppsScriptUrl = getApiUrl();

  const effectiveShopName = syncedShopNameOverride || settings.shop_name;
  const isShopNameMismatch = Boolean(
    scHasSecret &&
      scPairedShopName &&
      effectiveShopName.trim() !== scPairedShopName.trim()
  );

  const handleSyncShopNameFromSangChill = async () => {
    if (!scPairedShopName || syncingShopName) return;
    setSyncingShopName(true);
    setScNotice(null);
    try {
      const res = await postSetShopName(scPairedShopName, staffPin);
      setSyncedShopNameOverride(res.shop_name);
      setScNotice({
        type: 'ok',
        text: `✅ อัปเดตชื่อร้านเป็น "${res.shop_name}" ตรงกับ SangChill แล้ว (รีเฟรชหน้าเพื่ออัปเดตทุกจอ)`,
      });
    } catch (err) {
      setScNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'อัปเดตชื่อร้านไม่สำเร็จ',
      });
    } finally {
      setSyncingShopName(false);
    }
  };

  React.useEffect(() => {
    if (!live) return;
    let active = true;
    postGetSangChillConfig(staffPin)
      .then((cfg) => {
        if (!active) return;
        if (cfg.webhook_url) setScWebhookUrl(cfg.webhook_url);
        setScHasSecret(Boolean(cfg.has_secret));
        if (cfg.paired_shop_name) setScPairedShopName(cfg.paired_shop_name);
      })
      .catch(() => {
        // Ignore gracefully if older Code.gs without getSangChillConfig is still deployed
      });
    return () => {
      active = false;
    };
  }, [live, staffPin]);

  const handleCompletePairing = async (tokenRaw: string, pairEndpoint?: string) => {
    const cleanToken = tokenRaw.trim();
    if (!cleanToken) {
      setScNotice({ type: 'err', text: 'กรุณากรอกหรือวางรหัสจับคู่จากฝั่ง SangChill' });
      return;
    }
    if (!live || !activeAppsScriptUrl) {
      setScNotice({ type: 'err', text: 'กรุณาเชื่อมต่อ Apps Script Web App URL ของร้านก่อนจับคู่' });
      return;
    }
    setScPairing(true);
    setScNotice(null);
    try {
      const paired = await postCompleteSangChillPairing({
        pair_token: cleanToken,
        sangq_api_url: activeAppsScriptUrl,
        pair_endpoint: pairEndpoint || undefined,
        staff_pin: staffPin,
      });
      if (paired.webhook_url) setScWebhookUrl(paired.webhook_url);
      setScHasSecret(Boolean(paired.has_secret));
      if (paired.paired_shop_name) setScPairedShopName(paired.paired_shop_name);
      setScPairTokenInput('');
      setScAdvancedOpen(false);
      onClearPendingPair?.();
      setScNotice({
        type: 'ok',
        text: `✅ จับคู่กับ ${paired.paired_shop_name || 'ตลาดสั่งชิล (SangChill)'} สำเร็จแล้ว! พร้อมรับออเดอร์ทันที`,
      });
    } catch (err) {
      setScNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'จับคู่ไม่สำเร็จ กรุณาขอรหัสจับคู่ใหม่ฝั่ง SangChill',
      });
    } finally {
      setScPairing(false);
    }
  };

  const handleSaveSangChillConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = scWebhookUrl.trim();
    if (cleanUrl && !/^https:\/\//i.test(cleanUrl)) {
      setScNotice({ type: 'err', text: 'SangChill Webhook URL ต้องขึ้นต้นด้วย https://' });
      return;
    }
    if (!live) {
      setScHasSecret(scHasSecret || Boolean(scWebhookSecret.trim()));
      setScWebhookSecret('');
      setScNotice({ type: 'ok', text: 'บันทึกการตั้งค่า SangChill เรียบร้อยแล้ว (โหมดทดลอง)' });
      return;
    }
    setScSaving(true);
    setScNotice(null);
    try {
      const saved = await postSaveSangChillConfig({
        webhook_url: cleanUrl,
        webhook_secret: scWebhookSecret.trim() || undefined,
        staff_pin: staffPin,
      });
      if (saved.webhook_url) setScWebhookUrl(saved.webhook_url);
      setScHasSecret(Boolean(saved.has_secret));
      setScWebhookSecret('');
      setScNotice({
        type: 'ok',
        text: 'บันทึกการตั้งค่า SangChill ลง Script Properties เรียบร้อยแล้ว (มีผลทันที)',
      });
    } catch (err) {
      setScNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'บันทึกการตั้งค่าไม่สำเร็จ',
      });
    } finally {
      setScSaving(false);
    }
  };

  const handleTestSangChillConnection = async () => {
    if (!live) {
      setScNotice({ type: 'err', text: 'โหมดทดลองไม่สามารถยิงทดสอบ Webhook จริงได้' });
      return;
    }
    setScTesting(true);
    setScNotice(null);
    try {
      const res = await postTestSangChillWebhook(staffPin);
      setScNotice({
        type: res.ok ? 'ok' : 'err',
        text: res.message || `ปลายทางตอบกลับ HTTP ${res.http_status}`,
      });
    } catch (err) {
      setScNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'ทดสอบเชื่อมต่อไม่สำเร็จ',
      });
    } finally {
      setScTesting(false);
    }
  };

  const [renderNowMs] = useState(() => Date.now());
  const scopedOrders = useMemo(() => {
    if (dateScope === 'all') return orders;
    const todayBkk = new Date(renderNowMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
    return orders.filter((o) => {
      const orderDay = new Date(o.created_ms || renderNowMs).toLocaleDateString('en-CA', {
        timeZone: 'Asia/Bangkok',
      });
      return orderDay === todayBkk;
    });
  }, [orders, dateScope, renderNowMs]);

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
    let voidAmount = 0;
    let voidAfterCookCount = 0;
    let voidAfterCookAmount = 0;
    let totalDiscount = 0;

    const dineInMenus: Record<string, number> = {};
    const takeawayMenus: Record<string, number> = {};
    const hourlyCounts: Record<number, number> = {};
    const voidReasonsMap: Record<string, { count: number; amount: number }> = {};

    scopedOrders.forEach((o) => {
      if (o.status === 'cancelled') {
        voidCount += 1;
        voidAmount += o.total_price;
        if (isVoidAfterCooking(o)) {
          voidAfterCookCount += 1;
          voidAfterCookAmount += o.total_price;
        }
        const reasonKey = o.void_reason || 'ไม่ระบุ';
        const cur = voidReasonsMap[reasonKey] || { count: 0, amount: 0 };
        voidReasonsMap[reasonKey] = {
          count: cur.count + 1,
          amount: cur.amount + o.total_price,
        };
        return;
      }

      if ((o.discount_amount || 0) > 0) {
        totalDiscount += o.discount_amount || 0;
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
    const voidReasonBreakdown = Object.entries(voidReasonsMap).sort((a, b) => b[1].count - a[1].count);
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
      voidAmount,
      voidAfterCookCount,
      voidAfterCookAmount,
      totalDiscount,
      voidReasonBreakdown,
      topDineIn,
      topTakeaway,
      hourlyCounts,
      maxHourCount,
      hoursRange,
    };
  }, [scopedOrders, foodCostPct]);

  const getTableName = (id: string) => tables.find((t) => t.table_id === id)?.table_name || id;

  const filteredOrders = useMemo(() => {
    const rev = [...scopedOrders].reverse();
    const byTab = rev.filter((o) => {
      if (logFilter === 'all') return true;
      if (logFilter === 'cancelled') return o.status === 'cancelled';
      if (logFilter === 'void_after_cook') return isVoidAfterCooking(o);
      if (logFilter === 'unpaid') return o.payment_status === 'unpaid' && o.status !== 'cancelled';
      if (logFilter === 'discounted') return (o.discount_amount || 0) > 0 && o.status !== 'cancelled';
      return o.order_type === logFilter && o.status !== 'cancelled';
    });

    const q = logQuery.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter((o) => {
      const tableLabel = (tables.find((t) => t.table_id === o.table_no)?.table_name || o.table_no).toLowerCase();
      return (
        o.queue_no.toLowerCase().includes(q) ||
        o.table_no.toLowerCase().includes(q) ||
        tableLabel.includes(q) ||
        (o.void_reason || '').toLowerCase().includes(q) ||
        (o.void_by || '').toLowerCase().includes(q) ||
        (o.paid_by || '').toLowerCase().includes(q) ||
        o.items.some((it) => it.menu_name.toLowerCase().includes(q))
      );
    });
  }, [scopedOrders, logFilter, logQuery, tables]);

  const inspectedOrder = useMemo(
    () => orders.find((o) => o.order_id === inspectedOrderId) || null,
    [orders, inspectedOrderId]
  );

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

  const exportOrdersToCsv = (list: Order[], prefix: string) => {
    const header = [
      'order_id',
      'queue_no',
      'order_type',
      'table_no',
      'items',
      'status',
      'void_prev_status',
      'void_reason',
      'void_by',
      'payment_status',
      'payment_method',
      'paid_by',
      'discount_amount',
      'total_price',
      'created_at',
      'updated_at',
    ];
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = list.map((o) => [
      escapeCsv(o.order_id),
      escapeCsv(o.queue_no),
      escapeCsv(o.order_type === 'sangchill' ? 'สั่งชิล' : o.order_type === 'takeaway' ? 'กลับบ้าน' : 'ทานที่ร้าน'),
      escapeCsv(o.table_no),
      escapeCsv(o.items.map((i) => `${i.qty}x ${i.menu_name}`).join('; ')),
      escapeCsv(o.status),
      escapeCsv(o.void_prev_status || ''),
      escapeCsv(o.void_reason || ''),
      escapeCsv(o.void_by || ''),
      escapeCsv(o.payment_status),
      escapeCsv(o.payment_method || '-'),
      escapeCsv(o.paid_by || ''),
      String(o.discount_amount || 0),
      String(o.total_price),
      escapeCsv(o.created_at),
      escapeCsv(o.updated_at || ''),
    ]);
    const csv = [header, ...rows].map((r) => r.join(',')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${prefix}-${dateScope}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => exportOrdersToCsv(scopedOrders, 'sangq-bills');

  const handleExportVoidCsv = () => {
    const voidAndPartial = scopedOrders.filter(
      (o) => o.status === 'cancelled' || o.audit_trail?.some((a) => a.action === 'partial_void')
    );
    exportOrdersToCsv(voidAndPartial, 'sangq-void-audit');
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
          <div className="px-3.5 py-2 rounded-xl bg-white border border-[#E7E0D6]">
            <div className="text-[10px] text-[#756C63]">ส่วนลด / ยอด Void</div>
            <div className="font-bold text-xs tabular text-[#1A1715] mt-0.5">
              <span className="text-amber-700">ลด -฿{stats.totalDiscount.toFixed(0)}</span> ·{' '}
              <span className="text-red-700">Void ฿{stats.voidAmount.toFixed(0)}</span>
            </div>
          </div>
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
          <div className="font-serif-lux text-2xl font-bold tabular mt-1 text-red-700">
            {stats.voidCount} บิล{' '}
            <span className="text-sm font-sans font-bold text-red-600">(฿{stats.voidAmount.toFixed(0)})</span>
          </div>
          <div className="text-[11px] text-[#756C63] mt-0.5">
            หลังปรุง {stats.voidAfterCookCount} บิล · ส่วนลด ฿{stats.totalDiscount.toFixed(0)}
          </div>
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
          <div className="px-3.5 py-2 rounded-xl bg-white border border-[#E7E0D6]">
            <div className="text-[10px] text-[#756C63]">ส่วนลด / ยอด Void</div>
            <div className="font-bold text-xs tabular text-[#1A1715] mt-0.5">
              <span className="text-amber-700">ลด -฿{stats.totalDiscount.toFixed(0)}</span> ·{' '}
              <span className="text-red-700">Void ฿{stats.voidAmount.toFixed(0)}</span>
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
          <button
            type="button"
            onClick={onToggleRequireAdminVoidAfterCook}
            className={`px-3 py-1.5 rounded-full font-semibold border pressable ${
              requireAdminVoidAfterCook
                ? 'bg-red-700 text-white border-transparent'
                : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6]'
            }`}
          >
            Void หลังเริ่มปรุงต้องใช้ PIN เจ้าของร้าน: {requireAdminVoidAfterCook ? 'เปิดอยู่' : 'ปิด'}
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

          {/* SangChill Market Integration Card (1-Click Pairing + Mirror A/B UX) */}
          <div className="bg-emerald-50/80 text-[#1A1715] border border-emerald-200 rounded-2xl p-4 space-y-3 shadow-xs">
            {/* Header + Live Connection Pill */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-emerald-200/80">
              <div className="space-y-0.5">
                <div className="text-sm font-bold text-emerald-950 flex flex-wrap items-center gap-2">
                  <span>🍳 เชื่อมต่อตลาดสั่งชิล (SangChill)</span>
                  {scHasSecret && scWebhookUrl ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                      🟢 เชื่อมต่อแล้ว
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                      🟡 รอจับคู่
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-emerald-900/75">
                  {scHasSecret
                    ? `${effectiveShopName} (SangQ) ⇄ ${scPairedShopName || 'ตลาดสั่งชิล (SangChill)'}`
                    : 'จับคู่ง่ายใน 1 คลิกด้วยรหัสจับคู่ หรือคัดลอกช่องสีฟ้า A / สีเขียว B'}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPartnerModalOpen(true)}
                  className="px-2.5 py-1 rounded-full bg-white text-emerald-900 border border-emerald-300 hover:bg-emerald-100 text-[11px] font-semibold flex items-center gap-1 pressable"
                >
                  <Plug className="w-3 h-3" />
                  ปลั๊กอินอื่น
                </button>
                <button
                  type="button"
                  onClick={onSimulateSangChillOrder}
                  className="px-2.5 py-1 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold pressable"
                >
                  + ทดสอบออเดอร์
                </button>
              </div>
            </div>

            {/* Shop Name Mismatch Alert + 1-Click Sync */}
            {isShopNameMismatch && (
              <div className="rounded-2xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-amber-900">
                  <span className="font-bold">⚠️ ชื่อร้านยังไม่ตรงกัน:</span>{' '}
                  SangQ ใช้ชื่อ <strong>"{effectiveShopName}"</strong> แต่ SangChill ใช้ชื่อ{' '}
                  <strong>"{scPairedShopName}"</strong>
                </div>
                <button
                  type="button"
                  disabled={syncingShopName}
                  onClick={() => void handleSyncShopNameFromSangChill()}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold pressable disabled:opacity-50"
                >
                  {syncingShopName ? 'กำลังซิงก์...' : `🔄 ใช้ชื่อ "${scPairedShopName}" ให้ตรงกัน`}
                </button>
              </div>
            )}

            {/* Incoming 1-Click Handshake Confirmation from SangChill URL */}
            {pendingPairRequest && (
              <div className="rounded-2xl bg-emerald-900 text-emerald-50 p-3.5 space-y-2.5 shadow-sm">
                <div className="text-xs font-bold text-emerald-200">
                  🔗 คำขอเชื่อมต่อ 1 คลิกจากตลาดสั่งชิล (SangChill)
                </div>
                <div className="text-xs">
                  ยืนยันจับคู่ <strong>{settings.shop_name} (SangQ)</strong> ⇄{' '}
                  <strong>{pendingPairRequest.pairShopName || 'ร้านค้าบน SangChill'}</strong> หรือไม่?
                  ระบบจะแลกเปลี่ยนลิงก์และรหัสความปลอดภัยให้อัตโนมัติโดยไม่ต้องก๊อปวาง
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={scPairing}
                    onClick={() =>
                      void handleCompletePairing(
                        pendingPairRequest.pairToken,
                        pendingPairRequest.pairEndpoint
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-emerald-950 text-xs font-bold pressable disabled:opacity-50"
                  >
                    {scPairing ? 'กำลังจับคู่อัตโนมัติ...' : '✅ ยืนยันเชื่อมต่อ 1 คลิกทันที'}
                  </button>
                  <button
                    type="button"
                    disabled={scPairing}
                    onClick={() => onClearPendingPair?.()}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-emerald-100 text-xs font-semibold pressable"
                  >
                    ยกเลิก
                  </button>
                </div>
              </div>
            )}

            {/* Quick 1-Click Pairing Token Input */}
            <div className="rounded-xl bg-white border border-emerald-200 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-bold text-emerald-950">
                  ⚡ เชื่อมต่อไวใน 1 คลิก (วางรหัสจับคู่จากฝั่ง SangChill)
                </label>
                <span className="text-[10px] text-emerald-800/80">ไม่ต้องก๊อป URL / Secret เอง</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={scPairTokenInput}
                  onChange={(e) => setScPairTokenInput(e.target.value)}
                  placeholder="วางรหัสจับคู่ เช่น PAIR-XXXX จากปุ่ม 'เชื่อมต่อ SangQ' ฝั่งสั่งชิล"
                  className="flex-1 px-2.5 py-1.5 rounded-xl bg-[#FAF8F4] border border-emerald-200 text-xs font-mono text-[#1A1715] focus:outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  disabled={scPairing || !scPairTokenInput.trim()}
                  onClick={() => void handleCompletePairing(scPairTokenInput)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold pressable shrink-0 disabled:opacity-40"
                >
                  {scPairing ? 'กำลังเชื่อม...' : '🔗 จับคู่ทันที'}
                </button>
              </div>
            </div>

            {/* Mirror Color Box A (Blue: SangQ -> SangChill) */}
            <div className="rounded-xl bg-sky-50/90 border border-sky-200 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-sky-950">
                  🔵 ช่อง A · ลิงก์ร้าน SangQ (คัดลอกไปวางช่อง 🔵 A ฝั่ง SangChill)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={activeAppsScriptUrl || 'ยังไม่ได้ตั้งค่า Apps Script URL'}
                  className="flex-1 px-2.5 py-1.5 rounded-xl bg-white border border-sky-200 text-[11px] font-mono text-[#1A1715] truncate"
                />
                <button
                  type="button"
                  disabled={!activeAppsScriptUrl}
                  onClick={() => {
                    navigator.clipboard?.writeText(activeAppsScriptUrl);
                    setCopiedApiUrl(true);
                    setTimeout(() => setCopiedApiUrl(false), 2000);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold flex items-center gap-1 pressable shrink-0 disabled:opacity-40"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedApiUrl ? 'คัดลอก A แล้ว' : 'คัดลอก A'}
                </button>
              </div>
            </div>

            {/* Mirror Color Box B (Green: SangChill -> SangQ + Test + Collapsible Manual Config) */}
            <div className="rounded-xl bg-white border border-emerald-200 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-emerald-950">
                    🟢 ช่อง B · คีย์เชื่อมต่อจาก SangChill
                  </span>
                  {scHasSecret ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 border border-emerald-300 text-emerald-800 text-[10px] font-bold">
                      ✓ ตั้งค่า Secret แล้ว
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 text-[10px] font-bold">
                      ⚠️ ยังไม่ได้ตั้งค่า Secret
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={scTesting || scSaving}
                    onClick={() => void handleTestSangChillConnection()}
                    className="px-2.5 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] font-bold pressable disabled:opacity-50"
                  >
                    {scTesting ? 'กำลังเช็ก...' : '🔌 ทดสอบเชื่อมต่อ'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setScAdvancedOpen((v) => !v)}
                    className="px-2.5 py-1 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-[#756C63] text-[11px] font-semibold pressable"
                  >
                    {scAdvancedOpen || !scHasSecret ? 'ซ่อนตั้งค่าเอง' : '⚙️ แก้ไขเอง'}
                  </button>
                </div>
              </div>

              {scNotice && (
                <div
                  className={`rounded-xl px-3 py-2 text-[11px] font-semibold border ${
                    scNotice.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {scNotice.text}
                </div>
              )}

              {(scAdvancedOpen || !scHasSecret) && (
                <form onSubmit={handleSaveSangChillConfig} className="space-y-2.5 pt-2 border-t border-emerald-100">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-emerald-950">
                      SangChill Webhook URL
                    </label>
                    <input
                      type="url"
                      required
                      value={scWebhookUrl}
                      onChange={(e) => setScWebhookUrl(e.target.value)}
                      placeholder="https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook"
                      className="w-full px-3 py-1.5 rounded-xl bg-[#FAF8F4] border border-emerald-200 text-[11px] font-mono text-[#1A1715] focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-emerald-950">
                      Webhook Secret (วางคีย์จากช่อง 🟢 B ฝั่ง SangChill)
                    </label>
                    <input
                      type="password"
                      value={scWebhookSecret}
                      onChange={(e) => setScWebhookSecret(e.target.value)}
                      placeholder={
                        scHasSecret
                          ? '•••••••• (ปล่อยว่างหากใช้คีย์เดิม หรือวางคีย์ใหม่เพื่อเปลี่ยน)'
                          : 'วางคีย์ที่สุ่มจากหน้าตั้งค่าร้านฝั่ง SangChill...'
                      }
                      className="w-full px-3 py-1.5 rounded-xl bg-[#FAF8F4] border border-emerald-200 text-[11px] font-mono text-[#1A1715] focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={scSaving || scTesting}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold pressable disabled:opacity-50"
                  >
                    {scSaving ? 'กำลังบันทึก...' : '💾 บันทึกการตั้งค่า SangChill'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Full-Width Bill & Void Audit Log */}
      <div className="bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E7E0D6]">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold">ประวัติบิล &amp; Void Log</h2>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FAF8F4] border border-[#E7E0D6] text-[#756C63]">
              แสดง {filteredOrders.length} จาก {scopedOrders.length} บิล ({dateScope === 'today' ? 'วันนี้' : 'ทั้งหมด'})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[210px]">
              <Search className="w-3.5 h-3.5 text-[#9E968C] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
                placeholder="ค้นหาคิว, โต๊ะ, เมนู, พนักงาน, เหตุผล Void..."
                className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs focus:outline-none focus:border-[#9A6F38]"
              />
              {logQuery && (
                <button
                  type="button"
                  onClick={() => setLogQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#756C63]"
                  aria-label="ล้างคำค้นหา"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleExportVoidCsv}
              className="px-3 py-1.5 rounded-xl bg-red-50 text-red-800 border border-red-200 text-xs font-semibold flex items-center gap-1.5 pressable"
            >
              <Download className="w-3.5 h-3.5" />
              Void Log CSV
            </button>
          </div>
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: 'all', label: 'ทั้งหมด' },
              { id: 'dine_in', label: 'ทานร้าน' },
              { id: 'takeaway', label: 'กลับบ้าน' },
              { id: 'sangchill', label: 'สั่งชิล' },
              { id: 'cancelled', label: `ยกเลิก (${stats.voidCount})` },
              { id: 'void_after_cook', label: `Void หลังปรุง (${stats.voidAfterCookCount})` },
              { id: 'unpaid', label: 'ค้างชำระ' },
              { id: 'discounted', label: 'มีส่วนลด' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setLogFilter(f.id)}
              className={`px-3 py-1 rounded-full font-semibold border pressable ${
                logFilter === f.id
                  ? f.id === 'cancelled' || f.id === 'void_after_cook'
                    ? 'bg-red-700 text-white border-red-700'
                    : 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                  : 'bg-[#FAF8F4] text-[#756C63] border-[#E7E0D6] hover:text-[#1A1715]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Void Loss Analytics Summary Strip */}
        {(stats.voidCount > 0 || logFilter === 'cancelled' || logFilter === 'void_after_cook') && (
          <div className="rounded-2xl bg-red-50/70 border border-red-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-red-900 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-red-700" />
                สรุปการยกเลิก: {stats.voidCount} บิล (฿{stats.voidAmount.toFixed(0)})
              </span>
              {stats.voidAfterCookCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-200 text-rose-900 font-bold text-[11px]">
                  หลังเริ่มปรุง {stats.voidAfterCookCount} บิล (฿{stats.voidAfterCookAmount.toFixed(0)})
                </span>
              )}
            </div>
            {stats.voidReasonBreakdown.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {stats.voidReasonBreakdown.slice(0, 4).map(([reason, info]) => (
                  <span
                    key={reason}
                    className="px-2 py-0.5 rounded-full bg-white border border-red-200 text-red-800"
                  >
                    {reason}: {info.count} (฿{info.amount.toFixed(0)})
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Log List */}
        {filteredOrders.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#756C63] bg-[#FAF8F4] rounded-2xl border border-[#E7E0D6]">
            ไม่พบรายการบิลตามตัวกรองที่เลือก
          </div>
        ) : (
          <div className="divide-y divide-[#EFEAE2] max-h-[420px] overflow-y-auto pr-1">
            {filteredOrders.map((o) => {
              const isVoid = o.status === 'cancelled';
              const voidAfterCook = isVoidAfterCooking(o);
              const hasPartialVoid = o.audit_trail?.some((a) => a.action === 'partial_void');
              const isSangChill = o.order_type === 'sangchill';
              const isTake = o.order_type === 'takeaway';
              const timeLabel = o.created_ms
                ? new Date(o.created_ms).toLocaleTimeString('th-TH', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Asia/Bangkok',
                  })
                : o.created_at.slice(11, 16);

              return (
                <div
                  key={o.order_id}
                  onClick={() => setInspectedOrderId(o.order_id)}
                  className={`py-3 px-2 -mx-2 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs cursor-pointer transition hover:bg-[#FAF8F4] ${
                    isVoid ? 'bg-red-50/35' : ''
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold tabular">
                      <span className={isVoid ? 'line-through text-red-600' : ''}>{o.queue_no}</span>
                      <span className="text-[11px] text-[#756C63] font-normal">{timeLabel}</span>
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
                          ? `ยกเลิก (${o.order_type === 'dine_in' ? getTableName(o.table_no) : isTake ? 'กลับบ้าน' : 'สั่งชิล'})`
                          : isSangChill
                          ? 'สั่งชิล'
                          : isTake
                          ? 'กลับบ้าน'
                          : `ทานร้าน · ${getTableName(o.table_no)}`}
                      </span>
                      {voidAfterCook && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                          หลังเริ่มปรุง!
                        </span>
                      )}
                      {hasPartialVoid && !isVoid && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                          มีการตัดรายการ
                        </span>
                      )}
                      {(o.discount_amount || 0) > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                          ลด -฿{o.discount_amount}
                        </span>
                      )}
                    </div>

                    <div className="text-[#756C63] truncate">
                      {o.items.map((it) => `${it.qty}×${it.menu_name}`).join(', ') || 'ไม่มีรายการอาหาร'}
                    </div>

                    <div className="text-[11px] text-[#756C63]">
                      {isVoid
                        ? `เหตุผล: ${o.void_reason || 'ไม่ระบุ'}${o.void_by ? ` · โดย ${o.void_by}` : ''}`
                        : `${
                            o.payment_status === 'paid'
                              ? o.payment_method === 'cash'
                                ? 'เงินสด'
                                : 'PromptPay'
                              : 'ยังไม่ชำระ'
                          }${o.paid_by ? ` · รับเงินโดย ${o.paid_by}` : ''}`}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`font-bold text-sm tabular ${isVoid ? 'line-through text-[#756C63]' : 'text-[#9A6F38]'}`}>
                      ฿{o.total_price}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInspectedOrderId(o.order_id);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-[11px] font-semibold text-[#1A1715] flex items-center gap-1 pressable"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#9A6F38]" />
                      ดูบิล
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Menu Manager + Combo Sets + 86 Mode */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Menu & Quick Add */}
        <div className="lg:col-span-6 bg-white border border-[#E7E0D6] rounded-2xl p-5 space-y-3 shadow-xs">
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
        <div className="lg:col-span-6 space-y-4">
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
      </div>

      {/* Bill Detail & Audit Modal */}
      <BillDetailModal
        order={inspectedOrder}
        tables={tables}
        settings={settings}
        onClose={() => setInspectedOrderId(null)}
        onRestoreVoidOrder={onRestoreVoidOrder}
        onChangePaymentMethod={onChangePaymentMethod}
        onVoidOrder={onVoidOrder}
      />

      {/* Partner Connector Plugin Modal */}
      {partnerModalOpen && (
        <PartnerConnectorModal
          staffPin={staffPin}
          onClose={() => setPartnerModalOpen(false)}
        />
      )}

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

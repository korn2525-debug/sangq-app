import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Lock, LogOut, RotateCcw, Unlock, X } from 'lucide-react';
import type {
  BillRequest,
  BusyMode,
  ComboSet,
  MenuItem,
  OptionItem,
  Order,
  OrderAuditEntry,
  OrderChannel,
  OrderItem,
  OrderStatus,
  RoleView,
  RunnerCall,
  ServiceRequest,
  ShopSettings,
  StaffUser,
  TableInfo,
  TableSessionMeta,
} from './types';
import { SEED_MENUS, SEED_OPTIONS, SEED_ORDERS, SEED_SETTINGS, SEED_TABLES } from './data/seedData';
import {
  fetchLiveState,
  fetchMenuData,
  fetchOrders,
  isLiveApiConnected,
  postClearBillRequest,
  postClearRunnerCall,
  postClearServiceRequest,
  postCreateOrder,
  postMoveTable,
  postOrderDoneItems,
  postPayOrder,
  postRecallSignal,
  postRequestBill,
  postRequestService,
  postRestoreVoidOrder,
  postRunnerCall,
  postSaveTablesConfig,
  postSetBusyMode,
  postSetSecuritySetting,
  postChangePaymentMethod,
  postPartialVoidItem,
  postTableMeta,
  postToggleMenu,
  postToggleOption,
  postToggleRushOrder,
  postUpdateOrderStatus,
} from './services/api';
import { initAudioUnlockListeners, playKitchenChime } from './utils/sound';
import { InstallAppPrompt } from './components/InstallAppPrompt';
import { PinLockModal } from './components/PinLockModal';

const CustomerView = lazy(() => import('./components/CustomerView').then((m) => ({ default: m.CustomerView })));
const KitchenView = lazy(() => import('./components/KitchenView').then((m) => ({ default: m.KitchenView })));
const CashierView = lazy(() => import('./components/CashierView').then((m) => ({ default: m.CashierView })));
const AdminView = lazy(() => import('./components/AdminView').then((m) => ({ default: m.AdminView })));
const QueueBoardView = lazy(() => import('./components/QueueBoardView').then((m) => ({ default: m.QueueBoardView })));

const VALID_ROLES: RoleView[] = ['customer', 'kitchen', 'cashier', 'admin', 'queue'];
const STORAGE_KEY_ROLE = 'sangq_last_role';
const STORAGE_KEY_KIOSK = 'sangq_kiosk_locked';
const STORAGE_KEY_STAFF = 'sangq_staff_session';
const STORAGE_KEY_ORDER_META = 'sangq_order_meta_v1';
const STORAGE_KEY_COMBO_OFF = 'sangq_combo_disabled_v1';
const STORAGE_KEY_EXTRA_MENUS = 'sangq_extra_menus_v1';
const STORAGE_KEY_BUSY_MODE = 'sangq_busy_mode_v1';
const STORAGE_KEY_TABLE_CODES = 'sangq_table_codes_v1';
const STORAGE_KEY_REQ_TABLE_CODE = 'sangq_req_table_code_v1';
const STORAGE_KEY_REQ_PREPAY = 'sangq_req_prepay_v1';
const STORAGE_KEY_REQ_ADMIN_VOID = 'sangq_req_admin_void_v1';
const STORAGE_KEY_BILL_REQUESTS = 'sangq_bill_requests_v1';
const STORAGE_KEY_SERVICE_REQUESTS = 'sangq_service_requests_v1';
const STORAGE_KEY_RUNNER_CALLS = 'sangq_runner_calls_v1';
const STORAGE_KEY_RUSH_ORDERS = 'sangq_rush_orders_v1';
const STORAGE_KEY_TABLES = 'sangq_tables_v1';
const STORAGE_KEY_TABLE_META = 'sangq_table_meta_v1';

interface LocalOrderMeta {
  cooking_started_ms?: number;
  ready_ms?: number;
  void_reason?: string;
  void_by?: string;
  void_at?: number;
  void_prev_status?: OrderStatus;
  paid_by?: string;
  paid_at?: number;
  discount_amount?: number;
  moved_table_no?: string;
  done_item_indices?: number[];
  audit_trail?: OrderAuditEntry[];
}

interface FailedOrderAttempt {
  id: string;
  tableNo: string;
  items: OrderItem[];
  channelOverride?: OrderChannel;
  meta?: { customer_name?: string; phone_last4?: string; prepaid?: boolean };
  clientRequestId: string;
  errorMessage: string;
}

function loadOrderMeta(): Record<string, LocalOrderMeta> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY_ORDER_META) || '{}');
  } catch {
    return {};
  }
}

function saveOrderMeta(orderId: string, patch: Partial<LocalOrderMeta>) {
  const all = loadOrderMeta();
  all[orderId] = { ...(all[orderId] || {}), ...patch };
  localStorage.setItem(STORAGE_KEY_ORDER_META, JSON.stringify(all));
}

function getInitialQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const table = params.get('table');
  const source = params.get('source');
  const pairToken = (params.get('pairToken') || params.get('pair') || '').trim();
  const pairShopName = (params.get('pairShopName') || params.get('shopName') || '').trim();
  const pairEndpoint = (params.get('pairEndpoint') || '').trim();
  const roleParam = (pairToken ? 'admin' : params.get('role')) as RoleView | null;
  const isSangChillSource = source === 'sangchill';
  const isQrTableLink = (Boolean(table) || isSangChillSource) && !roleParam;
  const isStandaloneTv = roleParam === 'queue';

  if (pairToken) {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('pairToken');
    cleanUrl.searchParams.delete('pair');
    cleanUrl.searchParams.delete('pairShopName');
    cleanUrl.searchParams.delete('shopName');
    cleanUrl.searchParams.delete('pairEndpoint');
    cleanUrl.searchParams.set('role', 'admin');
    window.history.replaceState({}, '', cleanUrl.toString());
  }

  let resolvedRole: RoleView = 'customer';
  if (!isQrTableLink) {
    if (roleParam && VALID_ROLES.includes(roleParam)) {
      resolvedRole = roleParam;
    } else {
      const saved = localStorage.getItem(STORAGE_KEY_ROLE) as RoleView | null;
      if (saved && VALID_ROLES.includes(saved)) {
        resolvedRole = saved;
      }
    }
  }

  return {
    table: table || (isSangChillSource ? 'SANGCHILL' : 'T2'),
    role: resolvedRole,
    isQrTableLink,
    isStandaloneTv,
    isSangChillSource,
    pairToken,
    pairShopName,
    pairEndpoint,
  };
}

export default function App() {
  const initial = getInitialQueryParams();
  const [role, setRole] = useState<RoleView>(initial.role);
  const [pendingPairRequest, setPendingPairRequest] = useState<{
    pairToken: string;
    pairShopName?: string;
    pairEndpoint?: string;
  } | null>(() =>
    initial.pairToken
      ? {
          pairToken: initial.pairToken,
          pairShopName: initial.pairShopName || undefined,
          pairEndpoint: initial.pairEndpoint || undefined,
        }
      : null
  );
  const [activeTable, setActiveTable] = useState<string>(initial.table);
  const [standaloneTvMode, setStandaloneTvMode] = useState<boolean>(initial.isStandaloneTv);
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(() => isLiveApiConnected());

  const [busyMode, setBusyMode] = useState<BusyMode>(
    () => (localStorage.getItem(STORAGE_KEY_BUSY_MODE) as BusyMode) || 'normal'
  );
  const [requireTableCode, setRequireTableCode] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEY_REQ_TABLE_CODE) === '1'
  );
  const [requirePrepayTakeaway, setRequirePrepayTakeaway] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEY_REQ_PREPAY) === '1'
  );
  const [requireAdminVoidAfterCook, setRequireAdminVoidAfterCook] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEY_REQ_ADMIN_VOID) === '1'
  );
  const [tableCodes, setTableCodes] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_TABLE_CODES) || '{}');
    } catch {
      return {};
    }
  });
  const [billRequests, setBillRequests] = useState<Record<string, BillRequest>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_BILL_REQUESTS) || '{}');
    } catch {
      return {};
    }
  });
  const [serviceRequests, setServiceRequests] = useState<Record<string, ServiceRequest>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_SERVICE_REQUESTS) || '{}');
    } catch {
      return {};
    }
  });
  const [runnerCalls, setRunnerCalls] = useState<Record<string, RunnerCall>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_RUNNER_CALLS) || '{}');
    } catch {
      return {};
    }
  });
  const [rushOrderIds, setRushOrderIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_RUSH_ORDERS) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [tables, setTables] = useState<TableInfo[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY_TABLES) || 'null');
      return Array.isArray(saved) && saved.length > 0 ? saved : SEED_TABLES;
    } catch {
      return SEED_TABLES;
    }
  });
  const [tableMeta, setTableMeta] = useState<Record<string, TableSessionMeta>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_TABLE_META) || '{}');
    } catch {
      return {};
    }
  });

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY_BILL_REQUESTS) {
        try {
          setBillRequests(JSON.parse(e.newValue || '{}'));
        } catch {
          // ignore
        }
      } else if (e.key === STORAGE_KEY_SERVICE_REQUESTS) {
        try {
          setServiceRequests(JSON.parse(e.newValue || '{}'));
        } catch {
          // ignore
        }
      } else if (e.key === STORAGE_KEY_RUNNER_CALLS) {
        try {
          setRunnerCalls(JSON.parse(e.newValue || '{}'));
        } catch {
          // ignore
        }
      } else if (e.key === STORAGE_KEY_RUSH_ORDERS) {
        try {
          const parsed = JSON.parse(e.newValue || '[]');
          setRushOrderIds(Array.isArray(parsed) ? parsed : []);
        } catch {
          // ignore
        }
      } else if (e.key === STORAGE_KEY_TABLES && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed) && parsed.length > 0) setTables(parsed);
        } catch {
          // ignore
        }
      } else if (e.key === STORAGE_KEY_TABLE_META) {
        try {
          setTableMeta(JSON.parse(e.newValue || '{}'));
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const [menus, setMenus] = useState<MenuItem[]>(SEED_MENUS);
  const [extraMenus, setExtraMenus] = useState<MenuItem[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_EXTRA_MENUS) || '[]');
    } catch {
      return [];
    }
  });
  const [disabledComboIds, setDisabledComboIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_COMBO_OFF) || '[]');
    } catch {
      return [];
    }
  });
  const [options, setOptions] = useState<OptionItem[]>(SEED_OPTIONS);
  const [settings, setSettings] = useState<ShopSettings>(SEED_SETTINGS);
  const [orders, setOrders] = useState<Order[]>(() => (isLiveApiConnected() ? [] : SEED_ORDERS));
  const [queueCounter, setQueueCounter] = useState<number>(3);
  const [failedOrders, setFailedOrders] = useState<FailedOrderAttempt[]>([]);
  const [toast, setToast] = useState<string>('');
  const [serverDisconnected, setServerDisconnected] = useState<string | null>(null);
  const [busyOrderIds, setBusyOrderIds] = useState<Record<string, boolean>>({});
  const [recallSignal, setRecallSignal] = useState<{
    queue_no: string;
    order_type: OrderChannel;
    table_no: string;
    ts: number;
  } | null>(null);

  const [staffUser, setStaffUser] = useState<StaffUser | null>(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY_STAFF);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [kioskLocked, setKioskLocked] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEY_KIOSK) === '1'
  );
  const [pinPrompt, setPinPrompt] = useState<{
    title: string;
    subtitle?: string;
    allowedRoles: Array<'admin' | 'cashier' | 'kitchen'>;
    onGranted: (user: StaffUser) => void;
    onCancel?: () => void;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? '' : curr)), 3200);
  }, []);

  const requireAdminPinThen = useCallback(
    async (
      title: string,
      subtitle: string,
      action: (adminUser: StaffUser) => Promise<void> | void
    ): Promise<boolean> => {
      if (staffUser?.role === 'admin') {
        try {
          await action(staffUser);
          return true;
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'ดำเนินการไม่สำเร็จ');
          return false;
        }
      }
      return new Promise<boolean>((resolve) => {
        setPinPrompt({
          title,
          subtitle,
          allowedRoles: ['admin'],
          onGranted: async (adminUser) => {
            setPinPrompt(null);
            try {
              await action(adminUser);
              resolve(true);
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'ดำเนินการไม่สำเร็จ');
              resolve(false);
            }
          },
          onCancel: () => resolve(false),
        });
      });
    },
    [staffUser, showToast]
  );

  const allMenus = useMemo(() => {
    const ids = new Set(menus.map((m) => m.menu_id));
    return [...menus, ...extraMenus.filter((em) => !ids.has(em.menu_id))];
  }, [menus, extraMenus]);

  // Dynamic Combo Sets priced accurately from live Google Sheets menus
  const combos = useMemo<ComboSet[]>(() => {
    const mKrapow = allMenus.find((m) => m.menu_id === 'M001' || m.name.includes('กะเพรา'));
    const mTea = allMenus.find((m) => m.menu_id === 'M007' || m.name.includes('ชา'));
    const mFriedRice = allMenus.find((m) => m.menu_id === 'M002' || m.name.includes('ข้าวผัด'));
    const mTomYum = allMenus.find((m) => m.menu_id === 'M005' || m.name.includes('ต้มยำ'));

    const list: ComboSet[] = [];
    if (mKrapow && mTea && mKrapow.is_available && mTea.is_available) {
      const orig = mKrapow.base_price + mTea.base_price;
      const promo = Math.max(10, orig - 10);
      list.push({
        combo_id: 'C001',
        name: `เซ็ตอิ่มคุ้ม: ${mKrapow.name} + ${mTea.name}`,
        description: `${mKrapow.name} 1 จาน + ${mTea.name} 1 แก้ว (ประหยัด ฿10)`,
        original_price: orig,
        promo_price: promo,
        image_url: mKrapow.image_url,
        is_active: !disabledComboIds.includes('C001'),
        items_included: [mKrapow.name, mTea.name],
      });
    }
    if (mFriedRice && mTomYum && mFriedRice.is_available && mTomYum.is_available) {
      const orig = mFriedRice.base_price + mTomYum.base_price;
      const promo = Math.max(10, orig - 15);
      list.push({
        combo_id: 'C002',
        name: `เซ็ตคู่พรีเมียม: ${mFriedRice.name} + ${mTomYum.name}`,
        description: `${mFriedRice.name} 1 จาน + ${mTomYum.name} 1 ถ้วย (ประหยัด ฿15)`,
        original_price: orig,
        promo_price: promo,
        image_url: mTomYum.image_url,
        is_active: !disabledComboIds.includes('C002'),
        items_included: [mFriedRice.name, mTomYum.name],
      });
    }
    return list;
  }, [allMenus, disabledComboIds]);

  const applyRole = useCallback((nextRole: RoleView) => {
    setRole(nextRole);
    setStandaloneTvMode(false);
    localStorage.setItem(STORAGE_KEY_ROLE, nextRole);
    const url = new URL(window.location.href);
    url.searchParams.delete('table');
    url.searchParams.set('role', nextRole);
    window.history.replaceState({}, '', url.toString());
  }, []);

  const handleSelectRole = useCallback(
    (nextRole: RoleView) => {
      if (nextRole === 'admin') {
        if (staffUser?.role === 'admin') {
          applyRole('admin');
        } else {
          setPinPrompt({
            title: 'เข้าสู่แดชบอร์ดเจ้าของร้าน',
            allowedRoles: ['admin'],
            onGranted: (user) => {
              setStaffUser(user);
              sessionStorage.setItem(STORAGE_KEY_STAFF, JSON.stringify(user));
              setPinPrompt(null);
              applyRole('admin');
              showToast(`ยินดีต้อนรับ ${user.name}`);
            },
          });
        }
        return;
      }

      if (nextRole === 'cashier') {
        if (staffUser && (staffUser.role === 'admin' || staffUser.role === 'cashier')) {
          applyRole('cashier');
        } else {
          setPinPrompt({
            title: 'เข้าสู่หน้าแคชเชียร์ (POS)',
            allowedRoles: ['admin', 'cashier'],
            onGranted: (user) => {
              setStaffUser(user);
              sessionStorage.setItem(STORAGE_KEY_STAFF, JSON.stringify(user));
              setPinPrompt(null);
              applyRole('cashier');
              showToast(`เข้าสู่ระบบแคชเชียร์ (${user.name})`);
            },
          });
        }
        return;
      }

      applyRole(nextRole);
    },
    [applyRole, showToast, staffUser]
  );

  const lastRecallTsRef = useRef<number>(0);
  const inFlightOptimisticRef = useRef<Map<string, Order>>(new Map());
  const recentSubmitRef = useRef<{ sig: string; ts: number }>({ sig: '', ts: 0 });

  useEffect(() => {
    return initAudioUnlockListeners();
  }, []);

  // Sync live data from Google Apps Script (merging persisted local metadata + cross-device live state cleanly)
  const syncFromServer = useCallback(async () => {
    if (!isLiveApiConnected()) {
      setIsInitialLoading(false);
      return;
    }
    try {
      const [menuRes, liveOrders, liveState] = await Promise.all([
        fetchMenuData(),
        fetchOrders('all'),
        fetchLiveState(),
      ]);
      const metaMap = loadOrderMeta();
      const serverDoneItems = liveState?.done_items || {};

      setMenus(menuRes.menus);
      setOptions(menuRes.options);
      setSettings((prev) => ({ ...prev, ...menuRes.settings }));

      const serverSettings = menuRes.settings as unknown as Record<string, string | undefined>;
      if (serverSettings?.require_admin_void_after_cook === 'true' || serverSettings?.require_admin_void_after_cook === 'false') {
        const nextVal = serverSettings.require_admin_void_after_cook === 'true';
        setRequireAdminVoidAfterCook(nextVal);
        localStorage.setItem(STORAGE_KEY_REQ_ADMIN_VOID, nextVal ? '1' : '0');
      }
      if (serverSettings?.require_table_code === 'true' || serverSettings?.require_table_code === 'false') {
        const nextVal = serverSettings.require_table_code === 'true';
        setRequireTableCode(nextVal);
        localStorage.setItem(STORAGE_KEY_REQ_TABLE_CODE, nextVal ? '1' : '0');
      }
      if (serverSettings?.require_prepay_takeaway === 'true' || serverSettings?.require_prepay_takeaway === 'false') {
        const nextVal = serverSettings.require_prepay_takeaway === 'true';
        setRequirePrepayTakeaway(nextVal);
        localStorage.setItem(STORAGE_KEY_REQ_PREPAY, nextVal ? '1' : '0');
      }

      if (liveState?.bill_requests) {
        setBillRequests(liveState.bill_requests);
        localStorage.setItem(STORAGE_KEY_BILL_REQUESTS, JSON.stringify(liveState.bill_requests));
      }

      if (liveState?.service_requests) {
        setServiceRequests(liveState.service_requests);
        localStorage.setItem(STORAGE_KEY_SERVICE_REQUESTS, JSON.stringify(liveState.service_requests));
      }

      if (liveState?.runner_calls) {
        const readyIds = new Set(liveOrders.filter((o) => o.status === 'ready').map((o) => o.order_id));
        const filteredCalls: Record<string, RunnerCall> = {};
        Object.entries(liveState.runner_calls).forEach(([k, val]) => {
          if (readyIds.has(k)) filteredCalls[k] = val;
        });
        setRunnerCalls(filteredCalls);
        localStorage.setItem(STORAGE_KEY_RUNNER_CALLS, JSON.stringify(filteredCalls));
      }

      if (Array.isArray(liveState?.rush_orders)) {
        const activeIds = new Set(
          liveOrders.filter((o) => o.status === 'pending' || o.status === 'cooking').map((o) => o.order_id)
        );
        const filteredRush = liveState.rush_orders.filter((id) => activeIds.has(id));
        setRushOrderIds(filteredRush);
        localStorage.setItem(STORAGE_KEY_RUSH_ORDERS, JSON.stringify(filteredRush));
      }

      if (liveState?.table_meta) {
        setTableMeta(liveState.table_meta);
        localStorage.setItem(STORAGE_KEY_TABLE_META, JSON.stringify(liveState.table_meta));
      }

      if (Array.isArray(liveState?.tables) && liveState.tables.length > 0) {
        setTables(liveState.tables);
        localStorage.setItem(STORAGE_KEY_TABLES, JSON.stringify(liveState.tables));
      }

      if (liveState?.recall_signal && liveState.recall_signal.ts > lastRecallTsRef.current) {
        lastRecallTsRef.current = liveState.recall_signal.ts;
        setRecallSignal(liveState.recall_signal);
      }

      const serverAuditMap = liveState?.order_audit || {};
      const mappedLive = liveOrders.map((lo) => {
        const meta = metaMap[lo.order_id];
        const audit = serverAuditMap[lo.order_id];
        const doneFromServer = serverDoneItems[lo.order_id];
        const mergedDone = doneFromServer ?? meta?.done_item_indices;
        const isCancelled = lo.status === 'cancelled';
        const mergedAuditTrail =
          lo.audit_trail && lo.audit_trail.length > 0
            ? lo.audit_trail
            : audit?.audit_trail && audit.audit_trail.length > 0
            ? audit.audit_trail
            : meta?.audit_trail;
        return {
          ...lo,
          table_no: meta?.moved_table_no || lo.table_no,
          cooking_started_ms: meta?.cooking_started_ms,
          ready_ms: meta?.ready_ms,
          discount_amount: lo.discount_amount ?? audit?.discount_amount ?? meta?.discount_amount,
          void_reason: isCancelled ? lo.void_reason || audit?.void_reason || meta?.void_reason : undefined,
          void_by: isCancelled ? lo.void_by || audit?.void_by || meta?.void_by : undefined,
          void_at: isCancelled ? lo.void_at ?? audit?.void_at ?? meta?.void_at : undefined,
          void_prev_status: isCancelled ? lo.void_prev_status || audit?.void_prev_status || meta?.void_prev_status : undefined,
          paid_by: lo.paid_by || audit?.paid_by || meta?.paid_by,
          paid_at: lo.paid_at ?? audit?.paid_at ?? meta?.paid_at,
          audit_trail: mergedAuditTrail,
          done_item_indices: mergedDone,
        };
      });

      const liveIds = new Set(mappedLive.map((o) => o.order_id));
      const pendingOptimistic = Array.from(inFlightOptimisticRef.current.values()).filter(
        (opt) => !liveIds.has(opt.order_id)
      );

      setOrders([...mappedLive, ...pendingOptimistic]);
      setServerDisconnected(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setServerDisconnected(msg);
      showToast('เชื่อมต่อ Apps Script ไม่สำเร็จ: ' + msg);
    } finally {
      setIsInitialLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void Promise.resolve().then(() => syncFromServer());
  }, [syncFromServer]);

  useEffect(() => {
    if (!isLiveApiConnected()) return;
    const interval = setInterval(() => {
      syncFromServer();
    }, 8000);
    return () => clearInterval(interval);
  }, [syncFromServer]);

  const avgPrepMin = useMemo(() => {
    const samples = orders
      .filter((o) => o.cooking_started_ms && o.ready_ms && o.ready_ms > o.cooking_started_ms)
      .map((o) => ((o.ready_ms as number) - (o.cooking_started_ms as number)) / 60000);
    if (!samples.length) return 4;
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    return Math.max(2, Math.round(avg));
  }, [orders]);

  const handleCreateOrder = async (
    tableNo: string,
    items: OrderItem[],
    channelOverride?: OrderChannel,
    meta?: {
      customer_name?: string;
      phone_last4?: string;
      prepaid?: boolean;
      paid_immediately?: boolean;
      payment_method?: 'cash' | 'transfer' | '';
      skip_kitchen?: boolean;
      discount_amount?: number;
    },
    clientRequestIdOverride?: string
  ) => {
    if (!items.length) return;
    const orderType: OrderChannel =
      channelOverride || (tableNo === 'SANGCHILL' ? 'sangchill' : tableNo === 'TAKEAWAY' ? 'takeaway' : 'dine_in');
    const finalTable = orderType === 'sangchill' ? 'SANGCHILL' : tableNo;
    const addedTotal = items.reduce((s, i) => s + i.subtotal, 0);
    const discountAmount = Math.max(0, Number(meta?.discount_amount) || 0);
    const netTotal = Math.max(0, addedTotal - discountAmount);
    const isPaid = Boolean(meta?.prepaid || meta?.paid_immediately);
    const payMethod: '' | 'cash' | 'transfer' = isPaid ? meta?.payment_method || 'transfer' : '';
    const initialStatus: OrderStatus = meta?.skip_kitchen ? 'completed' : 'pending';

    // Rapid double-tap guard: ignore duplicate identical submission within 1.5s
    const sig = `${finalTable}|${orderType}|${items
      .map((i) => `${i.menu_id}:${i.qty}:${i.selected_options.join(',')}:${i.note}`)
      .join(';')}|${meta?.customer_name || ''}|${meta?.phone_last4 || ''}|${isPaid}|${initialStatus}|${discountAmount}`;
    const now = Date.now();
    if (!clientRequestIdOverride && recentSubmitRef.current.sig === sig && now - recentSubmitRef.current.ts < 1500) {
      return;
    }
    recentSubmitRef.current = { sig, ts: now };

    if (!isLiveApiConnected()) {
      const qNo = 'Q-' + String(queueCounter).padStart(3, '0');
      setQueueCounter((n) => n + 1);
      const newOrder: Order = {
        order_id: 'ORD-' + now,
        queue_no: qNo,
        table_no: finalTable,
        order_type: orderType,
        status: initialStatus,
        total_price: netTotal,
        discount_amount: discountAmount || undefined,
        payment_method: payMethod,
        payment_status: isPaid ? 'paid' : 'unpaid',
        paid_by: isPaid ? staffUser?.name : undefined,
        paid_at: isPaid ? now : undefined,
        skip_kitchen: meta?.skip_kitchen,
        audit_trail: isPaid
          ? [{ action: 'paid', at: now, by: staffUser?.name || 'แคชเชียร์', detail: payMethod === 'cash' ? 'เงินสด' : 'PromptPay' }]
          : undefined,
        created_at: new Date().toISOString(),
        created_ms: now,
        items,
      };
      setOrders((prev) => [...prev, newOrder]);
      showToast(
        isPaid
          ? `ปิดบิล ${qNo} เรียบร้อย (฿${netTotal})`
          : meta?.skip_kitchen
          ? `บันทึก ${qNo} ลงบิลเรียบร้อย`
          : `ส่งคิว ${qNo} เข้าครัวแล้ว!`
      );
      if (!isPaid && netTotal > 0) {
        setBillRequests((prev) => {
          const existing = prev[finalTable];
          if (!existing) return prev;
          const updated: BillRequest = {
            ...existing,
            total_amount: existing.total_amount + netTotal,
            requested_at: Date.now(),
          };
          const next = { ...prev, [finalTable]: updated };
          localStorage.setItem(STORAGE_KEY_BILL_REQUESTS, JSON.stringify(next));
          return next;
        });
      }
      return;
    }

    const clientRequestId =
      clientRequestIdOverride || `REQ-${now}-${Math.random().toString(36).slice(2, 8)}`;
    const tempOrderId = `OPTIMISTIC-${clientRequestId}`;
    const optimisticOrder: Order = {
      order_id: tempOrderId,
      queue_no: meta?.skip_kitchen ? 'บันทึกแล้ว' : 'รับคิวแล้ว',
      table_no: finalTable,
      order_type: orderType,
      status: initialStatus,
      total_price: netTotal,
      discount_amount: discountAmount || undefined,
      payment_method: payMethod,
      payment_status: isPaid ? 'paid' : 'unpaid',
      paid_by: isPaid ? staffUser?.name : undefined,
      paid_at: isPaid ? now : undefined,
      skip_kitchen: meta?.skip_kitchen,
      audit_trail: isPaid
        ? [{ action: 'paid', at: now, by: staffUser?.name || 'แคชเชียร์', detail: payMethod === 'cash' ? 'เงินสด' : 'PromptPay' }]
        : undefined,
      created_at: new Date().toISOString(),
      created_ms: now,
      is_syncing: true,
      client_request_id: clientRequestId,
      items,
    };

    inFlightOptimisticRef.current.set(tempOrderId, optimisticOrder);
    setOrders((prev) => [...prev, optimisticOrder]);
    showToast(
      isPaid
        ? 'บันทึกยอดขายแล้ว! กำลังซิงก์ข้อมูล...'
        : meta?.skip_kitchen
        ? 'เพิ่มรายการลงบิลแล้ว!'
        : 'รับออเดอร์แล้ว! กำลังส่งเข้าครัว...'
    );

    // Optimistically update existing Check-Bill total if table already asked for bill
    let billUpdated = false;
    if (!isPaid && netTotal > 0) {
      setBillRequests((prev) => {
        const existing = prev[finalTable];
        if (!existing) return prev;
        billUpdated = true;
        const updated: BillRequest = {
          ...existing,
          total_amount: existing.total_amount + netTotal,
          requested_at: Date.now(),
        };
        const next = { ...prev, [finalTable]: updated };
        localStorage.setItem(STORAGE_KEY_BILL_REQUESTS, JSON.stringify(next));
        return next;
      });
    }

    // Send to Google Apps Script asynchronously in the background without blocking UI
    void (async () => {
      try {
        const created = await postCreateOrder({
          table_no: finalTable,
          order_type: orderType,
          items,
          ...(meta || {}),
          ...(isPaid ? { paid_by: staffUser?.name } : {}),
          client_request_id: clientRequestId,
        });

        inFlightOptimisticRef.current.delete(tempOrderId);
        const createdAudit: OrderAuditEntry[] | undefined = isPaid
          ? [{ action: 'paid', at: now, by: staffUser?.name || 'แคชเชียร์', detail: payMethod === 'cash' ? 'เงินสด' : 'PromptPay' }]
          : undefined;
        if (isPaid || discountAmount > 0) {
          saveOrderMeta(created.order_id, {
            ...(discountAmount > 0 ? { discount_amount: discountAmount } : {}),
            ...(isPaid ? { paid_by: staffUser?.name, paid_at: now, audit_trail: createdAudit } : {}),
          });
        }
        const confirmedOrder: Order = {
          ...created,
          order_type: created.table_no === 'SANGCHILL' ? 'sangchill' : created.order_type || orderType,
          status: created.status || initialStatus,
          total_price: typeof created.total_price === 'number' ? created.total_price : netTotal,
          discount_amount: discountAmount || undefined,
          payment_method: isPaid ? payMethod : created.payment_method || '',
          payment_status: isPaid ? 'paid' : created.payment_status || 'unpaid',
          paid_by: isPaid ? staffUser?.name : undefined,
          paid_at: isPaid ? now : undefined,
          skip_kitchen: meta?.skip_kitchen,
          audit_trail: createdAudit,
          created_ms: now,
          is_syncing: false,
          client_request_id: clientRequestId,
          items,
        };

        setOrders((prev) => {
          const hasRealAlready = prev.some((o) => o.order_id === confirmedOrder.order_id);
          if (hasRealAlready) {
            return prev.filter((o) => o.order_id !== tempOrderId);
          }
          const hasTemp = prev.some((o) => o.order_id === tempOrderId);
          return hasTemp
            ? prev.map((o) => (o.order_id === tempOrderId ? confirmedOrder : o))
            : [...prev, confirmedOrder];
        });

        if (billUpdated) {
          setBillRequests((prev) => {
            const current = prev[finalTable];
            if (current) postRequestBill(current);
            return prev;
          });
        }

        showToast(
          isPaid
            ? `บันทึกบิล ${created.queue_no} เรียบร้อย (฿${confirmedOrder.total_price})`
            : `ส่งคิว ${created.queue_no} เข้าครัวเรียบร้อย!`
        );
        void syncFromServer();
      } catch (err) {
        inFlightOptimisticRef.current.delete(tempOrderId);
        setOrders((prev) => prev.filter((o) => o.order_id !== tempOrderId));

        if (billUpdated && netTotal > 0) {
          setBillRequests((prev) => {
            const existing = prev[finalTable];
            if (!existing) return prev;
            const rolledBack: BillRequest = {
              ...existing,
              total_amount: Math.max(0, existing.total_amount - netTotal),
            };
            const next = { ...prev, [finalTable]: rolledBack };
            localStorage.setItem(STORAGE_KEY_BILL_REQUESTS, JSON.stringify(next));
            return next;
          });
        }

        const errMsg = err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้';
        setFailedOrders((prev) => [
          ...prev,
          {
            id: clientRequestId,
            tableNo: finalTable,
            items,
            channelOverride,
            meta,
            clientRequestId,
            errorMessage: errMsg,
          },
        ]);
        playKitchenChime();
        try {
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate([200, 100, 200]);
          }
        } catch {
          // ignore
        }
        showToast('ส่งออเดอร์ไม่สำเร็จ! กรุณากดลองส่งใหม่อีกครั้ง');
      }
    })();
  };

  const handleUpdateOrderStatus = async (orderId: string, status: OrderStatus) => {
    if (busyOrderIds[orderId]) return;
    if (isLiveApiConnected() && serverDisconnected) {
      showToast('ไม่สามารถเปลี่ยนสถานะได้: ขาดการเชื่อมต่อเซิร์ฟเวอร์ กรุณากดลองเชื่อมใหม่');
      return;
    }

    const now = Date.now();
    const targetOrder = orders.find((o) => o.order_id === orderId);
    if (!targetOrder) return;
    if (targetOrder.status === 'pending' && status === 'completed') {
      showToast('ห้ามข้ามขั้น: กรุณากดเริ่มปรุงและทำเสร็จก่อนปิดงานส่งมอบ');
      return;
    }

    const allIndices = targetOrder.items.map((_, idx) => idx);
    const prevOrders = orders;

    const applyLocalStatusUpdate = () => {
      if (status === 'cooking') saveOrderMeta(orderId, { cooking_started_ms: now, ready_ms: undefined });
      if (status === 'ready') saveOrderMeta(orderId, { ready_ms: now, done_item_indices: allIndices });

      setOrders((prev) =>
        prev.map((o) => {
          if (o.order_id !== orderId) return o;
          return {
            ...o,
            status,
            cooking_started_ms: status === 'cooking' ? now : o.cooking_started_ms,
            ready_ms: status === 'ready' ? now : status === 'cooking' || status === 'pending' ? undefined : o.ready_ms,
            done_item_indices: status === 'ready' ? o.items.map((_, idx) => idx) : o.done_item_indices,
          };
        })
      );

      if (status === 'ready' || status === 'completed' || status === 'cancelled') {
        setRushOrderIds((prev) => {
          if (!prev.includes(orderId)) return prev;
          const next = prev.filter((id) => id !== orderId);
          localStorage.setItem(STORAGE_KEY_RUSH_ORDERS, JSON.stringify(next));
          return next;
        });
        postToggleRushOrder(orderId, false);
      }

      if (status === 'cooking' || status === 'pending' || status === 'completed' || status === 'cancelled') {
        setRunnerCalls((prev) => {
          if (!prev[orderId]) return prev;
          const next = { ...prev };
          delete next[orderId];
          localStorage.setItem(STORAGE_KEY_RUNNER_CALLS, JSON.stringify(next));
          return next;
        });
        postClearRunnerCall(orderId);
      }
    };

    setBusyOrderIds((prev) => ({ ...prev, [orderId]: true }));
    try {
      const isCritical = status === 'completed' || status === 'cancelled';
      if (!isCritical) {
        applyLocalStatusUpdate();
      }

      if (isLiveApiConnected()) {
        await postUpdateOrderStatus(orderId, status, { staff_pin: staffUser?.pin || '3333' });
        setServerDisconnected(null);
      }

      if (isCritical) {
        applyLocalStatusUpdate();
      }

      showToast(
        status === 'cooking'
          ? 'อัปเดตคิว: กำลังปรุง'
          : status === 'completed'
          ? 'ยืนยันส่งมอบคิวเรียบร้อยแล้ว'
          : 'อัปเดตสถานะคิวเรียบร้อย'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ';
      setOrders(prevOrders);
      if (/fetch|network|403|failed/i.test(msg)) {
        setServerDisconnected(msg);
      }
      showToast(`บันทึกสถานะไม่สำเร็จ (ย้อนกลับสถานะเดิมแล้ว): ${msg}`);
    } finally {
      setBusyOrderIds((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
    }
  };

  const handleToggleOrderItemDone = async (orderId: string, itemIndex: number) => {
    const target = orders.find((o) => o.order_id === orderId);
    if (!target) return;

    const currentSet = new Set(target.done_item_indices || []);
    if (currentSet.has(itemIndex)) currentSet.delete(itemIndex);
    else currentSet.add(itemIndex);

    const nextIndices = Array.from(currentSet).sort((a, b) => a - b);
    const shouldAutoStartCooking = target.status === 'pending' && nextIndices.length > 0;
    const now = Date.now();

    saveOrderMeta(orderId, {
      done_item_indices: nextIndices,
      ...(shouldAutoStartCooking ? { cooking_started_ms: now } : {}),
    });

    setOrders((prev) =>
      prev.map((o) => {
        if (o.order_id !== orderId) return o;
        return {
          ...o,
          done_item_indices: nextIndices,
          status: shouldAutoStartCooking ? 'cooking' : o.status,
          cooking_started_ms: shouldAutoStartCooking ? now : o.cooking_started_ms,
        };
      })
    );

    if (isLiveApiConnected()) {
      postOrderDoneItems(orderId, nextIndices);
      if (shouldAutoStartCooking) {
        postUpdateOrderStatus(orderId, 'cooking', { staff_pin: staffUser?.pin || '3333' }).catch(() => {});
      }
    }
  };

  const handleMarkOrderItemsDone = async (orderId: string, itemIndices: number[]) => {
    const target = orders.find((o) => o.order_id === orderId);
    if (!target || itemIndices.length === 0) return;

    const currentSet = new Set(target.done_item_indices || []);
    itemIndices.forEach((idx) => currentSet.add(idx));
    const nextIndices = Array.from(currentSet).sort((a, b) => a - b);
    const shouldAutoStartCooking = target.status === 'pending' && nextIndices.length > 0;
    const now = Date.now();

    saveOrderMeta(orderId, {
      done_item_indices: nextIndices,
      ...(shouldAutoStartCooking ? { cooking_started_ms: now } : {}),
    });

    setOrders((prev) =>
      prev.map((o) => {
        if (o.order_id !== orderId) return o;
        return {
          ...o,
          done_item_indices: nextIndices,
          status: shouldAutoStartCooking ? 'cooking' : o.status,
          cooking_started_ms: shouldAutoStartCooking ? now : o.cooking_started_ms,
        };
      })
    );

    if (isLiveApiConnected()) {
      postOrderDoneItems(orderId, nextIndices);
      if (shouldAutoStartCooking) {
        postUpdateOrderStatus(orderId, 'cooking', { staff_pin: staffUser?.pin || '3333' }).catch(() => {});
      }
    }
    showToast(`ติ๊กเสิร์ฟครบ ${itemIndices.length} รายการแล้ว`);
  };

  const executeVoidOrder = async (
    orderId: string,
    reason: string,
    isCustomerSelfCancel: boolean,
    actorOverride?: StaffUser
  ) => {
    const actor = actorOverride || staffUser;
    const by = isCustomerSelfCancel ? 'ลูกค้ายกเลิกเอง' : actor?.name || 'พนักงาน';
    const targetOrder = orders.find((o) => o.order_id === orderId);
    const prevStatus: OrderStatus =
      targetOrder && targetOrder.status !== 'cancelled' ? targetOrder.status : 'pending';
    const now = Date.now();
    const trailEntry: OrderAuditEntry = {
      action: 'void',
      at: now,
      by,
      detail: reason,
      amount_delta: targetOrder ? -targetOrder.total_price : undefined,
    };
    const nextTrail = [...(targetOrder?.audit_trail || []), trailEntry];

    saveOrderMeta(orderId, {
      void_reason: reason,
      void_by: by,
      void_at: now,
      void_prev_status: prevStatus,
      audit_trail: nextTrail,
    });
    setOrders((prev) =>
      prev.map((o) =>
        o.order_id === orderId
          ? {
              ...o,
              status: 'cancelled',
              void_reason: reason,
              void_by: by,
              void_at: now,
              void_prev_status: prevStatus,
              audit_trail: [...(o.audit_trail || []), trailEntry],
            }
          : o
      )
    );
    setRushOrderIds((prev) => {
      if (!prev.includes(orderId)) return prev;
      const next = prev.filter((id) => id !== orderId);
      localStorage.setItem(STORAGE_KEY_RUSH_ORDERS, JSON.stringify(next));
      return next;
    });
    setRunnerCalls((prev) => {
      if (!prev[orderId]) return prev;
      const next = { ...prev };
      delete next[orderId];
      localStorage.setItem(STORAGE_KEY_RUNNER_CALLS, JSON.stringify(next));
      return next;
    });
    postToggleRushOrder(orderId, false);
    postClearRunnerCall(orderId);
    if (isLiveApiConnected()) {
      await postUpdateOrderStatus(orderId, 'cancelled', {
        staff_pin: actor?.pin,
        void_reason: reason,
        customer_self_cancel: isCustomerSelfCancel,
      });
    }
    showToast(`ยกเลิกออเดอร์แล้ว (${reason})`);
  };

  const handleVoidOrder = async (
    orderId: string,
    reason: string,
    isCustomerSelfCancel = false
  ): Promise<boolean> => {
    const targetOrder = orders.find((o) => o.order_id === orderId);
    const needsAdmin =
      !isCustomerSelfCancel &&
      requireAdminVoidAfterCook &&
      targetOrder &&
      targetOrder.status !== 'pending' &&
      staffUser?.role !== 'admin';

    if (needsAdmin) {
      return requireAdminPinThen(
        'ยืนยัน PIN เจ้าของร้านเพื่อ Void บิล',
        'บิลนี้เริ่มปรุงหรือเสร็จแล้ว กรุณากรอก PIN เจ้าของร้านเพื่อยกเลิก',
        async (adminUser) => {
          await executeVoidOrder(orderId, reason, false, adminUser);
        }
      );
    }

    await executeVoidOrder(orderId, reason, isCustomerSelfCancel);
    return true;
  };

  const handlePartialVoidItem = async (
    orderId: string,
    itemIndex: number,
    voidQty: number,
    reason: string
  ): Promise<boolean> => {
    const targetOrder = orders.find((o) => o.order_id === orderId);
    if (!targetOrder) return false;

    const executePartial = async (actorOverride?: StaffUser) => {
      const actor = actorOverride || staffUser;
      const actorName = actor?.name || 'พนักงาน';
      const item = targetOrder.items[itemIndex];
      if (!item) return;

      const removeQty = Math.min(item.qty, Math.max(1, voidQty));
      const deduct = removeQty * item.unit_price;
      const remainingItems = targetOrder.items
        .map((it, idx) => {
          if (idx !== itemIndex) return it;
          if (removeQty >= it.qty) return null;
          const nextQty = it.qty - removeQty;
          return { ...it, qty: nextQty, subtotal: nextQty * it.unit_price };
        })
        .filter((it): it is OrderItem => it !== null);

      const now = Date.now();
      const detail = `${removeQty}x ${item.menu_name} (${reason})`;
      const trailEntry: OrderAuditEntry = {
        action: 'partial_void',
        at: now,
        by: actorName,
        detail,
        amount_delta: -deduct,
      };
      const nextTrail = [...(targetOrder.audit_trail || []), trailEntry];
      const cancelledAll = remainingItems.length === 0;
      const prevStatus: OrderStatus = targetOrder.status !== 'cancelled' ? targetOrder.status : 'pending';

      saveOrderMeta(orderId, {
        audit_trail: nextTrail,
        ...(cancelledAll
          ? { void_reason: detail, void_by: actorName, void_at: now, void_prev_status: prevStatus }
          : {}),
      });

      setOrders((prev) =>
        prev.map((o) => {
          if (o.order_id !== orderId) return o;
          return {
            ...o,
            items: remainingItems,
            total_price: Math.max(0, o.total_price - deduct),
            status: cancelledAll ? 'cancelled' : o.status,
            void_reason: cancelledAll ? detail : o.void_reason,
            void_by: cancelledAll ? actorName : o.void_by,
            void_at: cancelledAll ? now : o.void_at,
            void_prev_status: cancelledAll ? prevStatus : o.void_prev_status,
            audit_trail: [...(o.audit_trail || []), trailEntry],
          };
        })
      );

      if (isLiveApiConnected()) {
        await postPartialVoidItem({
          order_id: orderId,
          item_index: itemIndex,
          item_id: item.item_id,
          void_qty: removeQty,
          reason,
          staff_pin: actor?.pin,
        });
      }
      showToast(cancelledAll ? `ยกเลิกครบทั้งบิลแล้ว (${detail})` : `ยกเลิกรายการ ${detail} แล้ว`);
    };

    const needsAdmin =
      requireAdminVoidAfterCook && targetOrder.status !== 'pending' && staffUser?.role !== 'admin';
    if (needsAdmin) {
      return requireAdminPinThen(
        'ยืนยัน PIN เจ้าของร้าน (Void บางรายการ)',
        'บิลนี้เริ่มปรุงหรือเสร็จแล้ว กรุณากรอก PIN เจ้าของร้านเพื่อตัดรายการ',
        executePartial
      );
    }

    await executePartial();
    return true;
  };

  const handleRestoreVoidOrder = async (orderId: string, reason?: string): Promise<boolean> => {
    const targetOrder = orders.find((o) => o.order_id === orderId);
    if (!targetOrder || targetOrder.status !== 'cancelled') return false;

    return requireAdminPinThen(
      'กู้คืนบิลที่ยกเลิก (Undo Void)',
      'เฉพาะเจ้าของร้านเท่านั้น กรอก PIN เจ้าของร้านเพื่อกู้คืนบิล',
      async (adminUser) => {
        const restoreStatus: OrderStatus =
          targetOrder.void_prev_status && targetOrder.void_prev_status !== 'cancelled'
            ? targetOrder.void_prev_status
            : targetOrder.payment_status === 'paid'
            ? 'completed'
            : 'pending';
        const now = Date.now();
        const detail = reason?.trim() || `กู้คืนกลับสถานะ ${restoreStatus}`;
        const trailEntry: OrderAuditEntry = {
          action: 'restore_void',
          at: now,
          by: adminUser.name,
          detail,
          amount_delta: targetOrder.total_price,
        };
        const nextTrail = [...(targetOrder.audit_trail || []), trailEntry];

        saveOrderMeta(orderId, {
          void_reason: undefined,
          void_by: undefined,
          void_at: undefined,
          audit_trail: nextTrail,
        });
        setOrders((prev) =>
          prev.map((o) =>
            o.order_id === orderId
              ? {
                  ...o,
                  status: restoreStatus,
                  void_reason: undefined,
                  void_by: undefined,
                  void_at: undefined,
                  audit_trail: [...(o.audit_trail || []), trailEntry],
                }
              : o
          )
        );
        if (isLiveApiConnected()) {
          await postRestoreVoidOrder(orderId, adminUser.pin, reason);
        }
        showToast(`กู้คืนคิว ${targetOrder.queue_no} เรียบร้อยแล้ว`);
      }
    );
  };

  const handleChangePaymentMethod = async (
    orderId: string,
    nextMethod: 'cash' | 'transfer',
    reason?: string
  ): Promise<boolean> => {
    const targetOrder = orders.find((o) => o.order_id === orderId);
    if (!targetOrder || targetOrder.payment_status !== 'paid') return false;

    return requireAdminPinThen(
      'เปลี่ยนวิธีชำระเงินย้อนหลัง',
      'เฉพาะเจ้าของร้านเท่านั้น กรอก PIN เจ้าของร้านเพื่อเปลี่ยนวิธีชำระเงิน',
      async (adminUser) => {
        const now = Date.now();
        const labelOld = targetOrder.payment_method === 'cash' ? 'เงินสด' : 'PromptPay';
        const labelNew = nextMethod === 'cash' ? 'เงินสด' : 'PromptPay';
        const detail = `${labelOld} -> ${labelNew}${reason ? ` (${reason})` : ''}`;
        const trailEntry: OrderAuditEntry = {
          action: 'change_payment',
          at: now,
          by: adminUser.name,
          detail,
        };
        const nextTrail = [...(targetOrder.audit_trail || []), trailEntry];

        saveOrderMeta(orderId, { paid_by: adminUser.name, audit_trail: nextTrail });
        setOrders((prev) =>
          prev.map((o) =>
            o.order_id === orderId
              ? {
                  ...o,
                  payment_method: nextMethod,
                  paid_by: adminUser.name,
                  audit_trail: [...(o.audit_trail || []), trailEntry],
                }
              : o
          )
        );
        if (isLiveApiConnected()) {
          await postChangePaymentMethod(orderId, nextMethod, adminUser.pin, reason);
        }
        showToast(`เปลี่ยนวิธีชำระเงินคิว ${targetOrder.queue_no} เป็น ${labelNew} แล้ว`);
      }
    );
  };

  const handleUpdateTableMeta = useCallback((tableId: string, patch: Partial<TableSessionMeta>) => {
    setTableMeta((prev) => {
      const merged: TableSessionMeta = { ...(prev[tableId] || {}), ...patch };
      const next = { ...prev, [tableId]: merged };
      localStorage.setItem(STORAGE_KEY_TABLE_META, JSON.stringify(next));
      postTableMeta(tableId, merged);
      return next;
    });
  }, []);

  const handleSaveTables = useCallback(
    (nextTables: TableInfo[]) => {
      setTables(nextTables);
      localStorage.setItem(STORAGE_KEY_TABLES, JSON.stringify(nextTables));
      postSaveTablesConfig(nextTables, staffUser?.pin || '2222');
      showToast(`บันทึกผังโต๊ะแล้ว (${nextTables.filter((t) => t.table_id !== 'TAKEAWAY').length} โต๊ะ)`);
    },
    [showToast, staffUser?.pin]
  );

  const handleMoveOrMergeTable = async (fromTable: string, toTable: string) => {
    orders.forEach((o) => {
      if (o.table_no === fromTable && o.payment_status === 'unpaid' && o.order_type === 'dine_in') {
        saveOrderMeta(o.order_id, { moved_table_no: toTable });
      }
    });
    setOrders((prev) =>
      prev.map((o) =>
        o.table_no === fromTable && o.payment_status === 'unpaid' && o.order_type === 'dine_in'
          ? { ...o, table_no: toTable }
          : o
      )
    );
    // Move tableMeta (pax/opened_at) and clear fromTable
    const fromMeta = tableMeta[fromTable];
    if (fromMeta) {
      handleUpdateTableMeta(toTable, {
        pax: (tableMeta[toTable]?.pax || 0) + (fromMeta.pax || 0) || undefined,
        opened_at: tableMeta[toTable]?.opened_at || fromMeta.opened_at,
        cleaning: false,
      });
      handleUpdateTableMeta(fromTable, { pax: 0, opened_at: undefined, cleaning: false });
    }
    handleCancelBillRequest(fromTable, true);
    handleCancelServiceRequest(fromTable, true);
    if (isLiveApiConnected()) {
      await postMoveTable(fromTable, toTable, staffUser?.pin || '2222');
    }
    showToast(`ย้าย/รวมบิลจาก ${fromTable} ไป ${toTable} เรียบร้อย`);
  };

  const handleRecallQueue = useCallback(
    (order: Order) => {
      const payload = {
        queue_no: order.queue_no,
        order_type: order.order_type,
        table_no: order.table_no,
        ts: Date.now(),
      };
      lastRecallTsRef.current = payload.ts;
      setRecallSignal(payload);
      localStorage.setItem('sangq_recall_signal', JSON.stringify(payload));
      postRecallSignal(payload);
      showToast(`ส่งเสียงเรียกคิว ${order.queue_no} ไปยังจอทีวีแล้ว!`);
    },
    [showToast]
  );

  const handleToggleRushOrder = useCallback(
    (orderId: string) => {
      const nextIsRush = !rushOrderIds.includes(orderId);
      const next = nextIsRush ? [...rushOrderIds, orderId] : rushOrderIds.filter((id) => id !== orderId);
      setRushOrderIds(next);
      localStorage.setItem(STORAGE_KEY_RUSH_ORDERS, JSON.stringify(next));
      postToggleRushOrder(orderId, nextIsRush);
      showToast(nextIsRush ? 'ปักหมุดคิวด่วนพิเศษแล้ว (ขึ้นบนสุด)' : 'เอาหมุดคิวด่วนออกแล้ว');
    },
    [rushOrderIds, showToast]
  );

  const handleCallRunner = useCallback(
    (order: Order) => {
      const tableInfo = tables.find((t) => t.table_id === order.table_no);
      const tableLabel = tableInfo
        ? tableInfo.zone && tableInfo.zone !== 'กลับบ้าน'
          ? `${tableInfo.zone} · ${tableInfo.table_name}`
          : tableInfo.table_name
        : order.table_no;

      const call: RunnerCall = {
        order_id: order.order_id,
        queue_no: order.queue_no,
        table_no: order.table_no,
        table_label: tableLabel,
        order_type: order.order_type,
        called_at: Date.now(),
      };
      setRunnerCalls((prev) => {
        const next = { ...prev, [order.order_id]: call };
        localStorage.setItem(STORAGE_KEY_RUNNER_CALLS, JSON.stringify(next));
        return next;
      });
      postRunnerCall(call);
      handleRecallQueue(order);
      showToast(`🔔 เรียกคนเสิร์ฟ & แจ้งคิว ${order.queue_no} แล้ว`);
    },
    [tables, handleRecallQueue, showToast]
  );

  const handleDismissRunnerCall = useCallback(
    (orderId: string) => {
      setRunnerCalls((prev) => {
        if (!prev[orderId]) return prev;
        const next = { ...prev };
        delete next[orderId];
        localStorage.setItem(STORAGE_KEY_RUNNER_CALLS, JSON.stringify(next));
        return next;
      });
      postClearRunnerCall(orderId);
      showToast('รับอาหารจากครัวเรียบร้อยแล้ว');
    },
    [showToast]
  );

  const handleRequestCheckBill = useCallback(
    (req: BillRequest) => {
      setBillRequests((prev) => {
        const next = { ...prev, [req.table_no]: req };
        localStorage.setItem(STORAGE_KEY_BILL_REQUESTS, JSON.stringify(next));
        return next;
      });
      postRequestBill(req);
      showToast(`ส่งคำขอเช็กบิล ${req.table_label} ถึงแคชเชียร์แล้วครับ`);
    },
    [showToast]
  );

  const handleCancelBillRequest = useCallback(
    (tableNo: string, silent = false) => {
      setBillRequests((prev) => {
        if (!prev[tableNo]) return prev;
        const next = { ...prev };
        delete next[tableNo];
        localStorage.setItem(STORAGE_KEY_BILL_REQUESTS, JSON.stringify(next));
        return next;
      });
      postClearBillRequest(tableNo);
      if (!silent) {
        showToast('ยกเลิกการเรียกเช็กบิลแล้ว');
      }
    },
    [showToast]
  );

  const handleRequestService = useCallback(
    (req: ServiceRequest) => {
      setServiceRequests((prev) => {
        const next = { ...prev, [req.table_no]: req };
        localStorage.setItem(STORAGE_KEY_SERVICE_REQUESTS, JSON.stringify(next));
        return next;
      });
      postRequestService(req);
      showToast(`แจ้งพนักงาน ${req.table_label} เรียบร้อยแล้วครับ`);
    },
    [showToast]
  );

  const handleCancelServiceRequest = useCallback(
    (tableNo: string, silent = false) => {
      setServiceRequests((prev) => {
        if (!prev[tableNo]) return prev;
        const next = { ...prev };
        delete next[tableNo];
        localStorage.setItem(STORAGE_KEY_SERVICE_REQUESTS, JSON.stringify(next));
        return next;
      });
      postClearServiceRequest(tableNo);
      if (!silent) {
        showToast('ปิดการแจ้งบริการโต๊ะแล้ว');
      }
    },
    [showToast]
  );

  const handlePayTable = async (tableNo: string, method: 'cash' | 'transfer', discountAmount = 0): Promise<boolean> => {
    if (isLiveApiConnected() && serverDisconnected) {
      showToast('ไม่สามารถปิดบิลได้: ขาดการเชื่อมต่อเซิร์ฟเวอร์');
      return false;
    }
    const prevOrders = orders;
    const paidBy = staffUser?.name;
    const now = Date.now();
    const matchedOrders = orders.filter(
      (o) => o.table_no === tableNo && o.payment_status === 'unpaid' && o.status !== 'cancelled'
    );
    const targetIds = matchedOrders.map((o) => o.order_id);

    let remainingDiscount = Math.max(0, discountAmount);
    const deductByOrderId: Record<string, number> = {};
    matchedOrders.forEach((o) => {
      const deduct = Math.min(o.total_price, remainingDiscount);
      remainingDiscount = Math.max(0, remainingDiscount - deduct);
      deductByOrderId[o.order_id] = deduct;
      const entry: OrderAuditEntry = {
        action: 'paid',
        at: now,
        by: paidBy || 'แคชเชียร์',
        detail: `${method === 'cash' ? 'เงินสด' : 'PromptPay'}${deduct > 0 ? ` (ลด -฿${deduct})` : ''}`,
      };
      saveOrderMeta(o.order_id, {
        paid_by: paidBy,
        paid_at: now,
        ...(deduct > 0 ? { discount_amount: deduct } : {}),
        audit_trail: [...(o.audit_trail || []), entry],
      });
    });

    if (isLiveApiConnected()) {
      try {
        await postPayOrder({
          table_no: tableNo,
          payment_method: method,
          discount_amount: discountAmount > 0 ? discountAmount : undefined,
          staff_pin: staffUser?.pin,
        });
        setServerDisconnected(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ';
        setOrders(prevOrders);
        if (/fetch|network|403|failed/i.test(msg)) setServerDisconnected(msg);
        showToast(`ปิดบิลไม่สำเร็จ (ย้อนกลับบิลเดิมแล้ว): ${msg}`);
        return false;
      }
    }

    setOrders((prev) =>
      prev.map((o) => {
        if (targetIds.includes(o.order_id)) {
          const deduct = deductByOrderId[o.order_id] || 0;
          const entry: OrderAuditEntry = {
            action: 'paid',
            at: now,
            by: paidBy || 'แคชเชียร์',
            detail: `${method === 'cash' ? 'เงินสด' : 'PromptPay'}${deduct > 0 ? ` (ลด -฿${deduct})` : ''}`,
          };
          return {
            ...o,
            total_price: Math.max(0, o.total_price - deduct),
            discount_amount: deduct > 0 ? deduct : o.discount_amount,
            payment_status: 'paid',
            payment_method: method,
            paid_by: paidBy,
            paid_at: now,
            audit_trail: [...(o.audit_trail || []), entry],
            status: o.status === 'ready' ? 'completed' : o.status,
          };
        }
        return o;
      })
    );
    handleCancelBillRequest(tableNo, true);
    handleCancelServiceRequest(tableNo, true);
    // Enter "รอเก็บโต๊ะ" (Cleaning) state after checkout so staff know to wipe the table
    handleUpdateTableMeta(tableNo, { cleaning: true, pax: 0, opened_at: undefined });
    showToast(`ปิดบิลโต๊ะเรียบร้อย (${method === 'cash' ? 'เงินสด' : 'PromptPay'}) · เปลี่ยนสถานะเป็นรอเก็บโต๊ะ`);
    return true;
  };

  const handlePaySingleOrder = async (orderId: string, method: 'cash' | 'transfer', discountAmount = 0): Promise<boolean> => {
    if (isLiveApiConnected() && serverDisconnected) {
      showToast('ไม่สามารถปิดบิลได้: ขาดการเชื่อมต่อเซิร์ฟเวอร์');
      return false;
    }
    const prevOrders = orders;
    const paidBy = staffUser?.name;
    const now = Date.now();
    const targetOrder = orders.find((o) => o.order_id === orderId);
    const deduct = targetOrder ? Math.min(targetOrder.total_price, Math.max(0, discountAmount)) : 0;
    const entry: OrderAuditEntry = {
      action: 'paid',
      at: now,
      by: paidBy || 'แคชเชียร์',
      detail: `${method === 'cash' ? 'เงินสด' : 'PromptPay'}${deduct > 0 ? ` (ลด -฿${deduct})` : ''}`,
    };

    if (isLiveApiConnected()) {
      try {
        await postPayOrder({
          order_id: orderId,
          payment_method: method,
          discount_amount: discountAmount > 0 ? discountAmount : undefined,
          staff_pin: staffUser?.pin,
        });
        setServerDisconnected(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ';
        setOrders(prevOrders);
        if (/fetch|network|403|failed/i.test(msg)) setServerDisconnected(msg);
        showToast(`ปิดบิลไม่สำเร็จ (ย้อนกลับบิลเดิมแล้ว): ${msg}`);
        return false;
      }
    }

    saveOrderMeta(orderId, {
      paid_by: paidBy,
      paid_at: now,
      ...(deduct > 0 ? { discount_amount: deduct } : {}),
      audit_trail: [...(targetOrder?.audit_trail || []), entry],
    });
    setOrders((prev) =>
      prev.map((o) => {
        if (o.order_id === orderId) {
          const d = Math.min(o.total_price, Math.max(0, discountAmount));
          return {
            ...o,
            total_price: Math.max(0, o.total_price - d),
            discount_amount: d > 0 ? d : o.discount_amount,
            payment_status: 'paid',
            payment_method: method,
            paid_by: paidBy,
            paid_at: now,
            audit_trail: [...(o.audit_trail || []), entry],
            status: o.status === 'ready' ? 'completed' : o.status,
          };
        }
        return o;
      })
    );
    if (targetOrder) {
      const remainingUnpaid = orders.filter(
        (o) =>
          o.order_id !== orderId &&
          o.table_no === targetOrder.table_no &&
          o.payment_status === 'unpaid' &&
          o.status !== 'cancelled'
      );
      if (remainingUnpaid.length === 0) {
        handleCancelBillRequest(targetOrder.table_no, true);
      }
    }
    showToast(`ปิดบิลคิวเรียบร้อย (${method === 'cash' ? 'เงินสด' : 'PromptPay'})`);
    return true;
  };

  const handleToggleMenu = async (menuId: string, isAvailable: boolean) => {
    setMenus((prev) => prev.map((m) => (m.menu_id === menuId ? { ...m, is_available: isAvailable } : m)));
    setExtraMenus((prev) => {
      const next = prev.map((m) => (m.menu_id === menuId ? { ...m, is_available: isAvailable } : m));
      localStorage.setItem(STORAGE_KEY_EXTRA_MENUS, JSON.stringify(next));
      return next;
    });
    if (isLiveApiConnected() && menus.some((m) => m.menu_id === menuId)) {
      await postToggleMenu(menuId, isAvailable, staffUser?.pin || '1111');
    }
    showToast(isAvailable ? 'เปิดขายเมนูแล้ว' : 'ปิดสถานะเมนู (หมดชั่วคราว)');
  };

  const handleToggleOption = async (optionId: string, isAvailable: boolean) => {
    setOptions((prev) => prev.map((o) => (o.option_id === optionId ? { ...o, is_available: isAvailable } : o)));
    if (isLiveApiConnected()) {
      await postToggleOption(optionId, isAvailable, staffUser?.pin || '3333');
    }
    showToast(isAvailable ? 'อัปเดตวัตถุดิบ: มีของพร้อมขาย' : 'อัปเดตวัตถุดิบ: ของหมด (86 Mode)');
  };

  const handleChangeBusyMode = async (mode: BusyMode) => {
    setBusyMode(mode);
    localStorage.setItem(STORAGE_KEY_BUSY_MODE, mode);
    if (isLiveApiConnected()) {
      postSetBusyMode(mode, staffUser?.pin || '3333').catch(() => {});
    }
    showToast(
      mode === 'normal'
        ? 'เปิดรับออเดอร์ปกติแล้ว'
        : mode === 'busy'
        ? 'ตั้งสถานะหน้าร้านยุ่ง (+20 นาที)'
        : 'พักรับออเดอร์กลับบ้านชั่วคราวแล้ว'
    );
  };

  const handleOpenTableCode = (tableId: string) => {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    setTableCodes((prev) => {
      const next = { ...prev, [tableId]: code };
      localStorage.setItem(STORAGE_KEY_TABLE_CODES, JSON.stringify(next));
      return next;
    });
    showToast(`เปิดโต๊ะ ${tableId} แล้ว · รหัสเปิดโต๊ะ: ${code}`);
  };

  const handleToggleRequireTableCode = () => {
    setRequireTableCode((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEY_REQ_TABLE_CODE, next ? '1' : '0');
      postSetSecuritySetting('require_table_code', next, staffUser?.pin);
      showToast(next ? 'เปิดระบบรหัสเปิดโต๊ะ 4 หลักแล้ว' : 'ปิดระบบรหัสเปิดโต๊ะแล้ว');
      return next;
    });
  };

  const handleToggleRequirePrepayTakeaway = () => {
    setRequirePrepayTakeaway((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEY_REQ_PREPAY, next ? '1' : '0');
      postSetSecuritySetting('require_prepay_takeaway', next, staffUser?.pin);
      showToast(next ? 'เปิดโหมดโอนก่อนปรุง (กลับบ้าน) แล้ว' : 'ปิดโหมดโอนก่อนปรุงแล้ว');
      return next;
    });
  };

  const handleToggleRequireAdminVoidAfterCook = () => {
    setRequireAdminVoidAfterCook((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEY_REQ_ADMIN_VOID, next ? '1' : '0');
      postSetSecuritySetting('require_admin_void_after_cook', next, staffUser?.pin);
      showToast(
        next
          ? 'เปิดบังคับใช้ PIN เจ้าของร้านเมื่อ Void หลังเริ่มปรุงแล้ว'
          : 'ปิดการบังคับใช้ PIN เจ้าของร้านเมื่อ Void หลังปรุงแล้ว'
      );
      return next;
    });
  };

  const handleAddMenu = (newMenu: MenuItem) => {
    setExtraMenus((prev) => {
      const next = [...prev, newMenu];
      localStorage.setItem(STORAGE_KEY_EXTRA_MENUS, JSON.stringify(next));
      return next;
    });
    showToast(`เพิ่มเมนู "${newMenu.name}" เรียบร้อย`);
  };

  const handleToggleCombo = (comboId: string) => {
    setDisabledComboIds((prev) => {
      const next = prev.includes(comboId) ? prev.filter((id) => id !== comboId) : [...prev, comboId];
      localStorage.setItem(STORAGE_KEY_COMBO_OFF, JSON.stringify(next));
      return next;
    });
    showToast('อัปเดตสถานะโปรเซ็ตเรียบร้อย');
  };

  const handleSimulateSangChillOrder = async () => {
    const sampleMenu = allMenus[0] || SEED_MENUS[0];
    await handleCreateOrder(
      'SANGCHILL',
      [
        {
          menu_id: sampleMenu.menu_id,
          menu_name: sampleMenu.name,
          selected_options: ['พิเศษ', 'หมูกรอบ', 'ไข่ดาว'],
          note: 'ออเดอร์จากแอป สั่งชิล',
          qty: 1,
          unit_price: sampleMenu.base_price + 35,
          subtotal: sampleMenu.base_price + 35,
        },
      ],
      'sangchill'
    );
  };

  const handleLockKiosk = () => {
    setKioskLocked(true);
    localStorage.setItem(STORAGE_KEY_KIOSK, '1');
    showToast('ล็อกหน้าจอนี้แล้ว (กดไอคอนแม่กุญแจมุมขวาล่างเพื่อปลดล็อก)');
  };

  const handleUnlockKioskRequest = () => {
    setPinPrompt({
      title: 'ปลดล็อกหน้าจอ Kiosk',
      allowedRoles: ['admin', 'cashier', 'kitchen'],
      onGranted: (user) => {
        setStaffUser(user);
        sessionStorage.setItem(STORAGE_KEY_STAFF, JSON.stringify(user));
        setKioskLocked(false);
        localStorage.removeItem(STORAGE_KEY_KIOSK);
        setPinPrompt(null);
        showToast('ปลดล็อกหน้าจอเรียบร้อย');
      },
    });
  };

  const needsAdminAuth = role === 'admin' && staffUser?.role !== 'admin';
  const needsCashierAuth =
    role === 'cashier' && !(staffUser?.role === 'admin' || staffUser?.role === 'cashier');

  const isDarkKds = role === 'kitchen' || role === 'queue';
  const kitchenBadgeCount = orders.filter((o) => o.status === 'pending' || o.status === 'cooking').length;
  const hideTopBar = initial.isQrTableLink || standaloneTvMode || kioskLocked;

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors ${
        isDarkKds ? 'bg-[#11100F] text-[#F5F1EB]' : 'bg-[#F8F5F0] text-[#1A1715]'
      }`}
    >
      {/* Top Staff Switcher Bar */}
      {!hideTopBar && (
        <header
          className={`sticky top-0 z-30 backdrop-blur border-b ${
            isDarkKds ? 'bg-[#181614]/95 border-[#2E2A26]' : 'bg-white/95 border-[#E7E0D6]'
          }`}
        >
          <div className="max-w-7xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="w-8 h-8 rounded-full bg-[#1A1715] flex items-center justify-center border border-[#C6A26B]/60">
                <span className="font-serif-lux text-xs text-[#DFC08D] font-bold">SQ</span>
              </div>
              <div className="leading-tight hidden md:block">
                <div className="font-serif-lux font-bold text-sm tracking-wide">SANGQ · สั่งคิว</div>
                <div className={`text-[11px] ${isDarkKds ? 'text-[#9E968C]' : 'text-[#756C63]'}`}>
                  {staffUser ? `${staffUser.name} · ` : ''}
                  {isLiveApiConnected() ? 'Live Sheets' : 'Demo'}
                </div>
              </div>
            </div>

            <nav
              className={`flex items-center gap-1 p-1 rounded-full border overflow-x-auto no-scrollbar ${
                isDarkKds ? 'bg-[#11100F] border-[#2E2A26]' : 'bg-[#F2EDE4] border-[#E7E0D6]'
              }`}
            >
              {(
                [
                  { id: 'customer', label: 'ลูกค้า (มือถือ)' },
                  { id: 'kitchen', label: 'ครัว (iPad มืด)', badge: kitchenBadgeCount },
                  { id: 'queue', label: 'จอทีวีคิว (TV)' },
                  { id: 'cashier', label: 'แคชเชียร์ (iPad)', badge: Object.keys(billRequests).length + Object.keys(serviceRequests).length + Object.keys(runnerCalls).length },
                  { id: 'admin', label: 'เจ้าของร้าน (PC)' },
                ] as { id: RoleView; label: string; badge?: number }[]
              ).map((tab) => {
                const active = role === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectRole(tab.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 pressable ${
                      active
                        ? isDarkKds
                          ? 'bg-[#E5C99B] text-[#1A1715]'
                          : 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                        : isDarkKds
                        ? 'text-[#9E968C] hover:text-white'
                        : 'text-[#756C63] hover:text-[#1A1715]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.badge !== undefined && tab.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[11px] tabular bg-[#9A6F38] text-white">
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-1.5 shrink-0">
              {(role === 'kitchen' || role === 'queue' || role === 'cashier') && (
                <button
                  type="button"
                  onClick={handleLockKiosk}
                  title="ล็อกหน้าจอนี้ (Kiosk Mode)"
                  className={`p-2 rounded-full border pressable ${
                    isDarkKds
                      ? 'bg-[#1C1A18] border-[#2E2A26] text-[#E5C99B]'
                      : 'bg-[#FAF8F4] border-[#E7E0D6] text-[#756C63]'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                </button>
              )}
              {staffUser && (
                <button
                  type="button"
                  onClick={() => {
                    setStaffUser(null);
                    sessionStorage.removeItem(STORAGE_KEY_STAFF);
                    applyRole('customer');
                    showToast('ออกจากระบบพนักงานแล้ว');
                  }}
                  title="ออกจากระบบพนักงาน"
                  className={`p-2 rounded-full border pressable ${
                    isDarkKds
                      ? 'bg-[#1C1A18] border-[#2E2A26] text-[#9E968C]'
                      : 'bg-[#FAF8F4] border-[#E7E0D6] text-[#756C63]'
                  }`}
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {/* PWA Install Prompt */}
      {!standaloneTvMode && !kioskLocked && <InstallAppPrompt isDark={isDarkKds} />}

      {/* Main Content */}
      <main className={`flex-1 w-full mx-auto ${hideTopBar ? 'p-2 sm:p-4' : 'px-3 sm:px-5 py-5'}`}>
        {failedOrders.length > 0 && (
          <div className="max-w-xl mx-auto mb-3 space-y-2">
            {failedOrders.map((failed) => (
              <div
                key={failed.id}
                className="rounded-2xl bg-red-50 border-2 border-red-400 p-3.5 shadow-md text-red-950 flex flex-wrap items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="text-xs min-w-0">
                    <div className="font-bold">ส่งออเดอร์เข้าครัวไม่สำเร็จ (โปรดกดส่งซ้ำ)</div>
                    <div className="text-[11px] text-red-800 truncate">
                      {failed.items.map((i) => `${i.qty}×${i.menu_name}`).join(', ')} · {failed.errorMessage}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setFailedOrders((prev) => prev.filter((x) => x.id !== failed.id));
                      void handleCreateOrder(
                        failed.tableNo,
                        failed.items,
                        failed.channelOverride,
                        failed.meta,
                        failed.clientRequestId
                      );
                    }}
                    className="px-3 py-1.5 rounded-xl bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold flex items-center gap-1 pressable"
                  >
                    <RotateCcw className="w-3 h-3" />
                    ส่งอีกครั้ง
                  </button>
                  <button
                    type="button"
                    onClick={() => setFailedOrders((prev) => prev.filter((x) => x.id !== failed.id))}
                    className="p-1.5 rounded-lg text-red-700 hover:bg-red-100"
                    aria-label="ปิดแจ้งเตือน"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {isInitialLoading ? (
          <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-12 h-12 rounded-full bg-[#1A1715] border border-[#C6A26B]/70 flex items-center justify-center animate-pulse">
              <span className="font-serif-lux text-base font-bold text-[#E5C99B]">SQ</span>
            </div>
            <div className="text-xs font-medium text-[#756C63]">กำลังซิงค์เมนูและคิวล่าสุด...</div>
          </div>
        ) : needsAdminAuth || needsCashierAuth ? (
          <div className="min-h-[60vh] flex flex-col items-center justify-center p-4">
            <div className="bg-white border border-[#E7E0D6] rounded-3xl p-8 max-w-sm w-full text-center space-y-4 shadow-sm text-[#1A1715]">
              <div className="w-12 h-12 mx-auto rounded-full bg-[#1A1715] text-[#E5C99B] flex items-center justify-center">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-serif-lux text-xl font-bold">
                  {needsAdminAuth ? 'พื้นที่สำหรับเจ้าของร้าน' : 'พื้นที่สำหรับแคชเชียร์ (POS)'}
                </h2>
                {needsAdminAuth && pendingPairRequest ? (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 mt-2 font-semibold">
                    🔗 คำขอเชื่อมต่อ 1 คลิกจากตลาดสั่งชิล ({pendingPairRequest.pairShopName || 'SangChill'}) — กรุณากรอก PIN เจ้าของร้านเพื่อยืนยัน
                  </p>
                ) : (
                  <p className="text-xs text-[#756C63] mt-1">กรุณายืนยันรหัส PIN พนักงาน 4 หลักก่อนเข้าใช้งาน</p>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectRole(role)}
                  className="w-full py-3 rounded-xl bg-[#1A1715] text-[#E5C99B] text-xs font-bold pressable"
                >
                  กรอกรหัส PIN เข้าสู่ระบบ
                </button>
                <button
                  type="button"
                  onClick={() => applyRole('customer')}
                  className="w-full py-2.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs font-semibold text-[#756C63] pressable"
                >
                  กลับหน้าสั่งอาหารลูกค้า
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {serverDisconnected && isLiveApiConnected() && (
              <div className="mb-4 rounded-2xl bg-red-600 text-white px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs sm:text-sm font-bold">
                  ⚠️ เชื่อมต่อเซิร์ฟเวอร์ร้านไม่ได้ — ปิดการเปลี่ยนสถานะและปิดบิลชั่วคราว ({serverDisconnected})
                </div>
                <button
                  type="button"
                  onClick={() => syncFromServer()}
                  className="px-3.5 py-1.5 rounded-xl bg-white text-red-700 text-xs font-extrabold hover:bg-red-50 pressable shrink-0"
                >
                  ลองเชื่อมใหม่
                </button>
              </div>
            )}
            <Suspense fallback={<div className="py-16 text-center text-sm text-[#756C63]">กำลังโหลดหน้าจอ...</div>}>
            {role === 'customer' && (
              <CustomerView
                menus={allMenus}
                combos={combos}
                options={options}
                tables={tables}
                orders={orders}
                settings={settings}
                activeTable={activeTable}
                avgPrepMin={avgPrepMin}
                busyMode={busyMode}
                requireTableCode={requireTableCode}
                requirePrepayTakeaway={requirePrepayTakeaway}
                tableCodes={tableCodes}
                tableMeta={tableMeta}
                billRequests={billRequests}
                serviceRequests={serviceRequests}
                rushOrderIds={rushOrderIds}
                isSangChillSource={initial.isSangChillSource}
                onChangeTable={setActiveTable}
                onSubmitOrder={handleCreateOrder}
                onCancelPendingOrder={async (id) => {
                  await handleVoidOrder(id, 'ลูกค้ายกเลิกเองก่อนเริ่มปรุง', true);
                }}
                onRequestCheckBill={handleRequestCheckBill}
                onCancelBillRequest={handleCancelBillRequest}
                onRequestService={handleRequestService}
                onCancelServiceRequest={handleCancelServiceRequest}
                isSubmitting={false}
              />
            )}
            {role === 'kitchen' && (
              <KitchenView
                orders={orders}
                menus={allMenus}
                options={options}
                tables={tables}
                busyMode={busyMode}
                avgPrepMin={avgPrepMin}
                billRequests={billRequests}
                runnerCalls={runnerCalls}
                rushOrderIds={rushOrderIds}
                serverDisconnected={serverDisconnected}
                busyOrderIds={busyOrderIds}
                onChangeBusyMode={handleChangeBusyMode}
                onToggleMenu={handleToggleMenu}
                onToggleOption={handleToggleOption}
                onToggleOrderItemDone={handleToggleOrderItemDone}
                onMarkOrderItemsDone={handleMarkOrderItemsDone}
                onUpdateStatus={handleUpdateOrderStatus}
                onToggleRushOrder={handleToggleRushOrder}
                onCallRunner={handleCallRunner}
              />
            )}
            {role === 'queue' && (
              <QueueBoardView
                orders={orders}
                tables={tables}
                settings={settings}
                avgPrepMin={avgPrepMin}
                rushOrderIds={rushOrderIds}
                recallSignal={recallSignal}
              />
            )}
            {role === 'cashier' && (
              <CashierView
                menus={allMenus}
                options={options}
                tables={tables}
                tableMeta={tableMeta}
                orders={orders}
                settings={settings}
                tableCodes={tableCodes}
                billRequests={billRequests}
                serviceRequests={serviceRequests}
                runnerCalls={runnerCalls}
                rushOrderIds={rushOrderIds}
                serverDisconnected={serverDisconnected}
                onOpenTableCode={handleOpenTableCode}
                onUpdateTableMeta={handleUpdateTableMeta}
                onSaveTables={handleSaveTables}
                onWalkInOrder={handleCreateOrder}
                onPayTable={handlePayTable}
                onPaySingleOrder={handlePaySingleOrder}
                onVoidOrder={(id, reason) => handleVoidOrder(id, reason, false)}
                onPartialVoidItem={handlePartialVoidItem}
                onRestoreVoidOrder={handleRestoreVoidOrder}
                onChangePaymentMethod={handleChangePaymentMethod}
                requireAdminVoidAfterCook={requireAdminVoidAfterCook}
                onMoveOrMergeTable={handleMoveOrMergeTable}
                onRecallQueue={handleRecallQueue}
                onDismissBillRequest={handleCancelBillRequest}
                onDismissServiceRequest={handleCancelServiceRequest}
                onDismissRunnerCall={handleDismissRunnerCall}
                onUpdateOrderStatus={handleUpdateOrderStatus}
                staffPin={staffUser?.pin}
              />
            )}
            {role === 'admin' && (
              <AdminView
                menus={allMenus}
                combos={combos}
                options={options}
                orders={orders}
                tables={tables}
                tableMeta={tableMeta}
                settings={settings}
                avgPrepMin={avgPrepMin}
                billRequests={billRequests}
                serviceRequests={serviceRequests}
                runnerCalls={runnerCalls}
                rushOrderIds={rushOrderIds}
                requireTableCode={requireTableCode}
                requirePrepayTakeaway={requirePrepayTakeaway}
                requireAdminVoidAfterCook={requireAdminVoidAfterCook}
                onToggleRequireTableCode={handleToggleRequireTableCode}
                onToggleRequirePrepayTakeaway={handleToggleRequirePrepayTakeaway}
                onToggleRequireAdminVoidAfterCook={handleToggleRequireAdminVoidAfterCook}
                onRestoreVoidOrder={handleRestoreVoidOrder}
                onChangePaymentMethod={handleChangePaymentMethod}
                onVoidOrder={(id, reason) => handleVoidOrder(id, reason, false)}
                onToggleMenu={handleToggleMenu}
                onToggleOption={handleToggleOption}
                onAddMenu={handleAddMenu}
                onToggleCombo={handleToggleCombo}
                onSimulateSangChillOrder={handleSimulateSangChillOrder}
                onReconnectApi={syncFromServer}
                staffPin={staffUser?.pin}
                pendingPairRequest={pendingPairRequest}
                onClearPendingPair={() => setPendingPairRequest(null)}
              />
            )}
            </Suspense>
          </>
        )}
      </main>

      {/* Subtle Corner Unlock Button */}
      {(kioskLocked || standaloneTvMode) && (
        <button
          type="button"
          onClick={() => {
            if (kioskLocked) handleUnlockKioskRequest();
            else setStandaloneTvMode(false);
          }}
          title={kioskLocked ? 'ปลดล็อกหน้าจอ (ต้องใช้ PIN)' : 'แสดงแถบเมนูพนักงาน'}
          className="fixed bottom-4 right-4 z-40 p-2.5 rounded-full bg-black/45 hover:bg-black/75 text-[#E5C99B] border border-[#C6A26B]/40 backdrop-blur-sm pressable"
        >
          <Unlock className="w-4 h-4" />
        </button>
      )}

      {pinPrompt && (
        <PinLockModal
          title={pinPrompt.title}
          subtitle={pinPrompt.subtitle}
          allowedRoles={pinPrompt.allowedRoles}
          onSuccess={pinPrompt.onGranted}
          onClose={() => {
            const onCancel = pinPrompt.onCancel;
            setPinPrompt(null);
            onCancel?.();
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-4 z-50 bg-[#1A1715] text-[#FAF7F2] border border-[#C6A26B]/50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

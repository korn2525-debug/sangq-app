import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, LogOut, Unlock } from 'lucide-react';
import type {
  ComboSet,
  MenuItem,
  OptionItem,
  Order,
  OrderChannel,
  OrderItem,
  OrderStatus,
  RoleView,
  ShopSettings,
  StaffUser,
} from './types';
import { SEED_COMBOS, SEED_MENUS, SEED_OPTIONS, SEED_ORDERS, SEED_SETTINGS, SEED_TABLES } from './data/seedData';
import {
  fetchMenuData,
  fetchOrders,
  isLiveApiConnected,
  postCreateOrder,
  postPayOrder,
  postToggleMenu,
  postToggleOption,
  postUpdateOrderStatus,
} from './services/api';
import { CustomerView } from './components/CustomerView';
import { KitchenView } from './components/KitchenView';
import { CashierView } from './components/CashierView';
import { AdminView } from './components/AdminView';
import { QueueBoardView } from './components/QueueBoardView';
import { InstallAppPrompt } from './components/InstallAppPrompt';
import { PinLockModal } from './components/PinLockModal';

const VALID_ROLES: RoleView[] = ['customer', 'kitchen', 'cashier', 'admin', 'queue'];
const STORAGE_KEY_ROLE = 'sangq_last_role';
const STORAGE_KEY_KIOSK = 'sangq_kiosk_locked';
const STORAGE_KEY_STAFF = 'sangq_staff_session';

function getInitialQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const table = params.get('table');
  const source = params.get('source');
  const roleParam = params.get('role') as RoleView | null;
  const isSangChillSource = source === 'sangchill';
  const isQrTableLink = (Boolean(table) || isSangChillSource) && !roleParam;
  const isStandaloneTv = roleParam === 'queue';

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
    table: table || (isSangChillSource ? 'TAKEAWAY' : 'T2'),
    role: resolvedRole,
    isQrTableLink,
    isStandaloneTv,
    isSangChillSource,
  };
}

export default function App() {
  const initial = getInitialQueryParams();
  const [role, setRole] = useState<RoleView>(initial.role);
  const [activeTable, setActiveTable] = useState<string>(initial.table);
  const [menus, setMenus] = useState<MenuItem[]>(SEED_MENUS);
  const [combos, setCombos] = useState<ComboSet[]>(SEED_COMBOS);
  const [options, setOptions] = useState<OptionItem[]>(SEED_OPTIONS);
  const [settings, setSettings] = useState<ShopSettings>(SEED_SETTINGS);
  const [orders, setOrders] = useState<Order[]>(SEED_ORDERS);
  const [queueCounter, setQueueCounter] = useState<number>(3);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [toast, setToast] = useState<string>('');
  const [recallSignal, setRecallSignal] = useState<{
    queue_no: string;
    order_type: OrderChannel;
    table_no: string;
    ts: number;
  } | null>(null);

  // Phase 1: PIN Auth + Kiosk Device Lock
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
    allowedRoles: Array<'admin' | 'cashier' | 'kitchen'>;
    onGranted: (user: StaffUser) => void;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? '' : curr)), 3200);
  }, []);

  const applyRole = useCallback((nextRole: RoleView) => {
    setRole(nextRole);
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

  // Sync live data from Google Apps Script
  const syncFromServer = useCallback(async () => {
    if (!isLiveApiConnected()) return;
    try {
      const [menuRes, liveOrders] = await Promise.all([fetchMenuData(), fetchOrders('all')]);
      setMenus(menuRes.menus);
      setOptions(menuRes.options);
      setSettings((prev) => ({ ...prev, ...menuRes.settings }));
      setOrders((prev) => {
        // Preserve local prep timestamps & void metadata when merging fresh server orders
        const localMap = new Map(prev.map((o) => [o.order_id, o]));
        return liveOrders.map((lo) => {
          const old = localMap.get(lo.order_id);
          return old
            ? {
                ...lo,
                cooking_started_ms: old.cooking_started_ms,
                ready_ms: old.ready_ms,
                void_reason: old.void_reason,
                void_by: old.void_by,
                paid_by: old.paid_by,
              }
            : lo;
        });
      });
    } catch (err) {
      showToast('เชื่อมต่อ Apps Script ไม่สำเร็จ: ' + (err instanceof Error ? err.message : 'Unknown error'));
    }
  }, [showToast]);

  useEffect(() => {
    syncFromServer();
  }, [syncFromServer]);

  useEffect(() => {
    if (!isLiveApiConnected()) return;
    const interval = setInterval(() => {
      syncFromServer();
    }, 8000);
    return () => clearInterval(interval);
  }, [syncFromServer]);

  // Real average kitchen prep time (synced to Customer + TV + Owner!)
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
    channelOverride?: OrderChannel
  ) => {
    setIsSubmitting(true);
    try {
      const orderType: OrderChannel =
        channelOverride || (tableNo === 'TAKEAWAY' ? 'takeaway' : 'dine_in');
      if (isLiveApiConnected()) {
        const created = await postCreateOrder({ table_no: tableNo, order_type: orderType, items });
        showToast(`ส่งคิว ${created.queue_no} เข้าครัวเรียบร้อย!`);
        await syncFromServer();
      } else {
        const qNo = 'Q-' + String(queueCounter).padStart(3, '0');
        setQueueCounter((n) => n + 1);
        const total = items.reduce((s, i) => s + i.subtotal, 0);
        const newOrder: Order = {
          order_id: 'ORD-' + Date.now(),
          queue_no: qNo,
          table_no: tableNo,
          order_type: orderType,
          status: 'pending',
          total_price: total,
          payment_method: '',
          payment_status: 'unpaid',
          created_at: new Date().toISOString(),
          created_ms: Date.now(),
          items,
        };
        setOrders((prev) => [...prev, newOrder]);
        showToast(`ส่งคิว ${qNo} เข้าครัวแล้ว!`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, status: OrderStatus) => {
    const now = Date.now();
    setOrders((prev) =>
      prev.map((o) => {
        if (o.order_id !== orderId) return o;
        return {
          ...o,
          status,
          cooking_started_ms: status === 'cooking' ? now : o.cooking_started_ms,
          ready_ms: status === 'ready' ? now : o.ready_ms,
        };
      })
    );
    if (isLiveApiConnected()) {
      await postUpdateOrderStatus(orderId, status);
    }
    showToast('อัปเดตสถานะคิวเรียบร้อย');
  };

  const handleVoidOrder = async (orderId: string, reason: string) => {
    setOrders((prev) =>
      prev.map((o) =>
        o.order_id === orderId
          ? { ...o, status: 'cancelled', void_reason: reason, void_by: staffUser?.name || 'ลูกค้า/พนักงาน' }
          : o
      )
    );
    if (isLiveApiConnected()) {
      await postUpdateOrderStatus(orderId, 'cancelled');
    }
    showToast(`ยกเลิกออเดอร์แล้ว (${reason})`);
  };

  const handleMoveOrMergeTable = async (fromTable: string, toTable: string) => {
    setOrders((prev) =>
      prev.map((o) =>
        o.table_no === fromTable && o.payment_status === 'unpaid' && o.order_type === 'dine_in'
          ? { ...o, table_no: toTable }
          : o
      )
    );
    showToast(`ย้าย/รวมบิลจาก ${fromTable} ไป ${toTable} เรียบร้อย`);
  };

  const handleRecallQueue = (order: Order) => {
    const payload = {
      queue_no: order.queue_no,
      order_type: order.order_type,
      table_no: order.table_no,
      ts: Date.now(),
    };
    setRecallSignal(payload);
    localStorage.setItem('sangq_recall_signal', JSON.stringify(payload));
    showToast(`ส่งเสียงเรียกคิว ${order.queue_no} ไปยังจอทีวีแล้ว!`);
  };

  const handlePayTable = async (tableNo: string, method: 'cash' | 'transfer') => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.table_no === tableNo && o.payment_status === 'unpaid') {
          return {
            ...o,
            payment_status: 'paid',
            payment_method: method,
            paid_by: staffUser?.name,
            status: o.status === 'ready' ? 'completed' : o.status,
          };
        }
        return o;
      })
    );
    if (isLiveApiConnected()) {
      await postPayOrder({ table_no: tableNo, payment_method: method });
    }
    showToast(`ปิดบิลโต๊ะเรียบร้อย (${method === 'cash' ? 'เงินสด' : 'PromptPay'})`);
  };

  const handlePaySingleOrder = async (orderId: string, method: 'cash' | 'transfer') => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.order_id === orderId) {
          return {
            ...o,
            payment_status: 'paid',
            payment_method: method,
            paid_by: staffUser?.name,
            status: o.status === 'ready' ? 'completed' : o.status,
          };
        }
        return o;
      })
    );
    if (isLiveApiConnected()) {
      await postPayOrder({ order_id: orderId, payment_method: method });
    }
    showToast(`ปิดบิลคิวกลับบ้านเรียบร้อย (${method === 'cash' ? 'เงินสด' : 'PromptPay'})`);
  };

  const handleToggleMenu = async (menuId: string, isAvailable: boolean) => {
    setMenus((prev) => prev.map((m) => (m.menu_id === menuId ? { ...m, is_available: isAvailable } : m)));
    if (isLiveApiConnected()) {
      await postToggleMenu(menuId, isAvailable);
    }
    showToast(isAvailable ? 'เปิดขายเมนูแล้ว' : 'ปิดสถานะเมนู (หมดชั่วคราว)');
  };

  const handleToggleOption = async (optionId: string, isAvailable: boolean) => {
    setOptions((prev) => prev.map((o) => (o.option_id === optionId ? { ...o, is_available: isAvailable } : o)));
    if (isLiveApiConnected()) {
      await postToggleOption(optionId, isAvailable);
    }
    showToast(isAvailable ? 'อัปเดตวัตถุดิบ: มีของพร้อมขาย' : 'อัปเดตวัตถุดิบ: ของหมด (86 Mode)');
  };

  const handleAddMenu = (newMenu: MenuItem) => {
    setMenus((prev) => [...prev, newMenu]);
    showToast(`เพิ่มเมนู "${newMenu.name}" เรียบร้อย`);
  };

  const handleToggleCombo = (comboId: string) => {
    setCombos((prev) => prev.map((c) => (c.combo_id === comboId ? { ...c, is_active: !c.is_active } : c)));
    showToast('อัปเดตสถานะโปรเซ็ตเรียบร้อย');
  };

  const handleSimulateSangChillOrder = async () => {
    const sampleMenu = menus[0] || SEED_MENUS[0];
    await handleCreateOrder(
      'TAKEAWAY',
      [
        {
          menu_id: sampleMenu.menu_id,
          menu_name: sampleMenu.name,
          selected_options: ['พิเศษ', 'หมูกรอบ', 'ไข่เป็ดดาว'],
          note: 'ออเดอร์จากแอป สั่งชิล',
          qty: 1,
          unit_price: sampleMenu.base_price + 45,
          subtotal: sampleMenu.base_price + 45,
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

  const isDarkKds = role === 'kitchen' || role === 'queue';
  const kitchenBadgeCount = orders.filter((o) => o.status === 'pending' || o.status === 'cooking').length;
  const hideTopBar = initial.isQrTableLink || initial.isStandaloneTv || kioskLocked;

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
                  { id: 'cashier', label: 'แคชเชียร์ (iPad)' },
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
      {!initial.isStandaloneTv && !kioskLocked && <InstallAppPrompt isDark={isDarkKds} />}

      {/* Main Content */}
      <main className={`flex-1 w-full mx-auto ${hideTopBar ? 'p-2 sm:p-4' : 'px-3 sm:px-5 py-5'}`}>
        {role === 'customer' && (
          <CustomerView
            menus={menus}
            combos={combos}
            options={options}
            tables={SEED_TABLES}
            orders={orders}
            settings={settings}
            activeTable={activeTable}
            avgPrepMin={avgPrepMin}
            isSangChillSource={initial.isSangChillSource}
            onChangeTable={setActiveTable}
            onSubmitOrder={handleCreateOrder}
            onCancelPendingOrder={(id) => handleVoidOrder(id, 'ลูกค้ายกเลิกเองก่อนเริ่มปรุง')}
            isSubmitting={isSubmitting}
          />
        )}
        {role === 'kitchen' && (
          <KitchenView orders={orders} tables={SEED_TABLES} onUpdateStatus={handleUpdateOrderStatus} />
        )}
        {role === 'queue' && (
          <QueueBoardView
            orders={orders}
            tables={SEED_TABLES}
            settings={settings}
            avgPrepMin={avgPrepMin}
            recallSignal={recallSignal}
          />
        )}
        {role === 'cashier' && (
          <CashierView
            menus={menus}
            options={options}
            tables={SEED_TABLES}
            orders={orders}
            settings={settings}
            onWalkInOrder={handleCreateOrder}
            onPayTable={handlePayTable}
            onPaySingleOrder={handlePaySingleOrder}
            onVoidOrder={handleVoidOrder}
            onMoveOrMergeTable={handleMoveOrMergeTable}
            onRecallQueue={handleRecallQueue}
          />
        )}
        {role === 'admin' && (
          <AdminView
            menus={menus}
            combos={combos}
            options={options}
            orders={orders}
            tables={SEED_TABLES}
            avgPrepMin={avgPrepMin}
            onToggleMenu={handleToggleMenu}
            onToggleOption={handleToggleOption}
            onAddMenu={handleAddMenu}
            onToggleCombo={handleToggleCombo}
            onSimulateSangChillOrder={handleSimulateSangChillOrder}
            onReconnectApi={syncFromServer}
          />
        )}
      </main>

      {/* Subtle Corner Unlock Button when Kiosk Locked */}
      {kioskLocked && (
        <button
          type="button"
          onClick={handleUnlockKioskRequest}
          title="ปลดล็อกหน้าจอ (ต้องใช้ PIN)"
          className="fixed bottom-4 right-4 z-40 p-2.5 rounded-full bg-black/40 hover:bg-black/70 text-[#E5C99B] border border-[#C6A26B]/40 backdrop-blur-sm pressable"
        >
          <Unlock className="w-4 h-4" />
        </button>
      )}

      {/* PIN Modal */}
      {pinPrompt && (
        <PinLockModal
          title={pinPrompt.title}
          allowedRoles={pinPrompt.allowedRoles}
          onSuccess={pinPrompt.onGranted}
          onClose={() => setPinPrompt(null)}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed top-16 right-4 z-50 bg-[#1A1715] text-[#FAF7F2] border border-[#C6A26B]/40 px-4 py-2.5 rounded-xl text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

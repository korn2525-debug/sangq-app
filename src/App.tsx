import { useCallback, useEffect, useState } from 'react';
import type { MenuItem, OptionItem, Order, OrderItem, OrderStatus, RoleView, ShopSettings } from './types';
import { SEED_MENUS, SEED_OPTIONS, SEED_ORDERS, SEED_SETTINGS, SEED_TABLES } from './data/seedData';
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

const VALID_ROLES: RoleView[] = ['customer', 'kitchen', 'cashier', 'admin', 'queue'];
const STORAGE_KEY_ROLE = 'sangq_last_role';

function getInitialQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const table = params.get('table');
  const roleParam = params.get('role') as RoleView | null;
  const isQrTableLink = Boolean(table) && !roleParam;
  const isStandaloneTv = roleParam === 'queue';

  // Priority: 1) Customer table QR link -> customer, 2) ?role= in URL, 3) saved role in localStorage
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
    table: table || 'T2',
    role: resolvedRole,
    isQrTableLink,
    isStandaloneTv,
  };
}

export default function App() {
  const initial = getInitialQueryParams();
  const [role, setRole] = useState<RoleView>(initial.role);
  const [activeTable, setActiveTable] = useState<string>(initial.table);
  const [menus, setMenus] = useState<MenuItem[]>(SEED_MENUS);
  const [options, setOptions] = useState<OptionItem[]>(SEED_OPTIONS);
  const [settings, setSettings] = useState<ShopSettings>(SEED_SETTINGS);
  const [orders, setOrders] = useState<Order[]>(SEED_ORDERS);
  const [queueCounter, setQueueCounter] = useState<number>(3);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [toast, setToast] = useState<string>('');

  const handleSelectRole = useCallback((nextRole: RoleView) => {
    setRole(nextRole);
    localStorage.setItem(STORAGE_KEY_ROLE, nextRole);
    const url = new URL(window.location.href);
    url.searchParams.delete('table');
    url.searchParams.set('role', nextRole);
    window.history.replaceState({}, '', url.toString());
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? '' : curr)), 3000);
  }, []);

  const syncFromServer = useCallback(async () => {
    if (!isLiveApiConnected()) return;
    try {
      const [menuRes, liveOrders] = await Promise.all([fetchMenuData(), fetchOrders('all')]);
      setMenus(menuRes.menus);
      setOptions(menuRes.options);
      setSettings((prev) => ({ ...prev, ...menuRes.settings }));
      setOrders(liveOrders);
    } catch (err) {
      showToast('เชื่อมต่อ Apps Script ไม่สำเร็จ: ' + (err instanceof Error ? err.message : 'Unknown error'));
    }
  }, [showToast]);

  useEffect(() => {
    syncFromServer();
  }, [syncFromServer]);

  // Auto-poll live orders every 8 seconds when connected to Google Apps Script
  useEffect(() => {
    if (!isLiveApiConnected()) return;
    const interval = setInterval(async () => {
      try {
        const liveOrders = await fetchOrders('all');
        setOrders(liveOrders);
      } catch {
        // Silent retry on next tick
      }
    }, 8000);
    return () => clearInterval(interval);
  }, [role]);

  const handleCreateOrder = async (tableNo: string, items: OrderItem[]) => {
    setIsSubmitting(true);
    try {
      const orderType = tableNo === 'TAKEAWAY' ? 'takeaway' : 'dine_in';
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
    setOrders((prev) => prev.map((o) => (o.order_id === orderId ? { ...o, status } : o)));
    if (isLiveApiConnected()) {
      await postUpdateOrderStatus(orderId, status);
    }
    showToast('อัปเดตสถานะคิวเรียบร้อย');
  };

  const handlePayTable = async (tableNo: string, method: 'cash' | 'transfer') => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.table_no === tableNo && o.payment_status === 'unpaid') {
          return {
            ...o,
            payment_status: 'paid',
            payment_method: method,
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

  const isDarkKds = role === 'kitchen' || role === 'queue';
  const kitchenBadgeCount = orders.filter((o) => o.status === 'pending' || o.status === 'cooking').length;
  const hideTopBar = initial.isQrTableLink || initial.isStandaloneTv;

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors ${
        isDarkKds ? 'bg-[#11100F] text-[#F5F1EB]' : 'bg-[#F8F5F0] text-[#1A1715]'
      }`}
    >
      {/* Top Staff / Role Switcher Bar (Hidden on direct QR table link or standalone TV queue screen) */}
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
                  {isLiveApiConnected() ? 'Live · Google Sheets' : 'Demo Mode'}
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
          </div>
        </header>
      )}

      {/* PWA Mobile Install Banner (Android 1-tap + iOS Safari Guide) */}
      {!initial.isStandaloneTv && <InstallAppPrompt isDark={isDarkKds} />}

      {/* Main Content */}
      <main className={`flex-1 w-full mx-auto ${hideTopBar ? 'p-2 sm:p-4' : 'px-3 sm:px-5 py-5'}`}>
        {role === 'customer' && (
          <CustomerView
            menus={menus}
            options={options}
            tables={SEED_TABLES}
            orders={orders}
            settings={settings}
            activeTable={activeTable}
            onChangeTable={setActiveTable}
            onSubmitOrder={handleCreateOrder}
            isSubmitting={isSubmitting}
          />
        )}
        {role === 'kitchen' && (
          <KitchenView orders={orders} tables={SEED_TABLES} onUpdateStatus={handleUpdateOrderStatus} />
        )}
        {role === 'queue' && (
          <QueueBoardView orders={orders} tables={SEED_TABLES} settings={settings} />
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
          />
        )}
        {role === 'admin' && (
          <AdminView
            menus={menus}
            options={options}
            orders={orders}
            tables={SEED_TABLES}
            onToggleMenu={handleToggleMenu}
            onToggleOption={handleToggleOption}
            onReconnectApi={syncFromServer}
          />
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-16 right-4 z-50 bg-[#1A1715] text-[#FAF7F2] border border-[#C6A26B]/40 px-4 py-2.5 rounded-xl text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

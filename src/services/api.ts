import type { MenuResponse, Order, OrderAuditEntry, OrderItem, OrderStatus, PartnerIntegration } from '../types';
import { SEED_MENUS, SEED_OPTIONS, SEED_SETTINGS } from '../data/seedData';

const STORAGE_KEY_URL = 'khrua_siam_apps_script_url';
const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbzkSt-g2nFLdhgGEvTEWSrChkJ4nlhjiJJr-_576J0kCKIdi8miYf-6i5RQBaeUR-0yWQ/exec';

export function getApiUrl(): string {
  const saved = localStorage.getItem(STORAGE_KEY_URL);
  if (saved && saved.trim()) return saved.trim();
  return (import.meta.env.VITE_APPS_SCRIPT_URL || DEFAULT_APPS_SCRIPT_URL).trim();
}

export function setApiUrl(url: string): void {
  const clean = url.trim();
  if (clean) localStorage.setItem(STORAGE_KEY_URL, clean);
  else localStorage.removeItem(STORAGE_KEY_URL);
}

export function isLiveApiConnected(): boolean {
  return Boolean(getApiUrl());
}

const WATER_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#F2F6FA"/><circle cx="200" cy="150" r="85" fill="#E0EDF8"/><path d="M182 82h36v18l14 24v94a16 16 0 0 1-16 16h-32a16 16 0 0 1-16-16v-94l14-24z" fill="#60A5FA" opacity="0.85"/><rect x="178" y="70" width="44" height="14" rx="4" fill="#2563EB"/><rect x="168" y="148" width="64" height="34" fill="#FFFFFF" opacity="0.85"/></svg>'
  );

const FALLBACK_IMAGES: Record<string, string> = {
  M001: '/images/krapow.jpg',
  M002: '/images/fried-rice.jpg',
  M003: '/images/krapow.jpg',
  M004: '/images/fried-rice.jpg',
  M005: '/images/tom-yum.jpg',
  M006: WATER_SVG,
  M007: '/images/thai-tea.jpg',
};

const GAS_FETCH_TIMEOUT_MS = 15000;

function isTransientNetworkError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|networkerror|load failed|timeout|502|503|504/i.test(msg);
}

async function fetchWithRetry(url: string, init: RequestInit, maxRetries: number): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GAS_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      if (res.status >= 500 && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < maxRetries && isTransientNetworkError(err)) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to fetch');
}

async function apiGet<T>(params: Record<string, string>): Promise<T> {
  const baseUrl = getApiUrl();
  const qs = new URLSearchParams(params).toString();
  const res = await fetchWithRetry(`${baseUrl}?${qs}`, { method: 'GET' }, 2);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Apps Script GET error');
  return json.data as T;
}

async function apiPost<T>(payload: Record<string, unknown>): Promise<T> {
  const baseUrl = getApiUrl();
  // Use text/plain;charset=utf-8 to bypass CORS preflight on Google Apps Script Web Apps
  const res = await fetchWithRetry(
    baseUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    },
    1
  );
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Apps Script POST error');
  return json.data as T;
}

export async function fetchMenuData(): Promise<MenuResponse> {
  if (!isLiveApiConnected()) {
    return { menus: SEED_MENUS, options: SEED_OPTIONS, settings: SEED_SETTINGS };
  }
  const data = await apiGet<MenuResponse>({ action: 'getMenu' });
  return {
    ...data,
    menus: data.menus.map((m) => ({
      ...m,
      image_url: m.image_url || FALLBACK_IMAGES[m.menu_id] || '/images/krapow.jpg',
    })),
  };
}

function parseOrderTimestamp(raw?: string): number {
  if (!raw) return Date.now();
  const str = String(raw).trim();
  const parsed = str.includes('T')
    ? Date.parse(str)
    : Date.parse(str.replace(' ', 'T') + '+07:00');
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export async function fetchOrders(status: string = 'all'): Promise<Order[]> {
  const raw = await apiGet<Order[]>({ action: 'getOrders', status });
  return raw.map((o) => ({
    ...o,
    order_type: o.table_no === 'SANGCHILL' ? 'sangchill' : o.order_type,
    created_ms: parseOrderTimestamp(o.created_at),
    items: (o.items || []).map((it) => ({
      ...it,
      selected_options: Array.isArray(it.selected_options)
        ? it.selected_options
        : String(it.selected_options || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    })),
  }));
}

export async function postCreateOrder(payload: {
  table_no: string;
  order_type: 'dine_in' | 'takeaway' | 'sangchill';
  items: OrderItem[];
  customer_name?: string;
  phone_last4?: string;
  prepaid?: boolean;
  paid_immediately?: boolean;
  payment_method?: 'cash' | 'transfer' | '';
  paid_by?: string;
  skip_kitchen?: boolean;
  discount_amount?: number;
  client_request_id?: string;
}): Promise<Order> {
  return apiPost<Order>({ action: 'createOrder', ...payload });
}

export async function postUpdateOrderStatus(
  order_id: string,
  status: OrderStatus,
  extra?: { staff_pin?: string; void_reason?: string; customer_self_cancel?: boolean }
) {
  return apiPost({ action: 'updateOrderStatus', order_id, status, ...(extra || {}) });
}

export async function postPayOrder(payload: {
  table_no?: string;
  order_id?: string;
  payment_method: 'cash' | 'transfer';
  discount_amount?: number;
  staff_pin?: string;
}) {
  return apiPost({ action: 'payOrder', ...payload });
}

export async function postToggleMenu(menu_id: string, is_available: boolean, staff_pin?: string) {
  return apiPost({ action: 'toggleMenu', menu_id, is_available, staff_pin });
}

export async function postToggleOption(option_id: string, is_available: boolean, staff_pin?: string) {
  return apiPost({ action: 'toggleOption', option_id, is_available, staff_pin });
}

export async function postSetBusyMode(busy_mode: 'normal' | 'busy' | 'paused', staff_pin?: string) {
  return apiPost({ action: 'setBusyMode', busy_mode, staff_pin });
}

export interface OrderAuditSnapshot {
  void_reason?: string;
  void_by?: string;
  void_at?: number;
  void_prev_status?: OrderStatus;
  paid_by?: string;
  paid_at?: number;
  discount_amount?: number;
  audit_trail?: OrderAuditEntry[];
}

export interface LiveStateResponse {
  bill_requests: Record<string, import('../types').BillRequest>;
  service_requests?: Record<string, import('../types').ServiceRequest>;
  runner_calls?: Record<string, import('../types').RunnerCall>;
  rush_orders?: string[];
  recall_signal: {
    queue_no: string;
    order_type: import('../types').OrderChannel;
    table_no: string;
    ts: number;
  } | null;
  done_items: Record<string, number[]>;
  table_meta?: Record<string, import('../types').TableSessionMeta>;
  tables?: import('../types').TableInfo[];
  order_audit?: Record<string, OrderAuditSnapshot>;
}

export async function postRestoreVoidOrder(order_id: string, staff_pin?: string, reason?: string) {
  return apiPost({ action: 'restoreVoidOrder', order_id, staff_pin, reason });
}

export async function postChangePaymentMethod(
  order_id: string,
  payment_method: 'cash' | 'transfer',
  staff_pin?: string,
  reason?: string
) {
  return apiPost({ action: 'changePaymentMethod', order_id, payment_method, staff_pin, reason });
}

export async function postPartialVoidItem(payload: {
  order_id: string;
  item_index: number;
  item_id?: string;
  void_qty?: number;
  reason: string;
  staff_pin?: string;
}) {
  return apiPost({ action: 'partialVoidItem', ...payload });
}

export async function postSetSecuritySetting(
  key: 'require_admin_void_after_cook' | 'require_table_code' | 'require_prepay_takeaway',
  value: boolean,
  staff_pin?: string
): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'setSecuritySetting', key, value: value ? 'true' : 'false', staff_pin });
  } catch {
    // Graceful fallback when older Code.gs is deployed
  }
}

export async function postGetPartnerIntegrations(staff_pin?: string): Promise<PartnerIntegration[]> {
  return apiPost<PartnerIntegration[]>({ action: 'getPartnerIntegrations', staff_pin });
}

export async function postSavePartnerIntegration(payload: {
  id?: string;
  name?: string;
  url?: string;
  secret?: string;
  events?: Array<'cooking' | 'ready' | 'completed' | 'cancelled'>;
  channels?: Array<'all' | 'dine_in' | 'takeaway' | 'sangchill'>;
  enabled?: boolean;
  delete_id?: string;
  staff_pin?: string;
}): Promise<PartnerIntegration[]> {
  return apiPost<PartnerIntegration[]>({ action: 'savePartnerIntegration', ...payload });
}

export async function postTestPartnerWebhook(
  partner_id: string,
  staff_pin?: string
): Promise<{ partner_id: string; http_status: number; body_preview: string }> {
  return apiPost({ action: 'testPartnerWebhook', partner_id, staff_pin });
}

export interface SangChillConfigResponse {
  webhook_url: string;
  has_secret: boolean;
  paired_shop_id?: string;
  paired_shop_name?: string;
  paired_at?: number;
}

export interface SangChillTestResponse {
  ok: boolean;
  http_status: number;
  message: string;
  body_preview?: string;
}

export async function postGetSangChillConfig(staff_pin?: string): Promise<SangChillConfigResponse> {
  return apiPost<SangChillConfigResponse>({ action: 'getSangChillConfig', staff_pin });
}

export async function postSaveSangChillConfig(payload: {
  webhook_url: string;
  webhook_secret?: string;
  staff_pin?: string;
}): Promise<SangChillConfigResponse> {
  return apiPost<SangChillConfigResponse>({ action: 'saveSangChillConfig', ...payload });
}

export async function postTestSangChillWebhook(staff_pin?: string): Promise<SangChillTestResponse> {
  return apiPost<SangChillTestResponse>({ action: 'testSangChillWebhook', staff_pin });
}

export async function postCompleteSangChillPairing(payload: {
  pair_token: string;
  sangq_api_url: string;
  pair_endpoint?: string;
  staff_pin?: string;
}): Promise<SangChillConfigResponse> {
  return apiPost<SangChillConfigResponse>({ action: 'completeSangChillPairing', ...payload });
}

export async function postSetShopName(shop_name: string, staff_pin?: string): Promise<{ shop_name: string }> {
  return apiPost<{ shop_name: string }>({ action: 'setShopName', shop_name, staff_pin });
}

export async function fetchLiveState(): Promise<LiveStateResponse | null> {
  if (!isLiveApiConnected()) return null;
  try {
    return await apiGet<LiveStateResponse>({ action: 'getLiveState' });
  } catch {
    // Gracefully ignore if older Code.gs v1/v2 is still deployed without getLiveState
    return null;
  }
}

export async function postRequestBill(req: import('../types').BillRequest): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'requestBill', ...req });
  } catch {
    // Fallback to local state if older Code.gs is deployed
  }
}

export async function postClearBillRequest(table_no: string): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'clearBillRequest', table_no });
  } catch {
    // ignore
  }
}

export async function postRequestService(req: import('../types').ServiceRequest): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'requestService', ...req });
  } catch {
    // ignore
  }
}

export async function postClearServiceRequest(table_no: string): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'clearServiceRequest', table_no });
  } catch {
    // ignore
  }
}

export async function postRunnerCall(call: import('../types').RunnerCall): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'requestRunner', ...call });
  } catch {
    // ignore if older Code.gs deployed
  }
}

export async function postClearRunnerCall(order_id: string): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'clearRunnerCall', order_id });
  } catch {
    // ignore
  }
}

export async function postToggleRushOrder(order_id: string, is_rush: boolean): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'setRushOrder', order_id, is_rush });
  } catch {
    // ignore
  }
}

export async function postRecallSignal(signal: {
  queue_no: string;
  order_type: import('../types').OrderChannel;
  table_no: string;
  ts: number;
}): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'setRecallSignal', ...signal });
  } catch {
    // ignore
  }
}

export async function postOrderDoneItems(order_id: string, done_item_indices: number[]): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'setOrderDoneItems', order_id, done_item_indices });
  } catch {
    // ignore
  }
}

export async function postTableMeta(table_id: string, meta: import('../types').TableSessionMeta): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'setTableMeta', table_id, meta });
  } catch {
    // ignore
  }
}

export async function postSaveTablesConfig(
  tables: import('../types').TableInfo[],
  staff_pin?: string
): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'saveTablesConfig', tables, staff_pin });
  } catch {
    // ignore
  }
}

export async function postMoveTable(
  from_table: string,
  to_table: string,
  staff_pin?: string
): Promise<void> {
  if (!isLiveApiConnected()) return;
  try {
    await apiPost({ action: 'moveTable', from_table, to_table, staff_pin });
  } catch {
    // ignore
  }
}

export async function postLogin(pin: string): Promise<{ user_id: string; name: string; role: 'admin' | 'cashier' | 'kitchen' }> {
  const localPins: Record<string, { user_id: string; name: string; role: 'admin' | 'cashier' | 'kitchen' }> = {
    '1111': { user_id: 'U001', name: 'เจ้าของร้าน', role: 'admin' },
    '2222': { user_id: 'U002', name: 'แคชเชียร์', role: 'cashier' },
    '3333': { user_id: 'U003', name: 'หน้าเตา/ครัว', role: 'kitchen' },
  };
  if (!isLiveApiConnected()) {
    const found = localPins[pin.trim()];
    if (!found) throw new Error('รหัส PIN ไม่ถูกต้อง');
    return found;
  }
  try {
    return await apiPost({ action: 'login', pin });
  } catch (err) {
    // Graceful fallback if sheet PIN wasn't formatted yet
    if (localPins[pin.trim()]) return localPins[pin.trim()];
    throw err;
  }
}

export async function postRequestSlipResubmit(
  orderId: string,
  reason: string,
  staffPin?: string
): Promise<{ order_id: string; requested: boolean; reason: string }> {
  return apiPost<{ order_id: string; requested: boolean; reason: string }>({
    action: 'requestSlipResubmit',
    order_id: orderId,
    reason,
    staff_pin: staffPin || '',
  });
}

export async function postRequestSangChillRider(
  orderId: string,
  staffPin?: string
): Promise<{ order_id: string; delivery_channel: string }> {
  return apiPost<{ order_id: string; delivery_channel: string }>({
    action: 'requestSangChillRider',
    order_id: orderId,
    staff_pin: staffPin || '',
  });
}

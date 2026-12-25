export type RoleView = 'customer' | 'kitchen' | 'cashier' | 'admin' | 'queue';

export type OrderStatus = 'pending' | 'cooking' | 'ready' | 'completed' | 'cancelled';

export type OrderChannel = 'dine_in' | 'takeaway' | 'sangchill';

export type BusyMode = 'normal' | 'busy' | 'paused';

export type OrderAuditAction = 'void' | 'restore_void' | 'partial_void' | 'change_payment' | 'paid';

export interface OrderAuditEntry {
  action: OrderAuditAction;
  at: number;
  by: string;
  detail?: string;
  amount_delta?: number;
}

export interface StaffUser {
  user_id: string;
  name: string;
  role: 'admin' | 'cashier' | 'kitchen';
  pin?: string;
}

export interface MenuItem {
  menu_id: string;
  name: string;
  category: string;
  base_price: number;
  image_url: string;
  is_available: boolean;
  option_groups: string[];
  badge?: string;
  description?: string;
}

export interface ComboSet {
  combo_id: string;
  name: string;
  description: string;
  original_price: number;
  promo_price: number;
  image_url: string;
  is_active: boolean;
  items_included: string[];
}

export interface OptionItem {
  option_id: string;
  group_name: string;
  label: string;
  extra_price: number;
  is_available: boolean;
  is_multiple: boolean;
}

export interface OrderItem {
  item_id?: string;
  menu_id: string;
  menu_name: string;
  selected_options: string[];
  note: string;
  qty: number;
  unit_price: number;
  subtotal: number;
  is_custom?: boolean;
  skip_kitchen?: boolean;
}

export interface Order {
  order_id: string;
  queue_no: string;
  table_no: string;
  order_type: OrderChannel;
  status: OrderStatus;
  total_price: number;
  discount_amount?: number;
  delivery_fee?: number;
  external_order_id?: string;
  customer_name?: string;
  customer_phone?: string;
  delivery_address?: string;
  delivery_channel?: 'village_rider' | 'shop_self' | 'pickup';
  delivery_time?: string;
  rider_name?: string;
  rider_phone?: string;
  rider_picked_up?: boolean;
  drop_off_option?: string;
  payment_label?: string;
  slip_image_url?: string;
  payment_method: '' | 'cash' | 'transfer';
  payment_status: 'unpaid' | 'paid';
  created_at: string;
  updated_at?: string;
  created_ms?: number;
  cooking_started_ms?: number;
  ready_ms?: number;
  void_reason?: string;
  void_by?: string;
  void_at?: number;
  void_prev_status?: OrderStatus;
  paid_by?: string;
  paid_at?: number;
  done_item_indices?: number[];
  audit_trail?: OrderAuditEntry[];
  is_syncing?: boolean;
  client_request_id?: string;
  skip_kitchen?: boolean;
  items: OrderItem[];
}

export interface HeldPosBill {
  id: string;
  label: string;
  targetTable: string;
  items: OrderItem[];
  discountAmount: number;
  skipKitchen: boolean;
  heldAt: number;
}

export interface PaidReceiptSummary {
  billTitle: string;
  channelLabel: string;
  queues: string[];
  items: OrderItem[];
  boxFee: number;
  deliveryFee?: number;
  discountAmount: number;
  grandTotal: number;
  method: 'cash' | 'transfer';
  cashReceived: number;
  changeAmount: number;
  paidAt: number;
  orderRef?: string;
  externalOrderId?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryTime?: string;
  dropOffOption?: string;
  paymentLabel?: string;
}

export interface TableInfo {
  table_id: string;
  table_name: string;
  zone?: string;
  seats?: number;
  status: 'available' | 'occupied' | 'cleaning';
}

export interface TableSessionMeta {
  pax?: number;
  opened_at?: number;
  cleaning?: boolean;
}

export interface ShopSettings {
  shop_name: string;
  promptpay_id: string;
  is_open: string;
}

export interface BillRequest {
  table_no: string;
  table_label: string;
  payment_preference: 'cash' | 'transfer';
  total_amount: number;
  requested_at: number;
  cash_note?: string;
  cash_tendered?: number;
  transfer_time?: string;
  note?: string;
}

export interface ServiceRequest {
  table_no: string;
  table_label: string;
  items: string[];
  note?: string;
  requested_at: number;
}

export interface RunnerCall {
  order_id: string;
  queue_no: string;
  table_no: string;
  table_label: string;
  order_type: OrderChannel;
  called_at: number;
}

export interface MenuResponse {
  menus: MenuItem[];
  options: OptionItem[];
  settings: ShopSettings;
}

export interface PartnerIntegration {
  id: string;
  name: string;
  url: string;
  events: Array<'cooking' | 'ready' | 'completed' | 'cancelled'>;
  channels: Array<'all' | OrderChannel>;
  enabled: boolean;
  has_secret: boolean;
  is_builtin?: boolean;
}

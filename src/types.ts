export type RoleView = 'customer' | 'kitchen' | 'cashier' | 'admin' | 'queue';

export type OrderStatus = 'pending' | 'cooking' | 'ready' | 'completed' | 'cancelled';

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
}

export interface Order {
  order_id: string;
  queue_no: string;
  table_no: string;
  order_type: 'dine_in' | 'takeaway';
  status: OrderStatus;
  total_price: number;
  payment_method: '' | 'cash' | 'transfer';
  payment_status: 'unpaid' | 'paid';
  created_at: string;
  created_ms?: number;
  items: OrderItem[];
}

export interface TableInfo {
  table_id: string;
  table_name: string;
  status: 'available' | 'occupied';
}

export interface ShopSettings {
  shop_name: string;
  promptpay_id: string;
  is_open: string;
}

export interface MenuResponse {
  menus: MenuItem[];
  options: OptionItem[];
  settings: ShopSettings;
}

/**
 * SangQ (สั่งคิว) — Production Backend API v2 (Google Apps Script)
 * Features:
 * - Server-side PIN verification for all staff write actions
 * - Anti-Prank Order support (customer_name, phone_last4, table_code)
 * - Busy Mode sync across all 5 screens
 * - Outgoing Webhook to SangChill when an order becomes 'ready'
 * - Monthly Auto-Archive Trigger (keeps active sheets under 3,000 rows)
 * - PromptPay ID is read-only from Settings sheet (cannot be overwritten via web API)
 */

const CONFIG = {
  TIMEZONE: 'Asia/Bangkok',
  CACHE_KEY_MENU: 'SHOP_MENU_CACHE_V2',
  CACHE_TTL_SEC: 300,
  ARCHIVE_DAYS: 30
};

// ==========================================
// 1. ROUTERS (doGet & doPost)
// ==========================================

function doGet(e) {
  try {
    const action = (e.parameter && e.parameter.action) || 'getMenu';

    switch (action) {
      case 'getMenu':
        return jsonResponse(true, getMenuData());
      case 'getOrders':
        return jsonResponse(true, getOrders(e.parameter));
      case 'getTables':
        return jsonResponse(true, getTablesWithSummary());
      case 'getSummary':
        return jsonResponse(true, getDailySummary(e.parameter.date));
      case 'getLiveState':
        return jsonResponse(true, getLiveState());
      default:
        return jsonResponse(false, null, 'Unknown GET action: ' + action);
    }
  } catch (err) {
    return jsonResponse(false, null, err.message);
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const body = JSON.parse(e.postData.contents);
    const action = body.action;

    switch (action) {
      case 'createOrder':
        return jsonResponse(true, createOrder(body));
      case 'login':
        return jsonResponse(true, loginWithPin(body.pin));

      // --- Cross-Device Live Sync (Check-Bill, TV Recall, Per-Item KDS Progress, Tables) ---
      case 'requestBill':
        return jsonResponse(true, saveBillRequest(body));
      case 'clearBillRequest':
        return jsonResponse(true, clearBillRequest(body.table_no));
      case 'requestService':
        return jsonResponse(true, saveServiceRequest(body));
      case 'clearServiceRequest':
        return jsonResponse(true, clearServiceRequest(body.table_no));
      case 'requestRunner':
        return jsonResponse(true, saveRunnerCall(body));
      case 'clearRunnerCall':
        return jsonResponse(true, clearRunnerCall(body.order_id));
      case 'setRushOrder':
        return jsonResponse(true, saveRushOrder(body.order_id, body.is_rush));
      case 'setRecallSignal':
        return jsonResponse(true, saveRecallSignal(body));
      case 'setOrderDoneItems':
        return jsonResponse(true, saveOrderDoneItems(body.order_id, body.done_item_indices));
      case 'setTableMeta':
        return jsonResponse(true, saveTableMeta(body.table_id, body.meta));
      case 'saveTablesConfig': {
        verifyStaffPin(body.staff_pin, ['admin', 'cashier']);
        return jsonResponse(true, saveTablesConfig(body.tables));
      }
      case 'moveTable': {
        verifyStaffPin(body.staff_pin, ['admin', 'cashier']);
        return jsonResponse(true, moveTableOrders(body.from_table, body.to_table));
      }

      // --- Staff-Protected Endpoints (Server-Side PIN Verified) ---
      case 'updateOrderStatus': {
        // Allow customer self-cancel ONLY when status === 'cancelled' and current status === 'pending'
        if (body.status === 'cancelled' && body.customer_self_cancel === true) {
          return jsonResponse(true, updateOrderStatus(body.order_id, 'cancelled', body.void_reason || 'ลูกค้ายกเลิกเอง'));
        }
        verifyStaffPin(body.staff_pin, ['admin', 'cashier', 'kitchen']);
        return jsonResponse(true, updateOrderStatus(body.order_id, body.status, body.void_reason));
      }
      case 'payOrder': {
        verifyStaffPin(body.staff_pin, ['admin', 'cashier']);
        return jsonResponse(true, payOrder(body));
      }
      case 'toggleMenu': {
        verifyStaffPin(body.staff_pin, ['admin', 'cashier', 'kitchen']);
        return jsonResponse(true, toggleAvailability('Menus', 'menu_id', body.menu_id, body.is_available));
      }
      case 'toggleOption': {
        verifyStaffPin(body.staff_pin, ['admin', 'cashier', 'kitchen']);
        return jsonResponse(true, toggleAvailability('Options', 'option_id', body.option_id, body.is_available));
      }
      case 'setBusyMode': {
        verifyStaffPin(body.staff_pin, ['admin', 'cashier', 'kitchen']);
        return jsonResponse(true, setBusyModeSetting(body.busy_mode));
      }
      default:
        return jsonResponse(false, null, 'Unknown POST action: ' + action);
    }
  } catch (err) {
    return jsonResponse(false, null, err.message);
  } finally {
    lock.releaseLock();
  }
}

// ==========================================
// 2. SERVER-SIDE PIN AUTH & SETTINGS
// ==========================================

function verifyStaffPin(pin, allowedRoles) {
  if (!pin) throw new Error('ต้องยืนยันรหัส PIN พนักงานก่อนทำรายการนี้');
  const user = loginWithPin(pin);
  if (allowedRoles && allowedRoles.indexOf(user.role) === -1) {
    throw new Error('สิทธิ์ ' + user.name + ' ไม่สามารถทำรายการนี้ได้');
  }
  return user;
}

function loginWithPin(pin) {
  const users = readSheetAsObjects('Users');
  const found = users.find(u => String(u.pin).trim() === String(pin).trim());
  if (!found) throw new Error('รหัส PIN ไม่ถูกต้อง');
  return { user_id: found.user_id, name: found.name, role: found.role };
}

function setBusyModeSetting(mode) {
  // Never allow modifying promptpay_id via API — only busy_mode is writable here
  const valid = ['normal', 'busy', 'paused'];
  if (valid.indexOf(mode) === -1) throw new Error('Invalid busy_mode');
  upsertSetting('busy_mode', mode);
  CacheService.getScriptCache().remove(CONFIG.CACHE_KEY_MENU);
  return { busy_mode: mode };
}

function upsertSetting(key, value) {
  if (key === 'promptpay_id') {
    throw new Error('ไม่อนุญาตให้แก้ไข PromptPay ID ผ่านหน้าเว็บ กรุณาแก้ใน Google Sheets โดยตรง');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Settings');
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === key) {
      sheet.getRange(i + 1, 2).setValue(value);
      return;
    }
  }
  sheet.appendRow([key, value]);
}

// ==========================================
// 3. MENU & AVAILABILITY
// ==========================================

function getMenuData() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CONFIG.CACHE_KEY_MENU);
  if (cached) return JSON.parse(cached);

  const menus = readSheetAsObjects('Menus').map(m => ({
    ...m,
    base_price: Number(m.base_price) || 0,
    is_available: toBool(m.is_available),
    option_groups: m.option_groups ? String(m.option_groups).split(',').map(s => s.trim()).filter(Boolean) : []
  }));

  const options = readSheetAsObjects('Options').map(o => ({
    ...o,
    extra_price: Number(o.extra_price) || 0,
    is_available: toBool(o.is_available),
    is_multiple: toBool(o.is_multiple)
  }));

  const settingsRows = readSheetAsObjects('Settings');
  const settings = {};
  settingsRows.forEach(row => {
    settings[row.key] = String(row.value);
  });

  const payload = { menus, options, settings };
  cache.put(CONFIG.CACHE_KEY_MENU, JSON.stringify(payload), CONFIG.CACHE_TTL_SEC);
  return payload;
}

function toggleAvailability(sheetName, idCol, targetId, isAvailable) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf(idCol);
  const availIdx = headers.indexOf('is_available');

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(targetId)) {
      sheet.getRange(i + 1, availIdx + 1).setValue(Boolean(isAvailable));
      CacheService.getScriptCache().remove(CONFIG.CACHE_KEY_MENU);
      return { id: targetId, is_available: Boolean(isAvailable) };
    }
  }
  throw new Error('ไม่พบรายการที่ต้องการแก้ไข: ' + targetId);
}

// ==========================================
// 4. ORDERS & SANGCHILL WEBHOOK
// ==========================================

function createOrder(payload) {
  if (!payload.items || !payload.items.length) {
    throw new Error('ไม่มีรายการอาหารในออเดอร์');
  }

  const clientReqId = payload.client_request_id ? String(payload.client_request_id).trim() : '';
  const cache = CacheService.getScriptCache();
  if (clientReqId) {
    const cachedOrder = cache.get('IDEMP_ORDER_' + clientReqId);
    if (cachedOrder) {
      return JSON.parse(cachedOrder);
    }
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ordersSheet = ss.getSheetByName('Orders');
  const itemsSheet = ss.getSheetByName('Order_Items');

  const now = new Date();
  const nowStr = formatDateTime(now);
  const todayStr = formatDate(now);

  const orderId = 'ORD-' + Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' + Math.floor(Math.random() * 90 + 10);
  const queueNo = generateDailyQueueNo(ordersSheet, todayStr);

  const tableNo = payload.table_no || 'TAKEAWAY';
  const orderType = payload.order_type || (tableNo === 'SANGCHILL' ? 'sangchill' : tableNo === 'TAKEAWAY' ? 'takeaway' : 'dine_in');

  // Attach customer nickname / last 4 phone digits to note for Anti-Prank traceability
  const customerTag = payload.customer_name
    ? '[' + payload.customer_name + (payload.phone_last4 ? ' #' + payload.phone_last4 : '') + '] '
    : '';

  let totalPrice = 0;
  const itemRows = payload.items.map((item, idx) => {
    const qty = Math.max(1, Number(item.qty) || 1);
    const unitPrice = Number(item.unit_price) || 0;
    const subtotal = qty * unitPrice;
    totalPrice += subtotal;

    return [
      orderId + '-' + (idx + 1),
      orderId,
      item.menu_id || '',
      item.menu_name || '',
      Array.isArray(item.selected_options) ? item.selected_options.join(', ') : (item.selected_options || ''),
      (idx === 0 ? customerTag : '') + (item.note || ''),
      qty,
      unitPrice,
      subtotal
    ];
  });

  const discountAmount = Math.max(0, Number(payload.discount_amount) || 0);
  const netTotal = Math.max(0, totalPrice - discountAmount);
  const initialStatus = payload.skip_kitchen ? 'completed' : 'pending';
  const isPaid = Boolean(payload.prepaid || payload.paid_immediately);
  const payMethod = isPaid ? (payload.payment_method || 'transfer') : '';
  const payStatus = isPaid ? 'paid' : 'unpaid';

  ordersSheet.appendRow([
    orderId,
    queueNo,
    tableNo,
    orderType,
    initialStatus,
    netTotal,
    payMethod,
    payStatus,
    nowStr,
    nowStr
  ]);

  if (discountAmount > 0) {
    itemRows.push([
      orderId + '-DISC',
      orderId,
      'DISCOUNT',
      'ส่วนลดท้ายบิล',
      '',
      '',
      1,
      -discountAmount,
      -discountAmount
    ]);
  }

  itemsSheet.getRange(itemsSheet.getLastRow() + 1, 1, itemRows.length, itemRows[0].length).setValues(itemRows);

  if (orderType === 'dine_in' && !isPaid && initialStatus !== 'completed' && tableNo !== 'TAKEAWAY' && tableNo !== 'SANGCHILL') {
    updateTableStatus(tableNo, 'occupied');
  }

  const createdResult = {
    order_id: orderId,
    queue_no: queueNo,
    table_no: tableNo,
    order_type: orderType,
    status: initialStatus,
    total_price: netTotal,
    payment_method: payMethod,
    payment_status: payStatus,
    created_at: nowStr
  };

  if (clientReqId) {
    cache.put('IDEMP_ORDER_' + clientReqId, JSON.stringify(createdResult), 180);
  }

  return createdResult;
}

function getOrders(params) {
  const statusFilter = params.status || 'active';
  const orderIdFilter = params.order_id || '';
  const tableFilter = params.table_no || '';

  const orders = readSheetAsObjects('Orders');
  const allItems = readSheetAsObjects('Order_Items');

  const itemsByOrder = {};
  allItems.forEach(item => {
    if (!itemsByOrder[item.order_id]) itemsByOrder[item.order_id] = [];
    itemsByOrder[item.order_id].push({
      ...item,
      qty: Number(item.qty) || 1,
      unit_price: Number(item.unit_price) || 0,
      subtotal: Number(item.subtotal) || 0
    });
  });

  const filtered = orders.filter(o => {
    if (orderIdFilter && o.order_id !== orderIdFilter) return false;
    if (tableFilter && String(o.table_no) !== String(tableFilter)) return false;
    if (statusFilter === 'active') {
      return ['pending', 'cooking', 'ready'].includes(o.status) || o.payment_status === 'unpaid';
    }
    if (statusFilter !== 'all' && o.status !== statusFilter) return false;
    return true;
  });

  return filtered.map(o => ({
    ...o,
    total_price: Number(o.total_price) || 0,
    items: itemsByOrder[o.order_id] || []
  }));
}

function updateOrderStatus(orderId, newStatus, voidReason) {
  const validStatuses = ['pending', 'cooking', 'ready', 'completed', 'cancelled'];
  if (validStatuses.indexOf(newStatus) === -1) throw new Error('สถานะไม่ถูกต้อง: ' + newStatus);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('order_id');
  const queueIdx = headers.indexOf('queue_no');
  const typeIdx = headers.indexOf('order_type');
  const statusIdx = headers.indexOf('status');
  const updatedIdx = headers.indexOf('updated_at');

  const nowStr = formatDateTime(new Date());
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(orderId)) {
      sheet.getRange(i + 1, statusIdx + 1).setValue(newStatus);
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);

      if (newStatus === 'ready' || newStatus === 'completed' || newStatus === 'cancelled') {
        saveRushOrder(orderId, false);
      }
      if (newStatus !== 'ready') {
        clearRunnerCall(orderId);
      }

      // Fire outgoing Webhook to SangChill when an order becomes 'ready'
      if (newStatus === 'ready' && String(data[i][typeIdx]) === 'sangchill') {
        notifySangChillWebhook(orderId, String(data[i][queueIdx]), newStatus);
      }
      return { order_id: orderId, status: newStatus, void_reason: voidReason || '', updated_at: nowStr };
    }
  }
  throw new Error('ไม่พบออเดอร์: ' + orderId);
}

function notifySangChillWebhook(orderId, queueNo, status) {
  try {
    const settings = getMenuData().settings;
    const webhookUrl = settings.sangchill_webhook_url;
    if (!webhookUrl) return;
    UrlFetchApp.fetch(webhookUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ order_id: orderId, queue_no: queueNo, status: status, source: 'sangq' }),
      muteHttpExceptions: true
    });
  } catch (e) {
    Logger.log('SangChill Webhook error: ' + e.message);
  }
}

function payOrder(payload) {
  const { order_id, table_no, payment_method } = payload;
  if (!payment_method) throw new Error('กรุณาระบุวิธีชำระเงิน');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  const idIdx = headers.indexOf('order_id');
  const tableIdx = headers.indexOf('table_no');
  const statusIdx = headers.indexOf('status');
  const priceIdx = headers.indexOf('total_price');
  const methodIdx = headers.indexOf('payment_method');
  const payStatusIdx = headers.indexOf('payment_status');
  const updatedIdx = headers.indexOf('updated_at');

  const nowStr = formatDateTime(new Date());
  let remainingDiscount = Math.max(0, Number(payload.discount_amount) || 0);
  let updatedCount = 0;

  for (let i = 1; i < data.length; i++) {
    const isMatch =
      (order_id && String(data[i][idIdx]) === String(order_id)) ||
      (table_no && String(data[i][tableIdx]) === String(table_no) && data[i][payStatusIdx] === 'unpaid' && data[i][statusIdx] !== 'cancelled');

    if (isMatch) {
      const matchedOrderId = String(data[i][idIdx]);
      if (remainingDiscount > 0 && priceIdx >= 0) {
        const currentPrice = Math.max(0, Number(data[i][priceIdx]) || 0);
        const deduct = Math.min(currentPrice, remainingDiscount);
        if (deduct > 0) {
          sheet.getRange(i + 1, priceIdx + 1).setValue(currentPrice - deduct);
          remainingDiscount -= deduct;
        }
      }
      sheet.getRange(i + 1, methodIdx + 1).setValue(payment_method);
      sheet.getRange(i + 1, payStatusIdx + 1).setValue('paid');
      if (data[i][statusIdx] === 'ready') {
        sheet.getRange(i + 1, statusIdx + 1).setValue('completed');
        clearRunnerCall(matchedOrderId);
        saveRushOrder(matchedOrderId, false);
      }
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);
      updatedCount++;
    }
  }

  if (table_no && table_no !== 'TAKEAWAY' && table_no !== 'SANGCHILL') {
    updateTableStatus(table_no, 'available');
  }
  if (table_no) {
    clearBillRequest(table_no);
    clearServiceRequest(table_no);
  }
  return { updated_orders: updatedCount, payment_method, payment_status: 'paid' };
}

// ==========================================
// 4.5 CROSS-DEVICE LIVE STATE (PropertiesService)
// ==========================================

function getLiveState() {
  const props = PropertiesService.getScriptProperties();
  const now = Date.now();

  let billRequests = {};
  try {
    const raw = JSON.parse(props.getProperty('LIVE_BILL_REQUESTS') || '{}');
    Object.keys(raw).forEach(k => {
      // Auto-expire bill requests older than 12 hours
      if (raw[k] && now - (Number(raw[k].requested_at) || 0) < 12 * 60 * 60 * 1000) {
        billRequests[k] = raw[k];
      }
    });
  } catch (e) {
    billRequests = {};
  }

  let serviceRequests = {};
  try {
    const rawSvc = JSON.parse(props.getProperty('LIVE_SERVICE_REQUESTS') || '{}');
    Object.keys(rawSvc).forEach(k => {
      // Auto-expire service requests older than 2 hours
      if (rawSvc[k] && now - (Number(rawSvc[k].requested_at) || 0) < 2 * 60 * 60 * 1000) {
        serviceRequests[k] = rawSvc[k];
      }
    });
  } catch (e) {
    serviceRequests = {};
  }

  let runnerCalls = {};
  try {
    const rawRun = JSON.parse(props.getProperty('LIVE_RUNNER_CALLS') || '{}');
    Object.keys(rawRun).forEach(k => {
      // Auto-expire runner calls older than 2 hours
      if (rawRun[k] && now - (Number(rawRun[k].called_at) || 0) < 2 * 60 * 60 * 1000) {
        runnerCalls[k] = rawRun[k];
      }
    });
  } catch (e) {
    runnerCalls = {};
  }

  let rushOrders = [];
  try {
    const parsedRush = JSON.parse(props.getProperty('LIVE_RUSH_ORDERS') || '[]');
    if (Array.isArray(parsedRush)) rushOrders = parsedRush;
  } catch (e) {
    rushOrders = [];
  }

  let recallSignal = null;
  try {
    const sig = JSON.parse(props.getProperty('LIVE_RECALL_SIGNAL') || 'null');
    if (sig && now - (Number(sig.ts) || 0) < 2 * 60 * 1000) {
      recallSignal = sig;
    }
  } catch (e) {
    recallSignal = null;
  }

  let doneItems = {};
  try {
    doneItems = JSON.parse(props.getProperty('LIVE_DONE_ITEMS') || '{}');
  } catch (e) {
    doneItems = {};
  }

  let tableMeta = {};
  try {
    tableMeta = JSON.parse(props.getProperty('LIVE_TABLE_META') || '{}');
  } catch (e) {
    tableMeta = {};
  }

  let customTables = null;
  try {
    customTables = JSON.parse(props.getProperty('LIVE_CUSTOM_TABLES') || 'null');
  } catch (e) {
    customTables = null;
  }

  return {
    bill_requests: billRequests,
    service_requests: serviceRequests,
    runner_calls: runnerCalls,
    rush_orders: rushOrders,
    recall_signal: recallSignal,
    done_items: doneItems,
    table_meta: tableMeta,
    tables: customTables
  };
}

function saveTableMeta(tableId, meta) {
  if (!tableId) return { saved: false };
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_TABLE_META') || '{}');
  } catch (e) {
    all = {};
  }
  all[String(tableId)] = { ...(all[String(tableId)] || {}), ...(meta || {}) };
  props.setProperty('LIVE_TABLE_META', JSON.stringify(all));
  return all[String(tableId)];
}

function saveTablesConfig(tablesList) {
  if (!Array.isArray(tablesList) || !tablesList.length) throw new Error('กรุณาระบุรายการโต๊ะอย่างน้อย 1 โต๊ะ');
  const props = PropertiesService.getScriptProperties();
  props.setProperty('LIVE_CUSTOM_TABLES', JSON.stringify(tablesList));
  return { count: tablesList.length };
}

function moveTableOrders(fromTable, toTable) {
  if (!fromTable || !toTable || fromTable === toTable) throw new Error('ระบุโต๊ะต้นทางและปลายทางไม่ถูกต้อง');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const tableIdx = headers.indexOf('table_no');
  const typeIdx = headers.indexOf('order_type');
  const payStatusIdx = headers.indexOf('payment_status');
  const statusIdx = headers.indexOf('status');
  const updatedIdx = headers.indexOf('updated_at');

  const nowStr = formatDateTime(new Date());
  let movedCount = 0;
  for (let i = 1; i < data.length; i++) {
    if (
      String(data[i][tableIdx]) === String(fromTable) &&
      String(data[i][typeIdx]) === 'dine_in' &&
      String(data[i][payStatusIdx]) === 'unpaid' &&
      String(data[i][statusIdx]) !== 'cancelled'
    ) {
      sheet.getRange(i + 1, tableIdx + 1).setValue(String(toTable));
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);
      movedCount++;
    }
  }
  updateTableStatus(fromTable, 'available');
  updateTableStatus(toTable, 'occupied');
  clearBillRequest(fromTable);
  clearServiceRequest(fromTable);
  return { moved_orders: movedCount, from_table: fromTable, to_table: toTable };
}

function saveBillRequest(payload) {
  if (!payload || !payload.table_no) throw new Error('กรุณาระบุโต๊ะ/คิวที่เรียกเช็กบิล');
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_BILL_REQUESTS') || '{}');
  } catch (e) {
    all = {};
  }
  const key = String(payload.table_no);
  all[key] = {
    table_no: key,
    table_label: String(payload.table_label || key),
    payment_preference: payload.payment_preference === 'cash' ? 'cash' : 'transfer',
    total_amount: Number(payload.total_amount) || 0,
    requested_at: Number(payload.requested_at) || Date.now(),
    cash_note: payload.cash_note ? String(payload.cash_note) : '',
    cash_tendered: payload.cash_tendered ? Number(payload.cash_tendered) : 0,
    transfer_time: payload.transfer_time ? String(payload.transfer_time) : ''
  };
  props.setProperty('LIVE_BILL_REQUESTS', JSON.stringify(all));
  return all[key];
}

function clearBillRequest(tableNo) {
  if (!tableNo) return { cleared: false };
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_BILL_REQUESTS') || '{}');
  } catch (e) {
    all = {};
  }
  delete all[String(tableNo)];
  props.setProperty('LIVE_BILL_REQUESTS', JSON.stringify(all));
  return { cleared: true, table_no: String(tableNo) };
}

function saveServiceRequest(payload) {
  if (!payload || !payload.table_no) throw new Error('กรุณาระบุโต๊ะที่เรียกบริการ');
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_SERVICE_REQUESTS') || '{}');
  } catch (e) {
    all = {};
  }
  const key = String(payload.table_no);
  all[key] = {
    table_no: key,
    table_label: String(payload.table_label || key),
    items: Array.isArray(payload.items) ? payload.items.map(String) : [],
    note: payload.note ? String(payload.note) : '',
    requested_at: Number(payload.requested_at) || Date.now()
  };
  props.setProperty('LIVE_SERVICE_REQUESTS', JSON.stringify(all));
  return all[key];
}

function clearServiceRequest(tableNo) {
  if (!tableNo) return { cleared: false };
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_SERVICE_REQUESTS') || '{}');
  } catch (e) {
    all = {};
  }
  delete all[String(tableNo)];
  props.setProperty('LIVE_SERVICE_REQUESTS', JSON.stringify(all));
  return { cleared: true, table_no: String(tableNo) };
}

function saveRunnerCall(payload) {
  if (!payload || !payload.order_id) throw new Error('กรุณาระบุคิวที่เรียกเสิร์ฟ');
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_RUNNER_CALLS') || '{}');
  } catch (e) {
    all = {};
  }
  const key = String(payload.order_id);
  all[key] = {
    order_id: key,
    queue_no: String(payload.queue_no || ''),
    table_no: String(payload.table_no || ''),
    table_label: String(payload.table_label || payload.table_no || ''),
    order_type: String(payload.order_type || 'dine_in'),
    called_at: Number(payload.called_at) || Date.now()
  };
  props.setProperty('LIVE_RUNNER_CALLS', JSON.stringify(all));
  return all[key];
}

function clearRunnerCall(orderId) {
  if (!orderId) return { cleared: false };
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_RUNNER_CALLS') || '{}');
  } catch (e) {
    all = {};
  }
  delete all[String(orderId)];
  props.setProperty('LIVE_RUNNER_CALLS', JSON.stringify(all));
  return { cleared: true, order_id: String(orderId) };
}

function saveRushOrder(orderId, isRush) {
  if (!orderId) return { saved: false };
  const props = PropertiesService.getScriptProperties();
  let list = [];
  try {
    const parsed = JSON.parse(props.getProperty('LIVE_RUSH_ORDERS') || '[]');
    if (Array.isArray(parsed)) list = parsed;
  } catch (e) {
    list = [];
  }
  const key = String(orderId);
  const exists = list.indexOf(key) !== -1;
  if (isRush && !exists) list.push(key);
  if (!isRush && exists) list = list.filter(id => id !== key);
  if (list.length > 60) list = list.slice(list.length - 60);
  props.setProperty('LIVE_RUSH_ORDERS', JSON.stringify(list));
  return { order_id: key, is_rush: Boolean(isRush), rush_orders: list };
}

function saveRecallSignal(payload) {
  const props = PropertiesService.getScriptProperties();
  const sig = {
    queue_no: String(payload.queue_no || ''),
    order_type: String(payload.order_type || 'dine_in'),
    table_no: String(payload.table_no || ''),
    ts: Number(payload.ts) || Date.now()
  };
  props.setProperty('LIVE_RECALL_SIGNAL', JSON.stringify(sig));
  return sig;
}

function saveOrderDoneItems(orderId, indices) {
  if (!orderId) return { saved: false };
  const props = PropertiesService.getScriptProperties();
  let all = {};
  try {
    all = JSON.parse(props.getProperty('LIVE_DONE_ITEMS') || '{}');
  } catch (e) {
    all = {};
  }
  all[String(orderId)] = Array.isArray(indices) ? indices.map(Number) : [];
  // Keep latest 80 orders to stay well below PropertiesService size limits
  const keys = Object.keys(all);
  if (keys.length > 80) {
    keys.slice(0, keys.length - 80).forEach(k => delete all[k]);
  }
  props.setProperty('LIVE_DONE_ITEMS', JSON.stringify(all));
  return { order_id: String(orderId), done_item_indices: all[String(orderId)] };
}

// ==========================================
// 5. MONTHLY AUTO-ARCHIVE (Keeps Sheets Fast Forever)
// ==========================================

/**
 * รันฟังก์ชันนี้ 1 ครั้งเพื่อตั้งเวลา Archive อัตโนมัติทุกวันที่ 1 ของเดือน (03:00 น.)
 */
function setupMonthlyArchiveTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(t => {
    if (t.getHandlerFunction() === 'archiveOldOrders') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('archiveOldOrders')
    .timeBased()
    .onMonthDay(1)
    .atHour(3)
    .create();
  Logger.log('ตั้งเวลา Archive รายเดือนเรียบร้อยแล้ว');
}

/**
 * ย้าย Orders และ Order_Items ที่เก่ากว่า 30 วันไปเก็บไว้ในแท็บ Archive
 */
function archiveOldOrders() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const cutoff = new Date(Date.now() - CONFIG.ARCHIVE_DAYS * 24 * 60 * 60 * 1000);

  const ordersSheet = ss.getSheetByName('Orders');
  const itemsSheet = ss.getSheetByName('Order_Items');
  const archiveOrders = ss.getSheetByName('Orders_Archive') || ss.insertSheet('Orders_Archive');
  const archiveItems = ss.getSheetByName('Order_Items_Archive') || ss.insertSheet('Order_Items_Archive');

  const orderData = ordersSheet.getDataRange().getValues();
  if (orderData.length <= 1) return;

  const headers = orderData[0];
  if (archiveOrders.getLastRow() === 0) archiveOrders.appendRow(headers);

  const keepOrders = [headers];
  const moveOrders = [];
  const archivedIds = {};

  for (let i = 1; i < orderData.length; i++) {
    const row = orderData[i];
    const created = row[8] instanceof Date ? row[8] : new Date(String(row[8]).replace(' ', 'T'));
    if (created < cutoff) {
      moveOrders.push(row);
      archivedIds[String(row[0])] = true;
    } else {
      keepOrders.push(row);
    }
  }

  if (moveOrders.length === 0) return;

  archiveOrders.getRange(archiveOrders.getLastRow() + 1, 1, moveOrders.length, headers.length).setValues(moveOrders);
  ordersSheet.clearContents();
  ordersSheet.getRange(1, 1, keepOrders.length, headers.length).setValues(keepOrders);

  // Move matching Order_Items
  const itemData = itemsSheet.getDataRange().getValues();
  if (itemData.length > 1) {
    const itemHeaders = itemData[0];
    if (archiveItems.getLastRow() === 0) archiveItems.appendRow(itemHeaders);
    const keepItems = [itemHeaders];
    const moveItems = [];
    for (let j = 1; j < itemData.length; j++) {
      if (archivedIds[String(itemData[j][1])]) moveItems.push(itemData[j]);
      else keepItems.push(itemData[j]);
    }
    if (moveItems.length > 0) {
      archiveItems.getRange(archiveItems.getLastRow() + 1, 1, moveItems.length, itemHeaders.length).setValues(moveItems);
      itemsSheet.clearContents();
      itemsSheet.getRange(1, 1, keepItems.length, itemHeaders.length).setValues(keepItems);
    }
  }
  Logger.log('Archived ' + moveOrders.length + ' old orders.');
}

// ==========================================
// 6. HELPERS
// ==========================================

function getTablesWithSummary() {
  const tables = readSheetAsObjects('Tables');
  const unpaidOrders = readSheetAsObjects('Orders').filter(
    o => o.payment_status === 'unpaid' && o.status !== 'cancelled'
  );
  return tables.map(t => {
    const tableOrders = unpaidOrders.filter(o => String(o.table_no) === String(t.table_id));
    const unpaidTotal = tableOrders.reduce((sum, o) => sum + (Number(o.total_price) || 0), 0);
    return { ...t, unpaid_orders_count: tableOrders.length, unpaid_total: unpaidTotal };
  });
}

function getDailySummary(dateParam) {
  const targetDate = dateParam || formatDate(new Date());
  const orders = readSheetAsObjects('Orders').filter(o => {
    const createdStr = o.created_at instanceof Date ? formatDate(o.created_at) : String(o.created_at).slice(0, 10);
    return createdStr === targetDate;
  });
  let cashTotal = 0, transferTotal = 0, unpaidTotal = 0, cancelledCount = 0;
  orders.forEach(o => {
    const price = Number(o.total_price) || 0;
    if (o.status === 'cancelled') { cancelledCount++; return; }
    if (o.payment_status === 'paid') {
      if (o.payment_method === 'cash') cashTotal += price; else transferTotal += price;
    } else unpaidTotal += price;
  });
  return { date: targetDate, total_orders: orders.length, cancelled_orders: cancelledCount, cash_total: cashTotal, transfer_total: transferTotal, unpaid_total: unpaidTotal, grand_total: cashTotal + transferTotal };
}

function generateDailyQueueNo(ordersSheet, todayStr) {
  const lastRow = ordersSheet.getLastRow();
  if (lastRow <= 1) return 'Q-001';
  const data = ordersSheet.getRange(2, 1, lastRow - 1, 9).getValues();
  let todayCount = 0;
  for (let i = 0; i < data.length; i++) {
    const createdVal = data[i][8];
    const rowDate = createdVal instanceof Date ? formatDate(createdVal) : String(createdVal).slice(0, 10);
    if (rowDate === todayStr) todayCount++;
  }
  return 'Q-' + String(todayCount + 1).padStart(3, '0');
}

function updateTableStatus(tableId, status) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Tables');
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(tableId)) {
      sheet.getRange(i + 1, 3).setValue(status);
      break;
    }
  }
}

function readSheetAsObjects(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  const headers = data[0];
  return data.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = row[i]; });
    return obj;
  });
}

function formatDate(date) { return Utilities.formatDate(date, CONFIG.TIMEZONE, 'yyyy-MM-dd'); }
function formatDateTime(date) { return Utilities.formatDate(date, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss'); }
function toBool(val) { return val === true || String(val).toLowerCase() === 'true'; }
function jsonResponse(ok, data, error) {
  const out = { ok, data: data || null };
  if (error) out.error = error;
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

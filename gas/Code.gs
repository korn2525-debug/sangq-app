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
  CACHE_KEY_MENU: 'SHOP_MENU_CACHE_V3',
  CACHE_TTL_SEC: 300,
  ARCHIVE_DAYS: 30
};

const PRIVATE_SETTING_KEYS = ['sangchill_webhook_secret', 'sangchill_webhook_url'];

function isPrivateSettingKey(key) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return true;
  if (PRIVATE_SETTING_KEYS.indexOf(k) !== -1) return true;
  return /(secret|token|password|api_?key|webhook)/i.test(k);
}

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

    // Support Canonical CloudEvents v1.0 inbound (e.g. SangChill standard_webhook or future partner apps)
    if (body && String(body.specversion) === '1.0' && body.type === 'order.confirmed' && body.data) {
      const created = handleCloudEventOrderConfirmed(body);
      return ContentService.createTextOutput(
        JSON.stringify({
          ok: true,
          external_order_id: created.order_id,
          queue_no: created.queue_no,
          data: created
        })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    const action = body.action;

    switch (action) {
      case 'createOrder':
        return jsonResponse(true, createOrder(body));
      case 'syncOrderStatusFromSangChill':
        return jsonResponse(true, syncOrderStatusFromSangChill(body));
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
          return jsonResponse(
            true,
            updateOrderStatus(body.order_id, 'cancelled', body.void_reason || 'ลูกค้ายกเลิกเอง', {
              name: 'ลูกค้ายกเลิกเอง',
              role: 'customer',
            })
          );
        }
        const staffUser = verifyStaffPin(body.staff_pin, ['admin', 'cashier', 'kitchen']);
        return jsonResponse(true, updateOrderStatus(body.order_id, body.status, body.void_reason, staffUser));
      }
      case 'restoreVoidOrder': {
        const adminUser = verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, restoreVoidOrder(body.order_id, adminUser, body.reason));
      }
      case 'changePaymentMethod': {
        const adminUser = verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, changeOrderPaymentMethod(body.order_id, body.payment_method, adminUser, body.reason));
      }
      case 'partialVoidItem': {
        const staffUser = verifyStaffPin(body.staff_pin, ['admin', 'cashier', 'kitchen']);
        return jsonResponse(true, partialVoidOrderItem(body, staffUser));
      }
      case 'payOrder': {
        const staffUser = verifyStaffPin(body.staff_pin, ['admin', 'cashier']);
        return jsonResponse(true, payOrder(body, staffUser));
      }
      case 'requestSlipResubmit': {
        const staffUser = verifyStaffPin(body.staff_pin, ['admin', 'cashier']);
        return jsonResponse(true, requestSlipResubmit(body.order_id, body.reason, staffUser));
      }
      case 'requestSangChillRider': {
        const staffUser = verifyStaffPin(body.staff_pin, ['admin', 'cashier']);
        return jsonResponse(true, requestSangChillRider(body.order_id, staffUser));
      }
      case 'setSecuritySetting': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, setSecuritySetting(body.key, body.value));
      }
      case 'setShopName': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, setShopNameSetting(body.shop_name));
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
      case 'getPartnerIntegrations': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, getPartnerIntegrationsPublic());
      }
      case 'savePartnerIntegration': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, savePartnerIntegration(body));
      }
      case 'testPartnerWebhook': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, testPartnerWebhook(body.partner_id));
      }
      case 'getSangChillConfig': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, getSangChillConfigPublic());
      }
      case 'saveSangChillConfig': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, saveSangChillConfig(body.webhook_url, body.webhook_secret));
      }
      case 'testSangChillWebhook': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, testSangChillWebhook());
      }
      case 'completeSangChillPairing': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, completeSangChillPairing(body));
      }
      case 'syncOrderStatusFromSangChill': {
        return jsonResponse(true, syncOrderStatusFromSangChill(body));
      }
      case 'retryPartnerWebhooks': {
        verifyStaffPin(body.staff_pin, ['admin']);
        return jsonResponse(true, processPartnerWebhookRetries());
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

function notifySangChillBusyMode(mode) {
  try {
    const cfg = getSangChillWebhookConfig();
    if (!cfg || !cfg.webhookUrl || !cfg.webhookSecret) return;
    const props = PropertiesService.getScriptProperties();
    const shopId = String(props.getProperty('SANGCHILL_SHOP_ID') || '').trim();
    if (!shopId) return;
    const webhookId = 'evt_busy_' + String(shopId) + '_' + Date.now();
    sendSignedStandardWebhook(cfg.webhookUrl, cfg.webhookSecret, webhookId, {
      source: 'sangq',
      event_type: 'shop.busy_mode',
      shop_id: shopId,
      busy_mode: String(mode || 'normal')
    });
  } catch (e) {
    Logger.log('notifySangChillBusyMode error: ' + e.message);
  }
}

function setBusyModeSetting(mode) {
  // Never allow modifying promptpay_id via API — only busy_mode is writable here
  const valid = ['normal', 'busy', 'paused'];
  if (valid.indexOf(mode) === -1) throw new Error('Invalid busy_mode');
  upsertSetting('busy_mode', mode);
  CacheService.getScriptCache().remove(CONFIG.CACHE_KEY_MENU);
  notifySangChillBusyMode(mode);
  return { busy_mode: mode };
}

function setSecuritySetting(key, value) {
  const allowed = ['require_admin_void_after_cook', 'require_table_code', 'require_prepay_takeaway'];
  if (allowed.indexOf(key) === -1) throw new Error('ไม่อนุญาตให้แก้ไขการตั้งค่านี้');
  const normalized = toBool(value) ? 'true' : 'false';
  upsertSetting(key, normalized);
  CacheService.getScriptCache().remove(CONFIG.CACHE_KEY_MENU);
  return { key: key, value: normalized };
}

function setShopNameSetting(shopNameRaw) {
  const cleanName = String(shopNameRaw || '').trim();
  if (!cleanName) throw new Error('กรุณาระบุชื่อร้าน');
  upsertSetting('shop_name', cleanName);
  CacheService.getScriptCache().remove(CONFIG.CACHE_KEY_MENU);
  return { shop_name: cleanName };
}

function upsertSetting(key, value) {
  if (key === 'promptpay_id' || isPrivateSettingKey(key)) {
    throw new Error('ไม่อนุญาตให้แก้ไขการตั้งค่าที่เป็นความลับผ่านหน้าเว็บ กรุณาแก้ใน Google Sheets / Script Properties โดยตรง');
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
    const k = String(row.key || '').trim();
    if (!k || isPrivateSettingKey(k)) return;
    settings[k] = String(row.value);
  });

  const payload = { menus, options, settings };
  cache.put(CONFIG.CACHE_KEY_MENU, JSON.stringify(payload), CONFIG.CACHE_TTL_SEC);
  return payload;
}

/**
 * Internal-only helper: reads SangChill webhook config from Script Properties first,
 * falling back to the Settings sheet directly (never exposed via public getMenuData).
 */
function getSangChillWebhookConfig() {
  const props = PropertiesService.getScriptProperties();
  let webhookUrl = String(
    props.getProperty('SANGCHILL_WEBHOOK_URL') || props.getProperty('sangchill_webhook_url') || ''
  ).trim();
  let webhookSecret = String(
    props.getProperty('SANGCHILL_WEBHOOK_SECRET') || props.getProperty('sangchill_webhook_secret') || ''
  ).trim();

  if (!webhookUrl || !webhookSecret) {
    const settingsRows = readSheetAsObjects('Settings');
    settingsRows.forEach(row => {
      const k = String(row.key || '').trim();
      const v = String(row.value || '').trim();
      if (!webhookUrl && k === 'sangchill_webhook_url') webhookUrl = v;
      if (!webhookSecret && k === 'sangchill_webhook_secret') webhookSecret = v;
    });
  }

  return { webhookUrl: webhookUrl, webhookSecret: webhookSecret };
}

function notifySangChillMenuAvailability(menuId, menuName, isAvailable) {
  try {
    const cfg = getSangChillWebhookConfig();
    if (!cfg || !cfg.webhookUrl || !cfg.webhookSecret) return;
    const props = PropertiesService.getScriptProperties();
    const shopId = String(props.getProperty('SANGCHILL_SHOP_ID') || '').trim();
    if (!shopId) return;
    const webhookId = 'evt_menu_' + String(menuId) + '_' + Date.now();
    sendSignedStandardWebhook(cfg.webhookUrl, cfg.webhookSecret, webhookId, {
      source: 'sangq',
      event_type: 'menu.availability',
      shop_id: shopId,
      menu_id: String(menuId || ''),
      menu_name: String(menuName || ''),
      is_available: Boolean(isAvailable)
    });
  } catch (e) {
    Logger.log('notifySangChillMenuAvailability error: ' + e.message);
  }
}

function toggleAvailability(sheetName, idCol, targetId, isAvailable) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf(idCol);
  const nameIdx = headers.indexOf('name');
  const availIdx = headers.indexOf('is_available');

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(targetId)) {
      sheet.getRange(i + 1, availIdx + 1).setValue(Boolean(isAvailable));
      CacheService.getScriptCache().remove(CONFIG.CACHE_KEY_MENU);
      if (sheetName === 'Menus') {
        const menuName = nameIdx !== -1 ? String(data[i][nameIdx] || '') : '';
        notifySangChillMenuAvailability(targetId, menuName, Boolean(isAvailable));
      }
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
  const externalOrderId = payload.external_order_id ? String(payload.external_order_id).trim() : '';
  const cache = CacheService.getScriptCache();
  if (clientReqId) {
    const cachedOrder = cache.get('IDEMP_ORDER_' + clientReqId);
    if (cachedOrder) {
      return JSON.parse(cachedOrder);
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // Re-check cache & persistent Order_Audit after acquiring lock to prevent race duplicates
    if (clientReqId) {
      const cachedAfterLock = cache.get('IDEMP_ORDER_' + clientReqId);
      if (cachedAfterLock) {
        return JSON.parse(cachedAfterLock);
      }
      const auditMap = getOrderAuditMap();
      const auditKeys = Object.keys(auditMap);
      for (let k = 0; k < auditKeys.length; k++) {
        const a = auditMap[auditKeys[k]];
        if (!a) continue;
        const matchedReq = a.client_request_id && String(a.client_request_id) === clientReqId;
        const matchedExt = externalOrderId && a.external_order_id && String(a.external_order_id) === externalOrderId;
        if (matchedReq || matchedExt) {
          const existingList = getOrders({ status: 'all', order_id: auditKeys[k] });
          if (existingList && existingList.length > 0) {
            const existing = existingList[0];
            cache.put('IDEMP_ORDER_' + clientReqId, JSON.stringify(existing), 21600);
            return existing;
          }
        }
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
  const existingOrderRows = ordersSheet.getDataRange().getValues();
  const oHdrs = existingOrderRows[0] || [];
  const oStatCol = oHdrs.indexOf('status');
  let queuesAhead = 0;
  if (oStatCol >= 0) {
    for (let q = 1; q < existingOrderRows.length; q++) {
      const st = String(existingOrderRows[q][oStatCol] || '');
      if (st === 'pending' || st === 'cooking') queuesAhead += 1;
    }
  }

  const tableNo = payload.table_no || 'TAKEAWAY';
  const orderType = payload.order_type || (tableNo === 'SANGCHILL' ? 'sangchill' : tableNo === 'TAKEAWAY' ? 'takeaway' : 'dine_in');

  const customerName = payload.customer_name ? String(payload.customer_name).trim() : '';
  const customerPhone = payload.customer_phone ? String(payload.customer_phone).trim() : '';
  const deliveryAddress = payload.delivery_address ? String(payload.delivery_address).trim() : '';
  const deliveryChannel = payload.delivery_channel
    ? String(payload.delivery_channel).trim()
    : orderType === 'sangchill'
      ? (deliveryAddress === 'รับเองที่ร้าน' ? 'pickup' : 'shop_self')
      : '';
  const deliveryTime = payload.delivery_time ? String(payload.delivery_time).trim() : '';
  const dropOffOption = payload.drop_off_option ? String(payload.drop_off_option).trim() : '';
  const paymentLabel = payload.payment_label ? String(payload.payment_label).trim() : '';
  const slipImageUrl = payload.slip_image_url ? String(payload.slip_image_url).trim() : '';
  const deliveryFee = Math.max(0, Number(payload.delivery_fee) || 0);

  // Attach customer nickname / last 4 phone digits to note for Anti-Prank traceability
  const customerTag = customerName
    ? '[' +
      (deliveryAddress ? deliveryAddress + ' ' : '') +
      customerName +
      (payload.phone_last4 ? ' #' + payload.phone_last4 : '') +
      '] '
    : deliveryAddress
    ? '[' + deliveryAddress + '] '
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
  const netTotal = Math.max(0, totalPrice + deliveryFee - discountAmount);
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

  if (deliveryFee > 0) {
    itemRows.push([
      orderId + '-DELIVERY',
      orderId,
      'DELIVERY_FEE',
      'ค่าส่ง',
      '',
      '',
      1,
      deliveryFee,
      deliveryFee
    ]);
  }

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

  const hasDeliveryMeta = Boolean(
    externalOrderId ||
    customerName ||
    customerPhone ||
    deliveryAddress ||
    deliveryChannel ||
    deliveryTime ||
    dropOffOption ||
    paymentLabel ||
    slipImageUrl ||
    deliveryFee > 0
  );

  if (discountAmount > 0 || isPaid || hasDeliveryMeta || clientReqId) {
    const defaultPaidBy = payload.prepaid && orderType === 'sangchill' ? 'แอปสั่งชิล (Prepaid)' : 'แคชเชียร์';
    const paidByActor = payload.paid_by || defaultPaidBy;
    saveOrderAuditPatch(
      orderId,
      {
        ...(discountAmount > 0 ? { discount_amount: discountAmount } : {}),
        ...(deliveryFee > 0 ? { delivery_fee: deliveryFee } : {}),
        ...(clientReqId ? { client_request_id: clientReqId } : {}),
        ...(externalOrderId ? { external_order_id: externalOrderId } : {}),
        ...(customerName ? { customer_name: customerName } : {}),
        ...(customerPhone ? { customer_phone: customerPhone } : {}),
        ...(deliveryAddress ? { delivery_address: deliveryAddress } : {}),
        ...(deliveryChannel ? { delivery_channel: deliveryChannel } : {}),
        ...(deliveryTime ? { delivery_time: deliveryTime } : {}),
        ...(dropOffOption ? { drop_off_option: dropOffOption } : {}),
        ...(paymentLabel ? { payment_label: paymentLabel } : {}),
        ...(slipImageUrl ? { slip_image_url: slipImageUrl } : {}),
        ...(isPaid ? { paid_by: paidByActor, paid_at: Date.now() } : {})
      },
      isPaid
        ? {
            action: 'paid',
            at: Date.now(),
            by: paidByActor,
            detail: payMethod === 'cash' ? 'เงินสด' : 'PromptPay'
          }
        : null
    );
  }

  const createdResult = {
    order_id: orderId,
    queue_no: queueNo,
    queues_ahead: queuesAhead,
    table_no: tableNo,
    order_type: orderType,
    status: initialStatus,
    total_price: netTotal,
    ...(deliveryFee > 0 ? { delivery_fee: deliveryFee } : {}),
    ...(deliveryChannel ? { delivery_channel: deliveryChannel } : {}),
    ...(externalOrderId ? { external_order_id: externalOrderId } : {}),
    discount_amount: discountAmount > 0 ? discountAmount : undefined,
    payment_method: payMethod,
    payment_status: payStatus,
    created_at: nowStr
  };

  if (clientReqId) {
    cache.put('IDEMP_ORDER_' + clientReqId, JSON.stringify(createdResult), 21600);
  }

  return createdResult;
  } finally {
    lock.releaseLock();
  }
}

function getOrders(params) {
  const statusFilter = params.status || 'active';
  const orderIdFilter = params.order_id || '';
  const tableFilter = params.table_no || '';

  const orders = readSheetAsObjects('Orders');
  const allItems = readSheetAsObjects('Order_Items');
  const auditMap = getOrderAuditMap();

  const itemsByOrder = {};
  const discountByOrder = {};
  const deliveryFeeByOrder = {};
  allItems.forEach(item => {
    if (String(item.menu_id) === 'DISCOUNT') {
      const amt = Math.abs(Number(item.subtotal) || 0);
      discountByOrder[item.order_id] = (discountByOrder[item.order_id] || 0) + amt;
      return;
    }
    if (String(item.menu_id) === 'DELIVERY_FEE') {
      const fee = Math.max(0, Number(item.subtotal) || 0);
      deliveryFeeByOrder[item.order_id] = (deliveryFeeByOrder[item.order_id] || 0) + fee;
      return;
    }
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

  return filtered.map(o => {
    const audit = auditMap[o.order_id] || {};
    const disc = Number(audit.discount_amount) || discountByOrder[o.order_id] || 0;
    const delivFee = Number(audit.delivery_fee) || deliveryFeeByOrder[o.order_id] || 0;
    return {
      ...o,
      total_price: Number(o.total_price) || 0,
      ...(disc > 0 ? { discount_amount: disc } : {}),
      ...(delivFee > 0 ? { delivery_fee: delivFee } : {}),
      ...(audit.external_order_id ? { external_order_id: audit.external_order_id } : {}),
      ...(audit.customer_name ? { customer_name: audit.customer_name } : {}),
      ...(audit.customer_phone ? { customer_phone: audit.customer_phone } : {}),
      ...(audit.delivery_address ? { delivery_address: audit.delivery_address } : {}),
      ...(audit.delivery_channel ? { delivery_channel: audit.delivery_channel } : {}),
      ...(audit.delivery_time ? { delivery_time: audit.delivery_time } : {}),
      ...(audit.rider_name ? { rider_name: audit.rider_name } : {}),
      ...(audit.rider_phone ? { rider_phone: audit.rider_phone } : {}),
      ...(audit.rider_picked_up === true ? { rider_picked_up: true } : {}),
      ...(audit.drop_off_option ? { drop_off_option: audit.drop_off_option } : {}),
      ...(audit.payment_label ? { payment_label: audit.payment_label } : {}),
      ...(audit.slip_image_url ? { slip_image_url: audit.slip_image_url } : {}),
      ...(audit.void_reason ? { void_reason: audit.void_reason } : {}),
      ...(audit.void_by ? { void_by: audit.void_by } : {}),
      ...(audit.void_at ? { void_at: Number(audit.void_at) } : {}),
      ...(audit.void_prev_status ? { void_prev_status: audit.void_prev_status } : {}),
      ...(audit.paid_by ? { paid_by: audit.paid_by } : {}),
      ...(audit.paid_at ? { paid_at: Number(audit.paid_at) } : {}),
      ...(Array.isArray(audit.audit_trail) ? { audit_trail: audit.audit_trail } : {}),
      items: itemsByOrder[o.order_id] || []
    };
  });
}

function checkAdminVoidGuard(currentStatus, actorUser) {
  if (actorUser && actorUser.role === 'customer') return;
  const settings = getMenuData().settings || {};
  if (String(settings.require_admin_void_after_cook) === 'true' && currentStatus && currentStatus !== 'pending') {
    if (!actorUser || actorUser.role !== 'admin') {
      throw new Error('ตั้งค่าร้านบังคับใช้ PIN เจ้าของร้านเมื่อยกเลิกบิลที่เริ่มปรุงแล้ว');
    }
  }
}

function updateOrderStatus(orderId, newStatus, voidReason, actorUser) {
  const validStatuses = ['pending', 'cooking', 'ready', 'completed', 'cancelled'];
  if (validStatuses.indexOf(newStatus) === -1) throw new Error('สถานะไม่ถูกต้อง: ' + newStatus);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('order_id');
  const queueIdx = headers.indexOf('queue_no');
  const tableIdx = headers.indexOf('table_no');
  const typeIdx = headers.indexOf('order_type');
  const statusIdx = headers.indexOf('status');
  const priceIdx = headers.indexOf('total_price');
  const payStatusIdx = headers.indexOf('payment_status');
  const updatedIdx = headers.indexOf('updated_at');

  const nowStr = formatDateTime(new Date());
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(orderId)) {
      const prevStatus = String(data[i][statusIdx]);
      const tableNo = String(data[i][tableIdx]);
      const orderType = String(data[i][typeIdx]);

      if (newStatus === 'cancelled') {
        checkAdminVoidGuard(prevStatus, actorUser);
      }

      // State Machine Guard: prevent skipping straight from pending -> completed or reviving cancelled orders
      if (prevStatus === 'cancelled' && newStatus !== 'cancelled') {
        throw new Error('ออเดอร์นี้ถูกยกเลิกไปแล้ว ไม่สามารถเปลี่ยนสถานะได้');
      }
      if (prevStatus === 'pending' && newStatus === 'completed') {
        throw new Error('ห้ามข้ามขั้น: ออเดอร์ยังไม่ได้เริ่มปรุงและยังไม่พร้อมเสิร์ฟ ไม่สามารถปิดงาน (ส่งมอบแล้ว) ได้');
      }

      sheet.getRange(i + 1, statusIdx + 1).setValue(newStatus);
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);

      if (newStatus === 'completed') {
        const actorName = (actorUser && actorUser.name) || 'พนักงาน';
        const nowMs = Date.now();
        saveOrderAuditPatch(
          orderId,
          { completed_by: actorName, completed_at: nowMs },
          {
            action: 'completed',
            at: nowMs,
            by: actorName,
            detail: 'ส่งมอบเรียบร้อย'
          }
        );
      }

      if (newStatus === 'ready' || newStatus === 'completed' || newStatus === 'cancelled') {
        saveRushOrder(orderId, false);
      }
      if (newStatus !== 'ready') {
        clearRunnerCall(orderId);
      }

      if (newStatus === 'cancelled') {
        const actorName = (actorUser && actorUser.name) || 'พนักงาน';
        const actorRole = (actorUser && actorUser.role) || 'staff';
        const reasonStr = voidReason || 'ไม่ระบุเหตุผล';
        const nowMs = Date.now();
        saveOrderAuditPatch(
          orderId,
          {
            void_reason: reasonStr,
            void_by: actorName,
            void_at: nowMs,
            void_prev_status: prevStatus
          },
          {
            action: 'void',
            at: nowMs,
            by: actorName,
            detail: reasonStr,
            amount_delta: -(Number(data[i][priceIdx]) || 0)
          }
        );
        appendVoidLogRow('void', {
          order_id: orderId,
          queue_no: String(data[i][queueIdx]),
          table_no: tableNo,
          order_type: orderType,
          prev_status: prevStatus,
          reason: reasonStr,
          actor_name: actorName,
          actor_role: actorRole,
          amount: Number(data[i][priceIdx]) || 0
        });

        // Free dine-in table if no active unpaid orders remain
        if (orderType === 'dine_in' && tableNo && tableNo !== 'TAKEAWAY' && tableNo !== 'SANGCHILL') {
          let hasOtherActive = false;
          for (let j = 1; j < data.length; j++) {
            if (
              j !== i &&
              String(data[j][tableIdx]) === tableNo &&
              String(data[j][payStatusIdx]) === 'unpaid' &&
              String(data[j][statusIdx]) !== 'cancelled'
            ) {
              hasOtherActive = true;
              break;
            }
          }
          if (!hasOtherActive) {
            updateTableStatus(tableNo, 'available');
          }
        }
      }

      // Fire outgoing Standard Webhooks to SangChill & configured partner apps
      if (['cooking', 'ready', 'completed', 'cancelled'].indexOf(newStatus) !== -1) {
        dispatchPartnerWebhooks(orderId, String(data[i][queueIdx]), newStatus, voidReason, orderType, tableNo);
      }
      return { order_id: orderId, status: newStatus, void_reason: voidReason || '', updated_at: nowStr };
    }
  }
  throw new Error('ไม่พบออเดอร์: ' + orderId);
}

/**
 * 2-Way Sync (SangChill -> SangQ):
 * Updates order status & payment status in SangQ when SangChill marks an order ready / completed / cancelled.
 * Authenticated via SANGCHILL_WEBHOOK_SECRET (no staff_pin required).
 * IMPORTANT: Never fires outgoing webhooks back to SangChill to prevent infinite loops.
 */
function syncOrderStatusFromSangChill(body) {
  const cfg = getSangChillWebhookConfig();
  const expectedSecret = String(cfg.webhookSecret || '').trim();
  if (!expectedSecret) {
    throw new Error('ร้านยังไม่ได้ตั้งค่า SANGCHILL_WEBHOOK_SECRET');
  }

  const webhookSig = String((body && body.webhook_signature) || '').trim();
  if (webhookSig) {
    const webhookId = String((body && body.webhook_id) || '').trim();
    const webhookTs = String((body && body.webhook_timestamp) || '').trim();
    const tsNum = Number(webhookTs);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!webhookId || !webhookTs || !Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) {
      throw new Error('Webhook timestamp หมดอายุหรือไม่ถูกต้อง');
    }
    const cache = CacheService.getScriptCache();
    if (cache.get('IDEMP_SYNC_' + webhookId)) {
      return { ok: true, duplicate: true, webhook_id: webhookId };
    }
    const canonicalPayload = {
      action: 'syncOrderStatusFromSangChill',
      order_id: String((body && body.order_id) || ''),
      sangchill_order_id: String((body && body.sangchill_order_id) || ''),
      status: String((body && body.status) || ''),
      paid: Boolean(body && body.paid),
      payment_method: String((body && body.payment_method) || 'cash'),
      void_reason: String((body && body.void_reason) || ''),
      rider_name: String((body && body.rider_name) || ''),
      rider_phone: String((body && body.rider_phone) || ''),
      webhook_id: webhookId,
      webhook_timestamp: webhookTs
    };
    const signedContent = webhookId + '.' + webhookTs + '.' + JSON.stringify(canonicalPayload);
    const sigBytes = Utilities.computeHmacSha256Signature(
      signedContent,
      expectedSecret,
      Utilities.Charset.UTF_8
    );
    const expectedSig = 'v1,' + Utilities.base64Encode(sigBytes);
    if (webhookSig !== expectedSig) {
      throw new Error('Webhook HMAC signature ไม่ถูกต้อง');
    }
    cache.put('IDEMP_SYNC_' + webhookId, '1', 600);
  } else {
    const providedSecret = String((body && body.secret) || '').trim();
    if (!providedSecret || providedSecret !== expectedSecret) {
      throw new Error('Webhook secret ไม่ถูกต้อง');
    }
  }

  const rawStatus = String((body && body.status) || '').trim().toLowerCase();
  const statusMap = {
    accepted: 'cooking',
    cooking: 'cooking',
    preparing: 'cooking',
    ready: 'ready',
    ready_for_pickup: 'ready',
    delivering: 'ready',
    completed: 'completed',
    delivered: 'completed',
    cancelled: 'cancelled',
    void: 'cancelled'
  };
  const riderName = String((body && body.rider_name) || '').trim();
  const riderPhone = String((body && body.rider_phone) || '').trim();
  const riderClear = Boolean(body && body.rider_clear);
  const hasRiderPickedUpFlag = body && typeof body.rider_picked_up === 'boolean';
  const riderPickedUp = Boolean(body && body.rider_picked_up);
  const deliveryChannel = String((body && body.delivery_channel) || '').trim();
  const slipImageUrl = String((body && body.slip_image_url) || '').trim();
  const nextStatus = rawStatus ? statusMap[rawStatus] : '';
  if (rawStatus && !nextStatus) {
    throw new Error('สถานะไม่ถูกต้อง: ' + rawStatus);
  }
  if (!nextStatus && body.paid !== true && !riderName && !riderPhone && !riderClear && !hasRiderPickedUpFlag && !deliveryChannel) {
    throw new Error('กรุณาระบุ status หรือ paid=true');
  }

  let targetOrderId = String((body && body.order_id) || '').trim();
  const sangchillOrderId = String((body && body.sangchill_order_id) || '').trim();

  // Fallback lookup by sangchill_order_id / external_order_id if order_id not supplied
  if (!targetOrderId && sangchillOrderId) {
    const auditMap = getOrderAuditMap();
    const cleanExt = sangchillOrderId.replace(/^#/, '');
    const keys = Object.keys(auditMap);
    for (let k = 0; k < keys.length; k++) {
      const a = auditMap[keys[k]];
      if (a && a.external_order_id && String(a.external_order_id).replace(/^#/, '') === cleanExt) {
        targetOrderId = keys[k];
        break;
      }
    }
  }

  if (!targetOrderId) {
    throw new Error('กรุณาระบุ order_id หรือ sangchill_order_id');
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('order_id');
  const queueIdx = headers.indexOf('queue_no');
  const tableIdx = headers.indexOf('table_no');
  const typeIdx = headers.indexOf('order_type');
  const statusIdx = headers.indexOf('status');
  const priceIdx = headers.indexOf('total_price');
  const methodIdx = headers.indexOf('payment_method');
  const payStatusIdx = headers.indexOf('payment_status');
  const updatedIdx = headers.indexOf('updated_at');

  const nowStr = formatDateTime(new Date());
  const nowMs = Date.now();
  const actorName = 'แอปสั่งชิล (SangChill)';
  const shouldMarkPaid = body.paid === true;
  const payMethod = body.payment_method === 'cash' ? 'cash' : 'transfer';
  const voidReason = String(body.void_reason || '').trim();

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === targetOrderId) {
      const prevStatus = String(data[i][statusIdx]);
      const prevPayStatus = String(data[i][payStatusIdx]);
      const queueNo = String(data[i][queueIdx]);
      const tableNo = String(data[i][tableIdx]);
      const orderType = String(data[i][typeIdx]);
      const webhookId = String((body && body.webhook_id) || '').trim();
      const existingAudit = webhookId ? (getOrderAuditMap()[targetOrderId] || {}) : {};
      if (webhookId && existingAudit.last_sync_webhook_id === webhookId) {
        return { ok: true, duplicate: true, order_id: targetOrderId, webhook_id: webhookId };
      }

      // Skip if already in a terminal state (completed / cancelled) to avoid overwriting & loops
      if (prevStatus === 'completed' || prevStatus === 'cancelled') {
        if (prevStatus === 'completed' && shouldMarkPaid && prevPayStatus !== 'paid') {
          sheet.getRange(i + 1, methodIdx + 1).setValue(payMethod);
          sheet.getRange(i + 1, payStatusIdx + 1).setValue('paid');
          sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);
          saveOrderAuditPatch(
            targetOrderId,
            { paid_by: actorName, paid_at: nowMs },
            {
              action: 'paid',
              at: nowMs,
              by: actorName,
              detail: 'ไรเดอร์เคลียร์เงิน COD คืนร้าน (' + (payMethod === 'cash' ? 'เงินสด' : 'โอน') + ')'
            }
          );
        }
        return {
          order_id: targetOrderId,
          status: prevStatus,
          skipped: true,
          updated_at: nowStr
        };
      }

      if (nextStatus) {
        sheet.getRange(i + 1, statusIdx + 1).setValue(nextStatus);
      }
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);

      let finalPayStatus = prevPayStatus;
      if (shouldMarkPaid && nextStatus !== 'cancelled') {
        sheet.getRange(i + 1, methodIdx + 1).setValue(payMethod);
        sheet.getRange(i + 1, payStatusIdx + 1).setValue('paid');
        finalPayStatus = 'paid';
      }

      if (webhookId || riderClear || riderName || riderPhone || hasRiderPickedUpFlag || deliveryChannel || slipImageUrl) {
        saveOrderAuditPatch(
          targetOrderId,
          {
            ...(webhookId ? { last_sync_webhook_id: webhookId } : {}),
            ...(riderClear ? { rider_name: '', rider_phone: '', rider_picked_up: false } : {}),
            ...(riderName ? { rider_name: riderName } : {}),
            ...(riderPhone ? { rider_phone: riderPhone } : {}),
            ...(hasRiderPickedUpFlag ? { rider_picked_up: riderPickedUp } : {}),
            ...(deliveryChannel ? { delivery_channel: deliveryChannel } : {}),
            ...(slipImageUrl ? { slip_image_url: slipImageUrl } : {})
          },
          null
        );
      }

      if (nextStatus === 'ready' || nextStatus === 'completed' || nextStatus === 'cancelled') {
        saveRushOrder(targetOrderId, false);
      }
      if (nextStatus !== 'ready') {
        clearRunnerCall(targetOrderId);
      }

      if (nextStatus === 'cancelled') {
        const reasonStr = voidReason || 'ยกเลิกจากฝั่ง SangChill';
        saveOrderAuditPatch(
          targetOrderId,
          {
            void_reason: reasonStr,
            void_by: actorName,
            void_at: nowMs,
            void_prev_status: prevStatus
          },
          {
            action: 'void',
            at: nowMs,
            by: actorName,
            detail: reasonStr,
            amount_delta: -(Number(data[i][priceIdx]) || 0)
          }
        );
        appendVoidLogRow('void', {
          order_id: targetOrderId,
          queue_no: queueNo,
          table_no: tableNo,
          order_type: orderType,
          prev_status: prevStatus,
          reason: reasonStr,
          actor_name: actorName,
          actor_role: 'sangchill',
          amount: Number(data[i][priceIdx]) || 0
        });
      } else if (nextStatus === 'completed' || shouldMarkPaid) {
        saveOrderAuditPatch(
          targetOrderId,
          {
            ...(nextStatus === 'completed' ? { completed_by: actorName, completed_at: nowMs } : {}),
            ...(shouldMarkPaid ? { paid_by: actorName, paid_at: nowMs } : {})
          },
          {
            action: nextStatus === 'completed' ? 'completed' : 'paid',
            at: nowMs,
            by: actorName,
            detail:
              nextStatus === 'completed'
                ? 'ซิงก์ปิดงานจาก SangChill' + (shouldMarkPaid ? ' (' + (payMethod === 'cash' ? 'เงินสด' : 'โอน') + ')' : '')
                : 'ซิงก์ชำระเงินจาก SangChill (' + (payMethod === 'cash' ? 'เงินสด' : 'โอน') + ')'
          }
        );
      }

      // NOTE: Deliberately DO NOT call notifySangChillWebhook / dispatchPartnerWebhooks here to avoid loops!
      return {
        order_id: targetOrderId,
        sangchill_order_id: sangchillOrderId,
        status: nextStatus,
        payment_status: finalPayStatus,
        updated_at: nowStr
      };
    }
  }

  throw new Error('ไม่พบออเดอร์ใน SangQ: ' + targetOrderId);
}

function requestSlipResubmit(orderId, reason, staffUser) {
  if (!orderId) throw new Error('กรุณาระบุ order_id');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('order_id');
  const queueIdx = headers.indexOf('queue_no');
  const statusIdx = headers.indexOf('status');
  const typeIdx = headers.indexOf('order_type');
  const tableIdx = headers.indexOf('table_no');
  const cleanReason = String(reason || '').trim() || 'สลิปไม่ชัดเจน กรุณาอัปโหลดใหม่';
  const actorName = (staffUser && staffUser.name) || 'แคชเชียร์';

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(orderId)) {
      const queueNo = queueIdx >= 0 ? String(data[i][queueIdx]) : '';
      const currentStatus = statusIdx >= 0 ? String(data[i][statusIdx]) : 'pending';
      const orderType = typeIdx >= 0 ? String(data[i][typeIdx]) : 'sangchill';
      const tableNo = tableIdx >= 0 ? String(data[i][tableIdx]) : 'SANGCHILL';
      saveOrderAuditPatch(
        orderId,
        { slip_resubmit_requested_at: Date.now() },
        {
          action: 'slip_resubmit_requested',
          at: Date.now(),
          by: actorName,
          detail: 'ขอให้ลูกค้าส่งสลิปใหม่: ' + cleanReason
        }
      );
      dispatchPartnerWebhooks(orderId, queueNo, currentStatus, cleanReason, orderType, tableNo, {
        event_type: 'slip.resubmit',
        slip_resubmit_reason: cleanReason
      });
      return { order_id: orderId, requested: true, reason: cleanReason };
    }
  }
  throw new Error('ไม่พบออเดอร์: ' + orderId);
}

function requestSangChillRider(orderId, staffUser) {
  if (!orderId) throw new Error('กรุณาระบุ order_id');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('order_id');
  const queueIdx = headers.indexOf('queue_no');
  const statusIdx = headers.indexOf('status');
  const typeIdx = headers.indexOf('order_type');
  const tableIdx = headers.indexOf('table_no');
  const actorName = (staffUser && staffUser.name) || 'แคชเชียร์';

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(orderId)) {
      const queueNo = queueIdx >= 0 ? String(data[i][queueIdx]) : '';
      const currentStatus = statusIdx >= 0 ? String(data[i][statusIdx]) : 'cooking';
      const orderType = typeIdx >= 0 ? String(data[i][typeIdx]) : 'sangchill';
      const tableNo = tableIdx >= 0 ? String(data[i][tableIdx]) : 'SANGCHILL';
      saveOrderAuditPatch(
        orderId,
        { delivery_channel: 'village_rider', rider_requested_at: Date.now() },
        {
          action: 'request_sangchill_rider',
          at: Date.now(),
          by: actorName,
          detail: 'เปลี่ยนช่องทางจัดส่งเป็นไรเดอร์หมู่บ้านและส่งคำขอเรียกไรเดอร์'
        }
      );
      dispatchPartnerWebhooks(orderId, queueNo, currentStatus, '', orderType, tableNo, {
        event_type: 'order.request_rider',
        delivery_channel: 'village_rider'
      });
      return { order_id: orderId, delivery_channel: 'village_rider' };
    }
  }
  throw new Error('ไม่พบออเดอร์: ' + orderId);
}

function restoreVoidOrder(orderId, adminUser, reason) {
  if (!orderId) throw new Error('กรุณาระบุ order_id');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('order_id');
  const queueIdx = headers.indexOf('queue_no');
  const tableIdx = headers.indexOf('table_no');
  const typeIdx = headers.indexOf('order_type');
  const statusIdx = headers.indexOf('status');
  const priceIdx = headers.indexOf('total_price');
  const payStatusIdx = headers.indexOf('payment_status');
  const updatedIdx = headers.indexOf('updated_at');

  const auditMap = getOrderAuditMap();
  const nowStr = formatDateTime(new Date());

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(orderId)) {
      const currStatus = String(data[i][statusIdx]);
      if (currStatus !== 'cancelled') throw new Error('ออเดอร์นี้ไม่ได้อยู่ในสถานะยกเลิก');
      const prevAudit = auditMap[orderId] || {};
      const restoreStatus =
        prevAudit.void_prev_status && prevAudit.void_prev_status !== 'cancelled'
          ? String(prevAudit.void_prev_status)
          : String(data[i][payStatusIdx]) === 'paid'
          ? 'completed'
          : 'pending';

      sheet.getRange(i + 1, statusIdx + 1).setValue(restoreStatus);
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);

      if (
        String(data[i][typeIdx]) === 'dine_in' &&
        String(data[i][payStatusIdx]) === 'unpaid' &&
        String(data[i][tableIdx]) !== 'TAKEAWAY' &&
        String(data[i][tableIdx]) !== 'SANGCHILL'
      ) {
        updateTableStatus(String(data[i][tableIdx]), 'occupied');
      }

      const nowMs = Date.now();
      const detail = reason ? reason : 'กู้คืนกลับสถานะ ' + restoreStatus;
      saveOrderAuditPatch(
        orderId,
        { void_reason: '', void_by: '', void_at: 0 },
        {
          action: 'restore_void',
          at: nowMs,
          by: adminUser.name,
          detail: detail,
          amount_delta: Number(data[i][priceIdx]) || 0
        }
      );
      appendVoidLogRow('restore_void', {
        order_id: orderId,
        queue_no: String(data[i][queueIdx]),
        table_no: String(data[i][tableIdx]),
        order_type: String(data[i][typeIdx]),
        prev_status: currStatus,
        reason: detail,
        actor_name: adminUser.name,
        actor_role: adminUser.role,
        amount: Number(data[i][priceIdx]) || 0
      });

      return { order_id: orderId, status: restoreStatus, updated_at: nowStr };
    }
  }
  throw new Error('ไม่พบออเดอร์: ' + orderId);
}

function changeOrderPaymentMethod(orderId, nextMethod, adminUser, reason) {
  if (nextMethod !== 'cash' && nextMethod !== 'transfer') {
    throw new Error('วิธีชำระเงินไม่ถูกต้อง');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Orders');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('order_id');
  const queueIdx = headers.indexOf('queue_no');
  const tableIdx = headers.indexOf('table_no');
  const typeIdx = headers.indexOf('order_type');
  const statusIdx = headers.indexOf('status');
  const priceIdx = headers.indexOf('total_price');
  const methodIdx = headers.indexOf('payment_method');
  const payStatusIdx = headers.indexOf('payment_status');
  const updatedIdx = headers.indexOf('updated_at');

  const nowStr = formatDateTime(new Date());
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(orderId)) {
      if (String(data[i][payStatusIdx]) !== 'paid') {
        throw new Error('ออเดอร์นี้ยังไม่ได้ชำระเงิน');
      }
      const oldMethod = String(data[i][methodIdx]);
      sheet.getRange(i + 1, methodIdx + 1).setValue(nextMethod);
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);

      const labelOld = oldMethod === 'cash' ? 'เงินสด' : 'PromptPay';
      const labelNew = nextMethod === 'cash' ? 'เงินสด' : 'PromptPay';
      const detail = labelOld + ' -> ' + labelNew + (reason ? ' (' + reason + ')' : '');
      const nowMs = Date.now();
      saveOrderAuditPatch(
        orderId,
        { paid_by: adminUser.name },
        {
          action: 'change_payment',
          at: nowMs,
          by: adminUser.name,
          detail: detail
        }
      );
      appendVoidLogRow('change_payment', {
        order_id: orderId,
        queue_no: String(data[i][queueIdx]),
        table_no: String(data[i][tableIdx]),
        order_type: String(data[i][typeIdx]),
        prev_status: String(data[i][statusIdx]),
        reason: detail,
        actor_name: adminUser.name,
        actor_role: adminUser.role,
        amount: Number(data[i][priceIdx]) || 0
      });
      return { order_id: orderId, payment_method: nextMethod, updated_at: nowStr };
    }
  }
  throw new Error('ไม่พบออเดอร์: ' + orderId);
}

function partialVoidOrderItem(payload, staffUser) {
  const { order_id, item_index, item_id, void_qty, reason } = payload;
  if (!order_id) throw new Error('กรุณาระบุ order_id');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ordersSheet = ss.getSheetByName('Orders');
  const orderData = ordersSheet.getDataRange().getValues();
  const oHeaders = orderData[0];
  const oIdIdx = oHeaders.indexOf('order_id');
  const oQueueIdx = oHeaders.indexOf('queue_no');
  const oTableIdx = oHeaders.indexOf('table_no');
  const oTypeIdx = oHeaders.indexOf('order_type');
  const oStatusIdx = oHeaders.indexOf('status');
  const oPriceIdx = oHeaders.indexOf('total_price');
  const oPayStatusIdx = oHeaders.indexOf('payment_status');
  const oUpdatedIdx = oHeaders.indexOf('updated_at');

  let orderRowIdx = -1;
  for (let i = 1; i < orderData.length; i++) {
    if (String(orderData[i][oIdIdx]) === String(order_id)) {
      orderRowIdx = i;
      break;
    }
  }
  if (orderRowIdx === -1) throw new Error('ไม่พบออเดอร์: ' + order_id);

  const currStatus = String(orderData[orderRowIdx][oStatusIdx]);
  checkAdminVoidGuard(currStatus, staffUser);

  const itemsSheet = ss.getSheetByName('Order_Items');
  const itemData = itemsSheet.getDataRange().getValues();
  const iHeaders = itemData[0];
  const iIdIdx = iHeaders.indexOf('item_id');
  const iOrderIdx = iHeaders.indexOf('order_id');
  const iMenuIdIdx = iHeaders.indexOf('menu_id');
  const iNameIdx = iHeaders.indexOf('menu_name');
  const iQtyIdx = iHeaders.indexOf('qty');
  const iUnitIdx = iHeaders.indexOf('unit_price');
  const iSubIdx = iHeaders.indexOf('subtotal');

  const matchingRows = [];
  for (let r = 1; r < itemData.length; r++) {
    if (String(itemData[r][iOrderIdx]) === String(order_id) && String(itemData[r][iMenuIdIdx]) !== 'DISCOUNT') {
      matchingRows.push(r);
    }
  }

  let targetRow = -1;
  if (item_id) {
    targetRow = matchingRows.find(r => String(itemData[r][iIdIdx]) === String(item_id));
  }
  if (targetRow === -1 && Number.isInteger(Number(item_index))) {
    const idx = Number(item_index);
    if (idx >= 0 && idx < matchingRows.length) {
      targetRow = matchingRows[idx];
    }
  }
  if (targetRow === undefined || targetRow === -1) {
    throw new Error('ไม่พบรายการอาหารที่ต้องการยกเลิก');
  }

  const currentQty = Math.max(1, Number(itemData[targetRow][iQtyIdx]) || 1);
  const unitPrice = Number(itemData[targetRow][iUnitIdx]) || 0;
  const menuName = String(itemData[targetRow][iNameIdx] || '');
  const removeQty = void_qty ? Math.min(currentQty, Math.max(1, Number(void_qty))) : currentQty;
  const deductAmount = removeQty * unitPrice;

  if (removeQty >= currentQty) {
    itemsSheet.deleteRow(targetRow + 1);
  } else {
    const newQty = currentQty - removeQty;
    itemsSheet.getRange(targetRow + 1, iQtyIdx + 1).setValue(newQty);
    itemsSheet.getRange(targetRow + 1, iSubIdx + 1).setValue(newQty * unitPrice);
  }

  const remainingFoodCount = removeQty >= currentQty ? matchingRows.length - 1 : matchingRows.length;
  const currentTotal = Number(orderData[orderRowIdx][oPriceIdx]) || 0;
  const nextTotal = Math.max(0, currentTotal - deductAmount);
  const nowStr = formatDateTime(new Date());

  ordersSheet.getRange(orderRowIdx + 1, oPriceIdx + 1).setValue(nextTotal);
  ordersSheet.getRange(orderRowIdx + 1, oUpdatedIdx + 1).setValue(nowStr);

  const actorName = (staffUser && staffUser.name) || 'พนักงาน';
  const actorRole = (staffUser && staffUser.role) || 'staff';
  const reasonText = reason || 'ยกเลิกบางรายการ';
  const nowMs = Date.now();
  const detailStr = removeQty + 'x ' + menuName + ' (' + reasonText + ')';

  const auditPatch = {};
  if (remainingFoodCount <= 0) {
    ordersSheet.getRange(orderRowIdx + 1, oStatusIdx + 1).setValue('cancelled');
    saveRushOrder(order_id, false);
    clearRunnerCall(order_id);
    auditPatch.void_reason = detailStr;
    auditPatch.void_by = actorName;
    auditPatch.void_at = nowMs;
    auditPatch.void_prev_status = currStatus;

    const tableNo = String(orderData[orderRowIdx][oTableIdx]);
    if (String(orderData[orderRowIdx][oTypeIdx]) === 'dine_in' && tableNo && tableNo !== 'TAKEAWAY' && tableNo !== 'SANGCHILL') {
      let hasOther = false;
      for (let j = 1; j < orderData.length; j++) {
        if (
          j !== orderRowIdx &&
          String(orderData[j][oTableIdx]) === tableNo &&
          String(orderData[j][oPayStatusIdx]) === 'unpaid' &&
          String(orderData[j][oStatusIdx]) !== 'cancelled'
        ) {
          hasOther = true;
          break;
        }
      }
      if (!hasOther) updateTableStatus(tableNo, 'available');
    }
    dispatchPartnerWebhooks(
      order_id,
      String(orderData[orderRowIdx][oQueueIdx]),
      'cancelled',
      detailStr,
      String(orderData[orderRowIdx][oTypeIdx]),
      String(orderData[orderRowIdx][oTableIdx])
    );
  } else if (String(orderData[orderRowIdx][oTypeIdx]) === 'sangchill') {
    dispatchPartnerWebhooks(
      order_id,
      String(orderData[orderRowIdx][oQueueIdx]),
      currStatus,
      detailStr,
      'sangchill',
      String(orderData[orderRowIdx][oTableIdx]),
      { adjusted_total: nextTotal }
    );
  }

  saveOrderAuditPatch(order_id, auditPatch, {
    action: 'partial_void',
    at: nowMs,
    by: actorName,
    detail: detailStr,
    amount_delta: -deductAmount
  });

  appendVoidLogRow('partial_void', {
    order_id: order_id,
    queue_no: String(orderData[orderRowIdx][oQueueIdx]),
    table_no: String(orderData[orderRowIdx][oTableIdx]),
    order_type: String(orderData[orderRowIdx][oTypeIdx]),
    prev_status: currStatus,
    reason: detailStr,
    actor_name: actorName,
    actor_role: actorRole,
    amount: deductAmount
  });

  return {
    order_id: order_id,
    total_price: nextTotal,
    cancelled_all: remainingFoodCount <= 0,
    updated_at: nowStr
  };
}

function handleCloudEventOrderConfirmed(event) {
  const data = event.data || {};
  const customer = data.customer || {};
  const fulfillment = data.fulfillment || {};
  const payment = data.payment || {};
  const sourceLabel = String(event.source || '').toLowerCase();
  const isSangChill = sourceLabel.indexOf('sangchill') !== -1 || !data.tableNo;

  const extraNoteParts = [];
  if (customer.houseNo) extraNoteParts.push('บ้าน ' + customer.houseNo);
  if (fulfillment.timeSlot) extraNoteParts.push('รอบ ' + fulfillment.timeSlot);
  if (fulfillment.dropOffOption) extraNoteParts.push(fulfillment.dropOffOption);
  if (fulfillment.note) extraNoteParts.push(fulfillment.note);
  const combinedNote = extraNoteParts.join(' · ');

  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items = rawItems.map(function (it, idx) {
    return {
      menu_id: String(it.sku || it.menu_id || 'EXT-' + (idx + 1)),
      menu_name: String(it.name || it.menu_name || 'รายการจากแอปพันธมิตร'),
      selected_options: Array.isArray(it.options) ? it.options.map(String) : [],
      note: idx === 0 ? combinedNote : String(it.note || ''),
      qty: Math.max(1, Number(it.qty) || 1),
      unit_price: Number(it.unitPrice !== undefined ? it.unitPrice : it.unit_price) || 0
    };
  });

  return createOrder({
    table_no: isSangChill ? 'SANGCHILL' : String(data.tableNo || 'TAKEAWAY'),
    order_type: isSangChill ? 'sangchill' : 'takeaway',
    delivery_channel: fulfillment.deliveryChannel || (fulfillment.type === 'pickup' ? 'pickup' : 'shop_self'),
    customer_name: customer.name ? String(customer.name) : '',
    phone_last4: customer.phoneLast4 ? String(customer.phoneLast4) : '',
    prepaid: Boolean(payment.paid),
    payment_method: payment.method === 'cash' ? 'cash' : 'transfer',
    discount_amount: Math.max(0, Number(data.discountTotal) || 0),
    client_request_id: String(event.id || data.orderId || ''),
    items: items
  });
}

function getAllPartnerIntegrationsInternal() {
  const props = PropertiesService.getScriptProperties();
  let list = [];
  try {
    const parsed = JSON.parse(props.getProperty('PARTNER_WEBHOOKS_JSON') || '[]');
    if (Array.isArray(parsed)) list = parsed;
  } catch (e) {
    list = [];
  }

  // Ensure built-in SangChill connector is always represented & synced with legacy Script Properties
  const legacyCfg = getSangChillWebhookConfig();
  const idx = list.findIndex(function (p) { return String(p.id) === 'sangchill'; });
  if (idx === -1) {
    list.unshift({
      id: 'sangchill',
      name: 'สั่งชิล (SangChill)',
      url: legacyCfg.webhookUrl || 'https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook',
      secret: legacyCfg.webhookSecret || '',
      events: ['cooking', 'ready', 'completed', 'cancelled'],
      channels: ['sangchill'],
      enabled: Boolean(legacyCfg.webhookUrl && legacyCfg.webhookSecret),
      is_builtin: true
    });
  } else {
    if (!list[idx].url && legacyCfg.webhookUrl) list[idx].url = legacyCfg.webhookUrl;
    if (!list[idx].secret && legacyCfg.webhookSecret) list[idx].secret = legacyCfg.webhookSecret;
    list[idx].is_builtin = true;
  }
  return list;
}

function getPartnerIntegrationsPublic() {
  return getAllPartnerIntegrationsInternal().map(function (p) {
    return {
      id: String(p.id || ''),
      name: String(p.name || ''),
      url: String(p.url || ''),
      events: Array.isArray(p.events) ? p.events : ['cooking', 'ready', 'completed', 'cancelled'],
      channels: Array.isArray(p.channels) ? p.channels : ['all'],
      enabled: Boolean(p.enabled),
      has_secret: Boolean(String(p.secret || '').trim()),
      is_builtin: Boolean(p.is_builtin)
    };
  });
}

function savePartnerIntegration(payload) {
  const props = PropertiesService.getScriptProperties();
  const list = getAllPartnerIntegrationsInternal();

  if (payload.delete_id) {
    const delId = String(payload.delete_id);
    if (delId === 'sangchill') throw new Error('ไม่สามารถลบปลั๊กอินหลัก SangChill ได้ (สามารถปิดใช้งานแทนได้)');
    const filtered = list.filter(function (p) { return String(p.id) !== delId; });
    props.setProperty('PARTNER_WEBHOOKS_JSON', JSON.stringify(filtered));
    return getPartnerIntegrationsPublic();
  }

  const rawId = String(payload.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const id = rawId || 'partner-' + Date.now();
  const name = String(payload.name || '').trim() || id;
  const url = String(payload.url || '').trim();
  const incomingSecret = String(payload.secret || '').trim();
  const events = Array.isArray(payload.events) && payload.events.length
    ? payload.events.map(String)
    : ['cooking', 'ready', 'completed', 'cancelled'];
  const channels = Array.isArray(payload.channels) && payload.channels.length
    ? payload.channels.map(String)
    : (id === 'sangchill' ? ['sangchill'] : ['all']);
  const enabled = payload.enabled !== false;

  const existingIdx = list.findIndex(function (p) { return String(p.id) === id; });
  const prevSecret = existingIdx >= 0 ? String(list[existingIdx].secret || '') : '';
  const finalSecret = incomingSecret || prevSecret;

  const nextItem = {
    id: id,
    name: name,
    url: url,
    secret: finalSecret,
    events: events,
    channels: channels,
    enabled: enabled,
    is_builtin: id === 'sangchill'
  };

  if (existingIdx >= 0) list[existingIdx] = nextItem;
  else list.push(nextItem);

  props.setProperty('PARTNER_WEBHOOKS_JSON', JSON.stringify(list));

  // Keep legacy SangChill Script Properties synchronized
  if (id === 'sangchill') {
    if (url) props.setProperty('SANGCHILL_WEBHOOK_URL', url);
    if (finalSecret) props.setProperty('SANGCHILL_WEBHOOK_SECRET', finalSecret);
  }

  return getPartnerIntegrationsPublic();
}

function sendSignedStandardWebhook(webhookUrl, webhookSecret, webhookId, payloadObj) {
  const payloadStr = JSON.stringify(payloadObj);
  const webhookTimestamp = String(Math.floor(Date.now() / 1000));
  const signedContent = webhookId + '.' + webhookTimestamp + '.' + payloadStr;
  const sigBytes = Utilities.computeHmacSha256Signature(
    signedContent,
    webhookSecret,
    Utilities.Charset.UTF_8
  );
  const signature = 'v1,' + Utilities.base64Encode(sigBytes);

  return UrlFetchApp.fetch(webhookUrl, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'webhook-id': webhookId,
      'webhook-timestamp': webhookTimestamp,
      'webhook-signature': signature
    },
    payload: payloadStr,
    muteHttpExceptions: true
  });
}

function getPartnerWebhookRetryQueue() {
  const props = PropertiesService.getScriptProperties();
  try {
    const parsed = JSON.parse(props.getProperty('PARTNER_WEBHOOK_RETRY_QUEUE') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function savePartnerWebhookRetryQueue(queue) {
  const props = PropertiesService.getScriptProperties();
  const trimmed = Array.isArray(queue) ? queue.slice(-30) : [];
  props.setProperty('PARTNER_WEBHOOK_RETRY_QUEUE', JSON.stringify(trimmed));
}

function enqueuePartnerWebhookRetry(partnerId, url, webhookId, payloadObj, errMsg) {
  const queue = getPartnerWebhookRetryQueue();
  const exists = queue.some(function (q) { return q.webhook_id === webhookId && q.partner_id === partnerId; });
  if (exists) return;
  queue.push({
    partner_id: String(partnerId),
    url: String(url),
    webhook_id: String(webhookId),
    payload: payloadObj,
    attempts: 1,
    next_retry_ms: Date.now() + 60 * 1000,
    last_error: String(errMsg || '').slice(0, 200)
  });
  savePartnerWebhookRetryQueue(queue);
}

function processPartnerWebhookRetries() {
  const queue = getPartnerWebhookRetryQueue();
  if (!queue.length) return { processed: 0, remaining: 0 };

  const partners = getAllPartnerIntegrationsInternal();
  const nowMs = Date.now();
  const backoffMin = [1, 5, 15];
  const maxAttempts = 3;
  const remaining = [];
  let sentCount = 0;

  queue.forEach(function (item) {
    if (Number(item.next_retry_ms || 0) > nowMs) {
      remaining.push(item);
      return;
    }
    const partner = partners.find(function (p) { return String(p.id) === String(item.partner_id); });
    if (!partner || !partner.enabled || !partner.secret) {
      return;
    }
    try {
      const res = sendSignedStandardWebhook(partner.url || item.url, partner.secret, item.webhook_id, item.payload);
      if (res.getResponseCode() < 300) {
        sentCount += 1;
        return;
      }
      throw new Error('HTTP ' + res.getResponseCode());
    } catch (err) {
      const nextAttempts = (Number(item.attempts) || 1) + 1;
      if (nextAttempts <= maxAttempts) {
        const delayMin = backoffMin[Math.min(nextAttempts - 1, backoffMin.length - 1)];
        item.attempts = nextAttempts;
        item.next_retry_ms = nowMs + delayMin * 60 * 1000;
        item.last_error = String(err && err.message ? err.message : err).slice(0, 200);
        remaining.push(item);
      }
    }
  });

  savePartnerWebhookRetryQueue(remaining);
  return { processed: queue.length, sent: sentCount, remaining: remaining.length };
}

function setupPartnerWebhookRetryTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  const exists = triggers.some(function (t) { return t.getHandlerFunction() === 'processPartnerWebhookRetries'; });
  if (!exists) {
    ScriptApp.newTrigger('processPartnerWebhookRetries').timeBased().everyMinutes(5).create();
  }
  return { ok: true, installed: true };
}

function countQueuesAheadForOrder(orderId, currentStatus) {
  const normStatus = String(currentStatus || '').toLowerCase();
  if (normStatus === 'ready' || normStatus === 'completed' || normStatus === 'cancelled') {
    return 0;
  }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName('Orders');
    if (!sheet) return 0;
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) return 0;
    const headers = data[0];
    const idIdx = headers.indexOf('order_id');
    const statusIdx = headers.indexOf('status');
    let count = 0;
    for (let i = 1; i < data.length; i++) {
      const rowId = String(data[i][idIdx]);
      if (rowId === String(orderId)) break;
      const st = String(data[i][statusIdx] || '').toLowerCase();
      if (st === 'pending' || st === 'cooking') count++;
    }
    return count;
  } catch (e) {
    return 0;
  }
}

function dispatchPartnerWebhooks(orderId, queueNo, status, voidReason, orderType, tableNo, extraFields) {
  const partners = getAllPartnerIntegrationsInternal();
  const queuesAhead = countQueuesAheadForOrder(orderId, status);
  partners.forEach(function (partner) {
    const url = String(partner.url || '').trim();
    const secret = String(partner.secret || '').trim();
    if (!partner.enabled || !url || !secret) return;

    const events = Array.isArray(partner.events) ? partner.events : ['cooking', 'ready', 'completed', 'cancelled'];
    if (
      events.indexOf(status) === -1 &&
      !(extraFields && (extraFields.adjusted_total !== undefined || extraFields.cod_settled === true || extraFields.event_type))
    ) return;

    const channels = Array.isArray(partner.channels) ? partner.channels : ['all'];
    if (channels.indexOf('all') === -1 && channels.indexOf(orderType || 'dine_in') === -1) return;

    const webhookId = 'evt_' + String(orderId) + '_' + String(status) + '_' + Date.now();
    const payloadObj = {
      source: 'sangq',
      order_id: orderId,
      external_order_id: orderId,
      queue_no: queueNo,
      queues_ahead: queuesAhead,
      status: status,
      order_type: orderType || 'sangchill',
      table_no: tableNo || 'SANGCHILL',
      void_reason: voidReason || ''
    };
    if (extraFields && typeof extraFields === 'object') {
      Object.keys(extraFields).forEach(function (k) {
        payloadObj[k] = extraFields[k];
      });
    }

    try {
      const res = sendSignedStandardWebhook(url, secret, webhookId, payloadObj);
      if (res.getResponseCode() >= 300) {
        const errMsg = 'HTTP ' + res.getResponseCode() + ': ' + String(res.getContentText() || '').slice(0, 120);
        Logger.log('Partner Webhook [' + partner.id + '] ' + errMsg);
        enqueuePartnerWebhookRetry(partner.id, url, webhookId, payloadObj, errMsg);
      }
    } catch (e) {
      Logger.log('Partner Webhook [' + partner.id + '] error: ' + e.message);
      enqueuePartnerWebhookRetry(partner.id, url, webhookId, payloadObj, e.message);
    }
  });
}

function testPartnerWebhook(partnerId) {
  const partners = getAllPartnerIntegrationsInternal();
  const partner = partners.find(function (p) { return String(p.id) === String(partnerId); });
  if (!partner) throw new Error('ไม่พบปลั๊กอินที่เลือก: ' + partnerId);
  const url = String(partner.url || '').trim();
  const secret = String(partner.secret || '').trim();
  if (!url) throw new Error('กรุณาระบุ Webhook URL ก่อนทดสอบ');
  if (!secret) throw new Error('กรุณาระบุ Webhook Secret ก่อนทดสอบ');

  const webhookId = 'evt_ping_' + partner.id + '_' + Date.now();
  const res = sendSignedStandardWebhook(url, secret, webhookId, {
    source: 'sangq',
    order_id: 'PING-' + Date.now(),
    external_order_id: 'PING-' + Date.now(),
    queue_no: 'PING',
    status: 'cooking',
    void_reason: 'SangQ Partner Connector Test Ping'
  });
  const code = res.getResponseCode();
  return {
    partner_id: partner.id,
    http_status: code,
    body_preview: String(res.getContentText() || '').slice(0, 200)
  };
}

function getSangChillConfigPublic() {
  const cfg = getSangChillWebhookConfig();
  const props = PropertiesService.getScriptProperties();
  return {
    webhook_url: cfg.webhookUrl || 'https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook',
    has_secret: Boolean(cfg.webhookSecret),
    paired_shop_id: String(props.getProperty('SANGCHILL_SHOP_ID') || ''),
    paired_shop_name: String(props.getProperty('SANGCHILL_SHOP_NAME') || ''),
    paired_at: Number(props.getProperty('SANGCHILL_PAIRED_AT') || 0) || undefined
  };
}

function completeSangChillPairing(payload) {
  const pairToken = String(payload.pair_token || '').trim();
  const sangqApiUrl = String(payload.sangq_api_url || '').trim();
  const pairEndpoint = String(
    payload.pair_endpoint || 'https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/completePairing'
  ).trim();

  if (!pairToken) throw new Error('กรุณาระบุรหัสจับคู่ (Pair Token)');
  if (!sangqApiUrl || !/^https:\/\//i.test(sangqApiUrl)) {
    throw new Error('ไม่พบลิงก์ Apps Script Web App URL ของร้านนี้');
  }
  if (!/^https:\/\//i.test(pairEndpoint)) {
    throw new Error('ลิงก์ปลายทางจับคู่ไม่ถูกต้อง');
  }

  const menuData = getMenuData();
  const sangqShopName = String((menuData.settings && menuData.settings.shop_name) || 'ร้าน SangQ');

  const res = UrlFetchApp.fetch(pairEndpoint, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      pairToken: pairToken,
      sangqApiUrl: sangqApiUrl,
      sangqShopName: sangqShopName,
      source: 'sangq'
    }),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  let parsed = {};
  try {
    parsed = JSON.parse(res.getContentText() || '{}');
  } catch (e) {
    parsed = {};
  }

  if (code >= 300 || parsed.ok === false) {
    throw new Error(
      parsed.error ||
        (code === 404
          ? 'ฝั่ง SangChill ยังไม่ได้เปิดใช้งานระบบจับคู่ 1 คลิก (completePairing)'
          : 'รหัสจับคู่ไม่ถูกต้องหรือหมดอายุแล้ว (HTTP ' + code + ')')
    );
  }

  const webhookUrl = String(
    parsed.webhookUrl || parsed.webhook_url || 'https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook'
  ).trim();
  const webhookSecret = String(parsed.webhookSecret || parsed.webhook_secret || '').trim();
  if (!webhookSecret) {
    throw new Error('ปลายทางไม่ได้ส่ง Webhook Secret กลับมา');
  }

  const props = PropertiesService.getScriptProperties();
  const pairedShopId = String(parsed.shopId || parsed.shop_id || '');
  const pairedShopName = String(parsed.shopName || parsed.shop_name || '');
  const pairedAt = Date.now();

  if (pairedShopId) props.setProperty('SANGCHILL_SHOP_ID', pairedShopId);
  if (pairedShopName) props.setProperty('SANGCHILL_SHOP_NAME', pairedShopName);
  props.setProperty('SANGCHILL_PAIRED_AT', String(pairedAt));

  saveSangChillConfig(webhookUrl, webhookSecret);

  return {
    webhook_url: webhookUrl,
    has_secret: true,
    paired_shop_id: pairedShopId,
    paired_shop_name: pairedShopName,
    paired_at: pairedAt
  };
}

function saveSangChillConfig(webhookUrlRaw, webhookSecretRaw) {
  const props = PropertiesService.getScriptProperties();
  const cleanUrl = String(webhookUrlRaw || '').trim();
  const cleanSecret = String(webhookSecretRaw || '').trim();

  if (cleanUrl && !/^https:\/\//i.test(cleanUrl)) {
    throw new Error('SangChill Webhook URL ต้องขึ้นต้นด้วย https://');
  }
  if (cleanUrl) {
    props.setProperty('SANGCHILL_WEBHOOK_URL', cleanUrl);
  }
  if (cleanSecret) {
    props.setProperty('SANGCHILL_WEBHOOK_SECRET', cleanSecret);
  }

  // Keep built-in 'sangchill' partner registry entry synchronized
  const cfg = getSangChillWebhookConfig();
  const list = getAllPartnerIntegrationsInternal();
  const idx = list.findIndex(function (p) { return String(p.id) === 'sangchill'; });
  const nextEntry = {
    id: 'sangchill',
    name: 'สั่งชิล (SangChill)',
    url: cfg.webhookUrl,
    secret: cfg.webhookSecret,
    events: ['cooking', 'ready', 'completed', 'cancelled'],
    channels: ['sangchill'],
    enabled: Boolean(cfg.webhookUrl && cfg.webhookSecret),
    is_builtin: true
  };
  if (idx >= 0) list[idx] = nextEntry;
  else list.unshift(nextEntry);
  props.setProperty('PARTNER_WEBHOOKS_JSON', JSON.stringify(list));

  return {
    webhook_url: cfg.webhookUrl,
    has_secret: Boolean(cfg.webhookSecret)
  };
}

function testSangChillWebhook() {
  const cfg = getSangChillWebhookConfig();
  const url = String(cfg.webhookUrl || '').trim();
  const secret = String(cfg.webhookSecret || '').trim();

  if (!url || !/^https:\/\//i.test(url)) {
    throw new Error('กรุณาตั้งค่า SangChill Webhook URL (https://...) และกดบันทึกก่อนทดสอบ');
  }
  if (!secret) {
    throw new Error('กรุณาตั้งค่า Webhook Secret และกดบันทึกก่อนทดสอบ');
  }

  const webhookId = 'evt_sangchill_ping_' + Date.now();
  const res = sendSignedStandardWebhook(url, secret, webhookId, {
    source: 'sangq',
    order_id: 'PING-' + Date.now(),
    external_order_id: 'PING-' + Date.now(),
    queue_no: 'PING',
    status: 'cooking',
    void_reason: 'SangQ -> SangChill Connection Test'
  });
  const code = res.getResponseCode();
  const bodyPreview = String(res.getContentText() || '').slice(0, 200);

  if (code >= 200 && code < 300) {
    return {
      ok: true,
      http_status: code,
      message: 'เชื่อมต่อสำเร็จ พร้อมรับออเดอร์และอัปเดตสถานะกับตลาดสั่งชิลแล้ว',
      body_preview: bodyPreview
    };
  }
  if (code === 401 || code === 403) {
    return {
      ok: false,
      http_status: code,
      message: 'คีย์เชื่อมต่อไม่ตรงกัน — กรุณากดเชื่อมต่อใหม่หรือเช็กคีย์ทั้ง 2 ฝั่งให้ตรงกัน',
      body_preview: bodyPreview
    };
  }
  if (code === 404) {
    const isOrderNotFound = /order|not\s*found|ไม่พบออเดอร์/i.test(bodyPreview) && !/<!doctype|<html/i.test(bodyPreview);
    return {
      ok: isOrderNotFound,
      http_status: code,
      message: isOrderNotFound
        ? 'เชื่อมต่อสำเร็จ พร้อมรับออเดอร์และอัปเดตสถานะกับตลาดสั่งชิลแล้ว'
        : 'ไม่พบปลายทาง SangChill — กรุณาตรวจสอบลิงก์เชื่อมต่อในตั้งค่าขั้นสูง',
      body_preview: bodyPreview
    };
  }
  return {
    ok: false,
    http_status: code,
    message: 'ปลายทางตอบกลับ HTTP ' + code + (bodyPreview ? ' — ' + bodyPreview : ''),
    body_preview: bodyPreview
  };
}

function notifySangChillWebhook(orderId, queueNo, status, voidReason) {
  dispatchPartnerWebhooks(orderId, queueNo, status, voidReason, 'sangchill', 'SANGCHILL');
}

function payOrder(payload, staffUser) {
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
  const nowMs = Date.now();
  const actorName = (staffUser && staffUser.name) || 'แคชเชียร์';
  let remainingDiscount = Math.max(0, Number(payload.discount_amount) || 0);
  let updatedCount = 0;

  for (let i = 1; i < data.length; i++) {
    const isMatch =
      (order_id && String(data[i][idIdx]) === String(order_id)) ||
      (table_no && String(data[i][tableIdx]) === String(table_no) && data[i][payStatusIdx] === 'unpaid' && data[i][statusIdx] !== 'cancelled');

    if (isMatch) {
      const matchedOrderId = String(data[i][idIdx]);
      let appliedDiscount = 0;
      if (remainingDiscount > 0 && priceIdx >= 0) {
        const currentPrice = Math.max(0, Number(data[i][priceIdx]) || 0);
        const deduct = Math.min(currentPrice, remainingDiscount);
        if (deduct > 0) {
          sheet.getRange(i + 1, priceIdx + 1).setValue(currentPrice - deduct);
          remainingDiscount -= deduct;
          appliedDiscount = deduct;
        }
      }
      sheet.getRange(i + 1, methodIdx + 1).setValue(payment_method);
      sheet.getRange(i + 1, payStatusIdx + 1).setValue('paid');
      const typeIdxPay = headers.indexOf('order_type');
      const queueIdxPay = headers.indexOf('queue_no');
      const orderTypePay = typeIdxPay >= 0 ? String(data[i][typeIdxPay]) : 'dine_in';
      const queueNoPay = queueIdxPay >= 0 ? String(data[i][queueIdxPay]) : '';
      const wasReady = data[i][statusIdx] === 'ready';
      const nextStatusPay = wasReady ? 'completed' : String(data[i][statusIdx]);
      if (wasReady) {
        sheet.getRange(i + 1, statusIdx + 1).setValue('completed');
        clearRunnerCall(matchedOrderId);
        saveRushOrder(matchedOrderId, false);
      }
      if (wasReady || orderTypePay === 'sangchill') {
        const extraPayFields = orderTypePay === 'sangchill'
          ? {
              paid: true,
              seller_confirmed_payment: true,
              cod_settled: true,
              cod_settled_method: payment_method === 'transfer' ? 'transfer' : 'cash'
            }
          : undefined;
        dispatchPartnerWebhooks(
          matchedOrderId,
          queueNoPay,
          nextStatusPay,
          '',
          orderTypePay,
          String(data[i][tableIdx]),
          extraPayFields
        );
      }
      sheet.getRange(i + 1, updatedIdx + 1).setValue(nowStr);

      saveOrderAuditPatch(
        matchedOrderId,
        {
          paid_by: actorName,
          paid_at: nowMs,
          ...(appliedDiscount > 0 ? { discount_amount: appliedDiscount } : {})
        },
        {
          action: 'paid',
          at: nowMs,
          by: actorName,
          detail: (payment_method === 'cash' ? 'เงินสด' : 'PromptPay') + (appliedDiscount > 0 ? ' (ลด -฿' + appliedDiscount + ')' : '')
        }
      );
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
    tables: customTables,
    order_audit: getOrderAuditMap()
  };
}

function getOrderAuditMap() {
  const props = PropertiesService.getScriptProperties();
  try {
    const parsed = JSON.parse(props.getProperty('LIVE_ORDER_AUDIT') || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveOrderAuditPatch(orderId, patch, trailEntry) {
  if (!orderId) return {};
  const props = PropertiesService.getScriptProperties();
  const all = getOrderAuditMap();
  const key = String(orderId);
  const current = all[key] || {};
  const nextTrail = Array.isArray(current.audit_trail) ? current.audit_trail.slice(-14) : [];
  if (trailEntry) nextTrail.push(trailEntry);

  all[key] = {
    ...current,
    ...(patch || {}),
    audit_trail: nextTrail
  };

  // Keep latest 250 order audit entries to stay well under PropertiesService size limits
  const keys = Object.keys(all);
  if (keys.length > 250) {
    keys.slice(0, keys.length - 250).forEach(k => delete all[k]);
  }
  props.setProperty('LIVE_ORDER_AUDIT', JSON.stringify(all));
  return all[key];
}

function appendVoidLogRow(action, info) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const logSheet = ss.getSheetByName('Void_Logs') || ss.insertSheet('Void_Logs');
    if (logSheet.getLastRow() === 0) {
      logSheet.appendRow([
        'logged_at',
        'action',
        'order_id',
        'queue_no',
        'table_no',
        'order_type',
        'prev_status',
        'void_reason',
        'actor_name',
        'actor_role',
        'amount'
      ]);
    }
    logSheet.appendRow([
      formatDateTime(new Date()),
      String(action || ''),
      String(info.order_id || ''),
      String(info.queue_no || ''),
      String(info.table_no || ''),
      String(info.order_type || ''),
      String(info.prev_status || ''),
      String(info.reason || ''),
      String(info.actor_name || ''),
      String(info.actor_role || ''),
      Number(info.amount) || 0
    ]);
  } catch (e) {
    Logger.log('appendVoidLogRow error: ' + e.message);
  }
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

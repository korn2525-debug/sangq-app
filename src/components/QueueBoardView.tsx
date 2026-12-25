import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, ShoppingBag, UtensilsCrossed, Volume2, VolumeX, Zap } from 'lucide-react';
import QRCode from 'qrcode';
import type { Order, OrderChannel, ShopSettings, TableInfo } from '../types';
import { playKitchenChime, requestWakeLock } from '../utils/sound';

interface QueueBoardViewProps {
  orders: Order[];
  tables: TableInfo[];
  settings: ShopSettings;
  avgPrepMin: number;
  rushOrderIds?: string[];
  recallSignal?: { queue_no: string; order_type: OrderChannel; table_no: string; ts: number } | null;
}

function speakThaiQueue(queueNo: string, orderType: OrderChannel, tableLabel: string) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const spokenCode = queueNo.replace('-', ' ').split('').join(' ');
    const text =
      orderType === 'sangchill'
        ? `ขอเชิญคิว ${spokenCode} จากแอปสั่งชิล รับอาหารที่เคาน์เตอร์ได้แล้วครับ`
        : orderType === 'takeaway'
        ? `ขอเชิญคิว ${spokenCode} สั่งกลับบ้าน รับอาหารที่เคาน์เตอร์ได้แล้วครับ`
        : `คิว ${spokenCode} ทานที่ร้าน ${tableLabel} อาหารพร้อมเสิร์ฟแล้วครับ`;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'th-TH';
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  } catch {
    // SpeechSynthesis unavailable
  }
}

export const QueueBoardView: React.FC<QueueBoardViewProps> = ({
  orders,
  tables,
  settings,
  avgPrepMin,
  rushOrderIds = [],
  recallSignal,
}) => {
  const [clock, setClock] = useState(() => new Date());
  const [voiceOn, setVoiceOn] = useState(true);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const announcedIdsRef = useRef<Set<string>>(new Set());
  const lastRecallTsRef = useRef<number>(0);

  const rushSet = useMemo(() => new Set(rushOrderIds), [rushOrderIds]);

  const preparingOrders = useMemo(
    () =>
      orders
        .filter(
          (o) =>
            (o.status === 'pending' || o.status === 'cooking') &&
            !(o.order_type === 'sangchill' && o.status === 'pending')
        )
        .sort((a, b) => (rushSet.has(a.order_id) ? 0 : 1) - (rushSet.has(b.order_id) ? 0 : 1)),
    [orders, rushSet]
  );

  const readyOrders = useMemo(() => {
    const parseMs = (raw?: string, fallback?: number) => {
      if (!raw) return fallback || 0;
      const str = String(raw).trim();
      const parsed = str.includes('T') ? Date.parse(str) : Date.parse(str.replace(' ', 'T') + '+07:00');
      return Number.isFinite(parsed) ? parsed : fallback || 0;
    };
    return orders
      .filter((o) => o.status === 'ready' && !o.rider_picked_up)
      .sort((a, b) => parseMs(a.updated_at || a.created_at, a.created_ms) - parseMs(b.updated_at || b.created_at, b.created_ms));
  }, [orders]);

  const getTableName = useCallback(
    (id: string) => tables.find((t) => t.table_id === id)?.table_name || id,
    [tables]
  );

  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 1000);
    let wakeLock: WakeLockSentinel | null = null;
    requestWakeLock().then((wl) => {
      wakeLock = wl;
    });
    return () => {
      clearInterval(timer);
      wakeLock?.release().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const orderUrl = `${window.location.origin}/?table=TAKEAWAY`;
    QRCode.toDataURL(orderUrl, {
      width: 180,
      margin: 1,
      color: { dark: '#1A1715', light: '#FFFFFF' },
    }).then(setQrUrl);
  }, []);

  useEffect(() => {
    readyOrders.forEach((order) => {
      if (!announcedIdsRef.current.has(order.order_id)) {
        announcedIdsRef.current.add(order.order_id);
        if (voiceOn) {
          playKitchenChime();
          setTimeout(
            () => speakThaiQueue(order.queue_no, order.order_type, getTableName(order.table_no)),
            450
          );
        }
      }
    });
  }, [readyOrders, voiceOn, getTableName]);

  // Listen to Cashier/Kitchen Re-call signal (cross-device via getLiveState server polling)
  useEffect(() => {
    if (!recallSignal || !recallSignal.ts || recallSignal.ts === lastRecallTsRef.current) return;
    lastRecallTsRef.current = recallSignal.ts;
    if (!voiceOn) return;
    playKitchenChime();
    setTimeout(
      () => speakThaiQueue(recallSignal.queue_no, recallSignal.order_type, getTableName(recallSignal.table_no)),
      400
    );
  }, [recallSignal, voiceOn, getTableName]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'sangq_recall_signal' && e.newValue && voiceOn) {
        try {
          const data = JSON.parse(e.newValue);
          playKitchenChime();
          setTimeout(() => speakThaiQueue(data.queue_no, data.order_type, getTableName(data.table_no)), 400);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [voiceOn, getTableName]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Fullscreen denied
    }
  };

  const latestReady = readyOrders.length > 0 ? readyOrders[readyOrders.length - 1] : null;
  const otherReady = readyOrders.slice(0, -1).reverse();

  const timeStr = clock.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const renderChannelBadge = (order: Order, large = false, showPaymentHint = false) => {
    const isSangChill = order.order_type === 'sangchill';
    const isTakeaway = order.order_type === 'takeaway';
    const isRiderDelivery = isSangChill && order.delivery_channel === 'village_rider';
    const isPaid = order.payment_status === 'paid';

    return (
      <div className="inline-flex flex-wrap items-center justify-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full font-semibold ${
            large ? 'px-4 py-1.5 text-sm' : 'px-2.5 py-0.5 text-xs'
          } ${
            isRiderDelivery
              ? 'bg-violet-500/25 text-violet-200 border border-violet-400/50'
              : isSangChill
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
              : isTakeaway
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
              : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
          }`}
        >
          {isSangChill ? (
            <>
              <ShoppingBag className={large ? 'w-4 h-4' : 'w-3 h-3'} />
              <span>
                {order.delivery_channel === 'village_rider'
                  ? '🛵 ไรเดอร์มารับ'
                  : order.delivery_channel === 'shop_self'
                  ? '🏪 ร้านจัดส่ง'
                  : '🚶 รับเองที่ร้าน'}
              </span>
            </>
          ) : isTakeaway ? (
            <>
              <ShoppingBag className={large ? 'w-4 h-4' : 'w-3 h-3'} />
              <span>กลับบ้าน · ใส่ถุง</span>
            </>
          ) : (
            <>
              <UtensilsCrossed className={large ? 'w-4 h-4' : 'w-3 h-3'} />
              <span>ทานที่ร้าน · {getTableName(order.table_no)}</span>
            </>
          )}
        </span>

        {showPaymentHint && (isSangChill || isTakeaway) && (
          <span
            className={`inline-flex items-center gap-1 rounded-full font-bold ${
              large ? 'px-4 py-1.5 text-sm' : 'px-2.5 py-0.5 text-xs'
            } ${
              isPaid
                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/60'
                : isRiderDelivery
                ? 'bg-violet-500/25 text-violet-200 border border-violet-400/60'
                : 'bg-amber-500/25 text-amber-200 border border-amber-400/60'
            }`}
          >
            {isPaid
              ? '✓ ชำระแล้ว · รับอาหารได้เลย'
              : isRiderDelivery
              ? '🛵 รอไรเดอร์มารับ'
              : `💵 ชำระเงิน ฿${order.total_price} ที่แคชเชียร์`}
          </span>
        )}
      </div>
    );
  };

  return (
    <div
      onClick={() => {
        if (!audioUnlocked) setAudioUnlocked(true);
      }}
      className="min-h-[calc(100vh-4rem)] bg-[#0E0D0C] text-[#F5F1EB] flex flex-col justify-between p-4 sm:p-6 lg:p-8 rounded-2xl border border-[#2A2622]"
    >
      {/* Luxury TV Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#2A2622]">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-full bg-[#1C1917] border border-[#C6A26B]/70 flex items-center justify-center">
            <span className="font-serif-lux text-lg font-bold text-[#E5C99B]">SQ</span>
          </div>
          <div>
            <div className="text-xs tracking-[0.22em] uppercase text-[#C6A26B] font-semibold">
              SANGQ · LIVE QUEUE BOARD
            </div>
            <h1 className="font-serif-lux text-2xl sm:text-3xl font-bold text-[#FAF7F2] leading-tight">
              {settings.shop_name}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden md:flex items-center gap-3 text-xs mr-2">
            <span className="flex items-center gap-1.5 text-sky-300">
              <UtensilsCrossed className="w-3.5 h-3.5" /> ทานที่ร้าน
            </span>
            <span className="flex items-center gap-1.5 text-amber-300">
              <ShoppingBag className="w-3.5 h-3.5" /> กลับบ้าน / ไรเดอร์
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !voiceOn;
              setVoiceOn(next);
              setAudioUnlocked(true);
              if (next) playKitchenChime();
            }}
            className="px-3.5 py-2 rounded-xl bg-[#1C1917] border border-[#2E2A26] text-xs font-semibold text-[#E5C99B] flex items-center gap-1.5 pressable"
          >
            {voiceOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-[#9E968C]" />}
            <span>
              {!voiceOn
                ? 'ปิดเสียงเรียกคิว'
                : audioUnlocked
                ? 'เสียงเรียกคิวเปิดอยู่'
                : 'แตะ 1 ครั้งเพื่อเปิดเสียง TV'}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-2.5 rounded-xl bg-[#1C1917] border border-[#2E2A26] text-[#9E968C] hover:text-white pressable"
            aria-label="เต็มหน้าจอ"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <div className="px-4 py-2 rounded-xl bg-[#181614] border border-[#2E2A26] font-mono text-xl sm:text-2xl font-bold tabular text-[#E5C99B]">
            {timeStr}
          </div>
        </div>
      </header>

      {/* Main 2-Column Queue Board */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 py-6 flex-1 items-stretch">
        {/* LEFT COLUMN (5 cols): PREPARING */}
        <section className="lg:col-span-5 bg-[#161412] border border-[#2A2622] rounded-3xl p-6 flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-[#2A2622]">
            <div>
              <div className="text-xs tracking-widest uppercase text-[#9E968C] font-semibold">PREPARING</div>
              <h2 className="text-2xl font-bold text-[#F5F1EB] mt-0.5">กำลังปรุง</h2>
            </div>
            <span className="px-3.5 py-1 rounded-full bg-[#26221E] text-[#E5C99B] text-sm font-bold tabular">
              {preparingOrders.length} คิว
            </span>
          </div>

          <div className="pt-5 flex-1">
            {preparingOrders.length === 0 ? (
              <div className="h-full min-h-[200px] flex items-center justify-center text-[#756C63] text-base">
                ยังไม่มีคิวที่กำลังปรุง
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {preparingOrders.map((order) => {
                  const totalItems = order.items.length;
                  const doneCount = (order.done_item_indices || []).filter(
                    (idx) => idx >= 0 && idx < totalItems
                  ).length;
                  const progressPct = totalItems > 0 ? Math.round((doneCount / totalItems) * 100) : 0;

                  const isRush = rushSet.has(order.order_id);

                  return (
                    <div
                      key={order.order_id}
                      className={`rounded-2xl bg-[#1E1B18] border p-4 flex flex-col justify-between gap-2.5 ${
                        isRush ? 'border-rose-500/70 ring-1 ring-rose-500/30' : 'border-[#302B26]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <span className="text-3xl sm:text-4xl font-bold tabular text-[#FAF7F2]">
                            {order.queue_no}
                          </span>
                          {order.external_order_id && (
                            <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-500/30">
                              #{order.external_order_id.replace(/^#/, '')}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          {isRush && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600/25 border border-rose-500/50 text-rose-300 text-[10px] font-bold">
                              <Zap className="w-2.5 h-2.5" />
                              คิวด่วน
                            </span>
                          )}
                          <span
                            className={`text-xs font-semibold ${
                              order.status === 'cooking' ? 'text-amber-300' : 'text-[#9E968C]'
                            }`}
                          >
                            {order.status === 'cooking' ? 'กำลังผัด' : 'รอคิว'}
                          </span>
                        </div>
                      </div>
                      <div>{renderChannelBadge(order)}</div>
                      {totalItems > 1 && (
                        <div className="pt-1 space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-semibold tabular">
                            <span className="text-[#9E968C]">ความคืบหน้า</span>
                            <span className={doneCount > 0 ? 'text-emerald-300' : 'text-[#E5C99B]'}>
                              เสร็จแล้ว {doneCount}/{totalItems} จาน
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#2A2622] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN (7 cols): READY FOR PICKUP */}
        <section className="lg:col-span-7 bg-[#161412] border border-[#3A3124] rounded-3xl p-6 flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-[#2A2622]">
            <div>
              <div className="text-xs tracking-widest uppercase text-emerald-400 font-semibold">READY FOR PICKUP</div>
              <h2 className="text-2xl font-bold text-[#FAF7F2] mt-0.5">เชิญรับอาหาร</h2>
            </div>
            <span className="px-3.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-sm font-bold tabular">
              {readyOrders.length} คิวพร้อมรับ
            </span>
          </div>

          <div className="pt-6 flex-1 flex flex-col justify-between gap-5">
            {latestReady ? (
              <>
                {/* Hero Latest Ready Queue */}
                <div className="rounded-3xl bg-gradient-to-br from-[#1F2A22] to-[#151D17] border border-emerald-500/40 p-8 text-center space-y-3">
                  <div className="text-xs tracking-[0.2em] uppercase text-emerald-300 font-semibold">
                    NOW SERVING · คิวล่าสุดพร้อมรับ
                  </div>
                  <div className="text-7xl sm:text-8xl font-bold tabular tracking-tight text-[#FAF7F2]">
                    {latestReady.queue_no}
                  </div>
                  {latestReady.external_order_id && (
                    <div className="inline-block px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 font-mono font-bold text-base">
                      #{latestReady.external_order_id.replace(/^#/, '')}
                    </div>
                  )}
                  <div className="flex items-center justify-center gap-2">
                    {renderChannelBadge(latestReady, true, true)}
                  </div>
                  {(latestReady.customer_name || latestReady.rider_name) && (
                    <div className="text-sm text-[#E5C99B] font-semibold">
                      {latestReady.customer_name ? `คุณ${latestReady.customer_name.replace(/^คุณ/, '')}` : ''}
                      {latestReady.customer_name && latestReady.rider_name ? ' • ' : ''}
                      {latestReady.rider_name ? `🛵 ไรเดอร์: ${latestReady.rider_name}` : ''}
                    </div>
                  )}
                </div>

                {/* Other Ready Queues */}
                {otherReady.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {otherReady.map((order) => (
                      <div
                        key={order.order_id}
                        className="rounded-2xl bg-[#1A221C] border border-emerald-500/25 px-4 py-3.5 flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <span className="text-2xl sm:text-3xl font-bold tabular text-emerald-200">
                              {order.queue_no}
                            </span>
                            {order.external_order_id && (
                              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-500/30">
                                #{order.external_order_id.replace(/^#/, '')}
                              </span>
                            )}
                          </div>
                          {(order.customer_name || order.rider_name) && (
                            <span className="text-xs text-[#E5C99B] font-semibold truncate">
                              {order.rider_name
                                ? `🛵 ${order.rider_name}`
                                : `คุณ${String(order.customer_name).replace(/^คุณ/, '')}`}
                            </span>
                          )}
                        </div>
                        {renderChannelBadge(order, false, true)}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center space-y-2">
                <div className="font-serif-lux text-2xl text-[#E5C99B]">เชฟกำลังปรุงอาหารสดใหม่ทุกจาน</div>
                <div className="text-sm text-[#9E968C]">เมื่ออาหารเสร็จแล้ว หมายเลขคิวจะแสดงขึ้นที่หน้าจอนี้ทันที</div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Bottom Footer Bar with Walk-in QR Code */}
      <footer className="pt-4 border-t border-[#2A2622] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          {qrUrl && (
            <div className="w-16 h-16 bg-white p-1.5 rounded-xl shrink-0">
              <img src={qrUrl} alt="Scan to order" className="w-full h-full object-contain" />
            </div>
          )}
          <div>
            <div className="text-sm font-bold text-[#E5C99B]">สแกนสั่งคิวกลับบ้านล่วงหน้าได้เลย</div>
            <div className="text-xs text-[#9E968C] mt-0.5">
              ไม่ต้องยืนรอหน้าเตา — สแกนเลือกเมนูและดูคิวสดๆ บนมือถือของคุณ
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs font-semibold text-[#E5C99B] tabular">เวลาปรุงเฉลี่ย ~{avgPrepMin} นาที/คิว</div>
          <div className="text-xs text-[#756C63]">Powered by SangQ · สั่งคิวตามสั่ง</div>
        </div>
      </footer>
    </div>
  );
};

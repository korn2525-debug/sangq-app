import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, Volume2, VolumeX } from 'lucide-react';
import QRCode from 'qrcode';
import type { Order, ShopSettings, TableInfo } from '../types';
import { playKitchenChime, requestWakeLock } from '../utils/sound';

interface QueueBoardViewProps {
  orders: Order[];
  tables: TableInfo[];
  settings: ShopSettings;
}

function speakThaiQueue(queueNo: string, tableLabel: string) {
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const spokenCode = queueNo.replace('-', ' ').split('').join(' ');
    const text = `ขอเชิญคิว ${spokenCode} ${tableLabel} รับอาหารได้แล้วครับ`;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'th-TH';
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  } catch {
    // SpeechSynthesis unavailable
  }
}

export const QueueBoardView: React.FC<QueueBoardViewProps> = ({ orders, tables, settings }) => {
  const [clock, setClock] = useState(() => new Date());
  const [voiceOn, setVoiceOn] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const announcedIdsRef = useRef<Set<string>>(new Set());

  const preparingOrders = useMemo(
    () => orders.filter((o) => o.status === 'pending' || o.status === 'cooking'),
    [orders]
  );

  const readyOrders = useMemo(
    () => orders.filter((o) => o.status === 'ready'),
    [orders]
  );

  const getTableName = (id: string) => tables.find((t) => t.table_id === id)?.table_name || id;

  // Live clock + Wake Lock so TV/iPad never sleeps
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

  // Generate walk-in QR code for customers standing in front of the TV
  useEffect(() => {
    const orderUrl = `${window.location.origin}/?table=TAKEAWAY`;
    QRCode.toDataURL(orderUrl, {
      width: 180,
      margin: 1,
      color: { dark: '#1A1715', light: '#FFFFFF' },
    }).then(setQrUrl);
  }, []);

  // Chime + Thai Voice when a new order becomes 'ready'
  useEffect(() => {
    readyOrders.forEach((order) => {
      if (!announcedIdsRef.current.has(order.order_id)) {
        announcedIdsRef.current.add(order.order_id);
        if (voiceOn) {
          playKitchenChime();
          setTimeout(() => speakThaiQueue(order.queue_no, getTableName(order.table_no)), 450);
        }
      }
    });
  }, [readyOrders, voiceOn]);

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

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#0E0D0C] text-[#F5F1EB] flex flex-col justify-between p-4 sm:p-6 lg:p-8 rounded-2xl border border-[#2A2622]">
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
          <button
            type="button"
            onClick={() => {
              const next = !voiceOn;
              setVoiceOn(next);
              if (next) playKitchenChime();
            }}
            className="px-3.5 py-2 rounded-xl bg-[#1C1917] border border-[#2E2A26] text-xs font-semibold text-[#E5C99B] flex items-center gap-1.5 pressable"
          >
            {voiceOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-[#9E968C]" />}
            <span>{voiceOn ? 'เสียงเรียกคิวเปิดอยู่' : 'ปิดเสียงเรียกคิว'}</span>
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
              <div className="grid grid-cols-2 gap-3.5">
                {preparingOrders.map((order) => (
                  <div
                    key={order.order_id}
                    className="rounded-2xl bg-[#1E1B18] border border-[#302B26] p-4 flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-3xl sm:text-4xl font-bold tabular text-[#FAF7F2]">
                        {order.queue_no}
                      </span>
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          order.status === 'cooking' ? 'bg-amber-400' : 'bg-[#756C63]'
                        }`}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs mt-2.5">
                      <span className="text-[#9E968C] font-medium">{getTableName(order.table_no)}</span>
                      <span className={order.status === 'cooking' ? 'text-amber-300 font-semibold' : 'text-[#9E968C]'}>
                        {order.status === 'cooking' ? 'กำลังผัด' : 'รอคิว'}
                      </span>
                    </div>
                  </div>
                ))}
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
                <div className="rounded-3xl bg-gradient-to-br from-[#1F2A22] to-[#151D17] border border-emerald-500/40 p-8 text-center space-y-2">
                  <div className="text-xs tracking-[0.2em] uppercase text-emerald-300 font-semibold">
                    NOW SERVING · คิวล่าสุดพร้อมรับ
                  </div>
                  <div className="text-7xl sm:text-8xl font-bold tabular tracking-tight text-[#FAF7F2]">
                    {latestReady.queue_no}
                  </div>
                  <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-500/20 text-emerald-200 text-base font-semibold">
                    <span>{getTableName(latestReady.table_no)}</span>
                    <span>·</span>
                    <span>{latestReady.items.length} รายการ</span>
                  </div>
                </div>

                {/* Other Ready Queues */}
                {otherReady.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {otherReady.map((order) => (
                      <div
                        key={order.order_id}
                        className="rounded-2xl bg-[#1A221C] border border-emerald-500/25 px-4 py-3.5 flex items-center justify-between"
                      >
                        <span className="text-2xl sm:text-3xl font-bold tabular text-emerald-200">
                          {order.queue_no}
                        </span>
                        <span className="text-xs text-emerald-300/80 font-medium">
                          {getTableName(order.table_no)}
                        </span>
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
            <div className="text-sm font-bold text-[#E5C99B]">สแกนสั่งคิวอาหารตามสั่งล่วงหน้าได้เลย</div>
            <div className="text-xs text-[#9E968C] mt-0.5">
              ไม่ต้องยืนรอหน้าเตา — สแกนเลือกเมนู จ่ายพร้อมเพย์ และดูคิวสดๆ บนมือถือของคุณ
            </div>
          </div>
        </div>
        <div className="text-xs text-[#756C63]">Powered by SangQ · สั่งคิวตามสั่ง</div>
      </footer>
    </div>
  );
};

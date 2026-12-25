import React, { useEffect, useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'sangq_pwa_prompt_dismissed';

export const InstallAppPrompt: React.FC<{ isDark?: boolean }> = ({ isDark = false }) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  });
  const [isIos] = useState(() => {
    if (typeof window === 'undefined') return false;
    return /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());
  });
  const [showBanner, setShowBanner] = useState(() => {
    if (typeof window === 'undefined') return false;
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    const iosDevice = /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());
    return !standalone && iosDevice && sessionStorage.getItem(DISMISS_KEY) !== '1';
  });
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    if (isInstalled) return;

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      if (sessionStorage.getItem(DISMISS_KEY) !== '1') setShowBanner(true);
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setShowBanner(false);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, [isInstalled]);

  if (isInstalled) return null;

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setShowBanner(false);
      }
      setDeferredPrompt(null);
    } else if (isIos) {
      setShowIosGuide(true);
    } else {
      setShowIosGuide(true);
    }
  };

  const handleDismiss = () => {
    sessionStorage.setItem(DISMISS_KEY, '1');
    setShowBanner(false);
  };

  return (
    <>
      {/* Compact Install Button in Header / Floating Banner */}
      {showBanner && (
        <div
          className={`max-w-7xl mx-auto px-3 sm:px-5 pt-3`}
        >
          <div
            className={`rounded-2xl px-4 py-3 border flex items-center justify-between gap-3 shadow-xs ${
              isDark
                ? 'bg-[#1C1A18] border-[#3A3124] text-[#F5F1EB]'
                : 'bg-white border-[#DFC9A6] text-[#1A1715]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#1A1715] border border-[#C6A26B]/60 flex items-center justify-center shrink-0">
                <span className="font-serif-lux text-xs font-bold text-[#E5C99B]">SQ</span>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">ติดตั้งแอป SangQ ลงหน้าจอมือถือ</div>
                <div className={`text-[11px] truncate ${isDark ? 'text-[#9E968C]' : 'text-[#756C63]'}`}>
                  เปิดใช้งานเต็มจอได้ทันทีเหมือนแอปจริง ไม่ต้องพิมพ์ลิงก์
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleInstallClick}
                className="px-3.5 py-2 rounded-xl bg-[#1A1715] text-[#E5C99B] text-xs font-semibold flex items-center gap-1.5 pressable"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ติดตั้ง</span>
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="ปิดแถบติดตั้ง"
                className={`p-1.5 rounded-lg ${isDark ? 'text-[#9E968C]' : 'text-[#756C63]'}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* iOS / Manual Install Guide Modal */}
      {showIosGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowIosGuide(false);
          }}
        >
          <div className="bg-white border border-[#E7E0D6] w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-6 space-y-4 animate-sheet text-[#1A1715]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#9A6F38]" />
                <h3 className="font-serif-lux text-lg font-bold">ติดตั้งแอป SangQ ลงมือถือ</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1.5 rounded-full bg-[#F8F5F0] text-[#756C63]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIos ? (
              <ol className="space-y-3 text-xs text-[#1A1715]">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#1A1715] text-[#E5C99B] font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    แตะปุ่ม <strong className="inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 inline" /> แชร์ (Share)</strong> ที่แถบด้านล่างของ Safari
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#1A1715] text-[#E5C99B] font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    เลื่อนลงแล้วเลือก <strong>"เพิ่มไปยังหน้าจอโฮม" (Add to Home Screen)</strong>
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#1A1715] text-[#E5C99B] font-bold flex items-center justify-center shrink-0">
                    3
                  </span>
                  <span>
                    กดปุ่ม <strong>"เพิ่ม" (Add)</strong> มุมขวาบน — ไอคอน <strong>SangQ</strong> จะขึ้นบนหน้าจอมือถือทันที!
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-3 text-xs text-[#1A1715]">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#1A1715] text-[#E5C99B] font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>แตะปุ่มจุด 3 จุด (⋮) มุมขวาบนของเบราว์เซอร์ Chrome</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#1A1715] text-[#E5C99B] font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    เลือก <strong>"ติดตั้งแอป" (Install app)</strong> หรือ <strong>"เพิ่มลงในหน้าจอหลัก"</strong>
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold pressable"
            >
              เข้าใจแล้ว
            </button>
          </div>
        </div>
      )}
    </>
  );
};

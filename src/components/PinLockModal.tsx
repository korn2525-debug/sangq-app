import React, { useState } from 'react';
import { Delete, Lock, X } from 'lucide-react';
import type { StaffUser } from '../types';
import { postLogin } from '../services/api';

interface PinLockModalProps {
  title: string;
  subtitle?: string;
  allowedRoles: Array<'admin' | 'cashier' | 'kitchen'>;
  onSuccess: (user: StaffUser) => void;
  onClose: () => void;
}

export const PinLockModal: React.FC<PinLockModalProps> = ({
  title,
  subtitle = 'กรอกรหัส PIN พนักงาน 4 หลักเพื่อดำเนินการต่อ',
  allowedRoles,
  onSuccess,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const verify = async (code: string) => {
    setLoading(true);
    setError('');
    try {
      const user = await postLogin(code);
      if (!allowedRoles.includes(user.role)) {
        setError(`สิทธิ์ "${user.name}" ไม่สามารถเข้าหน้านี้ได้`);
        setPin('');
        return;
      }
      onSuccess({ ...user, pin: code });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'รหัส PIN ไม่ถูกต้อง');
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  const handleDigit = (d: string) => {
    if (loading || pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    setError('');
    if (next.length === 4) {
      verify(next);
    }
  };

  const handleBackspace = () => {
    if (loading) return;
    setPin((p) => p.slice(0, -1));
    setError('');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#E7E0D6] w-full max-w-xs rounded-3xl p-6 space-y-5 text-center animate-sheet text-[#1A1715] shadow-2xl">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-[#1A1715] text-[#E5C99B]">
            <Lock className="w-3.5 h-3.5" />
            PIN Security
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full bg-[#F8F5F0] text-[#756C63]"
            aria-label="ปิด"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <h3 className="font-serif-lux text-xl font-bold">{title}</h3>
          <p className="text-xs text-[#756C63] mt-0.5">{subtitle}</p>
        </div>

        {/* 4-Dot Indicator */}
        <div className="flex items-center justify-center gap-3 py-1">
          {[0, 1, 2, 3].map((idx) => (
            <span
              key={idx}
              className={`w-3.5 h-3.5 rounded-full border transition-all ${
                idx < pin.length
                  ? 'bg-[#1A1715] border-[#1A1715] scale-110'
                  : 'bg-[#F8F5F0] border-[#D6CEC2]'
              }`}
            />
          ))}
        </div>

        {error && <div className="text-xs font-semibold text-red-600">{error}</div>}

        {/* Keypad */}
        <div className="grid grid-cols-3 gap-2.5">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
            <button
              key={n}
              type="button"
              disabled={loading}
              onClick={() => handleDigit(n)}
              className="h-12 rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] text-base font-bold tabular hover:border-[#9A6F38] pressable"
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            disabled={loading}
            onClick={() => setPin('')}
            className="h-12 rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs font-semibold text-[#756C63] pressable"
          >
            ล้าง
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => handleDigit('0')}
            className="h-12 rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] text-base font-bold tabular hover:border-[#9A6F38] pressable"
          >
            0
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={handleBackspace}
            aria-label="ลบ"
            className="h-12 rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] flex items-center justify-center text-[#756C63] pressable"
          >
            <Delete className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[11px] text-[#756C63]">
          เฉพาะพนักงานที่ได้รับสิทธิ์ (จัดการรหัส PIN ได้ที่แท็บ Users ใน Google Sheets)
        </p>
      </div>
    </div>
  );
};

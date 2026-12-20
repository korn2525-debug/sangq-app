import React, { useMemo, useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import type { MenuItem, OptionItem, OrderItem } from '../types';
import { QUICK_NOTES } from '../data/seedData';

interface ModifierSheetProps {
  menu: MenuItem;
  options: OptionItem[];
  initialItem?: OrderItem;
  confirmLabel?: string;
  subtitleOverride?: string;
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirm: (item: OrderItem) => void | Promise<void>;
}

export const ModifierSheet: React.FC<ModifierSheetProps> = ({
  menu,
  options,
  initialItem,
  confirmLabel = 'เพิ่มลงรายการ',
  subtitleOverride,
  isSubmitting = false,
  onClose,
  onConfirm,
}) => {
  const [selected, setSelected] = useState<Record<string, string[]>>(() => {
    const init: Record<string, string[]> = {};
    menu.option_groups.forEach((group) => {
      const avail = options.filter((o) => o.group_name === group && o.is_available);
      if (initialItem) {
        const matchedIds = avail
          .filter((o) => initialItem.selected_options.includes(o.label))
          .map((o) => o.option_id);
        if (matchedIds.length > 0) {
          init[group] = matchedIds;
          return;
        }
      }
      if (avail.length > 0 && !avail[0].is_multiple) {
        const def =
          group === 'ความเผ็ด'
            ? avail.find((o) => o.label.includes('ปกติ') || o.label.includes('สูตรร้าน')) || avail[0]
            : avail[0];
        init[group] = [def.option_id];
      } else {
        init[group] = [];
      }
    });
    return init;
  });

  const [quickNotes, setQuickNotes] = useState<string[]>(() => {
    if (!initialItem?.note) return [];
    const parts = initialItem.note.split(',').map((s) => s.trim()).filter(Boolean);
    return parts.filter((p) => QUICK_NOTES.includes(p));
  });
  const [customNote, setCustomNote] = useState(() => {
    if (!initialItem?.note) return '';
    const parts = initialItem.note.split(',').map((s) => s.trim()).filter(Boolean);
    return parts.filter((p) => !QUICK_NOTES.includes(p)).join(', ');
  });
  const [qty, setQty] = useState(() => Math.max(1, initialItem?.qty || 1));
  const [isConfirming, setIsConfirming] = useState(false);
  const confirmLockRef = useRef(false);
  const busy = isSubmitting || isConfirming;

  const unitPrice = useMemo(() => {
    let price = menu.base_price;
    Object.values(selected)
      .flat()
      .forEach((id) => {
        const opt = options.find((o) => o.option_id === id);
        if (opt) price += opt.extra_price;
      });
    return price;
  }, [menu.base_price, options, selected]);

  const toggleOption = (group: string, optionId: string, isMultiple: boolean) => {
    setSelected((prev) => {
      const curr = prev[group] || [];
      if (isMultiple) {
        return {
          ...prev,
          [group]: curr.includes(optionId) ? curr.filter((x) => x !== optionId) : [...curr, optionId],
        };
      }
      return { ...prev, [group]: [optionId] };
    });
  };

  const toggleQuickNote = (note: string) => {
    setQuickNotes((prev) => (prev.includes(note) ? prev.filter((n) => n !== note) : [...prev, note]));
  };

  const handleConfirm = async () => {
    if (confirmLockRef.current || busy) return;
    confirmLockRef.current = true;
    setIsConfirming(true);
    try {
      const labels = Object.values(selected)
        .flat()
        .map((id) => options.find((o) => o.option_id === id)?.label)
        .filter((l): l is string => Boolean(l));

      const noteParts = [...quickNotes];
      if (customNote.trim()) noteParts.push(customNote.trim());

      await onConfirm({
        menu_id: menu.menu_id,
        menu_name: menu.name,
        selected_options: labels,
        note: noteParts.join(', '),
        qty,
        unit_price: unitPrice,
        subtotal: unitPrice * qty,
      });
    } finally {
      confirmLockRef.current = false;
      setIsConfirming(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#E7E0D6] w-full sm:max-w-[410px] rounded-t-3xl sm:rounded-3xl max-h-[92vh] flex flex-col overflow-hidden animate-sheet shadow-2xl text-[#1A1715]">
        {/* Editorial Photo Header */}
        <div className="relative h-44 bg-[#EFEAE2] shrink-0">
          <img src={menu.image_url || '/images/krapow.jpg'} alt={menu.name} className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/50 disabled:opacity-40 text-white flex items-center justify-center backdrop-blur-sm pressable"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="absolute bottom-3 left-4 right-4 text-white">
            <h3 className="font-serif-lux text-xl font-bold leading-tight">{menu.name}</h3>
            <p className="text-xs text-white/80 mt-0.5 line-clamp-1">
              {subtitleOverride || menu.description || 'เลือกตัวเลือกและระดับความเผ็ดได้ตามชอบ'}
            </p>
          </div>
        </div>

        {/* Button-First Options Body */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1 bg-[#FAF8F4]">
          {menu.option_groups.map((group) => {
            const groupOptions = options.filter((o) => o.group_name === group);
            if (!groupOptions.length) return null;
            const isMultiple = groupOptions[0].is_multiple;

            return (
              <div key={group} className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#1A1715]">{group}</span>
                  <span className="text-[11px] text-[#756C63]">
                    {isMultiple ? 'เลือกเพิ่มได้หลายอย่าง' : 'เลือก 1 อย่าง'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {groupOptions.map((opt) => {
                    const isSelected = (selected[group] || []).includes(opt.option_id);
                    const disabled = !opt.is_available;
                    return (
                      <button
                        key={opt.option_id}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleOption(group, opt.option_id, isMultiple)}
                        className={`px-2 py-2.5 rounded-xl text-xs border text-center pressable leading-tight ${
                          disabled
                            ? 'opacity-35 cursor-not-allowed bg-white border-[#E7E0D6] line-through'
                            : isSelected
                            ? 'bg-[#F4EDE2] text-[#8A5F2A] border-[#9A6F38] font-bold shadow-xs'
                            : 'bg-white border-[#E7E0D6] text-[#1A1715] hover:border-[#9A6F38]/50'
                        }`}
                      >
                        <div>{opt.label}</div>
                        {opt.extra_price > 0 && (
                          <div className="tabular opacity-80 mt-0.5">+฿{opt.extra_price}</div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Quick-Note Chips */}
          <div className="space-y-2 pt-1">
            <div className="text-xs font-bold text-[#1A1715]">คำขอพิเศษถึงเชฟ (แตะเลือกได้เลย)</div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_NOTES.map((note) => {
                const active = quickNotes.includes(note);
                return (
                  <button
                    key={note}
                    type="button"
                    onClick={() => toggleQuickNote(note)}
                    className={`px-3 py-1.5 rounded-full text-xs border pressable ${
                      active
                        ? 'bg-[#1A1715] text-[#E5C99B] border-transparent font-semibold'
                        : 'bg-white border-[#E7E0D6] text-[#756C63]'
                    }`}
                  >
                    {note}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder="พิมพ์เพิ่มเติม (ถ้ามี)..."
              className="w-full px-3 py-2 text-xs rounded-xl bg-white border border-[#E7E0D6] focus:outline-none focus:border-[#9A6F38]"
            />
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="p-3.5 border-t border-[#E7E0D6] bg-white flex items-center gap-2.5">
          <div className="flex items-center border border-[#E7E0D6] rounded-xl bg-[#FAF8F4]">
            <button
              type="button"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              className="w-10 h-11 flex items-center justify-center pressable"
              aria-label="ลดจำนวน"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-7 text-center text-sm font-bold tabular">{qty}</span>
            <button
              type="button"
              onClick={() => setQty((q) => q + 1)}
              className="w-10 h-11 flex items-center justify-center pressable"
              aria-label="เพิ่มจำนวน"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className="flex-1 bg-[#1A1715] hover:bg-[#2D2824] disabled:opacity-70 disabled:cursor-not-allowed text-[#FAF7F2] rounded-xl h-11 px-4 text-xs font-semibold flex items-center justify-between pressable"
          >
            <span>{confirmLabel}</span>
            <span className="tabular font-bold text-[#E5C99B] text-sm">฿{unitPrice * qty}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

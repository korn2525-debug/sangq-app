import React, { useEffect, useState } from 'react';
import { ArrowLeft, Plus, Printer, QrCode, Trash2, X } from 'lucide-react';
import QRCode from 'qrcode';
import type { TableInfo } from '../types';

interface TableManagerModalProps {
  tables: TableInfo[];
  shopName: string;
  occupiedTableIds: Set<string>;
  onSaveTables: (nextTables: TableInfo[]) => void;
  onClose: () => void;
}

const DEFAULT_ZONES = ['โซนหน้าร้าน', 'โซนห้องแอร์', 'โซนซุ้ม/สวน', 'โซนทั่วไป'];

function printTableQrsViaIframe(shopName: string, items: Array<{ table: TableInfo; qr: string; url: string }>) {
  const existing = document.getElementById('sangq-qr-print-iframe');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'sangq-qr-print-iframe';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }

  const cardsHtml = items
    .map(
      (it) => `
      <div class="card">
        <div class="brand">SANGQ · สแกนสั่งอาหาร</div>
        <div class="shop">${shopName}</div>
        <div class="tname">${it.table.table_name}</div>
        ${it.table.zone ? `<div class="zone">${it.table.zone}</div>` : ''}
        <img src="${it.qr}" alt="${it.table.table_name}" />
        <div class="hint">สแกน QR เพื่อสั่งอาหาร ดูคิว และเช็กบิลได้ทันที</div>
      </div>
    `
    )
    .join('');

  doc.open();
  doc.write(`<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>QR โต๊ะ - ${shopName}</title>
  <style>
    @page { size: A4; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Prompt", sans-serif;
      color: #1A1715;
      background: #fff;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 12mm;
    }
    .card {
      border: 2px solid #C6A26B;
      border-radius: 14px;
      padding: 14px;
      text-align: center;
      page-break-inside: avoid;
    }
    .brand { font-size: 10px; letter-spacing: 2px; color: #9A6F38; font-weight: 700; }
    .shop { font-size: 15px; font-weight: 700; margin-top: 2px; }
    .tname { font-size: 24px; font-weight: 800; margin-top: 6px; }
    .zone { font-size: 11px; color: #756C63; margin-bottom: 6px; }
    .card img { width: 46mm; height: 46mm; display: block; margin: 8px auto; }
    .hint { font-size: 11px; color: #555; margin-top: 4px; }
  </style>
</head>
<body>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`);
  doc.close();

  const cleanup = () => {
    setTimeout(() => {
      iframe.remove();
      window.focus();
    }, 300);
  };

  setTimeout(() => {
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    win.addEventListener('afterprint', cleanup, { once: true });
    win.focus();
    win.print();
    setTimeout(() => {
      if (document.body.contains(iframe)) iframe.remove();
    }, 60000);
  }, 150);
}

export const TableManagerModal: React.FC<TableManagerModalProps> = ({
  tables,
  shopName,
  occupiedTableIds,
  onSaveTables,
  onClose,
}) => {
  const dineInTables = tables.filter((t) => t.table_id !== 'TAKEAWAY');
  const takeawayRow = tables.find((t) => t.table_id === 'TAKEAWAY') || {
    table_id: 'TAKEAWAY',
    table_name: 'กลับบ้าน',
    zone: 'กลับบ้าน',
    seats: 0,
    status: 'available' as const,
  };

  const [newName, setNewName] = useState(`โต๊ะ ${dineInTables.length + 1}`);
  const [newZone, setNewZone] = useState(DEFAULT_ZONES[0]);
  const [newSeats, setNewSeats] = useState('4');
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    const origin = window.location.origin;
    const targetTables = tables.filter((t) => t.table_id !== 'TAKEAWAY');
    Promise.all(
      targetTables.map(async (t) => {
        const url = `${origin}/?table=${encodeURIComponent(t.table_id)}`;
        const dataUrl = await QRCode.toDataURL(url, {
          width: 260,
          margin: 1,
          color: { dark: '#1A1715', light: '#FFFFFF' },
        });
        return [t.table_id, dataUrl] as const;
      })
    ).then((entries) => {
      if (!active) return;
      const map: Record<string, string> = {};
      entries.forEach(([id, qr]) => {
        map[id] = qr;
      });
      setQrMap(map);
    });
    return () => {
      active = false;
    };
  }, [tables]);

  const handleAddTable = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    let num = dineInTables.length + 1;
    while (dineInTables.some((t) => t.table_id === `T${num}`)) num += 1;
    const nextTable: TableInfo = {
      table_id: `T${num}`,
      table_name: trimmed,
      zone: newZone.trim() || 'โซนทั่วไป',
      seats: Math.max(1, Number(newSeats) || 4),
      status: 'available',
    };
    const nextAll = [...dineInTables, nextTable, takeawayRow];
    onSaveTables(nextAll);
    setNewName(`โต๊ะ ${dineInTables.length + 2}`);
  };

  const handleDeleteTable = (tableId: string) => {
    if (dineInTables.length <= 1 || occupiedTableIds.has(tableId)) return;
    const nextAll = [...dineInTables.filter((t) => t.table_id !== tableId), takeawayRow];
    onSaveTables(nextAll);
  };

  const handlePrintAll = () => {
    const origin = window.location.origin;
    const items = dineInTables
      .filter((t) => qrMap[t.table_id])
      .map((t) => ({
        table: t,
        qr: qrMap[t.table_id],
        url: `${origin}/?table=${encodeURIComponent(t.table_id)}`,
      }));
    if (items.length > 0) printTableQrsViaIframe(shopName, items);
  };

  const handlePrintOne = (t: TableInfo) => {
    const qr = qrMap[t.table_id];
    if (!qr) return;
    printTableQrsViaIframe(shopName, [
      { table: t, qr, url: `${window.location.origin}/?table=${encodeURIComponent(t.table_id)}` },
    ]);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white border border-[#E7E0D6] w-full max-w-2xl rounded-3xl overflow-hidden shadow-2xl animate-sheet max-h-[88vh] flex flex-col text-[#1A1715]">
        {/* Header */}
        <div className="p-4 border-b border-[#E7E0D6] bg-[#FAF8F4] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-full bg-white border border-[#E7E0D6] text-xs font-bold flex items-center gap-1 pressable"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#9A6F38]" />
              กลับหน้าแคชเชียร์
            </button>
            <h3 className="font-serif-lux text-base font-bold">จัดการผังโต๊ะ · โซน · พิมพ์ QR โต๊ะ</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrintAll}
              className="px-3 py-1.5 rounded-xl bg-[#1A1715] text-[#E5C99B] text-xs font-bold flex items-center gap-1.5 pressable"
            >
              <Printer className="w-3.5 h-3.5" />
              พิมพ์ QR ทุกโต๊ะ ({dineInTables.length})
            </button>
            <button type="button" onClick={onClose} className="p-1.5 rounded-full bg-white border border-[#E7E0D6] text-[#756C63]">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4">
          {/* Add Table Form */}
          <div className="rounded-2xl bg-[#FAF8F4] border border-[#DFC9A6] p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-[#1A1715]">+ เพิ่มโต๊ะใหม่ในร้าน</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="ชื่อโต๊ะ เช่น โต๊ะ 6"
                className="px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs focus:outline-none"
              />
              <input
                type="text"
                list="sangq-zone-options"
                value={newZone}
                onChange={(e) => setNewZone(e.target.value)}
                placeholder="โซน เช่น โซนห้องแอร์"
                className="px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs focus:outline-none"
              />
              <datalist id="sangq-zone-options">
                {DEFAULT_ZONES.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
              <input
                type="number"
                min={1}
                max={20}
                value={newSeats}
                onChange={(e) => setNewSeats(e.target.value)}
                placeholder="ที่นั่ง"
                className="px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs tabular focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddTable}
                className="py-2 px-3 rounded-xl bg-[#1A1715] text-[#E5C99B] text-xs font-bold flex items-center justify-center gap-1 pressable"
              >
                <Plus className="w-3.5 h-3.5" />
                เพิ่มโต๊ะ
              </button>
            </div>
          </div>

          {/* Table List + QR Preview */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {dineInTables.map((t) => {
              const isOccupied = occupiedTableIds.has(t.table_id);
              return (
                <div
                  key={t.table_id}
                  className="rounded-2xl border border-[#E7E0D6] bg-white p-3 flex items-center gap-3"
                >
                  {qrMap[t.table_id] ? (
                    <img
                      src={qrMap[t.table_id]}
                      alt={`QR ${t.table_name}`}
                      className="w-16 h-16 rounded-xl border border-[#E7E0D6] p-1 bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-[#FAF8F4] flex items-center justify-center shrink-0">
                      <QrCode className="w-6 h-6 text-[#9E968C]" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-sm truncate">{t.table_name}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F4EFE6] text-[#8A5F2A] font-semibold">
                        {t.zone || 'โซนทั่วไป'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#756C63] mt-0.5">
                      รหัส {t.table_id} · {t.seats || 4} ที่นั่ง
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <button
                        type="button"
                        onClick={() => handlePrintOne(t)}
                        className="px-2.5 py-1 rounded-lg bg-[#FAF8F4] border border-[#E7E0D6] text-[11px] font-semibold flex items-center gap-1 pressable"
                      >
                        <Printer className="w-3 h-3 text-[#9A6F38]" />
                        พิมพ์ QR
                      </button>
                      <button
                        type="button"
                        disabled={isOccupied || dineInTables.length <= 1}
                        onClick={() => handleDeleteTable(t.table_id)}
                        title={isOccupied ? 'ไม่สามารถลบโต๊ะที่มีบิลค้างได้' : 'ลบโต๊ะ'}
                        className="p-1.5 rounded-lg text-[#756C63] hover:text-red-600 disabled:opacity-30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

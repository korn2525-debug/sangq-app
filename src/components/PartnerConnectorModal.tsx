import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { OrderChannel, PartnerIntegration } from '../types';
import {
  getApiUrl,
  isLiveApiConnected,
  postGetPartnerIntegrations,
  postSavePartnerIntegration,
  postTestPartnerWebhook,
} from '../services/api';

interface PartnerConnectorModalProps {
  staffPin?: string;
  onClose: () => void;
}

const ALL_EVENTS: Array<{ id: 'cooking' | 'ready' | 'completed' | 'cancelled'; label: string }> = [
  { id: 'cooking', label: 'กำลังปรุง (cooking)' },
  { id: 'ready', label: 'พร้อมรับ (ready)' },
  { id: 'completed', label: 'เสร็จสิ้น (completed)' },
  { id: 'cancelled', label: 'ยกเลิก (cancelled)' },
];

const CHANNEL_OPTIONS: Array<{ id: 'all' | OrderChannel; label: string }> = [
  { id: 'sangchill', label: 'เฉพาะสั่งชิล' },
  { id: 'all', label: 'ทุกช่องทาง' },
  { id: 'dine_in', label: 'ทานที่ร้าน' },
  { id: 'takeaway', label: 'กลับบ้าน' },
];

const FALLBACK_SANGCHILL: PartnerIntegration = {
  id: 'sangchill',
  name: 'สั่งชิล (SangChill)',
  url: 'https://asia-southeast1-smart-land-shop-88.cloudfunctions.net/sangqOrderWebhook',
  events: ['cooking', 'ready', 'completed', 'cancelled'],
  channels: ['sangchill'],
  enabled: true,
  has_secret: false,
  is_builtin: true,
};

export const PartnerConnectorModal: React.FC<PartnerConnectorModalProps> = ({
  staffPin,
  onClose,
}) => {
  const live = isLiveApiConnected();
  const [partners, setPartners] = useState<PartnerIntegration[]>([FALLBACK_SANGCHILL]);
  const [loading, setLoading] = useState(() => live);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedInbound, setCopiedInbound] = useState(false);

  // Editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formSecret, setFormSecret] = useState('');
  const [formEvents, setFormEvents] = useState<Array<'cooking' | 'ready' | 'completed' | 'cancelled'>>([
    'cooking',
    'ready',
    'completed',
    'cancelled',
  ]);
  const [formChannel, setFormChannel] = useState<'all' | OrderChannel>('all');
  const [formEnabled, setFormEnabled] = useState(true);

  const inboundUrl = getApiUrl();

  const loadPartners = useCallback(async () => {
    if (!live) return;
    setLoading(true);
    try {
      const list = await postGetPartnerIntegrations(staffPin);
      if (Array.isArray(list) && list.length > 0) {
        setPartners(list);
      }
    } catch (err) {
      setNotice({
        type: 'err',
        text:
          err instanceof Error
            ? `โหลดรายการปลั๊กอินไม่สำเร็จ (${err.message}) — หากเพิ่งอัปเดต Code.gs กรุณากด Deploy เวอร์ชันใหม่ใน Apps Script`
            : 'โหลดรายการปลั๊กอินไม่สำเร็จ',
      });
    } finally {
      setLoading(false);
    }
  }, [live, staffPin]);

  useEffect(() => {
    if (!live) return;
    let active = true;
    postGetPartnerIntegrations(staffPin)
      .then((list) => {
        if (active && Array.isArray(list) && list.length > 0) {
          setPartners(list);
        }
      })
      .catch((err) => {
        if (active) {
          setNotice({
            type: 'err',
            text:
              err instanceof Error
                ? `โหลดรายการปลั๊กอินไม่สำเร็จ (${err.message}) — หากเพิ่งอัปเดต Code.gs กรุณากด Deploy เวอร์ชันใหม่ใน Apps Script`
                : 'โหลดรายการปลั๊กอินไม่สำเร็จ',
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [live, staffPin]);

  const startEdit = (p: PartnerIntegration) => {
    setEditingId(p.id);
    setFormName(p.name);
    setFormUrl(p.url);
    setFormSecret('');
    setFormEvents(p.events.length ? p.events : ['cooking', 'ready', 'completed', 'cancelled']);
    setFormChannel(p.channels[0] || (p.id === 'sangchill' ? 'sangchill' : 'all'));
    setFormEnabled(p.enabled);
    setNotice(null);
  };

  const startAddNew = () => {
    setEditingId('__new__');
    setFormName('');
    setFormUrl('');
    setFormSecret('');
    setFormEvents(['cooking', 'ready', 'completed', 'cancelled']);
    setFormChannel('all');
    setFormEnabled(true);
    setNotice(null);
  };

  const toggleEvent = (ev: 'cooking' | 'ready' | 'completed' | 'cancelled') => {
    setFormEvents((prev) =>
      prev.includes(ev) ? (prev.length > 1 ? prev.filter((x) => x !== ev) : prev) : [...prev, ev]
    );
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formUrl.trim()) {
      setNotice({ type: 'err', text: 'กรุณากรอกชื่อแอปและ Webhook URL ให้ครบ' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const idToSave =
        editingId && editingId !== '__new__'
          ? editingId
          : formName
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '') || `app-${Date.now()}`;

      if (!live) {
        const nextItem: PartnerIntegration = {
          id: idToSave,
          name: formName.trim(),
          url: formUrl.trim(),
          events: formEvents,
          channels: [formChannel],
          enabled: formEnabled,
          has_secret: Boolean(formSecret.trim()),
          is_builtin: idToSave === 'sangchill',
        };
        setPartners((prev) => {
          const exists = prev.some((p) => p.id === idToSave);
          return exists ? prev.map((p) => (p.id === idToSave ? nextItem : p)) : [...prev, nextItem];
        });
        setEditingId(null);
        setNotice({ type: 'ok', text: `บันทึกปลั๊กอิน "${nextItem.name}" แล้ว (โหมดทดลอง)` });
        return;
      }

      const updated = await postSavePartnerIntegration({
        id: idToSave,
        name: formName.trim(),
        url: formUrl.trim(),
        secret: formSecret.trim() || undefined,
        events: formEvents,
        channels: [formChannel],
        enabled: formEnabled,
        staff_pin: staffPin,
      });
      setPartners(updated);
      setEditingId(null);
      setFormSecret('');
      setNotice({ type: 'ok', text: `บันทึกปลั๊กอิน "${formName.trim()}" ลง Script Properties เรียบร้อยแล้ว` });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'บันทึกปลั๊กอินไม่สำเร็จ',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (p: PartnerIntegration) => {
    if (!live) {
      setPartners((prev) => prev.map((x) => (x.id === p.id ? { ...x, enabled: !x.enabled } : x)));
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await postSavePartnerIntegration({
        id: p.id,
        name: p.name,
        url: p.url,
        events: p.events,
        channels: p.channels,
        enabled: !p.enabled,
        staff_pin: staffPin,
      });
      setPartners(updated);
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'เปลี่ยนสถานะไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: PartnerIntegration) => {
    if (p.is_builtin) return;
    if (!live) {
      setPartners((prev) => prev.filter((x) => x.id !== p.id));
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await postSavePartnerIntegration({
        delete_id: p.id,
        staff_pin: staffPin,
      });
      setPartners(updated);
      setNotice({ type: 'ok', text: `ลบปลั๊กอิน "${p.name}" แล้ว` });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'ลบไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestPing = async (p: PartnerIntegration) => {
    if (!live) {
      setNotice({ type: 'err', text: 'โหมดทดลองไม่สามารถยิง Webhook จริงได้' });
      return;
    }
    setTestingId(p.id);
    setNotice(null);
    try {
      const res = await postTestPartnerWebhook(p.id, staffPin);
      const isOk = res.http_status >= 200 && res.http_status < 300;
      const isExpected404 = res.http_status === 404;
      setNotice({
        type: isOk || isExpected404 ? 'ok' : 'err',
        text: isOk
          ? `ทดสอบ "${p.name}" สำเร็จ (HTTP ${res.http_status})`
          : isExpected404
          ? `เชื่อมต่อ "${p.name}" ผ่านลายเซ็นแล้ว (HTTP 404 เพราะเลข PING ไม่มีในระบบปลายทาง — ถือว่าพร้อมใช้งาน)`
          : `ปลายทางตอบ HTTP ${res.http_status}${res.body_preview ? `: ${res.body_preview}` : ''}`,
      });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'ทดสอบเชื่อมต่อไม่สำเร็จ' });
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#E7E0D6] w-full max-w-2xl rounded-3xl p-5 space-y-4 max-h-[90vh] overflow-y-auto text-[#1A1715] shadow-2xl animate-sheet">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E7E0D6]">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-950 text-emerald-300 flex items-center justify-center shrink-0">
              <Plug className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-serif-lux text-lg font-bold">
                ปลั๊กกลางเชื่อมต่อแอปพันธมิตร (SangQ Partner Connector)
              </h3>
              <p className="text-xs text-[#756C63]">
                มาตรฐาน CloudEvents v1.0 + Standard Webhooks (HMAC-SHA256) · เก็บ Secret แบบ Zero-Trust
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-[#F8F5F0] text-[#756C63] shrink-0"
            aria-label="ปิด"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Inbound Endpoint Box */}
        <div className="rounded-2xl bg-[#FAF8F4] border border-[#E7E0D6] p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold flex items-center gap-1.5 text-[#1A1715]">
              <ShieldCheck className="w-4 h-4 text-[#9A6F38]" />
              Inbound Webhook URL ของ SangQ (ให้แอปอื่นส่งออเดอร์เข้ามา):
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
              รองรับ createOrder &amp; CloudEvents v1.0
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={inboundUrl || 'ยังไม่ได้ตั้งค่า Apps Script URL'}
              className="flex-1 px-3 py-1.5 rounded-xl bg-white border border-[#E7E0D6] text-[11px] font-mono text-[#1A1715] truncate"
            />
            <button
              type="button"
              disabled={!inboundUrl}
              onClick={() => {
                navigator.clipboard?.writeText(inboundUrl);
                setCopiedInbound(true);
                setTimeout(() => setCopiedInbound(false), 2000);
              }}
              className="px-3 py-1.5 rounded-xl bg-[#1A1715] text-[#FAF7F2] text-xs font-semibold flex items-center gap-1 pressable shrink-0 disabled:opacity-40"
            >
              <Copy className="w-3.5 h-3.5" />
              {copiedInbound ? 'คัดลอกแล้ว' : 'คัดลอก URL'}
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${
              notice.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Partner List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-[#1A1715]">
              แอปปลายทางที่เชื่อมต่ออยู่ ({partners.length})
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadPartners()}
                className="px-2.5 py-1.5 rounded-xl bg-[#FAF8F4] border border-[#E7E0D6] text-xs font-semibold flex items-center gap-1 pressable"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                รีเฟรช
              </button>
              <button
                type="button"
                onClick={startAddNew}
                className="px-3 py-1.5 rounded-xl bg-[#1A1715] text-[#E5C99B] text-xs font-bold flex items-center gap-1 pressable"
              >
                <Plus className="w-3.5 h-3.5" />
                เพิ่มแอปอื่น
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {partners.map((p) => (
              <div
                key={p.id}
                className="rounded-2xl border border-[#E7E0D6] bg-[#FAF8F4]/70 p-3.5 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-[#1A1715]">{p.name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-[#E7E0D6] text-[10px] font-mono text-[#756C63]">
                      {p.id}
                    </span>
                    {p.has_secret ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> มี Secret แล้ว
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold flex items-center gap-1">
                        <KeyRound className="w-3 h-3" /> ยังไม่ใส่ Secret
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleToggleEnabled(p)}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold pressable ${
                      p.enabled
                        ? 'bg-emerald-700 text-white'
                        : 'bg-[#E7E0D6] text-[#756C63]'
                    }`}
                  >
                    {p.enabled ? 'เปิดใช้งาน' : 'ปิดอยู่'}
                  </button>
                </div>

                <div className="text-[11px] font-mono text-[#756C63] truncate">
                  {p.url || '(ยังไม่ได้ระบุ Webhook URL)'}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                    {p.events.map((ev) => (
                      <span
                        key={ev}
                        className="px-2 py-0.5 rounded-full bg-white border border-[#E7E0D6] text-[#756C63]"
                      >
                        {ev}
                      </span>
                    ))}
                    <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 font-semibold">
                      ช่องทาง: {p.channels.join(', ')}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={testingId === p.id}
                      onClick={() => void handleTestPing(p)}
                      className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center gap-1 pressable"
                    >
                      <Send className="w-3 h-3" />
                      {testingId === p.id ? 'กำลังยิง...' : 'ทดสอบ Ping'}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(p)}
                      className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E7E0D6] text-[#1A1715] text-[11px] font-semibold pressable"
                    >
                      ตั้งค่า
                    </button>
                    {!p.is_builtin && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDelete(p)}
                        className="p-1.5 rounded-xl bg-red-50 border border-red-200 text-red-700 pressable"
                        aria-label={`ลบ ${p.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Add / Edit Form */}
        {editingId && (
          <form
            onSubmit={handleSaveForm}
            className="rounded-2xl bg-[#FAF8F4] border-2 border-[#DFC9A6] p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="font-bold text-sm">
                {editingId === '__new__' ? 'เพิ่มแอปพันธมิตรใหม่' : `ตั้งค่าปลั๊กอิน: ${formName || editingId}`}
              </div>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="text-[#756C63] hover:text-[#1A1715]"
              >
                ยกเลิก
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[#756C63] mb-1">ชื่อแอป</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="เช่น สั่งชิล, แอปร้านน้ำ, ระบบบัญชี"
                  className="w-full px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs focus:outline-none focus:border-[#9A6F38]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#756C63] mb-1">ช่องทางออเดอร์ที่ส่งออก</label>
                <select
                  value={formChannel}
                  onChange={(e) => setFormChannel(e.target.value as 'all' | OrderChannel)}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs focus:outline-none focus:border-[#9A6F38]"
                >
                  {CHANNEL_OPTIONS.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#756C63] mb-1">
                Outbound Webhook URL (ปลายทางรับสถานะจาก SangQ)
              </label>
              <input
                type="url"
                required
                value={formUrl}
                onChange={(e) => setFormUrl(e.target.value)}
                placeholder="https://asia-southeast1-.../partnerWebhook"
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs font-mono focus:outline-none focus:border-[#9A6F38]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#756C63] mb-1">
                Webhook Secret (HMAC-SHA256)
                {editingId !== '__new__' && ' — ปล่อยว่างหากใช้คีย์เดิม'}
              </label>
              <input
                type="password"
                value={formSecret}
                onChange={(e) => setFormSecret(e.target.value)}
                placeholder={editingId === '__new__' ? 'sq_xxxxxxxxxxxxxxxx' : '•••••••• (กรอกเฉพาะเมื่อต้องการเปลี่ยน)'}
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#E7E0D6] text-xs font-mono focus:outline-none focus:border-[#9A6F38]"
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold text-[#756C63] mb-1.5">เหตุการณ์ที่ให้ยิง Webhook:</div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_EVENTS.map((ev) => {
                  const active = formEvents.includes(ev.id);
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => toggleEvent(ev.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border pressable ${
                        active
                          ? 'bg-[#1A1715] text-[#E5C99B] border-[#1A1715]'
                          : 'bg-white text-[#756C63] border-[#E7E0D6]'
                      }`}
                    >
                      {ev.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#E7E0D6]">
              <label className="flex items-center gap-2 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={formEnabled}
                  onChange={(e) => setFormEnabled(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                <span>เปิดใช้งานปลั๊กอินนี้</span>
              </label>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold pressable disabled:opacity-50"
              >
                {saving ? 'กำลังบันทึก...' : 'บันทึกปลั๊กอิน'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

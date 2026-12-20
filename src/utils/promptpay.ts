import QRCode from 'qrcode';

function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(id: string, value: string): string {
  return id + String(value.length).padStart(2, '0') + value;
}

/**
 * Generates an EMVCo-compliant Thai PromptPay QR payload string.
 * Supports 10-digit Thai mobile numbers (e.g. 0812345678) and 13-digit National/Tax IDs.
 */
export function buildPromptPayPayload(rawTarget: string, amount?: number): string {
  const digits = rawTarget.replace(/[^0-9]/g, '');
  let targetTag = '';

  if (digits.length === 13) {
    targetTag = tlv('02', digits);
  } else {
    // Format Thai mobile number as 0066 + 9 digits
    const mobile = digits.startsWith('0') ? '0066' + digits.slice(1) : digits;
    targetTag = tlv('01', mobile);
  }

  const merchantAccountInfo = tlv('29', tlv('00', 'A000000677010111') + targetTag);
  const amountField = amount && amount > 0 ? tlv('54', amount.toFixed(2)) : '';

  const body =
    tlv('00', '01') +
    tlv('01', amount && amount > 0 ? '12' : '11') +
    merchantAccountInfo +
    tlv('58', 'TH') +
    tlv('53', '764') +
    amountField +
    '6304';

  return body + crc16(body);
}

export async function generatePromptPayQrDataUrl(target: string, amount: number): Promise<string> {
  const payload = buildPromptPayPayload(target, amount);
  return QRCode.toDataURL(payload, {
    width: 280,
    margin: 2,
    color: {
      dark: '#1A1715',
      light: '#FFFFFF',
    },
  });
}

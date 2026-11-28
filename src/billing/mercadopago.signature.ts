import { createHmac, timingSafeEqual } from 'crypto';

export type MercadoPagoSignatureResult =
  | 'ok'
  | 'missing_header'
  | 'missing_request_id'
  | 'malformed'
  | 'mismatch';

/**
 * Manifesto oficial: id:[data.id];request-id:[x-request-id];ts:[ts];
 * data.id alfanumérico entra em minúsculas. O segredo é o do webhook, não o access token.
 */
export function verifyMercadoPagoSignature(input: {
  secret: string;
  dataId: string;
  requestId: string | undefined;
  signatureHeader: string | undefined;
}): MercadoPagoSignatureResult {
  if (!input.signatureHeader) return 'missing_header';
  if (!input.requestId) return 'missing_request_id';

  const parts = new Map<string, string>();
  for (const piece of input.signatureHeader.split(',')) {
    const [key, value] = piece.split('=');
    if (key && value) parts.set(key.trim(), value.trim());
  }
  const ts = parts.get('ts');
  const v1 = parts.get('v1');
  if (!ts || !v1) return 'malformed';

  const dataId = /^[a-zA-Z0-9]+$/.test(input.dataId)
    ? input.dataId.toLowerCase()
    : input.dataId;
  const manifest = `id:${dataId};request-id:${input.requestId};ts:${ts};`;
  const expected = createHmac('sha256', input.secret).update(manifest).digest('hex');
  const left = Buffer.from(expected);
  const right = Buffer.from(v1);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return 'mismatch';
  return 'ok';
}

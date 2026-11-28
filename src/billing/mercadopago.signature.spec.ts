import assert from 'node:assert/strict';
import { createHmac } from 'crypto';
import { describe, it } from 'node:test';
import { verifyMercadoPagoSignature } from './mercadopago.signature';

describe('assinatura do webhook Mercado Pago', () => {
  it('aceita o manifesto oficial', () => {
    const secret = 'segredo-de-teste';
    const dataId = 'ABC123';
    const requestId = 'req-1';
    const ts = '1700000000';
    const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
    const v1 = createHmac('sha256', secret).update(manifest).digest('hex');
    assert.equal(
      verifyMercadoPagoSignature({
        secret,
        dataId,
        requestId,
        signatureHeader: `ts=${ts},v1=${v1}`,
      }),
      'ok',
    );
  });

  it('rejeita um segredo diferente', () => {
    assert.equal(
      verifyMercadoPagoSignature({
        secret: 'outro',
        dataId: '1',
        requestId: 'req-1',
        signatureHeader: 'ts=1,v1=00',
      }),
      'mismatch',
    );
  });
});

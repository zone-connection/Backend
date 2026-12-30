import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatNationalPhone,
  nationalPhoneDigits,
  phoneContainsNeedles,
  phonesMatch,
  sameLeadPhone,
  toWhatsAppChatId,
} from './phone';

describe('phone utils', () => {
  it('normaliza DDI 55 e pontuação', () => {
    assert.equal(nationalPhoneDigits('+55 (11) 99999-8888'), '11999998888');
    assert.equal(nationalPhoneDigits('11999998888'), '11999998888');
    assert.equal(nationalPhoneDigits('5511999998888'), '11999998888');
  });

  it('monta chatId com DDI 55', () => {
    assert.equal(toWhatsAppChatId('(11) 99999-8888'), '5511999998888');
    assert.equal(toWhatsAppChatId('123'), null);
  });

  it('compara números equivalentes', () => {
    assert.equal(phonesMatch('5511999998888', '(11) 99999-8888'), true);
    assert.equal(phonesMatch('(11) 99999-8888', '(21) 99999-8888'), false);
    assert.equal(phonesMatch('(81) 9999-1111', '(81) 99999-1111'), true);
  });

  it('reconhece o telefone da planilha e o formatado como o mesmo contato', () => {
    assert.equal(sameLeadPhone('81989015573', '(81) 98901-5573'), true);
    assert.equal(formatNationalPhone('81989015573'), '(81) 98901-5573');
    const needles = phoneContainsNeedles('(81) 98901-5573');
    assert.equal(needles.some((needle) => '81989015573'.includes(needle)), true);
    assert.equal(needles.some((needle) => '(81) 98901-5573'.includes(needle)), true);
  });
});

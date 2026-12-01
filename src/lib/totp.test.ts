import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Encode, totpCode, verifyTotp } from './totp.ts';

test('vecteurs RFC 6238 (SHA-1)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(totpCode(secret, Math.floor(59 / 30)), '287082');
  assert.equal(totpCode(secret, Math.floor(1111111109 / 30)), '081804');
  assert.equal(totpCode(secret, Math.floor(1234567890 / 30)), '005924');
  assert.equal(verifyTotp(secret, '005924', 1234567890_000), true);
  assert.equal(verifyTotp(secret, '005925', 1234567890_000), false);
  assert.equal(verifyTotp(secret, '', 1234567890_000), false);
});

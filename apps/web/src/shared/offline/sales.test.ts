import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import { isTemporaryError } from './sales';

describe('oflayn navbat: vaqtinchalik xato', () => {
  it('javob kelmadi yoki vaqt tugadi — navbatda qoladi', () => {
    expect(isTemporaryError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTemporaryError(new DOMException('timeout', 'TimeoutError'))).toBe(true);
    expect(isTemporaryError(new ApiError(408, 'timeout', 'Vaqt tugadi'))).toBe(true);
  });
  it('server band yoki yangilanmoqda (429, 5xx) — navbatda qoladi', () => {
    for (const s of [429, 500, 502, 503, 504]) expect(isTemporaryError(new ApiError(s, 'internal', 'Xato'))).toBe(true);
  });
  it('server rad etdi — "Ko\'rib chiqish"ga', () => {
    for (const s of [400, 403, 404, 409, 422]) expect(isTemporaryError(new ApiError(s, 'insufficient_stock', 'Xato'))).toBe(false);
  });
});

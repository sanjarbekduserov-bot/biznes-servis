import { describe, expect, it } from 'vitest';
import { agoText, digits, fillTemplate, smsHref, telegramHref, whatsappHref } from './reminder';

const v = { name: 'Komil', balance: 1250000, due: '2026-11-05', shop: 'Baraka', link: 'https://x.uz/#/qarz/abc' };

describe('qarz eslatmasi', () => {
  it('standart shablon', () => {
    expect(fillTemplate('', v)).toBe("Assalomu alaykum, Komil! Baraka: qarzingiz 1 250 000 so'm (to'lov muddati: 05.11.2026). Batafsil: https://x.uz/#/qarz/abc");
  });
  it("karta va telefon — bo'lsa qo'shiladi", () => {
    const t = fillTemplate('{ism}: {qarz}{karta}{telefon}', { ...v, due: null, card: '8600 1111', phone: '+998901112233' });
    expect(t).toBe("Komil: 1 250 000 so'm\nKarta: 8600 1111\nTel: +998901112233");
  });
  it("noma'lum so'z o'zgarmaydi", () => {
    expect(fillTemplate('{ism} {boshqa}', v)).toBe('Komil {boshqa}');
  });
  it('havolalar', () => {
    expect(digits('+998 90 123-45-67')).toBe('998901234567');
    expect(digits('12345')).toBeNull();
    expect(smsHref('+998901234567', 'a b')).toBe('sms:+998901234567?body=a%20b');
    expect(whatsappHref('+998901234567', 'Salom')).toBe('https://wa.me/998901234567?text=Salom');
    expect(telegramHref('https://x.uz/q', 'Qarz: https://x.uz/q')).toBe('https://t.me/share/url?url=https%3A%2F%2Fx.uz%2Fq&text=Qarz%3A');
  });
  it('oxirgi eslatma', () => {
    const now = new Date('2026-11-05T12:00:00');
    expect(agoText(null, now)).toBeNull();
    expect(agoText('2026-11-05T08:00:00', now)).toBe('bugun');
    expect(agoText('2026-11-04T20:00:00', now)).toBe('kecha');
    expect(agoText('2026-11-01T10:00:00', now)).toBe('4 kun oldin');
  });
});

import { hash, verify } from '@node-rs/argon2';

// Argon2id, OWASP tavsiyasi: m=19 MiB, t=2, p=1 (TZ 6.2).
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPin = (pin: string) => hash(pin, OPTS);

// Foydalanuvchi topilmasa ham bir xil vaqt sarflash uchun soxta xesh bilan tekshiramiz
// (telefon raqami mavjudligini vaqt bo'yicha bilib bo'lmasin).
let dummy: Promise<string> | undefined;
export async function verifyPin(pinHash: string | null | undefined, pin: string): Promise<boolean> {
  if (!pinHash) {
    dummy ??= hashPin('000000');
    await verify(await dummy, pin).catch(() => false);
    return false;
  }
  try { return await verify(pinHash, pin); } catch { return false; }
}

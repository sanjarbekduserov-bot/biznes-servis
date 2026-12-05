import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INDUSTRIES, MODULE_IDS, ONBOARDING, ONBOARDING_COMMON, onboardingSteps } from '@biznes/schemas';

const app = readFileSync(resolve(__dirname, '../../app/App.tsx'), 'utf8');

describe("boshlang'ich yo'riqnoma", () => {
  it('har qadamning bo\'limi menyuda bor', () => {
    const all = [...Object.values(ONBOARDING).flat(), ...ONBOARDING_COMMON];
    expect(all.length).toBeGreaterThan(40);
    for (const s of all) expect(app, s.path).toContain(`path: '${s.path}'`);
  });
  it('modul tartibida, oxirida umumiy', () => {
    const steps = onboardingSteps(['crm', 'shop']);
    expect(steps[0]!.key).toBe('products');
    expect(steps.at(-1)!.module).toBe('Umumiy');
    expect(steps.some((s) => s.key === 'rest_tables')).toBe(false);
  });
  it('har sohada kamida bitta majburiy qadam', () => {
    for (const [id, ind] of Object.entries(INDUSTRIES)) {
      const main = onboardingSteps(ind.modules).filter((s) => !s.optional);
      expect(main.length, id).toBeGreaterThan(0);
    }
    expect(MODULE_IDS.length).toBeGreaterThan(20);
  });
});

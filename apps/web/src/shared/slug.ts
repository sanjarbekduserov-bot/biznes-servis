// Do'kon nomidan kod (ro'yxatdan o'tish, 050): lotin va kirill, o'zbekcha tutuq belgilari olib tashlanadi.
const CYR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
// Nomdan do'kon kodi: "Shifo Dorixonasi №2" → "shifo-dorixonasi-2"
export function toSlug(name: string): string {
  return name.toLowerCase().split('').map((c) => CYR[c] ?? c).join('')
    .replace(/[ʻʼ'`‘’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
}

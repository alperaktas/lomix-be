/** Panelden yonetilen herkese acik sayfalarin ortak kurallari. */

export const PAGE_TITLE_MAX = 120;
export const PAGE_CONTENT_MAX = 100_000;
export const PAGE_LIST_MAX = 50;

/** Sayfanin herkese acik yolu. */
export const pagePath = (slug: string) => `/sayfa/${slug}`;

const TR_MAP: Record<string, string> = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'â': 'a', 'î': 'i', 'û': 'u' };

/** Basliktan veya elle girilen degerden adres parcasi: kucuk harf, a-z 0-9 ve tire. */
export function toSlug(value: string): string {
    return value
        .toLocaleLowerCase('tr-TR')
        .replace(/[çğıöşüâîû]/g, ch => TR_MAP[ch] ?? ch)
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
}

export type PageInputResult =
    | { ok: true; data: { slug: string; title: string; content: string; isPublished: boolean } }
    | { ok: false; error: string };

/** Panelden gelen alanlari dogrular. */
export function parsePageInput(input: unknown): PageInputResult {
    const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const content = typeof body.content === 'string' ? body.content.replace(/\r\n/g, '\n').trim() : '';
    const slug = toSlug(typeof body.slug === 'string' && body.slug.trim() ? body.slug : title);
    if (!title) return { ok: false, error: 'Başlık zorunludur.' };
    if (title.length > PAGE_TITLE_MAX) return { ok: false, error: `Başlık en fazla ${PAGE_TITLE_MAX} karakter olabilir.` };
    if (!content) return { ok: false, error: 'İçerik zorunludur.' };
    if (content.length > PAGE_CONTENT_MAX) return { ok: false, error: 'İçerik çok uzun.' };
    if (!slug) return { ok: false, error: 'Geçerli bir sayfa adresi girin (harf, rakam, tire).' };
    return { ok: true, data: { slug, title, content, isPublished: body.isPublished !== false } };
}

/**
 * Arama kaydinin sohbetteki metni. Kayitta tek metin durur (aranana gore); arayan kendi ekraninda
 * "Cevapsiz arama" degil, aramasinin cevaplanmadigini gorur.
 */
export function callTextFor(message: { text: string | null; kind: string; fromId: number }, viewerId: number): string | null {
    const text = message.text;
    if (message.kind !== 'call' || !text || message.fromId !== viewerId) return text;
    const match = text.match(/^📞 Cevapsız (sesli|görüntülü) arama$/);
    if (!match) return text;
    return `📞 ${match[1] === 'sesli' ? 'Sesli' : 'Görüntülü'} arama · cevaplanmadı`;
}

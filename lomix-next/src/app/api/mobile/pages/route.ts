import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import { pagePath } from '@/lib/site-pages';

/**
 * @swagger
 * /api/mobile/pages:
 *   get:
 *     summary: Yayındaki sayfalar (gizlilik politikası, kullanım koşulları...)
 *     description: |
 *       Panelden yönetilen ve yayında olan sayfaların başlık ve bağlantılarını döner. Giriş gerektirmez
 *       (kayıt ekranında da gösterilebilir). `url` tarayıcıda/WebView'da açılacak tam adrestir.
 *     tags: [Mobile Settings]
 *     responses:
 *       200:
 *         description: Sayfalar getirildi
 */
export async function GET(request: Request) {
    try {
        const pages = await prisma.sitePage.findMany({
            where: { isPublished: true },
            orderBy: { createdAt: 'asc' },
            select: { slug: true, title: true, updatedAt: true },
        });
        const origin = new URL(request.url).origin;
        return ApiResponseHelper.success(
            pages.map(p => ({
                slug: p.slug,
                title: p.title,
                url: `${origin}${pagePath(p.slug)}`,
                updated_at: p.updatedAt.toISOString(),
            })),
            "Sayfalar getirildi.",
        );
    } catch (error) {
        console.error('mobile pages GET', error);
        return ApiResponseHelper.error("Sayfalar getirilemedi.", 500);
    }
}

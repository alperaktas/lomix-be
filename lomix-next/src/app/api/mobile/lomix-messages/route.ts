import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import { getCurrentUserId } from '@/lib/current-user';
import { lomixMessagesWhere, unreadWhere } from '@/lib/notifications';

/**
 * @swagger
 * /api/mobile/lomix-messages:
 *   get:
 *     summary: Lomix Mesajları (panelden gönderilen duyurular)
 *     description: |
 *       Yönetim panelinden herkese, yayıncılara, ajansa veya seçili kullanıcılara gönderilen mesajları
 *       en yeniden eskiye listeler. Kullanıcının sildikleri gösterilmez. `meta.unread_count` bu kutunun
 *       okunmamış sayısıdır. Telefon bildiriminde `eventType: lomix_message` gelir.
 *     tags: [Mobile Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           description: 'Varsayılan 20, en fazla 50'
 *     responses:
 *       200:
 *         description: Mesajlar getirildi
 *   delete:
 *     summary: Lomix mesajını sil
 *     description: |
 *       `id` (gövdede veya `?id=`) verilirse o mesaj, verilmezse (gövdesiz istek veya `all: true`)
 *       tüm Lomix mesajları yalnız bu kullanıcının listesinden kaldırılır; başka kullanıcıları
 *       etkilemez. Silinen mesaj okundu sayılır.
 *     tags: [Mobile Notifications]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               id:
 *                 type: integer
 *               all:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Silindi
 *       404:
 *         description: Mesaj bulunamadı
 */
export async function GET(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const where = await lomixMessagesWhere(userId);
        if (!where) return ApiResponseHelper.error("Kullanıcı bulunamadı.", 404);

        const { searchParams } = new URL(request.url);
        const page = Math.max(parseInt(searchParams.get('page') || '1', 10) || 1, 1);
        const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '20', 10) || 20, 1), 50);

        const [items, total, unread] = await Promise.all([
            prisma.notification.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
                select: {
                    id: true, title: true, body: true, createdAt: true,
                    reads: { where: { userId }, select: { id: true } },
                },
            }),
            prisma.notification.count({ where }),
            prisma.notification.count({ where: unreadWhere(where, userId) }),
        ]);

        return ApiResponseHelper.success(
            items.map(n => ({
                id: String(n.id),
                title: n.title,
                body: n.body,
                is_read: n.reads.length > 0,
                created_at: n.createdAt.toISOString(),
            })),
            "Lomix mesajları getirildi.",
            200,
            { current_page: page, total_pages: Math.ceil(total / limit) || 1, unread_count: unread }
        );
    } catch (error) {
        console.error('lomix-messages GET', error);
        return ApiResponseHelper.error("Lomix mesajları getirilemedi.", 500);
    }
}

export async function DELETE(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        // Mobil "tumunu sil" gövdesiz DELETE gönderir; tek mesaj için id gövdede veya ?id= ile gelir.
        const body = await request.json().catch(() => ({}));
        const id = body?.id ?? new URL(request.url).searchParams.get('id');

        const where = await lomixMessagesWhere(userId);
        if (!where) return ApiResponseHelper.error("Kullanıcı bulunamadı.", 404);

        let ids: number[];
        if (!id) {
            ids = (await prisma.notification.findMany({ where, select: { id: true }, take: 1000 })).map(n => n.id);
        } else {
            const notificationId = Number(id);
            if (!Number.isInteger(notificationId) || notificationId <= 0) return ApiResponseHelper.error("Geçersiz id.", 400);
            const visible = await prisma.notification.findFirst({ where: { AND: [where, { id: notificationId }] }, select: { id: true } });
            if (!visible) return ApiResponseHelper.error("Mesaj bulunamadı.", 404);
            ids = [visible.id];
        }

        if (ids.length > 0) {
            const now = new Date();
            await prisma.$transaction([
                prisma.notificationRead.createMany({
                    data: ids.map(notificationId => ({ notificationId, userId, hiddenAt: now })),
                    skipDuplicates: true,
                }),
                // Daha once okunmus (satiri olan) mesajlar da gizlenir.
                prisma.notificationRead.updateMany({
                    where: { userId, notificationId: { in: ids }, hiddenAt: null },
                    data: { hiddenAt: now },
                }),
            ]);
        }
        return ApiResponseHelper.success({ deleted: ids.length }, "Lomix mesajı silindi.");
    } catch (error) {
        console.error('lomix-messages DELETE', error);
        return ApiResponseHelper.error("Lomix mesajı silinemedi.", 500);
    }
}

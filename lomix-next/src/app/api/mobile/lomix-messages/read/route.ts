import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import { getCurrentUserId } from '@/lib/current-user';
import { lomixMessagesWhere, unreadWhere } from '@/lib/notifications';

/**
 * @swagger
 * /api/mobile/lomix-messages/read:
 *   post:
 *     summary: Lomix mesajını okundu işaretle
 *     description: '`id` verilirse o mesaj, `all: true` verilirse tüm Lomix mesajları okundu olur (idempotent). Bildirimler kutusu etkilenmez.'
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
 *         description: Okundu olarak işaretlendi
 *       404:
 *         description: Mesaj bulunamadı
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const { id, all } = await request.json().catch(() => ({}));
        if (all !== true && !id) return ApiResponseHelper.error("id veya all zorunludur.", 400);

        const where = await lomixMessagesWhere(userId);
        if (!where) return ApiResponseHelper.error("Kullanıcı bulunamadı.", 404);

        if (all === true) {
            const unread = await prisma.notification.findMany({ where: unreadWhere(where, userId), select: { id: true }, take: 1000 });
            await prisma.notificationRead.createMany({
                data: unread.map(n => ({ notificationId: n.id, userId })),
                skipDuplicates: true,
            });
            return ApiResponseHelper.success({ marked: unread.length }, "Tüm Lomix mesajları okundu işaretlendi.");
        }

        const notificationId = Number(id);
        if (!Number.isInteger(notificationId) || notificationId <= 0) return ApiResponseHelper.error("Geçersiz id.", 400);
        const visible = await prisma.notification.findFirst({ where: { AND: [where, { id: notificationId }] }, select: { id: true } });
        if (!visible) return ApiResponseHelper.error("Mesaj bulunamadı.", 404);

        await prisma.notificationRead.upsert({
            where: { notificationId_userId: { notificationId, userId } },
            create: { notificationId, userId },
            update: {},
        });
        return ApiResponseHelper.success({ marked: 1 }, "Lomix mesajı okundu işaretlendi.");
    } catch (error) {
        console.error('lomix-messages/read POST', error);
        return ApiResponseHelper.error("Lomix mesajı okundu işaretlenemedi.", 500);
    }
}

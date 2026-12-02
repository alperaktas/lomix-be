import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import { getCurrentUserId } from '@/lib/current-user';
import { visibleNotificationsWhere } from '@/lib/notifications';

/**
 * @swagger
 * /api/mobile/notifications/unread-count:
 *   get:
 *     summary: Okunmamış bildirim sayısı (rozet için)
 *     tags: [Mobile Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Sayı getirildi
 */
export async function GET(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const where = await visibleNotificationsWhere(userId);
        if (!where) return ApiResponseHelper.error("Kullanıcı bulunamadı.", 404);

        const [count, conversations] = await Promise.all([
            prisma.notification.count({
                where: { AND: [where, { reads: { none: { userId } } }] },
            }),
            prisma.conversation.findMany({
                where: { userId, isDeleted: false },
                select: { otherUserId: true, clearedAt: true },
            }),
        ]);
        // Sohbet listesindeki new_message_count toplamiyla ayni kural: silinen sohbet ve temizlenen mesaj sayilmaz.
        const unreadMessages = conversations.length === 0 ? 0 : await prisma.directMessage.count({
            where: {
                toId: userId,
                isRead: false,
                OR: conversations.map(c => ({
                    fromId: c.otherUserId,
                    ...(c.clearedAt ? { createdAt: { gt: c.clearedAt } } : {}),
                })),
            },
        });
        // unread_count geriye uyumlu kalir (yalniz bildirimler); rozet icin total kullanilir.
        return ApiResponseHelper.success({
            unread_count: count,
            unread_messages: unreadMessages,
            total: count + unreadMessages,
        }, "Okunmamış bildirim sayısı getirildi.");
    } catch (error: any) {
        return ApiResponseHelper.error(error.message, 500);
    }
}

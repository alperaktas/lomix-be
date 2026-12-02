import { ApiResponseHelper } from '@/lib/api-response';
import { generateRtmToken } from '@/lib/agora';
import { getCurrentUserId } from '@/lib/current-user';
import { userNotifyChannel } from '@/lib/user-notify';

/**
 * @swagger
 * /api/mobile/notifications/rtm-token:
 *   post:
 *     summary: Bildirim kanalı için Agora Signaling (RTM) token'ı al
 *     description: |
 *       Uygulama açıkken anlık bildirim almak için. Dönen `channel_name` yalnız bu kullanıcıya
 *       özeldir (tahmin edilemez); `uid` ile giriş yapılıp bu kanala abone olunur.
 *       Kanalda `{ type: 'user_notification', eventId, recipientId, senderId, senderName,
 *       eventType, action?, messagePreview?, title, body, refs }` olayları yayınlanır.
 *     tags: [Mobile Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Token döndürüldü
 *       401:
 *         description: Yetkisiz erişim
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const rtmUserId = String(userId);
        return ApiResponseHelper.success({
            signalling_token: generateRtmToken(rtmUserId),
            uid: rtmUserId,
            channel_name: userNotifyChannel(userId),
            app_id: (process.env.NEXT_PUBLIC_AGORA_APP_ID || process.env.AGORA_APP_ID || '').trim(),
        }, "Bildirim token'ı oluşturuldu.");
    } catch (error: any) {
        console.error('notifications/rtm-token error:', error);
        return ApiResponseHelper.error("Bildirim token'ı oluşturulamadı.", 500);
    }
}

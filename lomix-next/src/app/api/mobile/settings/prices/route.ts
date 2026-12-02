import { ApiResponseHelper } from '@/lib/api-response';
import { getSetting } from '@/lib/app-settings';
import { getCurrentUserId } from '@/lib/current-user';
import { quoteMessagePrice } from '@/lib/message-billing';

/**
 * @swagger
 * /api/mobile/settings/prices:
 *   get:
 *     summary: Uygulama fiyat ayarları
 *     description: |
 *       `user_id` verilirse `message_price_for_user` alanında o kişiye yazmanın ücreti döner
 *       (arkadaşlar arası ücretsizse 0).
 *     tags: [Mobile Settings]
 *     parameters:
 *       - in: query
 *         name: user_id
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Fiyatlar döndürüldü
 */
export async function GET(request: Request) {
    try {
        const otherId = Number(new URL(request.url).searchParams.get('user_id'));
        const userId = Number.isInteger(otherId) && otherId > 0 ? await getCurrentUserId(request) : null;
        const [voiceCall, videoCall, message] = await Promise.all([
            getSetting('voice_call_price_per_min'),
            getSetting('video_call_price_per_min'),
            getSetting('message_price'),
        ]);

        return ApiResponseHelper.success({
            voice_call_price_per_min: voiceCall,
            video_call_price_per_min: videoCall,
            message_price: message,
            ...(userId ? { message_price_for_user: await quoteMessagePrice(userId, otherId) } : {}),
        }, 'Fiyat ayarları getirildi.');
    } catch (error: any) {
        return ApiResponseHelper.error(error.message, 500);
    }
}

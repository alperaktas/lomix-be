import { ApiResponseHelper } from '@/lib/api-response';
import { getCurrentUserId } from '@/lib/current-user';
import { callPayload, startCall } from '@/lib/calls';

/**
 * @swagger
 * /api/mobile/call/start:
 *   post:
 *     summary: 1v1 arama başlat
 *     description: |
 *       Arananın cihazlarına zil (FCM data, type=incoming_call) gider. Dönen call_id ile call/status 2 saniyede bir sorulur.
 *       Hata gövdesinde error_code: BUSY, ALREADY_IN_CALL, BLOCKED, REPLY_REQUIRED, INSUFFICIENT_BALANCE.
 *     tags: [Mobile Call]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               user_id:
 *                 type: string
 *                 description: Aranacak kullanıcı
 *               type:
 *                 type: string
 *                 description: voice veya video
 *     responses:
 *       200:
 *         description: Arama başlatıldı
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const body = await request.json().catch(() => ({}));
        const receiverId = Number(body.user_id);
        if (!Number.isInteger(receiverId) || receiverId < 1) return ApiResponseHelper.error("user_id zorunludur.", 400);
        if (!['voice', 'video'].includes(body.type)) return ApiResponseHelper.error("type voice veya video olmalıdır.", 400);

        const result = await startCall(userId, receiverId, body.type);
        if (!result.ok) return ApiResponseHelper.error(result.message, result.status, { error_code: result.code, ...result.data });
        return ApiResponseHelper.success(await callPayload(result.call, userId), "Aranıyor.");
    } catch (error: any) {
        console.error('call/start error:', error);
        return ApiResponseHelper.error("Arama başlatılamadı.", 500);
    }
}

import { ApiResponseHelper } from '@/lib/api-response';
import { getCurrentUserId } from '@/lib/current-user';
import { callPayload, incomingCall } from '@/lib/calls';

/**
 * @swagger
 * /api/mobile/call/incoming:
 *   get:
 *     summary: Bana gelen ve çalan arama
 *     description: |
 *       Uygulama açılınca veya öne gelince sorulur. Çalan arama yoksa data null döner.
 *     tags: [Mobile Call]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Çalan arama ya da null
 */
export async function GET(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const call = await incomingCall(userId);
        return ApiResponseHelper.success(call ? await callPayload(call, userId) : null, call ? "Gelen arama." : "Çalan arama yok.");
    } catch (error: any) {
        console.error('call/incoming error:', error);
        return ApiResponseHelper.error("Gelen arama alınamadı.", 500);
    }
}

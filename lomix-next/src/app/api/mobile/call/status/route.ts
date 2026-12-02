import { ApiResponseHelper } from '@/lib/api-response';
import { getCurrentUserId } from '@/lib/current-user';
import { callPayload, pollCall } from '@/lib/calls';

/**
 * @swagger
 * /api/mobile/call/status:
 *   post:
 *     summary: Arama durumu (ücreti işler, token yeniler)
 *     description: |
 *       Çalarken 2, görüşmede 5 saniyede bir çağrılır. 30 saniye çağırmayan taraf kopmuş sayılır.
 *       Görüşme sürerken agora.token ödenmiş süre için yenilenir.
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
 *               call_id:
 *                 type: string
 *                 description: Arama
 *     responses:
 *       200:
 *         description: Durum
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const body = await request.json().catch(() => ({}));
        const callId = Number(body.call_id);
        if (!Number.isInteger(callId) || callId < 1) return ApiResponseHelper.error("call_id zorunludur.", 400);

        const call = await pollCall(callId, userId);
        if (!call) return ApiResponseHelper.error("Arama bulunamadı.", 404);
        return ApiResponseHelper.success(await callPayload(call, userId), "Arama durumu.");
    } catch (error: any) {
        console.error('call/status error:', error);
        return ApiResponseHelper.error("Arama durumu alınamadı.", 500);
    }
}

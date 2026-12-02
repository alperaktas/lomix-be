import { ApiResponseHelper } from '@/lib/api-response';
import { getCurrentUserId } from '@/lib/current-user';
import { callPayload, endCall } from '@/lib/calls';

/**
 * @swagger
 * /api/mobile/call/end:
 *   post:
 *     summary: Aramayı iptal et, reddet veya bitir
 *     description: |
 *       Çalarken arayan için iptal, aranan için ret (reason=busy meşgul). Görüşmede kapatma.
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
 *               reason:
 *                 type: string
 *                 description: Opsiyonel, busy
 *     responses:
 *       200:
 *         description: Bitirildi
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const body = await request.json().catch(() => ({}));
        const callId = Number(body.call_id);
        if (!Number.isInteger(callId) || callId < 1) return ApiResponseHelper.error("call_id zorunludur.", 400);

        const call = await endCall(callId, userId, typeof body.reason === 'string' ? body.reason : undefined);
        if (!call) return ApiResponseHelper.error("Arama bulunamadı.", 404);
        return ApiResponseHelper.success(await callPayload(call, userId), "Arama sonlandırıldı.");
    } catch (error: any) {
        console.error('call/end error:', error);
        return ApiResponseHelper.error("Arama sonlandırılamadı.", 500);
    }
}

import { ApiResponseHelper } from '@/lib/api-response';
import { getCurrentUserId } from '@/lib/current-user';
import { acceptCall, callPayload } from '@/lib/calls';

/**
 * @swagger
 * /api/mobile/call/accept:
 *   post:
 *     summary: Gelen aramayı kabul et
 *     description: |
 *       İlk dakikanın ücreti arayandan kesilir. Yanıttaki agora bilgisiyle kanala girilir.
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
 *         description: Kabul edildi
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const body = await request.json().catch(() => ({}));
        const callId = Number(body.call_id);
        if (!Number.isInteger(callId) || callId < 1) return ApiResponseHelper.error("call_id zorunludur.", 400);

        const result = await acceptCall(callId, userId);
        if (!result.ok) return ApiResponseHelper.error(result.message, result.status, { error_code: result.code });
        return ApiResponseHelper.success(await callPayload(result.call, userId), "Arama kabul edildi.");
    } catch (error: any) {
        console.error('call/accept error:', error);
        return ApiResponseHelper.error("Arama kabul edilemedi.", 500);
    }
}

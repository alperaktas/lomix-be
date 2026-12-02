import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import { getCurrentUserId } from '@/lib/current-user';

/**
 * @swagger
 * /api/mobile/notifications/devices:
 *   post:
 *     summary: Telefon bildirimi için cihaz kaydı (FCM token)
 *     description: |
 *       Giriş yapıldığında ve FCM token'ı yenilendiğinde çağrılır. Aynı token başka bir kullanıcıya
 *       kayıtlıysa bu kullanıcıya taşınır. `device_id` verilirse aynı cihazın eski token'ları silinir.
 *     tags: [Mobile Notifications]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token:
 *                 type: string
 *               platform:
 *                 type: string
 *                 enum: [android, ios]
 *               device_id:
 *                 type: string
 *               app_version:
 *                 type: string
 *     responses:
 *       200:
 *         description: Cihaz kaydedildi
 *   delete:
 *     summary: Cihaz kaydını sil (çıkış yaparken)
 *     tags: [Mobile Notifications]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token:
 *                 type: string
 *     responses:
 *       200:
 *         description: Cihaz silindi
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const body = await request.json().catch(() => ({}));
        const token = typeof body.token === 'string' ? body.token.trim() : '';
        if (token.length < 20 || token.length > 4096) {
            return ApiResponseHelper.error("Geçerli bir token zorunludur.", 400);
        }

        const platform = body.platform === 'ios' ? 'ios' : 'android';
        const deviceId = typeof body.device_id === 'string' && body.device_id.trim() ? body.device_id.trim().slice(0, 128) : null;
        const appVersion = typeof body.app_version === 'string' && body.app_version.trim() ? body.app_version.trim().slice(0, 32) : null;

        await prisma.deviceToken.upsert({
            where: { token },
            create: { userId, token, platform, deviceId, appVersion },
            update: { userId, platform, deviceId, appVersion, lastSeenAt: new Date() },
        });

        // Ayni cihazin eski (yenilenmis) token'lari birikmesin.
        if (deviceId) {
            await prisma.deviceToken.deleteMany({ where: { deviceId, userId, token: { not: token } } });
        }

        return ApiResponseHelper.success({ registered: true }, "Cihaz kaydedildi.");
    } catch (error: any) {
        console.error('notifications/devices POST error:', error);
        return ApiResponseHelper.error("Cihaz kaydedilemedi.", 500);
    }
}

export async function DELETE(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        // Mobil istemcinin DELETE'i govde gondermedigi icin token sorgu parametresinden de okunur.
        const body = await request.json().catch(() => ({}));
        const token = (typeof body.token === 'string' ? body.token : new URL(request.url).searchParams.get('token') || '').trim();
        if (!token) return ApiResponseHelper.error("token zorunludur.", 400);

        // Yalniz kendi cihazini silebilir.
        await prisma.deviceToken.deleteMany({ where: { token, userId } });
        return ApiResponseHelper.success({ registered: false }, "Cihaz kaydı silindi.");
    } catch (error: any) {
        console.error('notifications/devices DELETE error:', error);
        return ApiResponseHelper.error("Cihaz kaydı silinemedi.", 500);
    }
}

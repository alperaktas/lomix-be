import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { getCurrentUserId } from '@/lib/current-user';

const MIN_PASSWORD_LENGTH = 6;

/**
 * @swagger
 * /api/mobile/auth/change-password:
 *   post:
 *     summary: Şifre değiştir (giriş yapmış kullanıcı)
 *     description: |
 *       Mevcut şifre doğrulanır, yeni şifre kaydedilir. Google/Apple ile kayıt olanlar mevcut şifrelerini
 *       bilmediği için "Şifremi unuttum" akışını kullanmalıdır.
 *     tags: [Mobile Auth]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [current_password, new_password]
 *             properties:
 *               current_password:
 *                 type: string
 *               new_password:
 *                 type: string
 *                 minLength: 6
 *     responses:
 *       200:
 *         description: Şifre değiştirildi
 *       400:
 *         description: Eksik/kısa şifre veya mevcut şifre hatalı
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const body = await request.json().catch(() => null);
        const current = typeof body?.current_password === 'string' ? body.current_password : '';
        const next = typeof body?.new_password === 'string' ? body.new_password : '';

        if (!current || !next) return ApiResponseHelper.error("Mevcut ve yeni şifre zorunludur.", 400);
        if (next.length < MIN_PASSWORD_LENGTH) {
            return ApiResponseHelper.error(`Yeni şifre en az ${MIN_PASSWORD_LENGTH} karakter olmalıdır.`, 400);
        }
        if (next === current) return ApiResponseHelper.error("Yeni şifre mevcut şifreyle aynı olamaz.", 400);

        const user = await prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
        if (!user) return ApiResponseHelper.error("Kullanıcı bulunamadı.", 404);

        if (!(await bcrypt.compare(current, user.password))) {
            return ApiResponseHelper.error("Mevcut şifre hatalı.", 400);
        }

        await prisma.user.update({
            where: { id: userId },
            data: { password: await bcrypt.hash(next, 10) },
        });
        return ApiResponseHelper.success(null, "Şifren değiştirildi.");
    } catch (error) {
        console.error('mobile change-password', error);
        return ApiResponseHelper.error("Şifre değiştirilemedi.", 500);
    }
}

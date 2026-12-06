import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { getCurrentUserId } from '@/lib/current-user';

/**
 * @swagger
 * /api/mobile/profile/delete:
 *   post:
 *     summary: Hesabımı kapat (anonimleştirme)
 *     description: |
 *       Hesap geri dönülmez şekilde kapatılır: ad, e-posta, telefon, avatar, fotoğraflar, anlar, hikayeler,
 *       takip/arkadaşlık/engel ilişkileri ve cihaz kayıtları silinir; giriş kapanır (status = deleted).
 *       Hediye, çekim, satın alma ve mesaj kayıtları muhasebe için anonim kullanıcıya bağlı kalır.
 *       Coin ve elmas bakiyesi sıfırlanır. Uygulama onay için `confirm: true` göndermelidir.
 *     tags: [Mobile Profile]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [confirm]
 *             properties:
 *               confirm:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Hesap kapatıldı
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const body = await request.json().catch(() => null);
        if (body?.confirm !== true) return ApiResponseHelper.error("Hesap kapatma onaylanmadı.", 400);

        const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
        if (!user) return ApiResponseHelper.error("Kullanıcı bulunamadı.", 404);
        if (user.status === 'deleted') return ApiResponseHelper.success(null, "Hesabın kapatıldı.");
        // Panel yöneticisi uygulamadan kendini silemez (paneli kilitlememek için).
        if (user.role === 'admin') return ApiResponseHelper.error("Yönetici hesabı uygulamadan kapatılamaz.", 403);

        const unusable = await bcrypt.hash(randomBytes(32).toString('hex'), 10);

        await prisma.$transaction([
            prisma.userFollow.deleteMany({ where: { OR: [{ followerId: userId }, { followingId: userId }] } }),
            prisma.userFriend.deleteMany({ where: { OR: [{ user1Id: userId }, { user2Id: userId }] } }),
            prisma.userBlock.deleteMany({ where: { OR: [{ userId }, { blockedId: userId }] } }),
            prisma.userPhoto.deleteMany({ where: { userId } }),
            prisma.userAvatarHistory.deleteMany({ where: { userId } }),
            prisma.an.deleteMany({ where: { userId } }),
            prisma.story.deleteMany({ where: { userId } }),
            prisma.deviceToken.deleteMany({ where: { userId } }),
            prisma.roomMemberRequest.deleteMany({ where: { userId } }),
            prisma.roomMember.deleteMany({ where: { userId } }),
            prisma.roomParticipant.deleteMany({ where: { userId } }),
            prisma.roomMicSlot.updateMany({ where: { userId }, data: { userId: null } }),
            prisma.room.updateMany({ where: { ownerId: userId }, data: { isLive: false } }),
            prisma.wallet.updateMany({ where: { userId }, data: { balance: 0, diamonds: 0 } }),
            prisma.user.update({
                where: { id: userId },
                data: {
                    status: 'deleted',
                    username: `silinmis_${userId}`,
                    email: `deleted-${userId}@deleted.invalid`,
                    password: unusable,
                    fullName: 'Silinmiş Kullanıcı',
                    nickname: null,
                    avatar: null,
                    phone: null,
                    description: null,
                    country: null,
                    birthDate: null,
                    gender: null,
                    ipAddress: null,
                    userAgent: null,
                    deviceModel: null,
                    verificationCode: null,
                    resetPasswordCode: null,
                    resetPasswordExpires: null,
                },
            }),
        ]);

        return ApiResponseHelper.success(null, "Hesabın kapatıldı.");
    } catch (error) {
        console.error('mobile profile/delete', error);
        return ApiResponseHelper.error("Hesap kapatılamadı. Lütfen tekrar dene.", 500);
    }
}

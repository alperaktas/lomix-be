import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';
import { getCurrentUserId } from '@/lib/current-user';
import { getAnTime } from '@/lib/an-time';
import { isOnline } from '@/lib/presence';
import { normalizeGender } from '@/lib/gender';

const VALID_CATEGORIES = ['Takip Edilen', 'Keşfet', 'Benim'] as const;

/**
 * @swagger
 * /api/mobile/anlar/anlar:
 *   post:
 *     summary: Anları Listele
 *     description: |
 *       Her anda paylaşan kullanıcının durumu `isOnline` (boolean) ve `lastSeenAt` (ISO tarih ya da null)
 *       olarak döner. Kullanıcı, uygulamadan doğrulanmış son isteğini son 5 dakika içinde yaptıysa online sayılır.
 *       `gender` paylaşan kullanıcının cinsiyetidir: `male`, `female` ya da belirtilmemişse `null`.
 *     tags: [Mobile Anlar]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               category:
 *                 type: string
 *                 enum: [Takip Edilen, Keşfet, Benim]
 *               topic_id:
 *                 type: string
 *                 description: Hot topic ID - kategori ile OR olarak birleştirilir
 *               an_id:
 *                 type: string
 *                 description: Verilirse yalnız bu an döner, diğer süzgeçler uygulanmaz (bildirimden açılış)
 *     responses:
 *       200:
 *         description: Anlar getirildi
 *       400:
 *         description: Geçersiz kategori
 */
export async function POST(request: Request) {
    try {
        const userId = await getCurrentUserId(request);
        if (!userId) return ApiResponseHelper.error("Yetkisiz erişim.", 401);

        const { category, topic_id, an_id } = await request.json();

        if (category && !VALID_CATEGORIES.includes(category)) {
            return ApiResponseHelper.error(
                `Geçersiz kategori. Geçerli değerler: ${VALID_CATEGORIES.join(', ')}`,
                400
            );
        }

        // Build category filter
        let categoryWhere: any = null;
        if (category === 'Takip Edilen') {
            const follows = await prisma.userFollow.findMany({
                where: { followerId: userId },
                select: { followingId: true },
            });
            const followingIds = follows.map(f => f.followingId);
            categoryWhere = { userId: { in: followingIds } };
        } else if (category === 'Benim') {
            categoryWhere = { userId };
        }
        // 'Keşfet' or no category = no filter

        // Build topic filter
        const topicWhere: any = topic_id ? { topicId: Number(topic_id) } : null;

        // Combine with OR when both are present, otherwise use whichever exists
        let where: any = {};
        if (categoryWhere && topicWhere) {
            where = { OR: [categoryWhere, topicWhere] };
        } else if (categoryWhere) {
            where = categoryWhere;
        } else if (topicWhere) {
            where = topicWhere;
        }

        // Bildirimden acilis: yalniz tek an istenir, diger suzgecler uygulanmaz.
        if (an_id !== undefined && an_id !== null && String(an_id).trim() !== '') {
            const id = Number(an_id);
            if (!Number.isInteger(id)) return ApiResponseHelper.error("Geçersiz an_id.", 400);
            where = { id };
        }

        const anlar = await prisma.an.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: 50,
            include: {
                user: { select: { id: true, fullName: true, username: true, avatar: true, level: true, lastSeenAt: true, gender: true } },
                tags: { select: { tag: true } },
                likes: { select: { userId: true } },
                hiLikes: { select: { userId: true } },
                _count: { select: { comments: true } },
            },
        });

        const now = Date.now();

        return ApiResponseHelper.success({
            anlar: anlar.map(an => ({
                id: String(an.id),
                userId: String(an.user.id),
                name: an.user.fullName || an.user.username,
                anTime: getAnTime(an.createdAt),
                imageUrl: an.user.avatar || '',
                actionType: an.actionType,
                likeCount: an.likes.length,
                messageCount: an._count.comments,
                tag: an.tags[0]?.tag || '',
                anPictureUrl: an.imageUrl || '',
                description: an.description || '',
                lvl: an.user.level,
                gender: normalizeGender(an.user.gender),
                isOnline: isOnline(an.user.lastSeenAt, now),
                lastSeenAt: an.user.lastSeenAt ? an.user.lastSeenAt.toISOString() : null,
                isLiked: an.likes.some(l => l.userId === userId),
                isHiLiked: an.hiLikes.some(l => l.userId === userId),
            })),
        }, "Anlar getirildi.");
    } catch (error: any) {
        return ApiResponseHelper.error(error.message, 500);
    }
}

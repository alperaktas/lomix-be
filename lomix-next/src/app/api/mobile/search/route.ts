import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { avatarUrl } from '@/lib/default-avatar';

/**
 * @swagger
 * /api/mobile/search:
 *   post:
 *     summary: Kullanıcı veya oda arama (ad ya da ID)
 *     description: |
 *       Sorgu sayıysa önce ID tam eşleşmesi (kullanıcı ID / oda roomId) gelir; ardından ad içinde geçenler
 *       (kullanıcı: kullanıcı adı, takma ad, ad soyad; oda: oda adı), büyük/küçük harf duyarsız, en fazla 20 sonuç.
 *       Kapatılmış hesaplar listelenmez.
 *     tags: [Mobile Search]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - query
 *               - category
 *             properties:
 *               query:
 *                 type: string
 *                 example: "admin"
 *               category:
 *                 type: string
 *                 enum: [kullanıcı, oda]
 *                 example: "kullanıcı"
 *     responses:
 *       200:
 *         description: Arama sonuçları listelendi
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: boolean
 *                 message:
 *                   type: string
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                       type:
 *                         type: string
 *                       name:
 *                         type: string
 *                       display_id:
 *                         type: string
 *                       avatar_url:
 *                         type: string
 *                       room_id:
 *                         type: string
 *                       owner_id:
 *                         type: string
 *                       viewer_count:
 *                         type: integer
 *                       is_live:
 *                         type: boolean
 *                       mode:
 *                         type: string
 */
const MAX_RESULTS = 20;

export async function POST(request: Request) {
    try {
        const body = await request.json().catch(() => null);
        const query = typeof body?.query === 'string' ? body.query.trim() : '';
        const category = typeof body?.category === 'string' ? body.category.toLowerCase() : '';

        if (!query || !category) {
            return NextResponse.json({
                status: false,
                message: "Query ve Category parametreleri zorunludur."
            }, { status: 400 });
        }

        const numeric = /^\d+$/.test(query) ? query : null;
        let results: any[] = [];

        if (category === "kullanıcı" || category === "user") {
            const idNum = numeric ? Number(numeric) : null;
            const users = await prisma.user.findMany({
                where: {
                    status: { not: 'deleted' },
                    OR: [
                        ...(idNum && Number.isSafeInteger(idNum) ? [{ id: idNum }] : []),
                        { username: { contains: query, mode: 'insensitive' as const } },
                        { nickname: { contains: query, mode: 'insensitive' as const } },
                        { fullName: { contains: query, mode: 'insensitive' as const } },
                    ],
                },
                select: { id: true, username: true, nickname: true, fullName: true, avatar: true },
                take: MAX_RESULTS,
            });
            // ID tam eşleşmesi en üstte
            users.sort((a, b) => Number(String(b.id) === numeric) - Number(String(a.id) === numeric));
            results = users.map(user => ({
                id: String(user.id),
                type: "people",
                name: user.nickname || user.fullName || user.username,
                display_id: String(user.id),
                avatar_url: avatarUrl(user.avatar, request.url),
                room_id: "",
                owner_id: "",
                viewer_count: 0,
                is_live: false,
                mode: ""
            }));
        } else if (category === "oda" || category === "room") {
            const rooms = await prisma.room.findMany({
                where: {
                    OR: [
                        ...(numeric ? [{ roomId: numeric }] : []),
                        { name: { contains: query, mode: 'insensitive' as const } },
                    ],
                },
                orderBy: [{ isLive: 'desc' }, { viewerCount: 'desc' }],
                take: MAX_RESULTS,
            });
            rooms.sort((a, b) => Number(b.roomId === numeric) - Number(a.roomId === numeric));
            const origin = new URL(request.url).origin;
            results = rooms.map(room => ({
                id: String(room.id),
                type: "room",
                name: room.name,
                display_id: room.roomId,
                avatar_url: room.thumbnailUrl || `${origin}/img/default-avatar.svg`,
                room_id: room.roomId,
                owner_id: String(room.ownerId),
                viewer_count: room.viewerCount,
                level: room.level ?? null,
                is_live: room.isLive,
                mode: room.mode
            }));
        } else {
            return NextResponse.json({
                status: false,
                message: "Geçersiz kategori. 'kullanıcı' veya 'oda' olmalıdır."
            }, { status: 400 });
        }

        return NextResponse.json({
            status: true,
            message: results.length ? "Arama sonuçları listelendi." : "Sonuç bulunamadı.",
            data: results
        });

    } catch (error) {
        console.error("Search API Error:", error);
        return NextResponse.json({
            status: false,
            message: "Arama sırasında bir hata oluştu."
        }, { status: 500 });
    }
}

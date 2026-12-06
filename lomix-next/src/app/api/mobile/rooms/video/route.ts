import { ApiResponseHelper } from '@/lib/api-response';
import prisma from '@/lib/prisma';

/**
 * @swagger
 * /api/mobile/rooms/video:
 *   get:
 *     summary: Canlı video odaları
 *     tags: [Mobile Rooms]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Video odaları başarıyla getirildi.
 */
export async function GET() {
    try {
        const videoRooms = await prisma.room.findMany({
            where: {
                isLive: true,
                type: "video" // Sadece video odaları
            },
            include: {
                tags: true,
                owner: true
            },
            orderBy: {
                viewerCount: 'desc'
            },
            take: 20
        });

        const finalRooms = videoRooms.map(room => ({
            id: room.roomId,
            name: room.name,
            thumbnail_url: room.thumbnailUrl || null,
            min_level: room.minLevel ?? 0,
            type: room.type,
            tags: room.tags.map(tag => ({
                text: tag.text,
                color_hex: tag.colorHex || "#000000"
            }))
        }));

        // Bannerlar panelden (Oda bannerları); sabit/sahte banner yok.
        const banners = await prisma.roomBanner.findMany({
            where: { isActive: true },
            orderBy: { createdAt: 'desc' },
            take: 5
        });

        return ApiResponseHelper.success({
            banners: banners.map(b => ({
                id: b.id,
                title: b.title,
                image_url: b.imageUrl,
                action_url: b.actionUrl,
                background_colors: ["#1A237E", "#000000"]
            })),
            rooms: finalRooms
        }, "Video odaları başarıyla getirildi.");
    } catch (error: any) {
        return ApiResponseHelper.error(error.message, 500);
    }
}

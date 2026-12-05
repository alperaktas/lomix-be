import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';

export type NotificationAudience = 'all' | 'broadcasters' | 'agency' | 'user';

/** app: uygulamanin otomatik bildirimleri; lomix: panelden elle gonderilen duyurular. */
export type NotificationCategory = 'app' | 'lomix';

export async function createNotification(input: {
    audience: NotificationAudience;
    title: string;
    body: string;
    type?: string;
    category?: NotificationCategory;
    agencyId?: number | null;
    targetUserId?: number | null;
    data?: Prisma.InputJsonValue;
    createdBy?: number | null;
}) {
    return prisma.notification.create({
        data: {
            audience: input.audience,
            title: input.title,
            body: input.body,
            type: input.type ?? 'system',
            category: input.category ?? 'app',
            agencyId: input.agencyId ?? null,
            targetUserId: input.targetUserId ?? null,
            data: input.data,
            createdBy: input.createdBy ?? null,
        },
    });
}

/**
 * Bir kullanıcının görebileceği bildirimlerin filtresi. Toplu bildirimler kullanıcı başına
 * satır açılmadan okuma anında hedefe göre eşleştirilir; üyelikten önce gönderilmiş
 * bildirimler gösterilmez.
 */
export async function visibleNotificationsWhere(userId: number): Promise<Prisma.NotificationWhereInput | null> {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
            createdAt: true,
            isBroadcaster: true,
            ownedAgency: { select: { id: true } },
            agencyMembership: { select: { agencyId: true, status: true } },
        },
    });
    if (!user) return null;

    const agencyIds: number[] = [];
    if (user.ownedAgency) agencyIds.push(user.ownedAgency.id);
    if (user.agencyMembership?.status === 'approved') agencyIds.push(user.agencyMembership.agencyId);

    return {
        createdAt: { gte: user.createdAt },
        OR: [
            { audience: 'all' },
            ...(user.isBroadcaster ? [{ audience: 'broadcasters' }] : []),
            ...(agencyIds.length > 0 ? [{ audience: 'agency', agencyId: { in: agencyIds } }] : []),
            { audience: 'user', targetUserId: userId },
        ],
    };
}

/** Bildirimler kutusu: otomatik bildirimler. Oda uyelik talepleri kendi ekranlarinda (room/member-requests) yonetildigi icin dahil degil. */
export async function appNotificationsWhere(userId: number): Promise<Prisma.NotificationWhereInput | null> {
    const visible = await visibleNotificationsWhere(userId);
    if (!visible) return null;
    return { AND: [visible, { category: 'app' }, { type: { not: 'room_request' } }] };
}

/** Lomix Mesajlari kutusu: panelden gonderilen duyurular, kullanicinin kendi listesinden sildikleri haric. */
export async function lomixMessagesWhere(userId: number): Promise<Prisma.NotificationWhereInput | null> {
    const visible = await visibleNotificationsWhere(userId);
    if (!visible) return null;
    return { AND: [visible, { category: 'lomix' }, { reads: { none: { userId, hiddenAt: { not: null } } } }] };
}

/** Okunmamis filtresi; gizlenen satir da okundu sayilir (silerken okundu yazilir). */
export function unreadWhere(where: Prisma.NotificationWhereInput, userId: number): Prisma.NotificationWhereInput {
    return { AND: [where, { reads: { none: { userId } } }] };
}

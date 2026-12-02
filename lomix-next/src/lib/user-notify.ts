import { randomUUID } from 'crypto';
import { after } from 'next/server';
import prisma from '@/lib/prisma';
import { createNotification } from '@/lib/notifications';
import { sendPushToUsers } from '@/lib/push';

/**
 * Kullanici bildirimlerinin tek giris noktasi: bildirim listesine kayit (notifications, audience=user)
 * ve telefon push'u (FCM; servis hesabi anahtari yoksa atlanir). FCM uygulama acikken de ulasir.
 * Agora RTM bilerek kullanilmiyor: mobilde RTM istemcisi tek kopya, oda baglantisiyla cakisir.
 * Hicbir hata cagiran islemi bozmaz; islemler yanit gittikten sonra arka planda calisir.
 */

export const NOTIFY_EVENT_TYPES = [
    'message',
    'follow',
    'friend',
    'followed_moment',
    'followed_story',
    'moment_comment',
    'comment_reply',
    'room_request',
    'room_request_result',
    'room_blocked',
    'mic_muted',
    'missed_call',
    'system',
] as const;

export type NotifyEventType = (typeof NOTIFY_EVENT_TYPES)[number];

export interface NotifyInput {
    eventType: NotifyEventType;
    recipientId: number;
    senderId?: number | null;
    /** `{name}` gonderenin adiyla degisir. */
    title: string;
    body: string;
    /** Bildirim listesine de yazilsin mi (varsayilan true; mesajlar false). */
    list?: boolean;
    /** Telefon push'u gonderilsin mi (varsayilan true). */
    push?: boolean;
    /** Ayni tur + gonderen + dedupeRef icin omur boyu bir kez (takip, arkadaslik). */
    once?: boolean;
    /** Liste yazilan olaylarda ayni anahtar icin bu dakika icinde tekrar bildirim yok (varsayilan 10, 0 = kapali). */
    coalesceMinutes?: number;
    /** Tekrar engelleme anahtarina eklenir (ornegin an id). */
    dedupeRef?: string | number | null;
    /** Yonlendirme bilgileri (an id, oda id...). */
    refs?: Record<string, string | number | null>;
    messagePreview?: string;
    action?: string;
}

function displayName(user: { username: string; nickname: string | null; fullName: string | null } | null): string {
    if (!user) return 'Bir kullanıcı';
    return user.nickname?.trim() || user.fullName?.trim() || user.username;
}

export async function notifyUser(input: NotifyInput): Promise<void> {
    const { recipientId, senderId = null } = input;
    if (!recipientId || recipientId === senderId) return;

    if (senderId) {
        const blocked = await prisma.userBlock.findFirst({
            where: {
                OR: [
                    { userId: recipientId, blockedId: senderId },
                    { userId: senderId, blockedId: recipientId },
                ],
            },
            select: { id: true },
        });
        if (blocked) return;
    }

    const sender = senderId
        ? await prisma.user.findUnique({
            where: { id: senderId },
            select: { username: true, nickname: true, fullName: true },
        })
        : null;
    const senderName = displayName(sender);
    const title = input.title.replace(/\{name\}/g, () => senderName);
    const body = input.body.replace(/\{name\}/g, () => senderName);

    const list = input.list !== false;
    let eventId: string = randomUUID();

    if (list) {
        const dedupeKey = `${input.eventType}:${senderId ?? 0}:${input.dedupeRef ?? ''}`;
        const coalesce = input.coalesceMinutes ?? 10;
        if (input.once || coalesce > 0) {
            const prior = await prisma.notification.findFirst({
                where: {
                    audience: 'user',
                    targetUserId: recipientId,
                    type: input.eventType,
                    data: { path: ['dedupeKey'], equals: dedupeKey },
                    ...(input.once ? {} : { createdAt: { gte: new Date(Date.now() - coalesce * 60_000) } }),
                },
                select: { id: true },
            });
            if (prior) return;
        }

        const row = await createNotification({
            audience: 'user',
            targetUserId: recipientId,
            type: input.eventType,
            title,
            body,
            createdBy: senderId,
            data: {
                eventType: input.eventType,
                senderId: senderId ? String(senderId) : null,
                senderName,
                dedupeKey,
                ...(input.action ? { action: input.action } : {}),
                ...(input.refs ?? {}),
            },
        });
        eventId = `n${row.id}`;
    }

    const refs = input.refs ?? {};

    if (input.push === false) return;
    await sendPushToUsers([recipientId], {
        title,
        body,
        data: {
            type: 'user_notification',
            eventId,
            recipientId: String(recipientId),
            senderId: String(senderId ?? 0),
            senderName,
            eventType: input.eventType,
            title,
            body,
            action: input.action,
            messagePreview: input.messagePreview,
            refs: JSON.stringify(input.refs ?? {}),
        },
    });
}

/** Yanit gittikten sonra calistirir; hatalari yutar. Istek disinda (betik, test) hemen baslatir. */
export function afterResponse(task: () => Promise<void>): void {
    const run = () => task().catch((error: any) => {
        console.warn('[notify] bildirim gonderilemedi:', error?.message || error);
    });
    try {
        after(run);
    } catch {
        void run();
    }
}

export function notifyUserAfter(input: NotifyInput): void {
    afterResponse(() => notifyUser(input));
}

/** Cok alicili gonderim (arkadas listesi vb.), sinirli es zamanlilikla. */
export async function notifyMany(recipientIds: number[], build: (recipientId: number) => NotifyInput, concurrency = 10): Promise<void> {
    const ids = Array.from(new Set(recipientIds));
    let next = 0;
    const worker = async () => {
        while (next < ids.length) {
            const id = ids[next++];
            try {
                await notifyUser(build(id));
            } catch (error: any) {
                console.warn('[notify] alici atlandi:', error?.message || error);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
}

/** Bir kullanicinin arkadas id'leri. */
export async function friendIdsOf(userId: number): Promise<number[]> {
    const rows = await prisma.userFriend.findMany({
        where: { OR: [{ user1Id: userId }, { user2Id: userId }] },
        select: { user1Id: true, user2Id: true },
    });
    return rows.map(r => (r.user1Id === userId ? r.user2Id : r.user1Id));
}

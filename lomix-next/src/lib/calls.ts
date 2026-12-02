import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { generateCallToken } from '@/lib/agora';
import { getSetting } from '@/lib/app-settings';
import { syncLevel } from '@/lib/level';
import { areFriends, hasReplied } from '@/lib/message-billing';
import { isStreamer } from '@/lib/publisher';
import { sendPushToUsers } from '@/lib/push';
import { afterResponse, notifyUser } from '@/lib/user-notify';
import { isWalletBlocked, WALLET_BLOCK_MESSAGES } from '@/lib/wallet-guard';

/**
 * 1v1 sesli/goruntulu arama.
 *
 * - Ses ve goruntu Agora RTC'den gider; zil FCM ile, durum call/status sorgusuyla izlenir (RTM yok).
 * - Ucreti arayan oder: kabulde ilk dakika, sonra her dakika basi. Kesinti sunucuda settleCall icindedir;
 *   istemci yalnizca durum sorar. chargedMinutes kosullu guncellendigi icin ayni dakika iki kez kesilmez.
 * - Agora token'i odenmis surenin biraz sonrasina kadar gecerlidir; odenmeyen dakikada yenilenmez.
 * - Bir taraf STALE_MS boyunca durum sormazsa gorusme, son goruldugu anda bitmis sayilir.
 */

export const RING_MS = 40_000;
const STALE_MS = 30_000;
const TOKEN_GRACE_S = 25;
const LIVE = ['ringing', 'accepted'];

export type CallRow = Prisma.CallGetPayload<object>;
export type CallFail = { ok: false; status: number; message: string; code: string; data?: Record<string, any> };

const fail = (status: number, code: string, message: string, data?: Record<string, any>): CallFail => ({ ok: false, status, message, code, data });

const userSelect = { id: true, username: true, nickname: true, fullName: true, avatar: true } as const;
type CallUser = { id: number; username: string; nickname: string | null; fullName: string | null; avatar: string | null };

export const callUserName = (u: CallUser) => u.nickname?.trim() || u.fullName?.trim() || u.username;

const typeLabel = (type: string) => (type === 'video' ? 'görüntülü' : 'sesli');

function durationText(seconds: number): string {
    const m = Math.floor(seconds / 60), s = seconds % 60;
    return m > 0 ? `${m} dk ${s} sn` : `${s} sn`;
}

export function callSeconds(call: CallRow): number {
    if (!call.answeredAt) return 0;
    const end = call.endedAt ?? new Date();
    return Math.max(0, Math.floor((end.getTime() - call.answeredAt.getTime()) / 1000));
}

/** Iki kullanici icin islem kilidi: ayni anda gelen aramalar sirayla degerlendirilir. */
async function lockUsers(tx: Prisma.TransactionClient, a: number, b: number) {
    for (const id of [a, b].sort((x, y) => x - y)) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7701, ${id}::int)`;
    }
}

/** Zili cal(may)an data push'u. Bildirimi ve zili uygulama kendisi olusturur. */
function pushCallEvent(userId: number, data: Record<string, string>) {
    afterResponse(async () => {
        await sendPushToUsers([userId], { title: '', body: '', data: { ...data, recipientId: String(userId) } }, { dataOnly: true, ttlSeconds: RING_MS / 1000 });
    });
}

export async function startCall(callerId: number, receiverId: number, type: 'voice' | 'video'): Promise<{ ok: true; call: CallRow; receiver: CallUser } | CallFail> {
    if (callerId === receiverId) return fail(400, 'INVALID_USER', 'Kendinizi arayamazsınız.');

    const [caller, receiver] = await Promise.all([
        prisma.user.findUnique({ where: { id: callerId }, select: userSelect }),
        prisma.user.findUnique({ where: { id: receiverId }, select: { ...userSelect, status: true } }),
    ]);
    if (!caller) return fail(401, 'UNAUTHORIZED', 'Yetkisiz erişim.');
    if (!receiver || receiver.status === 'suspended') return fail(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');

    const blocked = await prisma.userBlock.findFirst({
        where: { OR: [{ userId: callerId, blockedId: receiverId }, { userId: receiverId, blockedId: callerId }] },
        select: { id: true },
    });
    if (blocked) return fail(403, 'BLOCKED', 'Bu kullanıcı aranamıyor.');

    const [price, commissionRate, replyRequired] = await Promise.all([
        getSetting(type === 'video' ? 'video_call_price_per_min' : 'voice_call_price_per_min'),
        getSetting('call_commission_rate'),
        getSetting('call_reply_required'),
    ]);

    if (replyRequired === 1 && !(await areFriends(callerId, receiverId)) && !(await hasReplied(callerId, receiverId))) {
        return fail(403, 'REPLY_REQUIRED', 'Arayabilmek için bu kişinin sana en az bir kez yazmış olması gerekir.');
    }

    if (price > 0) {
        if (await isWalletBlocked(callerId, 'spend')) return fail(403, WALLET_BLOCK_MESSAGES.spend.errorCode, WALLET_BLOCK_MESSAGES.spend.message);
        const wallet = await prisma.wallet.findUnique({ where: { userId: callerId }, select: { balance: true } });
        const balance = wallet?.balance ?? 0;
        if (balance < price) return fail(400, 'INSUFFICIENT_BALANCE', 'Yetersiz coin bakiyesi.', { required: price, balance });
    }

    // Yarim kalmis eski aramalar (uygulama kapandi vb.) kisiyi sonsuza dek mesgul gostermesin.
    await closeStaleCalls([callerId, receiverId]);

    const call = await prisma.$transaction(async tx => {
        await lockUsers(tx, callerId, receiverId);
        const busy = await tx.call.findFirst({
            where: {
                status: { in: LIVE },
                OR: [{ callerId: { in: [callerId, receiverId] } }, { receiverId: { in: [callerId, receiverId] } }],
            },
            select: { callerId: true, receiverId: true },
        });
        if (busy) return busy.callerId === callerId || busy.receiverId === callerId ? 'self' as const : 'other' as const;
        return tx.call.create({
            data: {
                callerId, receiverId, type,
                channel: `call_${randomUUID().replace(/-/g, '')}`,
                pricePerMin: Math.max(0, Math.floor(price)),
                commissionRate: Math.min(100, Math.max(0, commissionRate)),
            },
        });
    }, { timeout: 15_000 });

    if (call === 'self') return fail(409, 'ALREADY_IN_CALL', 'Zaten bir görüşmedesin.');
    if (call === 'other') return fail(409, 'BUSY', 'Aradığın kişi şu an meşgul.');

    pushCallEvent(receiverId, {
        type: 'incoming_call',
        callId: String(call.id),
        callType: type,
        callerId: String(callerId),
        callerName: callUserName(caller),
        callerAvatar: caller.avatar?.trim() || '',
        sentAt: String(call.createdAt.getTime()),
    });
    return { ok: true, call, receiver };
}

export async function acceptCall(callId: number, userId: number): Promise<{ ok: true; call: CallRow } | CallFail> {
    const now = new Date();
    const updated = await prisma.call.updateMany({
        where: { id: callId, receiverId: userId, status: 'ringing', createdAt: { gte: new Date(now.getTime() - RING_MS - 5_000) } },
        data: { status: 'accepted', answeredAt: now, callerSeenAt: now, receiverSeenAt: now },
    });
    if (updated.count === 0) return fail(409, 'CALL_NOT_RINGING', 'Bu arama artık geçerli değil.');

    const call = await settleCall(callId);
    if (!call || call.status !== 'accepted') return fail(409, 'CALL_ENDED', 'Görüşme başlatılamadı.');
    // Ayni hesabin diger cihazlarinda zil sussun.
    pushCallEvent(userId, { type: 'call_ended', callId: String(callId), reason: 'answered' });
    return { ok: true, call };
}

/** Odenmesi gereken dakikalari keser; bakiye yetmezse gorusmeyi bitirir. Guncel satiri doner. */
export async function settleCall(callId: number, until: Date = new Date()): Promise<CallRow | null> {
    let call = await prisma.call.findUnique({ where: { id: callId } });
    if (!call || call.status !== 'accepted' || !call.answeredAt) return call;

    const due = Math.floor(Math.max(0, until.getTime() - call.answeredAt.getTime()) / 60_000) + 1;
    let charged = false;

    while (call.status === 'accepted' && call.chargedMinutes < due) {
        const outcome: 'ok' | 'race' | 'insufficient' = await chargeMinute(call);
        if (outcome === 'insufficient') {
            // Odenen surenin sonunda biter.
            const paidUntil: Date = new Date(call.answeredAt!.getTime() + call.chargedMinutes * 60_000);
            return finishCall(callId, 'ended', 'insufficient_balance', paidUntil < until ? paidUntil : until);
        }
        if (outcome === 'ok' && call.pricePerMin > 0) charged = true;
        const fresh: CallRow | null = await prisma.call.findUnique({ where: { id: callId } });
        if (!fresh) return null;
        call = fresh;
    }

    if (charged) await syncLevel(call.callerId);
    return call;
}

class InsufficientBalance extends Error {}
class MinuteAlreadyCharged extends Error {}

/** Tek dakikayi keser: coin, harcama sayaci, rapor satiri, yayinci kazanci tek islemde. */
async function chargeMinute(call: CallRow): Promise<'ok' | 'race' | 'insufficient'> {
    const price = call.pricePerMin;
    try {
        await prisma.$transaction(async tx => {
            // Once dakika "alinir": ayni dakikayi ikinci kez kesmeye calisan burada durur.
            const claimed = await tx.call.updateMany({
                where: { id: call.id, status: 'accepted', chargedMinutes: call.chargedMinutes },
                data: { chargedMinutes: { increment: 1 }, coinSpent: { increment: price } },
            });
            if (claimed.count === 0) throw new MinuteAlreadyCharged();
            if (price <= 0) return;

            const paid = await tx.wallet.updateMany({
                where: { userId: call.callerId, balance: { gte: price } },
                data: { balance: { decrement: price } },
            });
            if (paid.count === 0) throw new InsufficientBalance();
            await tx.user.update({ where: { id: call.callerId }, data: { totalSpent: { increment: price } }, select: { id: true } });

            // Raporda arama basina tek satir: ilk dakikada acilir, sonrakilerde artar.
            const current = await tx.call.findUniqueOrThrow({ where: { id: call.id }, select: { walletTxId: true, diamondTxId: true } });
            const data: Prisma.CallUpdateInput = {};
            const description = `1v1 ${typeLabel(call.type)} arama (${call.chargedMinutes + 1} dk)`;
            if (current.walletTxId) {
                await tx.walletTransaction.update({ where: { id: current.walletTxId }, data: { amount: { increment: price }, description } });
            } else {
                const row = await tx.walletTransaction.create({
                    data: { fromUserId: call.callerId, toUserId: call.receiverId, amount: price, type: `${call.type}_call`, description },
                });
                data.walletTxId = row.id;
            }

            const receiver = await tx.user.findUnique({ where: { id: call.receiverId }, select: { isBroadcaster: true, role: true } });
            const diamonds = receiver && isStreamer(receiver) ? Math.floor(price * (1 - call.commissionRate / 100)) : 0;
            if (diamonds > 0) {
                await tx.wallet.upsert({
                    where: { userId: call.receiverId },
                    update: { diamonds: { increment: diamonds } },
                    create: { userId: call.receiverId, balance: 0, diamonds },
                });
                if (current.diamondTxId) {
                    await tx.diamondTransaction.update({
                        where: { id: current.diamondTxId },
                        data: { diamondAmount: { increment: diamonds }, coinValue: { increment: price } },
                    });
                } else {
                    const row = await tx.diamondTransaction.create({
                        data: { userId: call.receiverId, type: `${call.type}_call_earning`, diamondAmount: diamonds, coinValue: price },
                    });
                    data.diamondTxId = row.id;
                }
                data.diamondsEarned = { increment: diamonds };
            }
            if (Object.keys(data).length > 0) await tx.call.update({ where: { id: call.id }, data });
        }, { timeout: 15_000 });
        return 'ok';
    } catch (error) {
        if (error instanceof MinuteAlreadyCharged) return 'race';
        if (error instanceof InsufficientBalance) return 'insufficient';
        throw error;
    }
}

/** Aramayi kapatir (yalniz bir kez) ve sohbete kaydini dusurur. */
async function finishCall(callId: number, status: string, reason: string, endedAt: Date = new Date()): Promise<CallRow | null> {
    const updated = await prisma.call.updateMany({
        where: { id: callId, status: { in: status === 'ended' ? ['accepted'] : ['ringing'] } },
        data: { status, endReason: reason, endedAt },
    });
    const call = await prisma.call.findUnique({ where: { id: callId } });
    if (!call || updated.count === 0) return call;

    const label = typeLabel(call.type);
    const title = label.charAt(0).toLocaleUpperCase('tr-TR') + label.slice(1);
    const missed = status === 'missed' || status === 'cancelled';
    const text = status === 'ended' ? `📞 ${title} arama · ${durationText(callSeconds(call))}`
        : status === 'rejected' ? `📞 ${title} arama reddedildi`
            : `📞 Cevapsız ${label} arama`;

    await prisma.directMessage.create({
        data: { fromId: call.callerId, toId: call.receiverId, text, kind: 'call', isRead: !missed },
    });
    for (const [userId, otherUserId] of [[call.callerId, call.receiverId], [call.receiverId, call.callerId]]) {
        await prisma.conversation.upsert({
            where: { userId_otherUserId: { userId, otherUserId } },
            create: { userId, otherUserId, isDeleted: false },
            update: { isDeleted: false },
        });
    }

    if (status !== 'ended') {
        pushCallEvent(call.receiverId, { type: 'call_ended', callId: String(call.id), reason });
    }
    if (missed) {
        afterResponse(() => notifyUser({
            eventType: 'missed_call',
            recipientId: call.receiverId,
            senderId: call.callerId,
            title: 'Cevapsız arama',
            body: `{name} seni aradı (${label}).`,
            dedupeRef: call.id,
            refs: { userId: String(call.callerId), callId: String(call.id) },
        }));
    }
    return call;
}

/** Zili biten ya da iki taraftan biri kopmus aramayi kapatir; digerlerinde ucreti gunceller. */
export async function refreshCall(callId: number): Promise<CallRow | null> {
    const call = await prisma.call.findUnique({ where: { id: callId } });
    if (!call) return null;
    const now = Date.now();

    if (call.status === 'ringing') {
        return now - call.createdAt.getTime() > RING_MS ? finishCall(callId, 'missed', 'timeout') : call;
    }
    if (call.status === 'accepted') {
        const lastSeen = Math.min(
            (call.callerSeenAt ?? call.answeredAt ?? call.createdAt).getTime(),
            (call.receiverSeenAt ?? call.answeredAt ?? call.createdAt).getTime(),
        );
        if (now - lastSeen > STALE_MS) {
            const endedAt = new Date(lastSeen);
            const settled = await settleCall(callId, endedAt);
            return settled?.status === 'accepted' ? finishCall(callId, 'ended', 'connection_lost', endedAt) : settled;
        }
        return settleCall(callId);
    }
    return call;
}

async function closeStaleCalls(userIds: number[]) {
    const live = await prisma.call.findMany({
        where: { status: { in: LIVE }, OR: [{ callerId: { in: userIds } }, { receiverId: { in: userIds } }] },
        select: { id: true },
    });
    for (const { id } of live) await refreshCall(id);
}

/** Taraflardan birinin durum sorgusu: gorulme zamanini yazar, ucreti isler. */
export async function pollCall(callId: number, userId: number): Promise<CallRow | null> {
    const call = await prisma.call.findFirst({ where: { id: callId, OR: [{ callerId: userId }, { receiverId: userId }] } });
    if (!call) return null;
    if (call.status === 'accepted') {
        // Kopuk taraf geri geldiyse sure, gorulme zamani yazilmadan once degerlendirilir.
        const fresh = await refreshCall(callId);
        if (fresh?.status !== 'accepted') return fresh;
        await prisma.call.update({
            where: { id: callId },
            data: call.callerId === userId ? { callerSeenAt: new Date() } : { receiverSeenAt: new Date() },
        });
        return fresh;
    }
    return refreshCall(callId);
}

export async function endCall(callId: number, userId: number, reason?: string): Promise<CallRow | null> {
    const call = await prisma.call.findFirst({ where: { id: callId, OR: [{ callerId: userId }, { receiverId: userId }] } });
    if (!call) return null;
    const isCaller = call.callerId === userId;

    if (call.status === 'ringing') {
        const result = isCaller
            ? await finishCall(callId, 'cancelled', 'cancelled')
            : await finishCall(callId, 'rejected', reason === 'busy' ? 'busy' : 'rejected');
        // Tam o anda kabul edildiyse gorusme olarak bitirilir.
        if (result?.status !== 'accepted') return result;
    }
    const settled = await settleCall(callId);
    return settled?.status === 'accepted' ? finishCall(callId, 'ended', isCaller ? 'caller_hangup' : 'receiver_hangup') : settled;
}

/** Bana gelen ve hala calan arama (uygulama acilisinda sorulur). */
export async function incomingCall(userId: number): Promise<CallRow | null> {
    const call = await prisma.call.findFirst({ where: { receiverId: userId, status: 'ringing' }, orderBy: { id: 'desc' } });
    if (!call) return null;
    const fresh = await refreshCall(call.id);
    return fresh?.status === 'ringing' ? fresh : null;
}

/** Istemciye donen govde. Agora bilgisi yalnizca gorusme suruyorsa ve odenmis sure icin verilir. */
export async function callPayload(call: CallRow, userId: number) {
    const isCaller = call.callerId === userId;
    const [peer, wallet, me] = await Promise.all([
        prisma.user.findUnique({ where: { id: isCaller ? call.receiverId : call.callerId }, select: userSelect }),
        isCaller ? prisma.wallet.findUnique({ where: { userId }, select: { balance: true } }) : null,
        isCaller ? null : prisma.user.findUnique({ where: { id: userId }, select: { isBroadcaster: true, role: true } }),
    ]);

    let agora = null;
    if (call.status === 'accepted' && call.answeredAt) {
        const paidUntil = Math.floor(call.answeredAt.getTime() / 1000) + call.chargedMinutes * 60;
        agora = {
            app_id: (process.env.AGORA_APP_ID || process.env.NEXT_PUBLIC_AGORA_APP_ID || '').trim(),
            channel: call.channel,
            uid: userId,
            // Istemci token'i yalniz bu deger degisince yeniler.
            paid_until: paidUntil,
            token: generateCallToken(call.channel, userId, paidUntil + TOKEN_GRACE_S),
        };
    }

    return {
        call_id: String(call.id),
        type: call.type,
        status: call.status,
        end_reason: call.endReason,
        is_caller: isCaller,
        duration_seconds: callSeconds(call),
        price_per_min: call.pricePerMin,
        coin_spent: isCaller ? call.coinSpent : null,
        balance: isCaller ? wallet?.balance ?? 0 : null,
        // Yalniz aranan yayinci kazanir; digerlerinde null doner ve ekranda gosterilmez.
        diamonds_earned: me && isStreamer(me) ? call.diamondsEarned : null,
        ring_seconds: RING_MS / 1000,
        peer: peer ? { id: String(peer.id), name: callUserName(peer), avatar_url: peer.avatar?.trim() || '' } : null,
        agora,
    };
}

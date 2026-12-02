import jwt from 'jsonwebtoken';
import prisma from '@/lib/prisma';

/**
 * Telefon push'u (Firebase Cloud Messaging HTTP v1). Servis hesabi anahtari
 * `FIREBASE_SERVICE_ACCOUNT` ortam degiskeninde (JSON ya da base64 JSON) tutulur; yoksa gonderim
 * sessizce atlanir. Hicbir hata cagiran islemi bozmaz.
 */

interface ServiceAccount {
    project_id: string;
    client_email: string;
    private_key: string;
}

export interface PushPayload {
    title: string;
    body: string;
    /** FCM data alanlari yalniz string kabul eder. */
    data?: Record<string, string | undefined | null>;
}

export interface PushOptions {
    validateOnly?: boolean;
    concurrency?: number;
    /** Sistem bildirimi olusturulmaz; uygulama veriyi kendisi isler (gelen arama). */
    dataOnly?: boolean;
    /** Bu sureden sonra teslim edilmez. */
    ttlSeconds?: number;
}

export const ANDROID_CHANNEL_ID = 'lomix_activity_notifications';

let cachedAccount: ServiceAccount | null | undefined;

function getServiceAccount(): ServiceAccount | null {
    if (cachedAccount !== undefined) return cachedAccount;
    const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
    if (!raw) return (cachedAccount = null);
    try {
        const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
        const account = JSON.parse(json);
        if (!account.project_id || !account.client_email || !account.private_key) {
            throw new Error('eksik alan');
        }
        account.private_key = String(account.private_key).replace(/\\n/g, '\n');
        return (cachedAccount = account as ServiceAccount);
    } catch {
        console.warn('[push] FIREBASE_SERVICE_ACCOUNT okunamadi; push gonderimi kapali.');
        return (cachedAccount = null);
    }
}

export function isPushConfigured(): boolean {
    return getServiceAccount() !== null;
}

let tokenCache: { token: string; exp: number } | null = null;

async function getAccessToken(account: ServiceAccount): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (tokenCache && tokenCache.exp - 60 > now) return tokenCache.token;

    const assertion = jwt.sign(
        {
            iss: account.client_email,
            scope: 'https://www.googleapis.com/auth/firebase.messaging',
            aud: 'https://oauth2.googleapis.com/token',
            iat: now,
            exp: now + 3600,
        },
        account.private_key,
        { algorithm: 'RS256' }
    );

    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
        signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`FCM erisim token'i alinamadi: HTTP ${res.status}`);
    const json: any = await res.json();
    tokenCache = { token: String(json.access_token), exp: now + Number(json.expires_in ?? 3600) };
    return tokenCache.token;
}

type SendResult = 'ok' | 'invalid' | 'error';

async function sendToToken(
    account: ServiceAccount,
    accessToken: string,
    deviceToken: string,
    payload: PushPayload,
    options: PushOptions
): Promise<SendResult> {
    const data: Record<string, string> = {};
    for (const [key, value] of Object.entries(payload.data ?? {})) {
        if (value !== undefined && value !== null) data[key] = String(value);
    }

    try {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                validate_only: options.validateOnly === true,
                message: {
                    token: deviceToken,
                    ...(options.dataOnly ? {} : { notification: { title: payload.title, body: payload.body } }),
                    data,
                    android: {
                        priority: 'HIGH',
                        ...(options.ttlSeconds !== undefined ? { ttl: `${options.ttlSeconds}s` } : {}),
                        ...(options.dataOnly ? {} : { notification: { channel_id: ANDROID_CHANNEL_ID } }),
                    },
                },
            }),
            signal: AbortSignal.timeout(8000),
        });
        if (res.ok) return 'ok';

        const text = await res.text();
        // Kayitsiz/gecersiz cihaz anahtari: tablodan silinir.
        if (res.status === 404 || text.includes('UNREGISTERED') || text.includes('registration token is not a valid')) {
            return 'invalid';
        }
        console.warn(`[push] gonderilemedi: HTTP ${res.status}`);
        return 'error';
    } catch (error: any) {
        console.warn('[push] gonderilemedi:', error?.name || 'hata');
        return 'error';
    }
}

/**
 * Kullanicilarin kayitli cihazlarina push yollar. `payload` kisi bazinda uretilebilir.
 * Sinirli es zamanlilikla calisir; gecersiz cihaz anahtarlari silinir.
 */
export async function sendPushToUsers(
    userIds: number[],
    payload: PushPayload | ((userId: number) => PushPayload),
    options: PushOptions = {}
): Promise<{ sent: number; removed: number; failed: number }> {
    const result = { sent: 0, removed: 0, failed: 0 };
    const account = getServiceAccount();
    const ids = Array.from(new Set(userIds)).filter(Boolean);
    if (!account || ids.length === 0) return result;

    const devices = await prisma.deviceToken.findMany({
        where: { userId: { in: ids } },
        select: { id: true, userId: true, token: true },
    });
    if (devices.length === 0) return result;

    let accessToken: string;
    try {
        accessToken = await getAccessToken(account);
    } catch (error: any) {
        console.warn('[push]', error?.message || 'erisim token\'i alinamadi');
        result.failed = devices.length;
        return result;
    }
    const invalidIds: number[] = [];
    let next = 0;

    const worker = async () => {
        while (next < devices.length) {
            const device = devices[next++];
            const body = typeof payload === 'function' ? payload(device.userId) : payload;
            const outcome = await sendToToken(account, accessToken, device.token, body, options);
            if (outcome === 'ok') result.sent++;
            else if (outcome === 'invalid') invalidIds.push(device.id);
            else result.failed++;
        }
    };
    await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 20, devices.length) }, worker));

    if (invalidIds.length > 0 && options.validateOnly !== true) {
        await prisma.deviceToken.deleteMany({ where: { id: { in: invalidIds } } });
        result.removed = invalidIds.length;
    }
    return result;
}

/** Panelden gonderilen toplu bildirimin hedef kullanicilari (yalniz kayitli cihazi olanlar). */
export async function deviceUserIdsForAudience(audience: 'all' | 'broadcasters' | 'agency', agencyId?: number | null): Promise<number[]> {
    if (audience === 'agency') {
        if (!agencyId) return [];
        const members = await prisma.user.findMany({
            where: {
                deviceTokens: { some: {} },
                OR: [
                    { ownedAgency: { id: agencyId } },
                    { agencyMembership: { agencyId, status: 'approved' } },
                ],
            },
            select: { id: true },
        });
        return members.map(m => m.id);
    }
    const rows = await prisma.deviceToken.findMany({
        where: audience === 'broadcasters' ? { user: { isBroadcaster: true } } : {},
        distinct: ['userId'],
        select: { userId: true },
    });
    return rows.map(r => r.userId);
}

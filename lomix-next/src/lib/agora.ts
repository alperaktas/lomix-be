import { RtcTokenBuilder, RtcRole } from 'agora-access-token';
import { RtmTokenBuilder, ChatTokenBuilder } from 'agora-token';
import { after } from 'next/server';

function requireEnv(name: string): string {
    // Ortam degiskenlerinin sonunda gizli satir sonu kalabiliyor (Basic auth bozuluyordu).
    const val = process.env[name]?.trim();
    if (!val) {
        throw new Error(`Agora: ${name} ortam değişkeni tanımlanmamış. Lütfen .env dosyasına ekleyin.`);
    }
    return val;
}

const APP_ID = () => requireEnv('AGORA_APP_ID');
const APP_CERT = () => requireEnv('AGORA_APP_CERTIFICATE');
const CUSTOMER_KEY = () => requireEnv('AGORA_CUSTOMER_KEY');
const CUSTOMER_SECRET = () => requireEnv('AGORA_CUSTOMER_SECRET');

export function generateAgoraToken(channelName: string, uid: number): string {
    const expireTs = Math.floor(Date.now() / 1000) + 86400;
    const token = RtcTokenBuilder.buildTokenWithUid(
        APP_ID(), APP_CERT(), channelName, uid, RtcRole.PUBLISHER, expireTs
    );
    console.log(`[Agora-RTC] Token prefix kontrol: ${token.substring(0, 3)} — ${token.startsWith('006') ? 'RTC tokenı (doğru)' : 'UYARI: beklenen 006 prefixi değil'}`);
    return token;
}

/** 1v1 arama token'i: yalniz odenmis sure icin gecerlidir, suresi dolunca Agora baglantiyi keser. */
export function generateCallToken(channelName: string, uid: number, expireTs: number): string {
    return RtcTokenBuilder.buildTokenWithUid(APP_ID(), APP_CERT(), channelName, uid, RtcRole.PUBLISHER, expireTs);
}

export function generateRtmToken(userId: string): string {
    const expireTs = Math.floor(Date.now() / 1000) + 86400;
    return RtmTokenBuilder.buildToken(APP_ID(), APP_CERT(), userId, expireTs);
}

export function generateChatToken(userId: string): string {
    const expireTs = Math.floor(Date.now() / 1000) + 86400;
    return ChatTokenBuilder.buildUserToken(APP_ID(), APP_CERT(), userId, expireTs);
}

function generateChatAppToken(): string {
    const expireTs = Math.floor(Date.now() / 1000) + 3600;
    return ChatTokenBuilder.buildAppToken(APP_ID(), APP_CERT(), expireTs);
}

export async function createAgoraChatRoom(name: string, ownerUserId: string): Promise<string> {
    const appKey = process.env.AGORA_CHAT_APP_KEY!;
    const [orgName, appName] = appKey.split('#');
    const appToken = generateChatAppToken();

    const res = await fetch(`https://a71.chat.agora.io/${orgName}/${appName}/chatrooms`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${appToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name, description: name, owner: ownerUserId, maxusers: 1000 }),
    });

    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(`Agora chatroom oluşturulamadı: ${err?.error_description || res.status}`);
    }

    const data = await res.json();
    return String(data.data.id);
}

export async function registerAgoraChatUser(userId: string): Promise<void> {
    const appKey = process.env.AGORA_CHAT_APP_KEY!;
    const [orgName, appName] = appKey.split('#');
    const appToken = generateChatAppToken();

    const res = await fetch(`https://a71.chat.agora.io/${orgName}/${appName}/users`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${appToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username: userId, password: `lomix_${userId}` }),
    });

    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const desc: string = err?.error_description || '';
        // Zaten kayıtlı → sessizce geç
        if (res.status === 409 || desc.includes('unique') || desc.includes('exists')) return;
        throw new Error(`Agora Chat kayıt hatası: ${desc || res.status}`);
    }
}

/**
 * Oda kanalina sunucu olayi (ROOM_CLOSED, KICKED, MIC_MUTED, SETTINGS_UPDATED) yayinlar.
 * Eski adres (v1/apps/.../messages) 404 veriyordu; Signaling REST'e tasindi. Yanit gittikten sonra
 * arka planda calisir, hata islemi bozmaz.
 */
export async function sendAdminSignalEvent(channelName: string, event: Record<string, unknown>): Promise<void> {
    const run = async () => { await publishChannelMessage(channelName, event); };
    try {
        after(run);
    } catch {
        // Istek disi calisma (betik, test): bekleyerek calistir.
        await run();
    }
}

/**
 * Signaling (RTM) kanalina sunucudan mesaj yayinlar (Agora Signaling REST: channel_messages).
 * Basic auth ile herhangi bir gonderici kimligi kullanilabilir; kanala abone olmak gerekmez.
 * Basari true, her turlu hata false doner; cagiran islemi asla bozmaz.
 */
export async function publishChannelMessage(channelName: string, payload: unknown): Promise<boolean> {
    try {
        const credentials = Buffer.from(`${CUSTOMER_KEY()}:${CUSTOMER_SECRET()}`).toString('base64');
        const res = await fetch(
            `https://api.agora.io/dev/v2/project/${APP_ID()}/rtm/users/lomix_server/channel_messages`,
            {
                method: 'POST',
                headers: {
                    'Authorization': `Basic ${credentials}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ channel_name: channelName, payload: JSON.stringify(payload) }),
                signal: AbortSignal.timeout(5000),
            }
        );
        if (!res.ok) {
            console.warn(`[agora] kanal mesaji yayinlanamadi: HTTP ${res.status}`);
            return false;
        }
        return true;
    } catch (error: any) {
        console.warn('[agora] kanal mesaji yayinlanamadi:', error?.name || 'hata');
        return false;
    }
}

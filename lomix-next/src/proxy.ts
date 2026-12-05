import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { jwtVerify } from 'jose';
import { checkUserBanStatus } from '@/lib/ban-check';
import prisma from '@/lib/prisma';

const SECRET_KEY = new TextEncoder().encode(
    process.env.JWT_SECRET || 'gizli_anahtar_degistirilmeli'
);

/** Loglanacak en büyük istek gövdesi. */
const MAX_LOGGED_BODY_BYTES = 64 * 1024;

/** Adı bu kalıba uyan alanlar (iç içe olanlar dahil) loga hiç yazılmaz; kısmi maskeleme de yapılmaz. */
const SENSITIVE_KEY = /pass|token|secret|iban|bank|holder|phone|code|otp/i;

/** Panel API'leri yalnız admin içindir. Rol, token'dan değil veritabanından okunur; okunamazsa erişim verilmez. */
async function isAdmin(userId: number) {
    try {
        const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
        return user?.role === 'admin';
    } catch {
        return false;
    }
}

/**
 * Yasaklı mı kontrolü her kimlikli API isteğinde yapılır. Eskiden bunun için proxy kendi sunucusuna bir HTTP isteği
 * (/api/auth/check-ban) atıyordu: her istekte ikinci bir fonksiyon çağrısı + sorgu. Artık süreç içinde kontrol edilir
 * ve "yasaklı değil" sonucu kısa süre hatırlanır; yasak en geç bu sürede (aynı sunucu örneğinde) devreye girer.
 * Yasaklı sonuç hiç önbelleğe alınmaz, yasak kaldırılınca hemen geçerli olur.
 */
const NOT_BANNED_TTL_MS = 30_000;
const NOT_BANNED_CACHE_MAX = 5000;
const notBannedUntil = new Map<number, number>();

async function banStatusFor(userId: number) {
    const now = Date.now();
    if ((notBannedUntil.get(userId) ?? 0) > now) return { banned: false } as const;

    const status = await checkUserBanStatus(userId);
    if (status.banned) {
        notBannedUntil.delete(userId);
    } else {
        if (notBannedUntil.size >= NOT_BANNED_CACHE_MAX) notBannedUntil.clear();
        notBannedUntil.set(userId, now + NOT_BANNED_TTL_MS);
    }
    return status;
}

export async function proxy(request: NextRequest) {
    const originalPathname = request.nextUrl.pathname;
    // Çift slash'ları normalize et (//api/ -> /api/)
    const normalizedPathname = originalPathname.replace(/\/+/g, '/');
    request.nextUrl.pathname = normalizedPathname;
    const { pathname } = request.nextUrl;

    // Çift slash varsa düzeltilmiş yola rewrite edilir; rewrite proxy'yi yeniden çalıştırmadığı için
    // yetki kontrolleri yine burada, düzeltilmiş yol üzerinden yapılır.
    const rewritten = originalPathname !== normalizedPathname;
    if (rewritten) console.log(`[MIDDLEWARE] Normalize: ${originalPathname} -> ${normalizedPathname}`);

    // Debug: gelen tüm istekleri logla
    console.log(`[${request.method}] ${pathname}`);

    // POST/PUT/PATCH body'lerini logla. Yüklemeler (multipart, 50MB'a kadar) ve büyük gövdeler okunmaz:
    // gövdeyi proxy'de metne çevirmek her yüklemede bellek ve süre harcar.
    if (['POST', 'PUT', 'PATCH'].includes(request.method)) {
        const contentType = request.headers.get('content-type') || '';
        const contentLength = Number(request.headers.get('content-length') || 0);
        if (contentType.includes('multipart/form-data')) {
            console.log('  Body: (multipart, okunmadı)');
        } else if (contentLength > MAX_LOGGED_BODY_BYTES) {
            console.log(`  Body: (${contentLength} bayt, okunmadı)`);
        } else {
            try {
                const cloned = request.clone();
                const text = await cloned.text();
                if (text) {
                    try {
                        const json = JSON.parse(text);
                        console.log(`  Body: ${JSON.stringify(json, (key, value) => (SENSITIVE_KEY.test(key) ? '[REDACTED]' : value), 2)}`);
                    } catch {
                        // JSON olmayan gövdede alanlar ayıklanamaz, içeriği yazılmaz
                        console.log(`  Body: (JSON değil, ${text.length} karakter, yazılmadı)`);
                    }
                }
            } catch (e: any) {
                console.log(`  Body: (okunamadı - ${e.message})`);
            }
        }
    }

    // 1. CORS Preflight
    if (request.method === 'OPTIONS') {
        return new NextResponse(null, {
            status: 204,
            headers: {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, PATCH',
                'Access-Control-Allow-Headers': '*',
                'Access-Control-Max-Age': '86400',
            },
        });
    }

    const addCors = (res: NextResponse) => {
        res.headers.set('Access-Control-Allow-Origin', '*');
        res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
        res.headers.set('Access-Control-Allow-Headers', '*');
        return res;
    };
    const pass = () => addCors(rewritten ? NextResponse.rewrite(request.nextUrl) : NextResponse.next());

    // 2. Public yollar
    const publicPaths = [
        '/api/auth/login',
        '/api/auth/register',
        '/api/auth/forgot-password',
        '/api/auth/check-ban',
        '/api/docs',
        '/swagger.json',
        '/img',
        '/libs',
        '/uploads',
        // Vercel zamanlanmış işleri JWT taşımaz; route kendi CRON_SECRET kontrolünü yapar.
        '/api/cron'
    ];

    if (pathname === '/' || publicPaths.some(p => pathname.startsWith(p))) {
        return pass();
    }

    // 3. API kontrolü
    if (pathname.startsWith('/api/')) {
        const publicMobilePaths = [
            '/api/mobile/auth/login',
            '/api/mobile/auth/register',
            '/api/mobile/auth/forgot-password',
            '/api/mobile/auth/verify',
            '/api/mobile/auth/reset-password',
            '/api/mobile/auth/logout',
            '/api/mobile/auth/google',
            '/api/mobile/auth/facebook',
            '/api/mobile/auth/apple',
            // Yayindaki sayfa basliklari ve baglantilari (gizlilik politikasi vb.); salt okunur.
            '/api/mobile/pages'
        ];

        if (publicMobilePaths.some(p => pathname.startsWith(p))) {
            return pass();
        }

        const authHeader = request.headers.get('authorization');
        const token = authHeader?.split(' ')[1];

        if (!token) {
            console.warn(`[AUTH 401] ${request.method} ${pathname} - Token yok`);
            return addCors(NextResponse.json({ status: false, success: false, message: 'Yetkisiz erişim: Token yok', error_code: 'UNAUTHENTICATED', data: null }, { status: 401 }));
        }

        try {
            const { payload } = await jwtVerify(token, SECRET_KEY);

            try {
                const banStatus = await banStatusFor(Number(payload.id));
                if (banStatus.banned) {
                    return addCors(NextResponse.json({
                        message: banStatus.message || 'Hesabınız askıya alınmıştır.',
                        banned: true
                    }, { status: 403 }));
                }
            } catch {
                // Sessiz hata: fail-open
            }

            // Mobil ve oturum uçları dışındaki her API paneldir ve admin ister (yeni route unutulsa da kapalı kalır).
            const isPanelApi = !pathname.startsWith('/api/mobile/') && !pathname.startsWith('/api/auth/');
            if (isPanelApi && !(await isAdmin(Number(payload.id)))) {
                console.warn(`[AUTH 403] ${request.method} ${pathname} - Admin degil`);
                const message = 'Yetkisiz erişim: Admin yetkisi gerekli';
                return addCors(NextResponse.json({ status: false, success: false, message, error: message, error_code: 'FORBIDDEN', data: null }, { status: 403 }));
            }

            return pass();
        } catch {
            console.warn(`[AUTH 401] ${request.method} ${pathname} - Gecersiz veya suresi dolmus token`);
            return addCors(NextResponse.json({ status: false, success: false, message: 'Geçersiz veya süresi dolmuş token', error_code: 'UNAUTHENTICATED', data: null }, { status: 401 }));
        }
    }

    return pass();
}

export const config = {
    matcher: [
        '/dashboard/:path*',
        '/api/:path*',
        '/swagger.json'
    ],
};

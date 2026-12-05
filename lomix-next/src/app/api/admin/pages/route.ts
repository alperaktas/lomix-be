import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireAdmin } from '@/lib/admin-auth';
import { PAGE_LIST_MAX, parsePageInput } from '@/lib/site-pages';

const forbidden = () => NextResponse.json({ error: 'Admin yetkisi gerekli.' }, { status: 403 });
const slugTaken = () => NextResponse.json({ error: 'Bu sayfa adresi zaten kullanılıyor.' }, { status: 409 });

export async function GET(request: Request) {
    if (!(await requireAdmin(request))) return forbidden();
    const pages = await prisma.sitePage.findMany({ orderBy: { createdAt: 'asc' }, take: PAGE_LIST_MAX });
    return NextResponse.json({ pages });
}

export async function POST(request: Request) {
    if (!(await requireAdmin(request))) return forbidden();
    try {
        const parsed = parsePageInput(await request.json().catch(() => null));
        if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
        if ((await prisma.sitePage.count()) >= PAGE_LIST_MAX) {
            return NextResponse.json({ error: `En fazla ${PAGE_LIST_MAX} sayfa oluşturulabilir.` }, { status: 400 });
        }
        if (await prisma.sitePage.findUnique({ where: { slug: parsed.data.slug }, select: { id: true } })) return slugTaken();
        const page = await prisma.sitePage.create({ data: parsed.data });
        return NextResponse.json({ page });
    } catch (error) {
        console.error('admin pages POST', error);
        return NextResponse.json({ error: 'Sayfa kaydedilemedi.' }, { status: 500 });
    }
}

export async function PUT(request: Request) {
    if (!(await requireAdmin(request))) return forbidden();
    try {
        const body = await request.json().catch(() => null);
        const id = Number(body?.id);
        if (!id) return NextResponse.json({ error: 'id zorunludur.' }, { status: 400 });
        const existing = await prisma.sitePage.findUnique({ where: { id } });
        if (!existing) return NextResponse.json({ error: 'Sayfa bulunamadı.' }, { status: 404 });

        // Yalniz yayin durumu degisiyorsa diger alanlar mevcut degerlerle dogrulanir.
        const parsed = parsePageInput({ ...existing, ...body });
        if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
        const dup = await prisma.sitePage.findFirst({ where: { slug: parsed.data.slug, id: { not: id } }, select: { id: true } });
        if (dup) return slugTaken();

        const page = await prisma.sitePage.update({ where: { id }, data: parsed.data });
        return NextResponse.json({ page });
    } catch (error) {
        console.error('admin pages PUT', error);
        return NextResponse.json({ error: 'Sayfa güncellenemedi.' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    if (!(await requireAdmin(request))) return forbidden();
    try {
        const id = Number(new URL(request.url).searchParams.get('id'));
        if (!id) return NextResponse.json({ error: 'id zorunludur.' }, { status: 400 });
        const result = await prisma.sitePage.deleteMany({ where: { id } });
        if (result.count === 0) return NextResponse.json({ error: 'Sayfa bulunamadı.' }, { status: 404 });
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('admin pages DELETE', error);
        return NextResponse.json({ error: 'Sayfa silinemedi.' }, { status: 500 });
    }
}

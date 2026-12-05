import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import prisma from '@/lib/prisma';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

async function loadPage(slug: string) {
    return prisma.sitePage.findFirst({ where: { slug, isPublished: true } });
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const page = await loadPage((await params).slug);
    return { title: page ? `${page.title} | Lomix` : 'Lomix' };
}

/** Duz metni bloklara boler: "# " / "## " satirlari baslik, bos satirlar paragraf siniri. */
function toBlocks(content: string) {
    const blocks: { kind: 'h1' | 'h2' | 'p'; text: string }[] = [];
    let paragraph: string[] = [];
    const flush = () => {
        if (paragraph.length) blocks.push({ kind: 'p', text: paragraph.join('\n') });
        paragraph = [];
    };
    for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) { flush(); continue; }
        if (trimmed.startsWith('## ')) { flush(); blocks.push({ kind: 'h2', text: trimmed.slice(3) }); continue; }
        if (trimmed.startsWith('# ')) { flush(); blocks.push({ kind: 'h1', text: trimmed.slice(2) }); continue; }
        paragraph.push(line);
    }
    flush();
    return blocks;
}

export default async function PublicPage({ params }: Props) {
    const page = await loadPage((await params).slug);
    if (!page) notFound();

    return (
        <main className="min-h-screen bg-white text-zinc-900 font-sans">
            <article className="mx-auto max-w-3xl px-4 py-10 sm:py-16">
                <p className="text-sm font-semibold text-violet-600">Lomix</p>
                <h1 className="mt-2 text-3xl font-bold tracking-tight">{page.title}</h1>
                <p className="mt-2 text-sm text-zinc-500">
                    Son güncelleme: {page.updatedAt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}
                </p>
                <div className="mt-8 space-y-4 leading-7">
                    {toBlocks(page.content).map((b, i) =>
                        b.kind === 'h1' ? <h2 key={i} className="pt-4 text-2xl font-bold">{b.text}</h2>
                        : b.kind === 'h2' ? <h3 key={i} className="pt-2 text-lg font-semibold">{b.text}</h3>
                        : <p key={i} className="whitespace-pre-wrap break-words">{b.text}</p>
                    )}
                </div>
            </article>
        </main>
    );
}

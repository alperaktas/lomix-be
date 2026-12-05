"use client";

import { useEffect, useState } from 'react';
import { Loader2, Plus, Pencil, Trash2, FileText, ExternalLink, Copy, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';

interface SitePage {
    id: number;
    slug: string;
    title: string;
    content: string;
    isPublished: boolean;
    updatedAt: string;
}

const TITLE_MAX = 120;
const empty = { title: '', slug: '', content: '', isPublished: true };

export default function PagesPage() {
    const [items, setItems] = useState<SitePage[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [editing, setEditing] = useState<SitePage | 'new' | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<SitePage | null>(null);
    const [form, setForm] = useState(empty);
    const [error, setError] = useState('');
    const [copied, setCopied] = useState<number | null>(null);
    const [origin, setOrigin] = useState('');

    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : '';
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    const load = async () => {
        setLoading(true);
        try {
            const res = await fetch('/api/admin/pages', { headers });
            const data = await res.json();
            setItems(data.pages || []);
        } finally { setLoading(false); }
    };

    useEffect(() => { setOrigin(window.location.origin); load(); }, []);

    const urlOf = (slug: string) => `${origin}/sayfa/${slug}`;

    const openNew = () => { setForm(empty); setError(''); setEditing('new'); };
    const openEdit = (p: SitePage) => {
        setForm({ title: p.title, slug: p.slug, content: p.content, isPublished: p.isPublished });
        setError(''); setEditing(p);
    };

    const save = async () => {
        setError('');
        if (!form.title.trim()) { setError('Başlık zorunludur.'); return; }
        if (!form.content.trim()) { setError('İçerik zorunludur.'); return; }
        setSaving(true);
        try {
            const isEdit = editing && editing !== 'new';
            const res = await fetch('/api/admin/pages', {
                method: isEdit ? 'PUT' : 'POST',
                headers,
                body: JSON.stringify(isEdit ? { id: (editing as SitePage).id, ...form } : form),
            });
            const data = await res.json();
            if (!res.ok) { setError(data.error || 'Bir hata oluştu.'); return; }
            setEditing(null);
            load();
        } finally { setSaving(false); }
    };

    const toggle = async (p: SitePage) => {
        const res = await fetch('/api/admin/pages', { method: 'PUT', headers, body: JSON.stringify({ id: p.id, isPublished: !p.isPublished }) });
        if (res.ok) setItems(list => list.map(x => (x.id === p.id ? { ...x, isPublished: !p.isPublished } : x)));
    };

    const remove = async () => {
        if (!deleteTarget) return;
        setSaving(true);
        try {
            await fetch(`/api/admin/pages?id=${deleteTarget.id}`, { method: 'DELETE', headers });
            setDeleteTarget(null);
            load();
        } finally { setSaving(false); }
    };

    const copy = async (p: SitePage) => {
        try {
            await navigator.clipboard.writeText(urlOf(p.slug));
            setCopied(p.id);
            setTimeout(() => setCopied(null), 1500);
        } catch { /* pano izni yoksa sessiz gec */ }
    };

    return (
        <div className="space-y-6 animate-in fade-in duration-500">
            <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                    <h2 className="text-3xl font-bold tracking-tight">Sayfalar</h2>
                    <p className="text-muted-foreground max-w-2xl">
                        Gizlilik politikası, kullanım koşulları, hesap silme gibi herkese açık sayfalar. Yayındaki her sayfanın
                        bağlantısı Google Play&apos;e ve uygulamaya verilebilir. İçerik düz metindir: <code># Başlık</code> ve{' '}
                        <code>## Alt başlık</code> satırları başlık olur, boş satır paragrafları ayırır.
                    </p>
                </div>
                <Button onClick={openNew}><Plus className="h-4 w-4 mr-2" /> Yeni Sayfa</Button>
            </div>

            {loading ? (
                <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
            ) : items.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
                    <FileText className="h-10 w-10 opacity-30" />
                    <p className="text-sm">Henüz sayfa yok.</p>
                    <Button variant="outline" size="sm" onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Sayfa Ekle</Button>
                </div>
            ) : (
                <div className="rounded-xl border overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead className="bg-muted/40">
                            <tr className="border-b">
                                <th className="text-left px-5 py-3 text-xs font-bold uppercase tracking-wide text-muted-foreground">Sayfa</th>
                                <th className="text-left px-5 py-3 text-xs font-bold uppercase tracking-wide text-muted-foreground">Bağlantı</th>
                                <th className="text-left px-5 py-3 text-xs font-bold uppercase tracking-wide text-muted-foreground">Durum</th>
                                <th className="px-5 py-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {items.map(p => (
                                <tr key={p.id} className="border-b last:border-0 hover:bg-muted/20 transition-colors">
                                    <td className="px-5 py-4 font-medium">{p.title}</td>
                                    <td className="px-5 py-4">
                                        <div className="flex items-center gap-1">
                                            <a href={urlOf(p.slug)} target="_blank" rel="noreferrer" className="text-violet-600 hover:underline break-all">
                                                /sayfa/{p.slug}
                                            </a>
                                            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => copy(p)} title="Bağlantıyı kopyala">
                                                {copied === p.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                                            </Button>
                                            <a href={urlOf(p.slug)} target="_blank" rel="noreferrer" title="Aç" className="text-muted-foreground">
                                                <ExternalLink className="h-3.5 w-3.5" />
                                            </a>
                                        </div>
                                    </td>
                                    <td className="px-5 py-4">
                                        <button type="button" onClick={() => toggle(p)} title="Durumu değiştir">
                                            <Badge variant={p.isPublished ? 'default' : 'secondary'}>{p.isPublished ? 'Yayında' : 'Taslak'}</Badge>
                                        </button>
                                    </td>
                                    <td className="px-5 py-4">
                                        <div className="flex items-center justify-end gap-1">
                                            <Button variant="ghost" size="sm" className="h-8 px-2 text-zinc-600" onClick={() => openEdit(p)}>
                                                <Pencil className="h-3.5 w-3.5 mr-1" /> Düzenle
                                            </Button>
                                            <Button variant="ghost" size="sm" className="h-8 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50" onClick={() => setDeleteTarget(p)}>
                                                <Trash2 className="h-3.5 w-3.5 mr-1" /> Sil
                                            </Button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <Dialog open={editing !== null} onOpenChange={open => { if (!open) setEditing(null); }}>
                <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{editing === 'new' ? 'Yeni Sayfa' : 'Sayfayı Düzenle'}</DialogTitle>
                        <DialogDescription>Adres boş bırakılırsa başlıktan üretilir (ör. gizlilik-politikasi).</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <div className="space-y-1.5">
                            <Label htmlFor="page-title">Başlık</Label>
                            <Input id="page-title" maxLength={TITLE_MAX} placeholder="Gizlilik Politikası"
                                value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="page-slug">Adres</Label>
                            <div className="flex items-center gap-2">
                                <span className="text-sm text-muted-foreground whitespace-nowrap">/sayfa/</span>
                                <Input id="page-slug" placeholder="gizlilik-politikasi"
                                    value={form.slug} onChange={e => setForm(f => ({ ...f, slug: e.target.value }))} />
                            </div>
                            {editing !== 'new' && <p className="text-xs text-amber-600">Adresi değiştirirseniz Google Play&apos;e verilen eski bağlantı çalışmaz.</p>}
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="page-content">İçerik</Label>
                            <textarea id="page-content"
                                className="w-full min-h-80 rounded-md border bg-background px-3 py-2 text-sm font-sans leading-6"
                                placeholder={'# Gizlilik Politikası\n\nBu metin...'}
                                value={form.content} onChange={e => setForm(f => ({ ...f, content: e.target.value }))} />
                        </div>
                        <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={form.isPublished}
                                onChange={e => setForm(f => ({ ...f, isPublished: e.target.checked }))} />
                            Yayında (kapalıysa bağlantı 404 verir)
                        </label>
                        {error && <p className="text-xs text-rose-600">{error}</p>}
                    </div>
                    <DialogFooter>
                        <Button variant="ghost" onClick={() => setEditing(null)}>İptal</Button>
                        <Button onClick={save} disabled={saving}>
                            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Kaydet
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>Sayfayı Sil</DialogTitle>
                        <DialogDescription>
                            &quot;{deleteTarget?.title}&quot; silinsin mi? Bağlantısı Google Play&apos;e verildiyse çalışmaz hale gelir.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setDeleteTarget(null)}>İptal</Button>
                        <Button variant="destructive" onClick={remove} disabled={saving}>
                            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Sil
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}

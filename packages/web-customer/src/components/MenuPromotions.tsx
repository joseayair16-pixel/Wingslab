'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { fetchMenuPromotions, menuPromotionImage, readMenuPromotions, type MenuPromotion as Item } from '../lib/menu-promotions';

function BannerPlaceholder({ busy = false }: { busy?: boolean }) {
  return <div className="wl-banner-empty" aria-hidden={busy || undefined}>
    <span className="wl-banner-brand">WingsLab</span>
    <p>Tu próximo antojo está aquí</p>
    {!busy && <span>Explora nuestro menú.</span>}
  </div>;
}

function BannerImage({ src, alt, eager }: { src: string; alt: string; eager: boolean }) {
  const [status, setStatus] = useState<'pending' | 'ready' | 'failed'>('pending');
  return <>
    {status !== 'ready' && <BannerPlaceholder busy={status === 'pending'} />}
    {status !== 'failed' && <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : 'low'}
      decoding="async" onLoad={() => setStatus('ready')} onError={() => setStatus('failed')} />}
  </>;
}

export function MenuPromotions({ apiBase, token, authReady, initialBanners, viewerId, allowModal }: {
  apiBase: string; token: string; authReady: boolean; initialBanners: Item[]; viewerId?: string; allowModal: boolean;
}) {
  const [feed, setFeed] = useState<{ apiBase: string; token: string; items: Item[] } | null>(null);
  const [modal, setModal] = useState<Item | null>(null);
  const [clock, setClock] = useState(Date.now()), [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null), shown = useRef(false);
  const bannerTrack = useRef<HTMLDivElement>(null);
  const bannerPauseUntil = useRef(0);
  const bannerIndexRef = useRef(0);
  const bannerSnapTimer = useRef<number | null>(null);
  const [bannerReady, setBannerReady] = useState(false);
  const seenInMemory = useRef(new Set<string>());
  useEffect(() => {
    if (!authReady) return;
    let alive = true;
    let controller: AbortController | null = null;
    setModal(null); shown.current = false;
    const load = async () => {
      if (controller) return;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 8000);
      try {
        const response = await fetchMenuPromotions(apiBase, token, request.signal);
        if (!response.ok) return;
        const items = readMenuPromotions(await response.json());
        if (alive && items) { setFeed({ apiBase, token, items }); setClock(Date.now()); }
      } catch { /* Optional marketing content must never block the menu or checkout. */ }
      finally { window.clearTimeout(timeout); controller = null; }
    };
    void load();
    const refreshVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setClock(Date.now());
      void load();
    };
    const timer = window.setInterval(refreshVisible, 60000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      alive = false;
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [apiBase, token, authReady]);
  const items = feed?.apiBase === apiBase && feed.token === token ? feed.items : initialBanners;
  const current = items.filter(item => (!item.startsAt || Date.parse(item.startsAt) <= clock) && (!item.endsAt || Date.parse(item.endsAt) > clock));
  const banners = current.filter(item => item.kind === 'banner');
  const bannerSignature = banners.map(item => item.id).join('|');
  const loopedBanners = banners.length > 1
    ? [
        { item: banners[banners.length - 1], key: `clone-start-${banners[banners.length - 1].id}`, position: banners.length - 1, clone: true },
        ...banners.map((item, position) => ({ item, key: item.id, position, clone: false })),
        { item: banners[0], key: `clone-end-${banners[0].id}`, position: 0, clone: true },
      ]
    : banners.map((item, position) => ({ item, key: item.id, position, clone: false }));

  const snapBannerIfClone = useCallback(() => {
    const track = bannerTrack.current;
    const count = banners.length;
    if (!track || count < 2) return;
    const width = track.clientWidth;
    if (!width) return;
    const slot = Math.round(track.scrollLeft / width);
    if (slot <= 0) {
      // El clon inicial representa al último banner real.
      track.scrollLeft = count * width;
    } else if (slot >= count + 1) {
      // El clon final representa al primer banner real.
      track.scrollLeft = width;
    }
  }, [banners.length]);

  const handleBannerScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const track = event.currentTarget;
    const count = banners.length;
    if (count < 2) {
      if (bannerIndexRef.current !== 0) {
        bannerIndexRef.current = 0;
        setIndex(0);
      }
      return;
    }
    const width = track.clientWidth;
    if (!width) return;
    const slot = Math.round(track.scrollLeft / width);
    const logical = slot <= 0 ? count - 1 : slot >= count + 1 ? 0 : Math.min(count - 1, Math.max(0, slot - 1));
    if (bannerIndexRef.current !== logical) {
      bannerIndexRef.current = logical;
      setIndex(logical);
    }
    if (bannerSnapTimer.current !== null) window.clearTimeout(bannerSnapTimer.current);
    bannerSnapTimer.current = window.setTimeout(() => {
      bannerSnapTimer.current = null;
      snapBannerIfClone();
    }, 140);
  }, [banners.length, snapBannerIfClone]);

  const moveBanner = useCallback((direction: 1 | -1, pauseAutoAdvance = true) => {
    const track = bannerTrack.current;
    const count = banners.length;
    if (!track || count < 2) return;
    const width = track.clientWidth;
    if (!width) return;
    let slot = Math.round(track.scrollLeft / width);
    if (slot <= 0) {
      track.scrollLeft = count * width;
      slot = count;
    } else if (slot >= count + 1) {
      track.scrollLeft = width;
      slot = 1;
    } else {
      slot = Math.min(count, Math.max(1, slot));
    }
    const targetSlot = slot + direction;
    if (targetSlot < 0 || targetSlot > count + 1) return;
    const logical = targetSlot === 0 ? count - 1 : targetSlot === count + 1 ? 0 : targetSlot - 1;
    if (pauseAutoAdvance) bannerPauseUntil.current = Date.now() + 13000;
    bannerIndexRef.current = logical;
    setIndex(logical);
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    track.scrollTo({ left: targetSlot * width, behavior });
  }, [banners.length]);

  const goToBanner = useCallback((position: number) => {
    const track = bannerTrack.current;
    const count = banners.length;
    if (!track || !count) return;
    const width = track.clientWidth;
    if (!width) return;
    if (count < 2) return;
    let currentSlot = Math.round(track.scrollLeft / width);
    if (currentSlot <= 0) {
      track.scrollLeft = count * width;
      currentSlot = count;
    } else if (currentSlot >= count + 1) {
      track.scrollLeft = width;
      currentSlot = 1;
    } else {
      currentSlot = Math.min(count, Math.max(1, currentSlot));
    }
    const currentLogical = currentSlot - 1;
    if (currentLogical === position) return;
    let targetSlot = position + 1;
    if (currentLogical === count - 1 && position === 0) targetSlot = count + 1;
    else if (currentLogical === 0 && position === count - 1) targetSlot = 0;
    bannerPauseUntil.current = Date.now() + 13000;
    bannerIndexRef.current = position;
    setIndex(position);
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    track.scrollTo({ left: targetSlot * width, behavior });
  }, [banners.length]);

  useEffect(() => {
    const track = bannerTrack.current;
    bannerIndexRef.current = 0;
    setIndex(0);
    setBannerReady(false);
    if (!track) return;
    const frame = requestAnimationFrame(() => {
      track.scrollLeft = banners.length > 1 ? track.clientWidth : 0;
      setBannerReady(true);
    });
    const onResize = () => {
      const width = track.clientWidth;
      if (!width) return;
      if (banners.length > 1) track.scrollLeft = (bannerIndexRef.current + 1) * width;
      else track.scrollLeft = 0;
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      if (bannerSnapTimer.current !== null) {
        window.clearTimeout(bannerSnapTimer.current);
        bannerSnapTimer.current = null;
      }
    };
  }, [bannerSignature, banners.length]);

  useEffect(() => {
    const track = bannerTrack.current;
    if (!track || banners.length < 2) return;
    let lockUntil = 0;
    const onWheel = (event: WheelEvent) => {
      // Trackpad horizontal: el scroll nativo ya recorre los clones y hace
      // bucle. Shift + rueda del mouse se traduce a un avance de diapositiva.
      if (!event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      bannerPauseUntil.current = Date.now() + 13000;
      const now = Date.now();
      if (now < lockUntil || Math.abs(event.deltaY) < 4) return;
      lockUntil = now + 320;
      moveBanner(event.deltaY > 0 ? 1 : -1, false);
    };
    track.addEventListener('wheel', onWheel, { passive: false });
    return () => track.removeEventListener('wheel', onWheel);
  }, [bannerSignature, banners.length, moveBanner]);

  useEffect(() => {
    if (banners.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      const track = bannerTrack.current;
      if (!track || Date.now() < bannerPauseUntil.current || document.hidden || track.contains(document.activeElement) || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      moveBanner(1, false);
    }, 6500);
    return () => clearInterval(timer);
  }, [banners.length, moveBanner]);
  useEffect(() => {
    if (!allowModal || shown.current || modal) return;
    const timer = window.setTimeout(() => {
      // Do not compete with authentication, checkout or another modal.
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const candidate = current.find(item => {
        if (item.kind !== 'modal') return false;
        const key = `wingslab.promotion.${viewerId || 'visitor'}.${item.id}`;
        if (seenInMemory.current.has(key)) return false;
        try {
          const value = (item.frequency === 'session' ? sessionStorage : localStorage).getItem(key);
          return !value || (item.frequency === 'daily' && Date.now() - Number(value) >= 86400000);
        } catch { return true; }
      });
      if (!candidate) return;
      const key = `wingslab.promotion.${viewerId || 'visitor'}.${candidate.id}`;
      try { (candidate.frequency === 'session' ? sessionStorage : localStorage).setItem(key, String(Date.now())); } catch {}
      seenInMemory.current.add(key); shown.current = true; setModal(candidate);
    }, 1200);
    return () => clearTimeout(timer);
  }, [allowModal, items, clock, viewerId, modal]);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (modal && allowModal) { if (!element.open) element.showModal(); }
    else if (element.open) element.close();
  }, [modal, allowModal]);
  useEffect(() => {
    if (modal && !current.some(item => item.id === modal.id)) setModal(null);
  }, [items, clock, modal]);
  const image = (item: Item) => menuPromotionImage(apiBase, item.imageId);
  return <>
    <section aria-label="Promociones de WingsLab" aria-roledescription="carrusel" className="wl-banner-carousel">
      {banners.length ? <>
        <div ref={bannerTrack} className="wl-banner-track" style={{ visibility: bannerReady ? undefined : 'hidden' }} tabIndex={0} aria-label="Banners promocionales, desliza para explorar"
          onPointerDown={() => { bannerPauseUntil.current = Date.now() + 13000; }}
          onWheel={() => { bannerPauseUntil.current = Date.now() + 13000; }}
          onKeyDown={event => {
            if (event.key === 'ArrowLeft') { event.preventDefault(); moveBanner(-1); }
            else if (event.key === 'ArrowRight') { event.preventDefault(); moveBanner(1); }
          }}
          onScroll={handleBannerScroll}>
          {loopedBanners.map(({ item, key, position, clone }) => <div key={key} className="wl-banner-slide" role="group" aria-roledescription="diapositiva" aria-label={clone ? undefined : `${position + 1} de ${banners.length}`} aria-hidden={clone || undefined}>
            {/* Las imágenes promocionales son solo imágenes: sin enlaces ni botones. */}
            <BannerImage key={image(item)} src={image(item)} alt={clone ? '' : item.title} eager={!clone && position === 0} />
          </div>)}
        </div>
        {banners.length > 1 && <div className="wl-banner-dots" aria-label="Elegir promoción">{banners.map((item, position) => <button key={item.id} type="button" aria-label={`Ver promoción ${position + 1}`} aria-current={index === position ? 'true' : undefined} onClick={() => goToBanner(position)}><span /></button>)}</div>}
      </> : <BannerPlaceholder />}
    </section>
    <dialog ref={dialog} aria-label={modal?.title || 'Promoción'} onCancel={() => setModal(null)} onClose={() => setModal(null)} className="m-auto max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] overflow-visible border-0 bg-transparent p-0 backdrop:bg-black/70">
      {modal && <div className="relative">
        <img src={image(modal)} alt={modal.title} className="block h-auto max-h-[calc(100dvh-2rem)] w-auto max-w-[min(32rem,calc(100vw-2rem))] object-contain shadow-2xl" />
        <button type="button" autoFocus aria-label="Cerrar promoción" className="absolute right-2 top-2 grid h-11 w-11 place-items-center rounded-full bg-black/65 text-white shadow-lg transition hover:bg-black/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" onClick={() => setModal(null)}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>}
    </dialog>
  </>;
}

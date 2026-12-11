export function CardPaymentLoading() {
  return (
    <div role="status" aria-label="Preparando pago seguro" className="space-y-4">
      <span className="sr-only">Preparando pago seguro…</span>
      <div aria-hidden="true" className="h-36 rounded-[22px] bg-gradient-to-br from-[#df080e] via-[#b6080d] to-[#85080c] p-5 shadow-[0_8px_24px_rgba(150,0,0,0.16)]">
        <div className="h-3 w-24 rounded-full bg-white/25" />
        <div className="mt-4 h-8 w-32 rounded-lg bg-white/20" />
        <div className="mt-3 h-3 w-20 rounded-full bg-white/20" />
      </div>
      <div aria-hidden="true" className="space-y-5 rounded-[22px] border border-neutral-200/80 bg-white p-5 shadow-[0_6px_24px_rgba(0,0,0,0.06)] dark:border-white/10 dark:bg-zinc-900">
        <div className="h-4 w-36 rounded-full bg-neutral-200 dark:bg-zinc-700" />
        <div className="h-16 rounded-2xl bg-neutral-100 dark:bg-zinc-800" />
        <div className="h-14 rounded-xl bg-neutral-100 dark:bg-zinc-800" />
        <div className="h-12 rounded-xl bg-red-700/20" />
      </div>
    </div>
  );
}

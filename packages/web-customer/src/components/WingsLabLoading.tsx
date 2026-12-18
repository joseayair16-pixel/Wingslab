import type { ReactNode } from 'react';
import redWordmark from '../assets/wingslab-wordmark-red.png';
import whiteWordmark from '../assets/wingslab-wordmark.png';

/** Pantalla de carga compartida; su duración depende de quien la muestra. */
export function WingsLabLoadingContent({ children, label }: { children?: ReactNode; label?: string }) {
  const logos = (
    <>
      <img src={redWordmark.src} alt="" className="wl-splash-logo wl-logo-on-light" draggable={false} />
      <img src={whiteWordmark.src} alt="" className="wl-splash-logo wl-logo-on-dark" draggable={false} />
    </>
  );
  return (
      <div className="wl-splash-inner" role="status" aria-label={label ? `Cargando WingsLab ${label}` : 'Cargando WingsLab'}>
        {label ? (
          <div className="wl-splash-brand">
            {logos}
            <span className="wl-splash-label">{label}</span>
          </div>
        ) : logos}
        <span className="wl-splash-spinner" aria-hidden="true" />
        {children}
      </div>
  );
}

export function WingsLabLoading({ children }: { children?: ReactNode }) {
  return <div className="wl-splash"><WingsLabLoadingContent />{children}</div>;
}

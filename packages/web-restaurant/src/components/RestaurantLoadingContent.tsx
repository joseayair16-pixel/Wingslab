import whiteWordmark from '../assets/wingslab-wordmark-white.png';

/** Matches the customer splash, with the restaurant identity below the logo. */
export function RestaurantLoadingContent() {
  return (
    <div className="wl-restaurant-loading-inner">
      <div className="wl-restaurant-loading-brand">
        <img className="wl-restaurant-loading-logo" src={whiteWordmark.src} alt="WingsLab" draggable={false} />
        <span className="wl-restaurant-loading-label">Restaurante</span>
      </div>
      <span className="wl-restaurant-loading-spinner" aria-hidden="true" />
    </div>
  );
}

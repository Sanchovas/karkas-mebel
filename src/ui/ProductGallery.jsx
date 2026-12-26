import { useRef, useState } from 'react';
import Icon from './Icon';

export default function ProductGallery({ images }) {
  const [selectedId, setSelectedId] = useState(null);
  const touchStart = useRef(null);
  const index = Math.max(0, images.findIndex(({ id }) => id === selectedId));
  const active = images[index];
  if (!active) return <div className="product-no-photo">Фото пока нет</div>;

  const canBrowse = images.length > 1;

  function move(direction) {
    setSelectedId((id) => {
      const current = Math.max(0, images.findIndex((image) => image.id === id));
      return images[(current + direction + images.length) % images.length].id;
    });
  }

  function handleKeyDown(event) {
    if (!canBrowse || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  }

  function startSwipe(event) {
    if (event.pointerType !== 'touch') return;
    touchStart.current = event.isPrimary && event.target instanceof HTMLImageElement
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : null;
  }

  function endSwipe(event) {
    const start = touchStart.current;
    if (start?.id !== event.pointerId) return;
    touchStart.current = null;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (Math.abs(x) >= 44 && Math.abs(x) > Math.abs(y) * 1.4) move(x < 0 ? 1 : -1);
  }

  const touchHandlers = canBrowse ? {
    onPointerDown: startSwipe,
    onPointerUp: endSwipe,
    onPointerCancel: () => { touchStart.current = null; },
  } : undefined;

  return (
    <div className="product-gallery" role="group" aria-label="Галерея фотографий" onKeyDown={handleKeyDown}>
      <div className="gallery-frame" data-swipe={canBrowse || undefined} {...touchHandlers}>
        <img key={active.id} className="gallery-main" data-changing={selectedId === active.id || undefined}
          src={active.src} alt={active.alt} width={active.width} height={active.height}
          fetchPriority="high" draggable={false} />
        {canBrowse && (
          <>
            <button type="button" className="gallery-arrow gallery-arrow-prev" aria-label="Предыдущая фотография"
              aria-keyshortcuts="ArrowLeft" onClick={() => move(-1)}>
              <Icon name="chevron" />
            </button>
            <button type="button" className="gallery-arrow gallery-arrow-next" aria-label="Следующая фотография"
              aria-keyshortcuts="ArrowRight" onClick={() => move(1)}>
              <Icon name="chevron" />
            </button>
          </>
        )}
      </div>
      {canBrowse && (
        <div className="gallery-thumbnails" role="group" aria-label="Выбор фотографии">
          {images.map((image, index) => (
            <button type="button" key={image.id} aria-label={`Фото ${index + 1}: ${image.alt}`}
              aria-pressed={image.id === active.id} onClick={() => setSelectedId(image.id)}>
              <img src={image.src} alt="" width={image.width} height={image.height} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {canBrowse && (
        <span className="visually-hidden" role="status">
          {`Фото ${index + 1} из ${images.length}${active.alt ? `: ${active.alt}` : ''}`}
        </span>
      )}
    </div>
  );
}

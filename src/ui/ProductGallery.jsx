import { useState } from 'react';

export default function ProductGallery({ images }) {
  const [selectedId, setSelectedId] = useState(images[0]?.id);
  const active = images.find(({ id }) => id === selectedId) ?? images[0];
  if (!active) return <div className="product-no-photo">Фото пока нет</div>;

  return (
    <div className="product-gallery">
      <img className="gallery-main" src={active.src} alt={active.alt} width={active.width} height={active.height}
        fetchPriority="high" />
      {images.length > 1 && (
        <div className="gallery-thumbnails" role="group" aria-label="Выбор фотографии">
          {images.map((image, index) => (
            <button type="button" key={image.id} aria-label={`Фото ${index + 1}: ${image.alt}`}
              aria-pressed={image.id === active.id} onClick={() => setSelectedId(image.id)}>
              <img src={image.src} alt="" width={image.width} height={image.height} loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

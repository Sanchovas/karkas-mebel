export default function DimensionDrawing({ dimensions, type }) {
  const { width, height, depth } = dimensions;
  const w = width * 0.035;
  const h = height * 0.035;
  const d = depth * 0.045;
  const x = (262 - w) / 2;
  const y = 142 - h;
  const right = x + w;
  const rise = d * 0.55;
  const sections = Math.max(2, Math.ceil(width / 800));
  const open = type === 'walk' || type === 'media';

  return (
    <figure className="dimension-preview">
      <svg viewBox="0 0 280 185" role="img" aria-label={`Ширина ${width}, высота ${height}, глубина ${depth} мм`}>
        <g stroke="#2f5243" strokeWidth="1.25">
          <path d={`M${x} ${y}l${d} -${rise}h${w}l-${d} ${rise}Z`} fill="#f3f6f3" />
          <path d={`M${right} ${y}l${d} -${rise}v${h}l-${d} ${rise}Z`} fill="#cbdacf" />
          <rect x={x} y={y} width={w} height={h} fill={open ? '#f8faf8' : '#e0ebe2'} />
          {Array.from({ length: sections }, (_, index) => {
            const span = w / sections;
            const left = x + span * index;
            return (
              <g key={index}>
                <path d={`M${left} ${y}v${h}`} />
                {open
                  ? <path d={`M${left} ${y + h / 3}h${span}m-${span} ${h / 3}h${span}`} />
                  : <path d={`M${left + span - 4} ${y + h / 2}v7`} />}
              </g>
            );
          })}
        </g>
        <path d={`M${x} 149v10m${w} 0v-10m-${w} 5h${w}
          M${x - 6} ${y}h-9m4 0v${h}m-4 0h9 M${right + 5} 150l${d} -${rise}`}
          fill="none" stroke="#607568" />
        <g fill="#2f5243" fontSize="11" fontWeight="700" textAnchor="middle">
          <text x="131" y="175">Ш {width}</text>
          <text transform={`translate(${x - 18} ${y + h / 2}) rotate(-90)`}>В {height}</text>
          <text x={right + d / 2 + 11} y="160">Г {depth}</text>
        </g>
      </svg>
      <figcaption>Схема габаритов, мм</figcaption>
    </figure>
  );
}

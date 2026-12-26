import { useId } from 'react';
import oakGrain from '../../assets/oak-grain.svg';
import { facades, furnitureTypes, interiors } from '../domain/estimate';

function Drawers({ x, y, width }) {
  return [0, 1].map((row) => (
    <g key={row} transform={`translate(${x} ${y + row * 24})`}>
      <rect width={width} height="21" rx="1" fill="#d9c5a6" stroke="#76634f" />
      <path d={`M${width / 2 - 9} 10h18`} stroke="#594d40" strokeWidth="2" />
    </g>
  ));
}

export default function FurnitureDrawing({ configuration, view }) {
  const id = useId();
  const { type, facade, interior } = configuration;
  const media = type === 'media';
  const walk = type === 'walk';
  const open = walk || media;
  const front = view === 'facade' && !open;
  const basic = interior === 'basic';
  const premium = interior === 'premium';
  const material = facades[facade];
  const left = media ? 32 : walk ? 45 : type === 'built' ? 59 : 77;
  const right = 360 - left;
  const top = media ? 65 : 29;
  const bottom = type === 'cabinet' ? 254 : 265;
  const middle = open ? right - 63 : 180;
  const level = bottom - 60;
  const hangingLeft = walk ? left : middle;
  const hangingRight = walk ? middle : right;
  const hangingWidth = hangingRight - hangingLeft;
  const finish = `url(#${id}-finish)`;

  return (
    <svg className="furniture-drawing" viewBox="0 0 360 295" role="img" aria-labelledby={`${id}-title`}>
      <title id={`${id}-title`}>
        {furnitureTypes[type].name}. {front ? 'Вид с фасадом' : 'Схема наполнения'}. {material.name}.
        {media ? interiors[interior].media : interiors[interior].detail}.
      </title>
      <defs>
        <pattern id={`${id}-finish`} width={facade === 'oak' ? 160 : 31} height={facade === 'oak' ? 256 : 65}
          patternUnits="userSpaceOnUse">
          <rect width="31" height="65" fill={material.color} />
          {facade === 'oak' && <image href={oakGrain} width="160" height="256" />}
          {facade === 'enamel' && <path d="M1 0v65m6-65v65m6-65v65m6-65v65m6-65v65" stroke="#9e8c76" opacity=".45" />}
        </pattern>
      </defs>
      <path d={`M${left - 17} 267H${right + 21}`} stroke="#b8aa96" />
      {type === 'cabinet' && <path d={`M${left + 14} ${bottom - 2}v12m${right - left - 28}-12v12`} stroke="#6b5b4b" strokeWidth="6" />}
      <path d={`M${left} ${top}l10-7h${right - left}v${bottom - top}l-10 7Z`} fill="#897360" />
      <rect x={left} y={top} width={right - left} height={bottom - top} rx="2" fill={finish} stroke="#76634f" />
      {!front && (
        <g className="drawing-interior">
          <rect x={left + 8} y={top + 8} width={right - left - 16} height={bottom - top - 16} fill="#b9a489" stroke="#76634f" />
          <path d={`M${middle} ${top + 8}V${bottom - 8}`} stroke="#76634f" strokeWidth="5" />
          {open && <path d={`M${middle} ${top + 57}H${right - 8}m0 43H${middle}`} stroke="#e9d8bd" strokeWidth="5" />}
          {media ? (
            <g>
              <path d={`M${left + 8} ${level - 5}H${middle}`} stroke="#e9d8bd" strokeWidth="5" />
              <rect x={left + 27} y={top + 27} width={middle - left - 46} height="86" rx="3" fill="#3c4842" stroke="#e2d4bd" strokeWidth="3" />
              <path d={`M${(left + middle) / 2} ${top + 113}v11m-16 0h32`} stroke="#3c4842" strokeWidth="3" />
            </g>
          ) : (
            <g>
              <path d={`M${hangingLeft + 8} ${top + 35}H${hangingRight - 8}`} stroke="#e9d8bd" strokeWidth="5" />
              <path d={`M${hangingLeft + 16} ${top + 62}H${hangingRight - 16}`} stroke="#f3e8d4" strokeWidth="4" />
              {[0.25, 0.5, 0.75].map((position) => (
                <path key={position} transform={`translate(${hangingLeft + hangingWidth * position} ${top + 63})`}
                  d="M-3 5a3 3 0 1 1 5 2q-2 2-2 5v3l12 8h-24l12-8" fill="none" stroke="#fcf1da" strokeWidth="1.5" />
              ))}
              {!basic && <path d={`M${hangingLeft + 16} ${level - 28}H${hangingRight - 16}v13H${hangingLeft + 16}Zm10 4v5m8-5v5m8-5v5m8-5v5`}
                stroke="#705a45" fill="#e1cfb1" strokeWidth="1.5" />}
              {premium && <path d={`M${hangingLeft + 18} ${top + 43}l12 19M${hangingRight - 19} ${top + 43}l-12 19`} stroke="#5f5143" strokeWidth="4" />}
            </g>
          )}
          {basic
            ? <path d={`M${middle} ${level}H${right - 8}m0 26H${middle}`} stroke="#e9d8bd" strokeWidth="5" />
            : <Drawers x={middle + 4} y={level} width={right - middle - 12} />}
          {premium && <path d={`M${left + 12} ${top + 14}H${middle - 3}m8 0h${right - middle - 17}`}
            stroke="#fff1bc" strokeWidth="5" />}
          {media && <rect x={left + 8} y={level} width={middle - left - 11} height="51" fill={finish} stroke="#76634f" />}
        </g>
      )}
      {!open && (
        <g>
          {(front ? [left + 8, middle + 2] : [left + 8]).map((x, index) => {
            const width = (index === 0 ? middle - 2 : right - 8) - x;
            return (
              <g className="drawing-door" key={x}>
                <rect x={x} y={top + 8} width={width} height={bottom - top - 16} fill={finish}
                  stroke={facade === 'glass' ? '#303832' : '#73624f'} strokeWidth={facade === 'glass' ? 4 : 1} />
                {facade === 'glass' && <path d={`M${x + 5} ${top + 73}l${width - 10}-57v16l-${width - 10} 57Z`} fill="#d2dfd5" opacity=".22" />}
                <path d={`M${index === 0 ? x + width - 9 : x + 9} ${top + 105}v31`} stroke="#3e382f" strokeWidth="3" />
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
}

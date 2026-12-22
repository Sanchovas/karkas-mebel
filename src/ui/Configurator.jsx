import { Link } from 'react-router-dom';
import { useEstimateDraft, useProjectFlow } from '../data/project-flow';
import { defaultConfiguration, facades, interiors } from '../domain/estimate';
import { formatRubles } from '../domain/format';
import FurnitureDrawing from './FurnitureDrawing';
import { FacadeChoices, FurnitureTypeChoices, InteriorChoices } from './FurnitureChoices';
import Icon from './Icon';

export default function Configurator({ calculatorTo = '/calculator' }) {
  const { configuration, setConfiguration, view, setView } = useProjectFlow();
  const [, updateEstimate] = useEstimateDraft();
  const { type, facade, interior } = configuration;
  const material = facades[facade];
  const open = type === 'walk' || type === 'media';
  const update = (key, value) => setConfiguration((current) => ({ ...current, [key]: value }));

  function reset() {
    setConfiguration(defaultConfiguration);
    setView('interior');
  }

  return (
    <div className="tool-layout configurator">
      <figure className="furniture-scene">
        <div className="furniture-stage">
          {!open && (
            <div className="scene-views" role="group" aria-label="Вид мебели">
              <button type="button" aria-pressed={view === 'interior'} onClick={() => setView('interior')}>Разрез</button>
              <button type="button" aria-pressed={view === 'facade'} onClick={() => setView('facade')}>Фасад</button>
            </div>
          )}
          {open && <span className="scene-caption">Открытая компоновка</span>}
          <FurnitureDrawing configuration={configuration} view={view} />
          <figcaption className="scene-caption">Схема компоновки без масштаба</figcaption>
        </div>
        <div className="material-notes" aria-live="polite">
          <div className="material-price">
            <strong>от {formatRubles(material.perMeter + interiors[interior].surcharge)} / пог. м</strong>
            <small>Демо-ориентир для сочетания материалов</small>
          </div>
          <p>{material.tip}</p>
        </div>
      </figure>

      <div className="tool-controls">
        <FurnitureTypeChoices compact value={type} onChange={(value) => update('type', value)} />
        <FacadeChoices open={open} value={facade} onChange={(value) => update('facade', value)} />
        <InteriorChoices type={type} value={interior} onChange={(value) => update('interior', value)} />
        <div className="tool-actions">
          <Link className="button" to={calculatorTo}
            onClick={(event) => {
              if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                updateEstimate({ ...configuration, step: 1 });
              }
            }}>
            Рассчитать стоимость <Icon name="arrow" />
          </Link>
          <button type="button" className="tool-secondary" onClick={reset}>Сбросить</button>
          <Link className="tool-link" to="/contacts" state={{ configuration }}>Оставить заявку</Link>
        </div>
      </div>
    </div>
  );
}

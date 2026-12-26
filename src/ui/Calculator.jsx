import { useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { projectPath, useEstimateDraft } from '../data/project-flow';
import { additionalOptions, calculateEstimate, depths, dimensionRules, facades, furnitureTypes,
  interiors, validDimension } from '../domain/estimate';
import { formatRubles } from '../domain/format';
import DimensionDrawing from './DimensionDrawing';
import { FacadeChoices, FurnitureTypeChoices, InteriorChoices } from './FurnitureChoices';
import Icon from './Icon';
import { scrollPageTo } from './scroll';

const steps = ['Изделие', 'Размеры', 'Материалы', 'Итог'];
const dimensionKeys = ['width', 'height', 'depth'];

function readDimensions(dimensions) {
  return Object.fromEntries(dimensionKeys.map((key) => [
    key, /^\d+$/.test(String(dimensions[key])) ? Number(dimensions[key]) : NaN,
  ]));
}

function DimensionFields({ dimensions, values, onChange, type }) {
  const id = useId();
  const valid = dimensionKeys.every((key) => validDimension(key, dimensions[key]));
  const depthValid = validDimension('depth', dimensions.depth);
  return (
    <div className="dimension-layout">
      <div className="dimension-fields">
        {Object.entries(dimensionRules).map(([key, { name, min, max }]) => {
          const invalid = !validDimension(key, dimensions[key]);
          return (
            <label className="tool-field" key={key}>
              {name}, мм
              <input type="number" name={key} min={min} max={max} step="1" inputMode="numeric"
                required value={values[key] ?? ''} aria-invalid={invalid} aria-describedby={`${id}-${key}`}
                onChange={(event) => onChange(key, event.target.value)} />
              <small id={`${id}-${key}`} className={invalid ? 'tool-error' : undefined}>От {min} до {max} мм</small>
            </label>
          );
        })}
        <label className="tool-field">
          Глубина, мм
          <select name="depth" value={depthValid ? dimensions.depth : ''} required aria-invalid={!depthValid}
            onChange={(event) => onChange('depth', event.target.value)}>
            {!depthValid && <option value="">Выберите глубину</option>}
            {depths.map((depth) => <option value={depth} key={depth}>{depth}</option>)}
          </select>
        </label>
      </div>
      {valid && <DimensionDrawing dimensions={dimensions} type={type} />}
    </div>
  );
}

function EstimateSummary({ estimate, options, headingRef }) {
  return (
    <aside className="estimate-panel" aria-label="Предварительная стоимость">
      <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>Предварительная смета</h3>
      <div aria-live="polite" aria-atomic="true">
        {estimate ? (
          <>
            <p className="estimate-total">от {formatRubles(estimate.total)}</p>
            <p className="tool-note estimate-disclaimer">Демонстрационные цены и сроки</p>
            <dl className="estimate-lines">
              {estimate.lines.map(({ code, name, amount }) => (
                <div key={code}><dt>{name}</dt><dd>{formatRubles(amount)}</dd></div>
              ))}
              {options.map((code) => <div key={code}><dt>{additionalOptions[code]}</dt><dd>Уточняется</dd></div>)}
            </dl>
            <p className="tool-note">Срок от {estimate.workingDays} рабочих дней</p>
          </>
        ) : <p className="estimate-empty">Выберите тип, допустимые размеры, материал и наполнение, чтобы увидеть сумму.</p>}
      </div>
    </aside>
  );
}

export default function Calculator({ product }) {
  const [draft, update, reset] = useEstimateDraft(product);
  const requestTopic = useLocation().state?.requestTopic;
  const [error, setError] = useState('');
  const heading = useRef(null);
  const dimensions = readDimensions(draft.dimensions);
  const { type, facade, interior, options, step } = draft;
  const configuration = { type, facade, interior };
  const input = { ...configuration, dimensions, options };
  const estimate = calculateEstimate(input);
  const allDimensionsValid = dimensionKeys.every((key) => validDimension(key, dimensions[key]));
  const finish = product?.specifications.find(({ name }) => name === 'Фасад' || name === 'Отделка');
  const source = product?.estimatePreset;

  function change(values) {
    update(values);
    setError('');
  }

  function focusStep(step) {
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: step === 3 });
      if (step === 3 && heading.current) scrollPageTo(document.getElementById('calculate'));
    });
  }

  function resetCalculation() {
    reset();
    setError('');
    focusStep(0);
  }

  function goTo(target) {
    let destination = target;
    let message = '';
    if (target > step) {
      if (!type) {
        destination = 0;
        message = 'Выберите тип мебели.';
      } else if (target > 1 && !allDimensionsValid) {
        destination = 1;
        message = 'Укажите размеры в допустимых пределах.';
      } else if (target === 3 && !estimate) {
        destination = 2;
        message = 'Выберите материал и наполнение.';
      }
    }
    update({ step: destination });
    setError(message);
    focusStep(destination);
  }

  return (
    <div className="tool-layout calculator" data-result={step === 3}>
      <div className="calculator-navigation">
        <nav className="calculator-steps" aria-label="Шаги калькулятора">
          {steps.map((label, index) => (
            <button type="button" key={label} aria-current={step === index ? 'step' : undefined}
              onClick={() => goTo(index)}>{label}</button>
          ))}
        </nav>
        <button type="button" className="tool-link calculator-reset" onClick={resetCalculation}>Сбросить расчёт</button>
      </div>
      <div className="tool-controls calculator-controls">
        {product && (
          <div className="estimate-source">
            <Link to={`/product/${product.slug}`}>{product.name}</Link>
            <p>Размеры изделия {product.dimensions.width} × {product.dimensions.height} × {product.dimensions.depth} мм.</p>
            {finish && <p>{finish.name} в каталоге — {finish.value}.</p>}
            {source?.facade && source.facade === facade && source.facadeAnalogue
              ? <p>Для сметы выбран ближайший тариф. Декор и исполнение уточняются.</p>
              : !facade && <p>Выберите тариф материала для своего расчёта.</p>}
          </div>
        )}
        <div className="calculator-fields" data-result={step === 3}>
          {step === 3 && <EstimateSummary estimate={estimate} options={options} headingRef={heading} />}
          {step < 3 && (
            <h3 tabIndex={-1} ref={heading}>{['Какое изделие вам нужно?', 'Укажите размеры', 'Выберите комплектацию'][step]}</h3>
          )}
          {step === 0 && <FurnitureTypeChoices value={type} onChange={(value) => change({ type: value })} />}
          {step === 1 && (
            <DimensionFields dimensions={dimensions} values={draft.dimensions} type={type}
              onChange={(key, value) => change({ dimensions: { ...draft.dimensions, [key]: value } })} />
          )}
          {step === 2 && (
            <>
              <FacadeChoices open={type === 'walk' || type === 'media'} value={facade} onChange={(value) => change({ facade: value })} />
              <InteriorChoices type={type} value={interior} onChange={(value) => change({ interior: value })} />
              <fieldset className="tool-fieldset extras">
                <legend>Дополнительные опции</legend>
                <p className="tool-note">Стоимость этих опций уточняется отдельно.</p>
                {Object.entries(additionalOptions).map(([code, label]) => (
                  <label key={code}>
                    <input type="checkbox" checked={options.includes(code)} onChange={(event) => change({
                      options: event.target.checked ? [...options, code] : options.filter((option) => option !== code),
                    })} />
                    {label}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          {step === 3 && estimate && (
            <div className="calculator-parameters">
              <h3>Проверьте параметры</h3>
              <dl className="estimate-lines">
                <div><dt>Изделие</dt><dd>{furnitureTypes[type].name}</dd></div>
                <div><dt>Размеры</dt><dd>{dimensions.width} × {dimensions.height} × {dimensions.depth} мм</dd></div>
                <div><dt>Материал</dt><dd>{facades[facade].name}</dd></div>
                <div><dt>Наполнение</dt><dd>{interiors[interior].name}</dd></div>
              </dl>
            </div>
          )}
        </div>
        {error && <p className="tool-error" role="alert">{error}</p>}
        <div className="tool-actions" data-first-step={step === 0 || undefined}>
          {step > 0 && <button type="button" className="tool-secondary" onClick={() => goTo(step - 1)}>Назад</button>}
          {step < 3 && <button className="button" type="button" onClick={() => goTo(step + 1)}>Далее <Icon name="arrow" /></button>}
          {step === 3 && estimate && (
            <Link className="button" to={projectPath('/contacts', product)}
              state={{ configuration, calculation: { input, estimate }, requestTopic }}>
              Оставить заявку <Icon name="arrow" />
            </Link>
          )}
        </div>
      </div>
      {step < 3 && <EstimateSummary estimate={estimate} options={options} />}
    </div>
  );
}

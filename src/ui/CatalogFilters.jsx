import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { materials } from '../domain/catalog';
import Icon from './Icon';

export default function CatalogFilters({ q, material, min, max, hasFilters, onApply, resetTo }) {
  const [values, setValues] = useState({ q, material, min, max });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    setValues({ q, material, min, max });
    setError(false);
  }, [q, material, min, max]);

  function update(event) {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    setError(false);
  }

  function apply(event) {
    event.preventDefault();
    if (values.min && values.max && Number(values.min) > Number(values.max)) {
      setError(true);
      return;
    }
    onApply({
      ...values,
      q: values.q.trim(),
      min: values.min ? String(Number(values.min)) : '',
      max: values.max ? String(Number(values.max)) : '',
    });
  }

  return (
    <aside className="catalog-filter-panel" aria-label="Поиск и фильтрация">
      <button className="filter-disclosure" type="button" aria-expanded={open} aria-controls="catalog-filters"
        onClick={() => setOpen(!open)}>
        <Icon name="filters" /> Поиск и фильтры
        {hasFilters && <span className="filter-active">Активны</span>}
      </button>
      <form className="catalog-filters" id="catalog-filters" data-open={open} onSubmit={apply}>
        <label className="filter-field">
          Поиск
          <input type="search" name="q" value={values.q} onChange={update} maxLength={120} placeholder="Название или описание" />
        </label>
        <label className="filter-field">
          Материал
          <select name="material" value={values.material} onChange={update}>
            <option value="">Любой материал</option>
            {Object.entries(materials).map(([code, name]) => <option value={code} key={code}>{name}</option>)}
          </select>
        </label>
        <fieldset className="price-fields">
          <legend>Стоимость, ₽</legend>
          <div className="price-inputs">
            <label className="filter-field">
              От
              <input type="number" name="min" min="0" max={Number.MAX_SAFE_INTEGER} step="1" inputMode="numeric"
                value={values.min} onChange={update} aria-invalid={error} aria-describedby={error ? 'price-error' : undefined} />
            </label>
            <label className="filter-field">
              До
              <input type="number" name="max" min="0" max={Number.MAX_SAFE_INTEGER} step="1" inputMode="numeric"
                value={values.max} onChange={update} aria-invalid={error} aria-describedby={error ? 'price-error' : undefined} />
            </label>
          </div>
          {error && <p className="filter-error" id="price-error" role="alert">Минимальная цена должна быть не выше максимальной.</p>}
        </fieldset>
        <button className="button filter-apply" type="submit">Показать изделия</button>
        <Link className="filter-reset" to={resetTo} onClick={() => {
          setValues({ q: '', material: '', min: '', max: '' });
          setError(false);
        }}>
          Сбросить фильтры
        </Link>
      </form>
    </aside>
  );
}

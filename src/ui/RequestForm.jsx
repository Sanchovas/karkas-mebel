import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { requests } from '#data-adapter';
import { projectPath, useEstimateDraft, useProjectFlow } from '../data/project-flow';
import { requestTopics, testContact } from '../data/requests';
import { additionalOptions, facades, furnitureTypes, interiors } from '../domain/estimate';
import { formatRubles } from '../domain/format';
import { useDemoGeneration } from './DemoWriteScope';
import Icon from './Icon';

export default function RequestForm({ context, product: catalogProduct, requestTopic }) {
  const serverMode = import.meta.env.MODE === 'server';
  const generation = useDemoGeneration();
  const [topic, setTopic] = useState(requestTopic || (context.calculation ? 'estimate' : ''));
  const [errorMessage, setErrorMessage] = useState('');
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const confirmationHeading = useRef(null);
  const [, updateEstimate] = useEstimateDraft(catalogProduct);
  const { setConfiguration } = useProjectFlow();
  const { product, configuration, calculation } = context;
  const dimensions = calculation?.input.dimensions ?? product?.dimensions;
  const editInCalculator = Boolean(calculation || product);

  useEffect(() => {
    if (saved) {
      confirmationHeading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [saved]);

  function prepareEdit(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (calculation) updateEstimate({ ...calculation.input, step: 1 });
    else if (!editInCalculator) setConfiguration(configuration);
  }

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || saved) return;
    if (!topic) {
      setErrorMessage('Выберите тему обращения.');
      return;
    }
    inFlight.current = true;
    setPending(true);
    setErrorMessage('');
    try {
      await requests.create({ version: 1, topic, contact: testContact, context }, { generation });
      setSaved(true);
    } catch (error) {
      setErrorMessage(error.message || 'Не удалось сохранить заявку. Повторите попытку.');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  if (saved) {
    return (
      <section className="request-success" aria-labelledby="request-confirmation">
        <span className="request-check"><Icon name="check" /></span>
        <h1 id="request-confirmation" ref={confirmationHeading} tabIndex={-1}>Заявка сохранена</h1>
        <p>{serverMode
          ? 'Заявка доступна в панели управления демонстрационного проекта.'
          : 'Демо-заявка сохранена в этом браузере. Её можно посмотреть в демо-админке.'}</p>
        <div className="request-success-actions">
          <Link className="button" to="/catalog">В каталог <Icon name="arrow" /></Link>
          <Link className="tool-secondary" to="/">На главную</Link>
        </div>
        {!serverMode && <Link className="request-edit" to="/admin/requests">Открыть демо-админку <Icon name="arrow" /></Link>}
      </section>
    );
  }

  return (
    <>
      <div className="listing-heading">
        <h1>Заявка на мебель</h1>
        {!serverMode && (
          <p>Это демонстрационная заявка. Вводить личные данные не требуется. Заявка сохранится в вашем браузере и будет доступна в демо-админке.</p>
        )}
        <p>Выберите тему и проверьте данные заявки.</p>
      </div>
      <form className="request-layout tool-controls" onSubmit={submit}>
        <label className="tool-field">
          Тема обращения
          <select required value={topic} onChange={(event) => {
            setTopic(event.target.value);
            setErrorMessage('');
          }}>
            <option value="">Выберите тему</option>
            {Object.entries(requestTopics).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
          </select>
        </label>
        <section className="estimate-panel request-summary" aria-labelledby="request-data">
          <h2 id="request-data">Данные заявки</h2>
          {(product || configuration) ? (
            <dl className="estimate-lines">
              {product && <div><dt>Изделие из каталога</dt><dd>{product.name}</dd></div>}
              {configuration && <div><dt>Тип мебели</dt><dd>{furnitureTypes[configuration.type].name}</dd></div>}
              {dimensions && <div><dt>Габариты</dt><dd>{dimensions.width} × {dimensions.height} × {dimensions.depth} мм</dd></div>}
              {configuration && (
                <>
                  <div><dt>Материал</dt><dd>{facades[configuration.facade].name}</dd></div>
                  <div><dt>Наполнение</dt><dd>{interiors[configuration.interior].name}</dd></div>
                </>
              )}
              {calculation?.input.options.map((code) => (
                <div key={code}><dt>{additionalOptions[code]}</dt><dd>Уточняется</dd></div>
              ))}
              {calculation && <div><dt>Демо-смета</dt><dd>от {formatRubles(calculation.estimate.total)}</dd></div>}
            </dl>
          ) : <p className="tool-note">Общее обращение по проектированию мебели</p>}
          {(editInCalculator || configuration) && (
            <Link className="request-edit"
              to={editInCalculator ? projectPath('/calculator', catalogProduct) : '/configurator'}
              state={{ requestTopic: topic }} onClick={prepareEdit}>
              {editInCalculator ? 'Изменить в калькуляторе' : 'Изменить в конфигураторе'} <Icon name="arrow" />
            </Link>
          )}
        </section>
        <div className="tool-actions">
          <button type="submit" className="button" disabled={pending}>
            {pending ? 'Сохраняем заявку…' : (serverMode ? 'Сохранить заявку' : 'Создать демо-заявку')} <Icon name="arrow" />
          </button>
        </div>
        {errorMessage && <p className="tool-error" role="alert">{errorMessage}</p>}
      </form>
    </>
  );
}

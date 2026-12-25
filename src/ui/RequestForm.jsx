import { useId, useRef, useState } from 'react';
import { requests } from '#data-adapter';
import { requestTopics, testContact } from '../data/requests';
import { additionalOptions, facades, furnitureTypes, interiors } from '../domain/estimate';
import { formatRubles } from '../domain/format';
import { useDemoGeneration } from './DemoWriteScope';
import Icon from './Icon';

export default function RequestForm({ context }) {
  const serverMode = import.meta.env.MODE === 'server';
  const generation = useDemoGeneration();
  const [topic, setTopic] = useState(context.calculation ? 'estimate' : '');
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const id = useId();
  const { product, configuration, calculation } = context;
  const dimensions = calculation?.input.dimensions ?? product?.dimensions;

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!topic) {
      setResult({ error: 'Выберите тему обращения.' });
      return;
    }
    inFlight.current = true;
    setPending(true);
    setResult(null);
    try {
      const receipt = await requests.create({ version: 1, topic, contact: testContact, context }, { generation });
      setResult({ receipt });
    } catch (error) {
      setResult({
        error: error.message || (serverMode
          ? 'Не удалось сохранить заявку. Повторите попытку.'
          : 'Не удалось создать демо-заявку. Повторите попытку.'),
      });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div className="tool-layout request-layout">
      <form className="tool-controls" aria-describedby={id} onSubmit={submit}
        onChange={() => setResult(null)}>
        <p id={id} className="tool-note">
          {serverMode
            ? 'Заполните заявку с тестовым контактом. Это демонстрационный проект: заявка сохраняется на сервере и не отправляется менеджеру или внешнему получателю.'
            : 'Заполните демо-заявку с тестовым контактом. Она сохранится в этом браузере и появится в демо-админке.'}
        </p>
        <label className="tool-field">
          Тема обращения
          <select required value={topic} onChange={(event) => setTopic(event.target.value)}>
            <option value="">Выберите тему</option>
            {Object.entries(requestTopics).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
          </select>
        </label>
        <div className="test-contact">
          <strong>Тестовый контакт</strong>
          <span>{testContact.id}</span>
        </div>
        <div className="tool-actions">
          <button type="submit" className="button" disabled={pending || Boolean(result?.receipt)}>
            {pending
              ? 'Сохраняем заявку…'
              : (serverMode ? 'Сохранить заявку' : 'Создать демо-заявку')} <Icon name="arrow" />
          </button>
        </div>
        {result?.error && <p className="tool-error" role="alert">{result.error}</p>}
        {result?.receipt && (
          <p className="request-success" role="status">
            {serverMode
              ? `Заявка ${result.receipt.id} сохранена на сервере.`
              : `Демо-заявка ${result.receipt.id} сохранена в этом браузере.`}
          </p>
        )}
      </form>

      <aside className="estimate-panel request-summary" aria-label="Данные заявки">
        <h3>Данные заявки</h3>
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
        {!product && !configuration && <p className="tool-note">Общее обращение по проектированию мебели</p>}
      </aside>
    </div>
  );
}

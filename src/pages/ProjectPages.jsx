import { useLocation } from 'react-router-dom';
import { productSnapshot } from '../data/catalog-contract';
import Breadcrumbs from '../ui/Breadcrumbs';
import Calculator from '../ui/Calculator';
import Configurator from '../ui/Configurator';
import DemoWriteScope from '../ui/DemoWriteScope';
import RequestForm from '../ui/RequestForm';

function ProjectPage({ title, titleId, intro, children }) {
  return (
    <div className="container listing-page">
      <Breadcrumbs current={title} />
      <div className="listing-heading">
        <h1 id={titleId}>{title}</h1>
        <p>{intro}</p>
      </div>
      {children}
    </div>
  );
}

export function ConfiguratorPage() {
  return (
    <ProjectPage title="Конфигуратор мебели" intro="Примерьте материалы и наполнение на интерактивной схеме.">
      <Configurator />
    </ProjectPage>
  );
}

export function CalculatorPage({ product }) {
  return (
    <ProjectPage title="Калькулятор стоимости" titleId="calculate" intro="Подберите размеры и комплектацию, чтобы получить предварительную демо-смету.">
      <Calculator key={product?.id ?? 'custom'} product={product} />
    </ProjectPage>
  );
}

export function ContactsPage({ product }) {
  const { key, state } = useLocation();
  const context = { product: productSnapshot(product) };
  if (state?.configuration) context.configuration = state.configuration;
  if (state?.calculation) context.calculation = state.calculation;
  return (
    <div className="container listing-page contact-page">
      <Breadcrumbs current="Заявка" />
      <DemoWriteScope key={key}>
        <RequestForm context={context} product={product} requestTopic={state?.requestTopic} />
      </DemoWriteScope>
    </div>
  );
}

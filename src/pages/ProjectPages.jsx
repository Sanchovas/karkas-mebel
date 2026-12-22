import { useLocation, useSearchParams } from 'react-router-dom';
import { productSnapshot } from '../data/project-flow';
import Breadcrumbs from '../ui/Breadcrumbs';
import Calculator from '../ui/Calculator';
import Configurator from '../ui/Configurator';
import RequestForm from '../ui/RequestForm';

function ProjectPage({ title, intro, children }) {
  return (
    <div className="container listing-page">
      <Breadcrumbs current={title} />
      <div className="listing-heading">
        <h1>{title}</h1>
        <p>{intro}</p>
      </div>
      {children}
    </div>
  );
}

function useSelectedProduct(products) {
  const [search] = useSearchParams();
  return products.find(({ slug }) => slug === search.get('product'));
}

export function ConfiguratorPage() {
  return (
    <ProjectPage title="Конфигуратор мебели" intro="Примерьте материалы и наполнение на интерактивной схеме.">
      <Configurator />
    </ProjectPage>
  );
}

export function CalculatorPage({ products }) {
  const product = useSelectedProduct(products);
  return (
    <ProjectPage title="Калькулятор стоимости" intro="Подберите размеры и комплектацию, чтобы получить предварительную демо-смету.">
      <Calculator key={product?.id ?? 'custom'} product={product} />
    </ProjectPage>
  );
}

export function ContactsPage({ products }) {
  const product = useSelectedProduct(products);
  const { key, state } = useLocation();
  const context = { ...state, product: state?.product ?? productSnapshot(product) };
  return (
    <ProjectPage title="Заявка на мебель" intro="Передайте выбранное изделие, комплектацию или смету в тестовую форму.">
      <RequestForm context={context} key={key} />
    </ProjectPage>
  );
}

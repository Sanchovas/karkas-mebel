import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import '@fontsource-variable/manrope';
import './styles/tokens.css';
import './styles/base.css';
import './styles/site.css';
import './styles/home.css';
import './styles/catalog.css';
import './styles/project-tools.css';
import './styles/admin.css';
import { catalog } from '#data-adapter';
import { useResource } from './data/use-resource';
import { AuthProvider } from './data/auth';
import { UnsavedChangesProvider } from './data/unsaved-changes';
import { FavoritesProvider } from './data/favorites';
import { ProjectFlowProvider } from './data/project-flow';
import CatalogPage from './pages/CatalogPage';
import FavoritesPage from './pages/FavoritesPage';
import HomePage from './pages/HomePage';
import NotFoundPage from './pages/NotFoundPage';
import ProductPage from './pages/ProductPage';
import AdminLoginPage from './pages/AdminLoginPage';
import AdminPage from './pages/AdminPage';
import AdminCategoriesPage from './pages/AdminCategoriesPage';
import AdminProductsPage from './pages/AdminProductsPage';
import AdminProductEditPage from './pages/AdminProductEditPage';
import AdminRequestsPage from './pages/AdminRequestsPage';
import AdminRequestPage from './pages/AdminRequestPage';
import { CalculatorPage, ConfiguratorPage, ContactsPage } from './pages/ProjectPages';
import AdminLayout from './ui/AdminLayout';
import RequireAdmin from './ui/RequireAdmin';
import SiteLayout from './ui/SiteLayout';
import DataStatus from './ui/DataStatus';
import DemoWriteScope from './ui/DemoWriteScope';

const Router = import.meta.env.MODE === 'server' ? BrowserRouter : HashRouter;

async function loadCatalog(_key, signal) {
  const [categories, products] = await Promise.all([
    catalog.listCategories(signal), catalog.listProducts(undefined, signal),
  ]);
  return { categories, products };
}

function CatalogContent({ resource, children, statusClassName = 'listing-page' }) {
  if (resource.data) return children(resource.data);
  return <div className={`container ${statusClassName}`}><DataStatus resource={resource} /></div>;
}

function ProjectContent({ resource, Page }) {
  const [params] = useSearchParams();
  const slug = params.get('product');
  if (!slug) return <Page />;
  return (
    <CatalogContent resource={resource}>
      {({ products }) => {
        const product = products.find((item) => item.slug === slug);
        return product ? <Page product={product} /> : <NotFoundPage />;
      }}
    </CatalogContent>
  );
}

function App() {
  const resource = useResource(loadCatalog, undefined, catalog.subscribe);
  return (
    <FavoritesProvider products={resource.data?.products}>
      <ProjectFlowProvider>
        <Routes>
          <Route element={<SiteLayout />}>
            <Route index element={<CatalogContent resource={resource} statusClassName="listing-page home-status">
              {(data) => <HomePage {...data} />}
            </CatalogContent>} />
            {import.meta.env.MODE === 'demo' && ['process', 'contact'].map((section) => (
              <Route key={section} path={section} element={<Navigate replace to={`/#${section}`} />} />
            ))}
            <Route path="catalog/:category?" element={<CatalogContent resource={resource}>
              {({ categories }) => <CatalogPage categories={categories} />}
            </CatalogContent>} />
            <Route path="product/:slug" element={<CatalogContent resource={resource}>
              {({ categories }) => <ProductPage categories={categories} />}
            </CatalogContent>} />
            <Route path="favorites" element={<CatalogContent resource={resource}>
              {({ products }) => <FavoritesPage products={products} />}
            </CatalogContent>} />
            <Route path="configurator" element={<ConfiguratorPage />} />
            <Route path="calculator" element={<ProjectContent resource={resource} Page={CalculatorPage} />} />
            <Route path="contacts" element={<ProjectContent resource={resource} Page={ContactsPage} />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="admin" element={<AdminLayout />}>
            <Route path="login" element={<AdminLoginPage />} />
            <Route element={<RequireAdmin />}>
              <Route index element={<AdminPage />} />
              <Route path="products" element={<DemoWriteScope><AdminProductsPage /></DemoWriteScope>} />
              <Route path="products/new" element={<DemoWriteScope><AdminProductEditPage /></DemoWriteScope>} />
              <Route path="products/:id" element={<DemoWriteScope><AdminProductEditPage /></DemoWriteScope>} />
              <Route path="categories" element={<DemoWriteScope><AdminCategoriesPage /></DemoWriteScope>} />
              <Route path="requests" element={<AdminRequestsPage />} />
              <Route path="requests/:id" element={<DemoWriteScope><AdminRequestPage /></DemoWriteScope>} />
            </Route>
          </Route>
        </Routes>
      </ProjectFlowProvider>
    </FavoritesProvider>
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Router>
      <UnsavedChangesProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </UnsavedChangesProvider>
    </Router>
  </React.StrictMode>,
);

import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom';
import '@fontsource-variable/manrope';
import './styles/tokens.css';
import './styles/base.css';
import './styles/site.css';
import './styles/home.css';
import './styles/catalog.css';
import './styles/project-tools.css';
import { seedCatalog } from './data/demo-catalog';
import { FavoritesProvider } from './data/favorites';
import { ProjectFlowProvider } from './data/project-flow';
import CatalogPage from './pages/CatalogPage';
import FavoritesPage from './pages/FavoritesPage';
import HomePage from './pages/HomePage';
import NotFoundPage from './pages/NotFoundPage';
import ProductPage from './pages/ProductPage';
import { CalculatorPage, ConfiguratorPage, ContactsPage } from './pages/ProjectPages';
import SiteLayout from './ui/SiteLayout';

const Router = import.meta.env.MODE === 'server' ? BrowserRouter : HashRouter;
const [categories, records] = await Promise.all([
  seedCatalog.listCategories(),
  seedCatalog.listProducts(),
]);
const products = records.filter(({ visible }) => visible);
const catalog = { categories, products };

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Router>
      <FavoritesProvider products={products}>
        <ProjectFlowProvider>
          <Routes>
            <Route element={<SiteLayout />}>
              <Route index element={<HomePage {...catalog} />} />
              <Route path="catalog/:category?" element={<CatalogPage {...catalog} />} />
              <Route path="product/:slug" element={<ProductPage {...catalog} />} />
              <Route path="favorites" element={<FavoritesPage products={products} />} />
              <Route path="configurator" element={<ConfiguratorPage />} />
              <Route path="calculator" element={<CalculatorPage products={products} />} />
              <Route path="contacts" element={<ContactsPage products={products} />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </ProjectFlowProvider>
      </FavoritesProvider>
    </Router>
  </React.StrictMode>,
);

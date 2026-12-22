import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom';
import '@fontsource-variable/manrope';
import './styles/tokens.css';
import './styles/base.css';
import './styles/site.css';
import './styles/home.css';
import { seedCatalog } from './data/demo-catalog';
import HomePage from './pages/HomePage';
import NotFoundPage from './pages/NotFoundPage';
import SiteLayout from './ui/SiteLayout';

const Router = import.meta.env.MODE === 'server' ? BrowserRouter : HashRouter;
const [categories, products] = await Promise.all([
  seedCatalog.listCategories(),
  seedCatalog.listProducts(),
]);

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Router>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<HomePage categories={categories} products={products} />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Router>
  </React.StrictMode>,
);

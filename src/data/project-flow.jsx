import { createContext, useContext, useState } from 'react';
import { defaultConfiguration, defaultDimensions } from '../domain/estimate';

const ProjectFlow = createContext(null);

function initialDraft(product) {
  return {
    ...defaultConfiguration,
    dimensions: product ? { ...product.dimensions } : defaultDimensions,
    ...(product && { type: product.estimatePreset?.type ?? '', facade: product.estimatePreset?.facade ?? '', interior: '' }),
    options: [],
    step: 0,
  };
}

export function ProjectFlowProvider({ children }) {
  const [configuration, setConfiguration] = useState(defaultConfiguration);
  const [view, setView] = useState('interior');
  const [drafts, setDrafts] = useState({});

  function updateDraft(product, update) {
    const key = product?.id ?? 'custom';
    setDrafts((current) => ({
      ...current,
      [key]: { ...(current[key] ?? initialDraft(product)), ...update },
    }));
  }

  return (
    <ProjectFlow.Provider value={{ configuration, setConfiguration, view, setView, drafts, updateDraft }}>
      {children}
    </ProjectFlow.Provider>
  );
}

export function useProjectFlow() {
  return useContext(ProjectFlow);
}

export function useEstimateDraft(product) {
  const { drafts, updateDraft } = useProjectFlow();
  return [drafts[product?.id ?? 'custom'] ?? initialDraft(product), (update) => updateDraft(product, update)];
}

export function productSnapshot(product) {
  if (!product) return null;
  const { id, slug, name, dimensions, materialCodes, specifications } = product;
  return { id, slug, name, dimensions, materialCodes, specifications };
}

export function projectPath(path, product) {
  return product ? `${path}?product=${encodeURIComponent(product.slug)}` : path;
}

import { createContext, useContext } from 'react';
import { useLocation } from 'react-router-dom';
import { catalog } from '#data-adapter';
import { useResource } from '../data/use-resource';
import DataStatus from './DataStatus';

const GenerationContext = createContext(undefined);

function DemoGeneration({ children }) {
  // Keep the generation captured when this form opens, even if another tab resets the data.
  const resource = useResource(catalog.getDemoGeneration);
  if (resource.data === undefined) return <DataStatus resource={resource} />;
  return <GenerationContext.Provider value={resource.data}>{children}</GenerationContext.Provider>;
}

export default function DemoWriteScope({ children }) {
  const { pathname } = useLocation();
  if (!catalog.getDemoGeneration) return children;
  return <DemoGeneration key={pathname}>{children}</DemoGeneration>;
}

export function useDemoGeneration() {
  return useContext(GenerationContext);
}

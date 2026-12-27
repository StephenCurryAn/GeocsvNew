import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { warmStudy } from './features/research/studyData';
import WorkbenchTheme from './layouts/WorkbenchTheme';
const Legacy = lazy(async () => {
  const [{ default: App }, { AnalysisWorkspaceProvider }] = await Promise.all([
    import('./App.tsx'),
    import('./features/analysis/components/AnalysisWorkspace'),
  ]);
  return {
    default: () => (
      <AnalysisWorkspaceProvider>
        <App />
      </AnalysisWorkspaceProvider>
    ),
  };
});

const ResearchStudio = lazy(() => import('./features/research/Studio'));
const query = new URLSearchParams(location.search);
const research = query.has('studio') || query.has('scene') || (location.pathname === '/' && !location.search);
if (research && query.get('run') && !query.has('receipt')) warmStudy(query.get('run')!);
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkbenchTheme>
      {research ? (
        <Suspense fallback="正在载入研究工作台…">
          <ResearchStudio />
        </Suspense>
      ) : (
        <Suspense fallback="载入工作台…">
          <Legacy />
        </Suspense>
      )}
    </WorkbenchTheme>
  </StrictMode>,
);

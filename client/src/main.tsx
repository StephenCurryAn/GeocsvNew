import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import WorkbenchTheme from './layouts/WorkbenchTheme';
import { AnalysisWorkspaceProvider } from './features/analysis/components/AnalysisWorkspace';

const ResearchStudio = lazy(() => import('./features/research/Studio'));
const query = new URLSearchParams(location.search);
const research = query.has('studio') || (location.pathname==='/' && !location.search);
createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <WorkbenchTheme>
            {research ? <Suspense fallback="正在载入研究工作台…"><ResearchStudio /></Suspense>
                : <AnalysisWorkspaceProvider><App /></AnalysisWorkspaceProvider>}
        </WorkbenchTheme>
    </StrictMode>,
);

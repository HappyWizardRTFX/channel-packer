import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import App from './app/App';
import '@xyflow/react/dist/style.css';
import './app/tokens.css';

createRoot(document.getElementById('root')!).render(<ReactFlowProvider><App /></ReactFlowProvider>);

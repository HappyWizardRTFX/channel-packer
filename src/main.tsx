import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import App from './app/App';
import { message } from './native';
import { defaultSettings, readSettings } from './state/settings';
import { useEditor } from './state/store';
import '@xyflow/react/dist/style.css';
import './app/tokens.css';

async function start() {
  let settings = defaultSettings;
  let error = '';
  try { settings = await readSettings(); }
  catch (err) { error = message(err); }
  if (settings.defaultSaveDir) {
    useEditor.getState().setDefaultSaveDir(settings.defaultSaveDir);
    useEditor.getState().newProject();
  }
  createRoot(document.getElementById('root')!).render(
    <ReactFlowProvider><App initialSettings={settings} settingsError={error} /></ReactFlowProvider>,
  );
}

void start();

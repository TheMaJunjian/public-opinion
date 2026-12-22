import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import './theme/index.css';
import { scheduleOfflineViewer } from './utils/offlineViewer';
import { initializeLocale } from './i18n/messages';

// Keep invitation links issued by the original hosted-mail workflow usable in development.
if (!import.meta.env.PROD && /^#\/mail\/[a-f0-9-]{36}$/i.test(location.hash))
  history.replaceState(history.state,'',location.hash.slice(1));
scheduleOfflineViewer();

void initializeLocale().then(dispose => {
  import.meta.hot?.dispose(dispose);
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});

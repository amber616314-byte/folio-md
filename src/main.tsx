import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/figtree';
import '@fontsource-variable/jetbrains-mono';
import 'katex/dist/katex.min.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/markdown.css';

const isPinWindow =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('window') === 'pin';

const RootComponent = lazy<React.FC>(async () => {
  if ('__TAURI_INTERNALS__' in window) {
    const { folioApi } = await import('./tauri');
    window.folioAPI = folioApi;
    document.documentElement.dataset.shell = 'tauri';
  }
  return isPinWindow ? import('./components/PinBoardApp') : import('./components/App');
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      <RootComponent />
    </Suspense>
  </React.StrictMode>
);

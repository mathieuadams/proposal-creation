import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getConfig, loadConfig } from './config';
import { handleCallback, isSignedIn } from './auth';
import { LandingPage } from './pages/LandingPage';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

async function start() {
  try {
    await loadConfig();
    await handleCallback();
    if (!isSignedIn()) {
      root.render(<LandingPage />);
      return;
    }
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } catch (e) {
    root.render(<div className="fatal">{(e as Error).message}</div>);
  }
}

void start();

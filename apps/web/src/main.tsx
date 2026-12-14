import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getConfig, loadConfig } from './config';
import { handleCallback, isSignedIn, login } from './auth';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

function SignIn() {
  const { entraEnabled } = getConfig();
  return (
    <div className="signin">
      <h1>Trimark Proposals</h1>
      <p>Sign in with your Trimark account to create and manage proposals.</p>
      <div className="row">
        {entraEnabled && (
          <button className="primary" onClick={() => void login('EntraID')}>
            Sign in with Microsoft
          </button>
        )}
        <button className={entraEnabled ? '' : 'primary'} onClick={() => void login()}>
          {entraEnabled ? 'Other sign-in' : 'Sign in'}
        </button>
      </div>
    </div>
  );
}

async function start() {
  try {
    await loadConfig();
    await handleCallback();
    if (!isSignedIn()) {
      root.render(<SignIn />);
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

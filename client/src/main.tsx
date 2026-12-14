import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initTheme } from './theme';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './App';

initTheme();

// 首屏先与本地服务完成无感配对：/api/health 会下发 HttpOnly + SameSite=Strict Cookie。
// 等它返回后再挂载应用，保证后续所有 API / SSE 请求都携带凭证。
void fetch('/api/health', { credentials: 'include' })
  .catch(() => undefined)
  .then(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  });

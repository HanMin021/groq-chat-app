import { useEffect, useState } from 'react';
import AuthForm from './AuthForm';
import Chat from './Chat';
import AgentDashboard from './AgentDashboard';
import KnowledgeBase from './KnowledgeBase';
import MyCases from './MyCases';
import { getMe, setUnauthorizedHandler } from './api';
import { useTheme } from './useTheme';

// Each browser tab keeps its own login (sessionStorage), so a customer and an
// agent can be logged in side by side. A new tab starts logged out.
// Remove the old login that all tabs used to share.
localStorage.removeItem('token');

export default function App() {
  useTheme();
  const [token, setToken] = useState<string | null>(() =>
    sessionStorage.getItem('token')
  );
  const [isAgent, setIsAgent] = useState(false);
  const [view, setView] = useState<'chat' | 'agent' | 'mycases' | 'kb'>(
    'chat'
  );

  // Ask the server whether the logged-in user is an agent.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    getMe(token)
      .then((me) => {
        if (!cancelled) setIsAgent(me.role === 'agent');
      })
      .catch(() => {
        if (!cancelled) setIsAgent(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  function handleAuthenticated(newToken: string) {
    sessionStorage.setItem('token', newToken);
    setToken(newToken);
  }

  function handleLogout() {
    sessionStorage.removeItem('token');
    setToken(null);
    setIsAgent(false);
    setView('chat');
  }

  // If the server says the token is invalid or expired, log out.
  useEffect(() => {
    setUnauthorizedHandler(handleLogout);
    return () => setUnauthorizedHandler(undefined);
  });

  if (!token) {
    return <AuthForm onAuthenticated={handleAuthenticated} />;
  }

    // Agent screens are only for agents; anyone else stays on the chat.
  const shown =
    (view === 'agent' || view === 'kb') && !isAgent ? 'chat' : view;

  // The chat stays mounted (just hidden) while another screen is shown,
  // so its messages and any unsent case form are not lost.
  return (
    <>
      <div className={shown === 'chat' ? undefined : 'hidden'}>
        <Chat
          token={token}
          onLogout={handleLogout}
          isAgent={isAgent}
          onOpenAgent={() => setView('agent')}
          onOpenMyCases={() => setView('mycases')}
        />
      </div>

      {shown === 'agent' && (
        <AgentDashboard
          token={token}
          onBack={() => setView('chat')}
          onLogout={handleLogout}
          onOpenKb={() => setView('kb')}
        />
      )}

      {shown === 'kb' && (
        <KnowledgeBase
          token={token}
          onBack={() => setView('agent')}
          onLogout={handleLogout}
        />
      )}

      {shown === 'mycases' && (
        <MyCases
          token={token}
          onBack={() => setView('chat')}
          onLogout={handleLogout}
        />
      )}
    </>
  );
}
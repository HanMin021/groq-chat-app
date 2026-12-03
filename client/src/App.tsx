import { useEffect, useState } from 'react';
import AuthForm from './AuthForm';
import Chat from './Chat';
import AgentDashboard from './AgentDashboard';
import KnowledgeBase from './KnowledgeBase';
import MyCases from './MyCases';
import Insights from './Insights';
import { getMe, setUnauthorizedHandler } from './api';
import { useTheme } from './useTheme';
import { caseFromAddress } from './caseLink';

// Each browser tab keeps its own login (sessionStorage), so a customer and an
// agent can be logged in side by side. A new tab starts logged out.
// Remove the old login that all tabs used to share.
localStorage.removeItem('token');

// The secret from a password reset link (…/?reset=…). It is read once and
// taken out of the address bar, so it is not left in the history.
function takeResetSecret(): string | null {
  const params = new URLSearchParams(window.location.search);
  const secret = params.get('reset');
  if (secret) {
    params.delete('reset');
    const query = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : ''));
  }
  return secret;
}

export default function App() {
  useTheme();
  const [token, setToken] = useState<string | null>(() =>
    sessionStorage.getItem('token')
  );
  // null until the server has said who is logged in.
  const [role, setRole] = useState<'customer' | 'agent' | null>(null);
  // The logged-in email, shown next to Log out.
  const [email, setEmail] = useState('');
  const isAgent = role === 'agent';
  const [view, setView] = useState<
    'chat' | 'agent' | 'mycases' | 'kb' | 'insights'
  >('chat');
  // Set while choosing a new password from an emailed link.
  const [resetSecret, setResetSecret] = useState<string | null>(takeResetSecret);
  // The case My cases should open on (from a "new reply" pop-up in the chat).
  const [focusCaseId, setFocusCaseId] = useState<number | null>(null);

  // Ask the server whether the logged-in user is an agent. Agents start on
  // their dashboard; customers start on the chat, or on their cases if they
  // came from a link in an email (…/?case=12).
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    getMe(token)
      .then((me) => {
        if (cancelled) return;
        setRole(me.role);
        setEmail(me.email);
        setView(
          me.role === 'agent' ? 'agent' : caseFromAddress() ? 'mycases' : 'chat'
        );
      })
      .catch(() => {
        if (!cancelled) setRole('customer');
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
    setRole(null);
    setEmail('');
    setView('chat');
  }

  // If the server says the token is invalid or expired, log out.
  useEffect(() => {
    setUnauthorizedHandler(handleLogout);
    return () => setUnauthorizedHandler(undefined);
  });

  // A reset link is handled even when someone is already logged in here.
  if (resetSecret) {
    return (
      <AuthForm
        resetSecret={resetSecret}
        onLeaveReset={() => setResetSecret(null)}
        onAuthenticated={(newToken) => {
          setResetSecret(null);
          setRole(null);
          handleAuthenticated(newToken);
        }}
      />
    );
  }

  if (!token) {
    return <AuthForm onAuthenticated={handleAuthenticated} />;
  }

  // Wait until we know who is logged in, so agents do not see the customer
  // chat flash up first.
  if (role === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-violet-300 border-t-violet-600" />
      </div>
    );
  }

  const account = { email, role };

  // Agent screens are only for agents, and "My cases" only for customers.
  let shown = view;
  if ((view === 'agent' || view === 'kb' || view === 'insights') && !isAgent) {
    shown = 'chat';
  }
  if (view === 'mycases' && isAgent) shown = 'agent';

  // The chat stays mounted (just hidden) while another screen is shown,
  // so its messages and any unsent case form are not lost.
  return (
    <>
      <div className={shown === 'chat' ? undefined : 'hidden'}>
        <Chat
          token={token}
          onLogout={handleLogout}
          account={account}
          isAgent={isAgent}
          onOpenAgent={() => setView('agent')}
          onOpenMyCases={
            isAgent
              ? undefined
              : () => {
                  setFocusCaseId(null);
                  setView('mycases');
                }
          }
          onOpenCase={(caseId) => {
            setFocusCaseId(caseId);
            setView('mycases');
          }}
          active={shown === 'chat'}
        />
      </div>

      {shown === 'agent' && (
        <AgentDashboard
          token={token}
          onTryAssistant={() => setView('chat')}
          onLogout={handleLogout}
          account={account}
          onOpenKb={() => setView('kb')}
          onOpenInsights={() => setView('insights')}
        />
      )}

      {shown === 'insights' && (
        <Insights
          token={token}
          onBack={() => setView('agent')}
          onLogout={handleLogout}
          account={account}
          onOpenKb={() => setView('kb')}
        />
      )}

      {shown === 'kb' && (
        <KnowledgeBase
          token={token}
          onBack={() => setView('agent')}
          onLogout={handleLogout}
          account={account}
        />
      )}

      {shown === 'mycases' && (
        <MyCases
          token={token}
          initialOpenId={focusCaseId}
          onBack={() => setView('chat')}
          onLogout={handleLogout}
          account={account}
        />
      )}
    </>
  );
}
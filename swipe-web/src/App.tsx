import { useState } from 'react';
import { AuthProvider } from './lib/AuthContext';
import { useAuth } from './lib/useAuth';
import { AuthPage } from './pages/AuthPage';
import { SwipePage } from './pages/SwipePage';
import { TrackerPage } from './pages/TrackerPage';

type Screen = 'swipe' | 'tracker';

function Shell() {
  const { user, loading, logout } = useAuth();
  const [screen, setScreen] = useState<Screen>('swipe');

  if (loading) return <p className="loading">Caricamento…</p>;
  if (!user) return <AuthPage />;

  return (
    <>
      <header className="app-header">
        <h1>career-ops swipe</h1>
        <nav className="app-nav">
          <button className={screen === 'swipe' ? 'active' : ''} onClick={() => setScreen('swipe')}>Swipe</button>
          <button className={screen === 'tracker' ? 'active' : ''} onClick={() => setScreen('tracker')}>Tracker</button>
          <button onClick={() => logout()}>Esci</button>
        </nav>
      </header>
      <main className="app-main">
        {screen === 'swipe' ? <SwipePage /> : <TrackerPage />}
      </main>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

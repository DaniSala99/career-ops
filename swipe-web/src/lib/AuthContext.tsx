import { useEffect, useState, type ReactNode } from 'react';
import { getSession, signIn, signOut, signUp } from './auth';
import { AuthContext } from './auth-context';
import type { SessionUser } from './types';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getSession().then((sessionUser) => {
      setUser(sessionUser);
      setLoading(false);
    });
  }, []);

  const login = async (email: string, password: string) => {
    setUser(await signIn(email, password));
  };
  const register = async (email: string, password: string, name: string) => {
    setUser(await signUp(email, password, name));
  };
  const logout = async () => {
    await signOut();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

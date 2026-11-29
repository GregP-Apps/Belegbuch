import { createContext, useContext, type ReactNode } from 'react';
import type { Repo } from '../data/repo';
import type { User } from '../domain/types';

interface Session {
  repo: Repo;
  /** Null while nobody is signed in (only the login page is reachable then). */
  user: User | null;
  /** Replaces the cached user after sign-in, sign-out or a profile change. */
  onUserChange: (user: User | null) => void;
}

const RepoContext = createContext<Session | null>(null);

export function RepoProvider({ repo, user, onUserChange, children }: Session & { children: ReactNode }) {
  return <RepoContext.Provider value={{ repo, user, onUserChange }}>{children}</RepoContext.Provider>;
}

function useSession(): Session {
  const session = useContext(RepoContext);
  if (!session) throw new Error('RepoProvider missing');
  return session;
}

export function useRepo(): Repo {
  return useSession().repo;
}

/** The signed-in user; only call below a route that requires sign-in. */
export function useUser(): User {
  const { user } = useSession();
  if (!user) throw new Error('No signed-in user');
  return user;
}

/** Session controls for pages that change who is signed in or the user's profile. */
export function useUserChange(): (user: User | null) => void {
  return useSession().onUserChange;
}

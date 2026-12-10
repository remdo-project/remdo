import { createContext, use } from 'react';
import type { UserDataRuntime } from './stored-user-data';

export { resetUserDataRuntime as resetUserData } from './stored-user-data';
export const UserDataContext = createContext<UserDataRuntime | null>(null);

export function useUserDataRuntime(): UserDataRuntime {
  const runtime = use(UserDataContext);
  if (!runtime) {
    throw new Error('User data requires an authenticated account.');
  }
  return runtime;
}

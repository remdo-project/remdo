import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { createUserDataRuntime } from '#client/app/user-data/stored-user-data';
import { UserDataContext } from '#client/app/user-data/user-data';

/** Signs `alice` in on `client`, as the app's account boundary does. */
export function TestAccountProvider({ client, children }: { client: QueryClient; children: ReactNode }) {
  const [runtime] = useState(() => createUserDataRuntime('alice', client));
  return (
    <QueryClientProvider client={client}>
      <UserDataContext value={runtime}>{children}</UserDataContext>
    </QueryClientProvider>
  );
}

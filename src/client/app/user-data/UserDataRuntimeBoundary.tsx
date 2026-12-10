import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { getUserDataRuntime } from './stored-user-data';
import { UserDataContext } from './user-data';

export default function UserDataRuntimeBoundary({ children, userId }: { children: ReactNode; userId: string }) {
  const runtime = getUserDataRuntime(userId);
  useEffect(() => runtime.watchDocumentList(), [runtime]);
  // Offline reopen identifies the account from the bootstrap this query stores.
  useQuery({ ...runtime.bootstrapQuery, notifyOnChangeProps: [], refetchOnWindowFocus: false }, runtime.client);
  return (
    <QueryClientProvider client={runtime.client}>
      <UserDataContext value={runtime}>
        {children}
      </UserDataContext>
    </QueryClientProvider>
  );
}

/**
 * Shared unit-test-only user-data runtime, letting unit tests exercise the
 * route hook shape without booting the stored/collab runtime.
 */
import { queryOptions } from '@tanstack/react-query';

export function mockUserDataModule() {
  const runtime = {
    userId: 'test-user',
    lifetime: new AbortController().signal,
    bootstrapQuery: queryOptions({
      queryKey: ['test-user', 'current-user'],
      queryFn: async () => ({ userId: 'test-user' }),
    }),
  };
  const getUserDataRuntime = () => runtime;
  return {
    useUserDataRuntime: getUserDataRuntime,
  };
}

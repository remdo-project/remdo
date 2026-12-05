/**
 * Shared unit-test-only user-data runtime, letting unit tests exercise the
 * route hook shape without booting the stored/collab runtime.
 */
export function mockUserDataModule() {
  const runtime = { userId: 'test-user', lifetime: new AbortController().signal };
  const getUserDataRuntime = () => runtime;
  return { useUserDataRuntime: getUserDataRuntime };
}

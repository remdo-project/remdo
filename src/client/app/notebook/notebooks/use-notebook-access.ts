import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, requireData } from '#platform/http/api-client';
import type { components } from '#platform/http/api-schema';

export type ListedToken = components['schemas']['NotebookAccessToken'];
export type AppAccess = components['schemas']['NotebookAppAccess'];
export type AppRole = components['schemas']['AppRoleEnum'];

export function useNotebookTokens(notebookId: string): ListedToken[] {
  const { data } = useQuery({
    queryKey: ['notebook-tokens', notebookId],
    queryFn: async ({ signal }) => requireData(
      await api.GET('/api/notebooks/{notebook_id}/tokens', { params: { path: { notebook_id: notebookId } }, signal }),
    ),
  });
  // Without the list, the dialogs still work.
  return data ?? [];
}

export function useNotebookApps(notebookId: string) {
  const client = useQueryClient();
  const queryKey = ['notebook-apps', notebookId];
  const { data } = useQuery({
    queryKey,
    queryFn: async ({ signal }) => requireData(
      await api.GET('/api/notebooks/{notebook_id}/apps', { params: { path: { notebook_id: notebookId } }, signal }),
    ),
  });
  const setRole = async (role: AppRole) => {
    const access = requireData(await api.POST('/api/notebooks/{notebook_id}/apps', {
      params: { path: { notebook_id: notebookId } },
      body: { role },
    }));
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, access);
    return access;
  };
  return { access: data, setRole };
}

export const tokenScope = (token: ListedToken) => (token.notebookId === null ? 'All notebooks' : 'Only this notebook');

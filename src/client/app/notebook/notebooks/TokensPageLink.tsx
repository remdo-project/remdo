import { Anchor } from '@mantine/core';
import type { ReactNode } from 'react';

export function TokensPageLink({ children }: { children: ReactNode }) {
  return (
    <Anchor c="dark.0" href="/accounts/apps-and-tokens/" inherit rel="noopener" target="_blank" underline="always">{children}</Anchor>
  );
}

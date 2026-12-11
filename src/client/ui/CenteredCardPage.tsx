import type { ReactNode, Ref } from 'react';
import { Container, Stack, Text, Title } from '@mantine/core';

interface CenteredCardPageProps {
  children: ReactNode;
  notice?: ReactNode;
  description?: string;
  title: string;
  titleRef?: Ref<HTMLHeadingElement>;
}

export default function CenteredCardPage({
  children,
  notice,
  description,
  title,
  titleRef,
}: CenteredCardPageProps) {
  return (
    <Container component="main" className="remdo-card-page">
      <Stack className="remdo-stack">
        {notice}
        <div>
          <Title className="remdo-title" order={1} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</Title>
          {description && <Text className="remdo-description">
            {description}
          </Text>}
        </div>
        {children}
      </Stack>
    </Container>
  );
}

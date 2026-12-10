import { Button, Group, TextInput } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { useRef } from 'react';

export function CopyField({ label, value }: { label: string; value: string }) {
  const clipboard = useClipboard();
  const inputRef = useRef<HTMLInputElement>(null);
  const copy = () => {
    clipboard.copy(value);
    // Without clipboard access, as on a plain-HTTP origin, the text stays selected to copy by hand.
    inputRef.current?.select();
  };
  return (
    <Group gap="xs" wrap="nowrap">
      <TextInput aria-label={label} autoComplete="off" readOnly ref={inputRef} style={{ flex: 1 }} value={value} />
      <Button onClick={copy} variant="default">{clipboard.copied ? 'Copied' : 'Copy'}</Button>
    </Group>
  );
}

import { Button, Group, Input, Stack } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { useId, useRef, useState } from 'react';

interface CopyFieldProps {
  label: string;
  value: string;
  tokenHint?: string;
}

export function CopyField(props: CopyFieldProps) {
  return <CopyValue key={props.value} {...props} />;
}

function CopyValue({ label, value, tokenHint }: CopyFieldProps) {
  const [result, setResult] = useState<'ready' | 'copying' | 'copied' | 'manual'>('ready');
  const inputRef = useRef<HTMLInputElement>(null);
  const helpId = useId();
  const copy = async () => {
    if (result === 'copying') return;
    const field = inputRef.current;
    setResult('copying');
    try {
      await navigator.clipboard.writeText(value);
      setResult('copied');
    } catch {
      if (!field?.isConnected) return;
      field.focus();
      field.select();
      setResult('manual');
    }
  };
  const copied = result === 'copied';
  const manual = result === 'manual';
  const instruction = manual ? 'Use your device’s Copy command.' : 'Copy your token before leaving.';
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="nowrap">
        <Input withAria={false} aria-describedby={tokenHint || manual ? helpId : undefined} aria-label={label} autoComplete="off" readOnly ref={inputRef} style={{ flex: 1 }} value={value} />
        <Button className="remdo-copy-button" data-copied={copied} aria-busy={result === 'copying'} leftSection={copied && <IconCheck aria-hidden size={16} />} onClick={() => { void copy(); }} variant="default">
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </Group>
      {(tokenHint || manual) && <div id={helpId}>
        {tokenHint && <p className={copied ? 'remdo-copy-help' : 'remdo-copy-warning'}>
          {!copied && <><span aria-hidden="true">⚠</span> {instruction} </>}RemDo shows this token only once.
        </p>}
        {tokenHint && <small>{tokenHint}</small>}
        {!tokenHint && manual && <small>{instruction}</small>}
      </div>}
      <span className="remdo-sr-only" role={tokenHint || copied || manual ? 'status' : undefined}>{copied ? 'Copied to clipboard.' : manual ? instruction : tokenHint ? 'Copy your token before leaving.' : ''}</span>
    </Stack>
  );
}

import { IconAlertTriangle, IconCircleCheck, IconCircleX, IconInfoCircle } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Icon } from './Icon';

type Tone = 'info' | 'warning' | 'error' | 'success';
const symbols = { info: IconInfoCircle, warning: IconAlertTriangle, error: IconCircleX, success: IconCircleCheck };

export function Notice({ tone, title, children, role = 'region', onDismiss }: {
  tone: Tone;
  title: string;
  children?: ReactNode;
  role?: 'region' | 'status' | 'alert';
  onDismiss?: () => void;
}) {
  return (
    <div aria-label={title} className="remdo-notice" data-tone={tone} role={role}>
      <Icon className="remdo-notice-icon" icon={symbols[tone]} />
      <div>
        <strong>{title}</strong>
        {children && <div className="remdo-notice-body">{children}</div>}
      </div>
      {onDismiss && <button aria-label="Dismiss" className="remdo-notice-dismiss" onClick={onDismiss} type="button">×</button>}
    </div>
  );
}

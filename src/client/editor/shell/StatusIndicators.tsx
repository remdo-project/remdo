import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Dialog, DialogTrigger, Popover } from 'react-aria-components';
import type { ReactNode } from 'react';
import { Icon } from '#client/ui/Icon';
import { Notice } from '#client/ui/Notice';
import { useInvariantWarning } from '#client/editor/foundation/invariant';
import { useCollaborationIndicator } from '#client/editor/runtime/collaboration';

export function StatusIndicators({ portalRoot, notices, blocked }: {
  portalRoot: HTMLElement | null;
  notices?: { host: HTMLElement | null; additional?: ReactNode };
  blocked: boolean;
}) {
  const state = useCollaborationIndicator();
  const diagnostic = useInvariantWarning();
  const title = blocked ? undefined : state.notice;
  const announcement = title && `${title}. ${state.detail}`;
  const host = notices?.host;
  const [outside, setOutside] = useState(false);
  useEffect(() => {
    const banner = host?.querySelector('.remdo-notice');
    if (!title || !banner) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setOutside(!entry.isIntersecting);
    });
    observer.observe(banner);
    return () => observer.disconnect();
  }, [host, title, portalRoot]);

  if (!portalRoot) return null;
  return (
    <>
      {createPortal(
        <DialogTrigger>
          <Button aria-label={state.ariaLabel} className="collab-status" data-tone={state.tone}>
            <Icon icon={state.icon} />
            {!state.iconOnly && (!title || !host || outside) && <span>{state.label}</span>}
          </Button>
          <Popover className="notebook-status-popover" placement="bottom end">
            <Dialog aria-label="Notebook status">
              {!state.iconOnly && <strong>{title ?? state.label}</strong>}
              <p>{state.detail}</p>
              {diagnostic && <p>RemDo found an internal problem. Reload the page if the outline looks wrong.</p>}
            </Dialog>
          </Popover>
        </DialogTrigger>, portalRoot)}
      {notices?.host && createPortal(
        <>
          <span className="remdo-sr-only" aria-live="polite" aria-atomic="true">{!state.urgent && announcement}</span>
          <span className="remdo-sr-only" aria-live="assertive" aria-atomic="true">{state.urgent && announcement}</span>
          {title && <Notice tone={state.tone} title={title}>{state.detail}</Notice>}
          {notices.additional}
        </>, notices.host)}
    </>
  );
}

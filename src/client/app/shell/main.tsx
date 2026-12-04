import { MantineProvider } from '@mantine/core';
import { onlineManager } from '@tanstack/react-query';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { config } from '#config';
import { unregisterServiceWorkers } from '#client/app/session/client';
import { errorReportingRootOptions, startErrorReporting } from './error-reporting';
import { theme } from './theme';
import '@mantine/core/styles.css';
import '#client/ui/styles/shared.css';
import '#client/ui/styles/interaction.css';

if (!config.isProd) {
  await unregisterServiceWorkers();
}
void startErrorReporting();
// Query's online state starts true and changes only on browser events, so a page loaded offline
// would run its reads, retry them and report them failed instead of waiting to reconnect.
onlineManager.setOnline(navigator.onLine);

ReactDOM.createRoot(document.getElementById('root')!, errorReportingRootOptions).render(
  // TODO: Re-enable React.StrictMode when double-render side effects are fixed.
  <MantineProvider theme={theme} defaultColorScheme="dark">
    <RouterProvider router={router} />
  </MantineProvider>
);

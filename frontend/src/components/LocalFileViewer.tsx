import { lazy } from 'react';
import WorkbenchStartup from './WorkbenchStartup';

const MessageWorkbenchPage = lazy(() => import('../pages/MessageWorkbenchPage'));

/** The local-file route, also used by offline hosts that have already prepared a document. */
export default function LocalFileViewer() {
  return <WorkbenchStartup><MessageWorkbenchPage /></WorkbenchStartup>;
}

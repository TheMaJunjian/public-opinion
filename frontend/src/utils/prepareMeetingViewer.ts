import type { ExportData } from '../api/client';
import { prepareExportForViewing } from './exportArchive';
import { inheritExportCacheReference, loadExportNavigation, openFolderMeetingExport } from './exportViewerCache';

export async function prepareMeetingViewer(start: ExportData, source: Parameters<typeof openFolderMeetingExport>[1], signal?: AbortSignal) {
  signal?.throwIfAborted();
  const cached = await openFolderMeetingExport(start, source, signal);
  signal?.throwIfAborted();
  const data = inheritExportCacheReference((await prepareExportForViewing(cached)).data, cached);
  const navigation = await loadExportNavigation(data).catch(() => null);
  signal?.throwIfAborted();
  return { data, navigation };
}

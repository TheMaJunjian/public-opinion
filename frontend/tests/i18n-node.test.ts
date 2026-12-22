import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('loads shared meeting and viewer code in Node without the Vite transform or a DOM', () => {
  // The Git load tools use tsx directly. Running imports inside Vitest alone
  // would also run Vite's import.meta.glob transform and hide startup errors.
  const output = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `
    import './frontend/src/utils/meetingDevice.ts';
    import './frontend/src/utils/gitLiveClient.ts';
    import { validateExportForViewing } from './frontend/src/utils/exportArchive.ts';
    try { validateExportForViewing(null); }
    catch (error) { console.log(error.message); }
  `], { cwd: new URL('../../', import.meta.url), encoding: 'utf8', windowsHide: true });
  expect(output.trim()).toBe('导出文件格式无效');
});

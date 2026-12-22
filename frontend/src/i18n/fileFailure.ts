import { conversionFailure, type ConversionFailureReport } from '@gonglun/core';
import { dateFormatter, systemLabel, translate, UiError, type Message } from './messages';

const failureTime = dateFormatter({ hour12: false, timeZoneName: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit' });

export interface FileFailure {
  heading: Message;
  report: ConversionFailureReport;
}

/** Keep the sanitized diagnostic and original timestamp when a dialog changes languages. */
export function fileFailure(heading: Message, error: unknown, status: ConversionFailureReport['rollbackStatus'], fallback: Message): FileFailure {
  const cause = error instanceof UiError ? { message: error.source } : error;
  return { heading, report: conversionFailure(cause, status, fallback).report };
}

export function formatFileFailure(failure: FileFailure | string): string {
  if (typeof failure === 'string') return failure;
  const { heading, report } = failure;
  const detail = translate('失败时间：{0}\n失败原因：{1}\n回滚结果：{2}', failureTime(new Date(report.failedAt)),
    systemLabel(report.reason), systemLabel(report.rollbackResult));
  return translate(heading, detail);
}

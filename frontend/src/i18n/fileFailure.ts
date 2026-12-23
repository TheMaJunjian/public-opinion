import { conversionFailure, type ConversionFailureReport } from '@gonglun/core';
import { dateFormatter, sourceText, systemLabel, translate, UiError, type Message } from './messages';

const failureTime = dateFormatter({ hour12: false, timeZoneName: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit' });

export interface FileFailure {
  heading: Message;
  report: ConversionFailureReport;
  field?: { template: Message; name: string };
}

/** Keep the sanitized diagnostic and original timestamp when a dialog changes languages. */
export function fileFailure(heading: Message, error: unknown, status: ConversionFailureReport['rollbackStatus'], fallback: Message): FileFailure {
  const field = error instanceof UiError && error.field ? { template: error.source, name: error.field } : undefined;
  const cause = error instanceof UiError ? { message: field ? sourceText(field.template, field.name) : error.source } : error;
  return { heading, report: conversionFailure(cause, status, fallback).report, field };
}

// The shared migration and replay tools return sanitized source diagnostics.
// Only recognize their complete templates. Message IDs stay literal.
function failureReason(reason: string) {
  const ambiguous = /^消息 (.+) 的片段位置不唯一，原文件未修改$/u.exec(reason);
  if (ambiguous) return translate('消息 {0} 的片段位置不唯一，原文件未修改', ambiguous[1]);
  const gap = /^记录不连续：游标 (\d+) 之后的变更缺失或顺序错误$/u.exec(reason);
  if (gap) return translate('记录不连续：游标 {0} 之后的变更缺失或顺序错误', gap[1]);
  const balance = /^第 (\d+) 次变更资金不守恒$/u.exec(reason);
  if (balance) return translate('第 {0} 次变更资金不守恒', balance[1]);
  return systemLabel(reason).replaceAll('[数据库地址已隐藏]', () => translate('[数据库地址已隐藏]'));
}

export function formatFileFailure(failure: FileFailure | string): string {
  if (typeof failure === 'string') return failure;
  const { heading, report, field } = failure;
  const reason = field ? translate(field.template, systemLabel(field.name)) : failureReason(report.reason);
  const detail = translate('失败时间：{0}\n失败原因：{1}\n回滚结果：{2}', failureTime(new Date(report.failedAt)),
    reason, systemLabel(report.rollbackResult));
  return translate(heading, detail);
}

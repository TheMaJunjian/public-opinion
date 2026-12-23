import { expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import en from '../i18n/en';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

it('ships every English section once', () => {
  // A cached import.meta.glob transform can miss a newly added JSON file.
  const sections = resolve(root, 'i18n/en');
  const keys = readdirSync(sections).filter(name => name.endsWith('.json'))
    .flatMap(name => Object.keys(JSON.parse(readFileSync(resolve(sections, name), 'utf8'))));
  expect(Object.keys(en).sort()).toEqual(keys.sort());
});

it('keeps hard-coded Chinese out of visible JSX and accessibility attributes', () => {
  const pending = [];
  const han = /\p{Script=Han}/u;
  const attributes = new Set(['aria-label', 'aria-description', 'aria-valuetext', 'aria-roledescription',
    'aria-placeholder', 'title', 'placeholder', 'alt', 'label', 'description', 'data-tooltip']);
  // Look only at text rendered by the expression, never at a condition,
  // an input to a translation function, a lookup key or a protocol value.
  function hasLiteral(node) {
    if (!node) return false;
    if (ts.isStringLiteralLike(node)) return han.test(node.text);
    if (ts.isParenthesizedExpression(node)) return hasLiteral(node.expression);
    if (ts.isTemplateExpression(node)) return han.test(node.head.text)
      || node.templateSpans.some(span => han.test(span.literal.text) || hasLiteral(span.expression));
    if (ts.isConditionalExpression(node)) return hasLiteral(node.whenTrue) || hasLiteral(node.whenFalse);
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.PlusToken) return hasLiteral(node.left) || hasLiteral(node.right);
      if ([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(op))
        return hasLiteral(node.right);
    }
    return false;
  }
  for (const path of readdirSync(root, { recursive: true })) {
    if (!path.endsWith('.tsx') || path.startsWith('test') || path.includes('.test.')) continue;
    const code = readFileSync(resolve(root, path), 'utf8');
    if (!han.test(code)) continue;
    const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
    function visit(node) {
      const parent = node.parent;
      if (ts.isJsxText(node) && han.test(node.text)) {
        // Only the explicitly tagged sample post is authored content.
        const original = path.replaceAll('\\', '/') === 'pages/discussion/ExampleDiscussion.tsx'
          && ts.isJsxElement(parent) && parent.openingElement.attributes.properties.some(
            attr => ts.isJsxAttribute(attr) && attr.name.getText() === 'lang' && attr.initializer?.text === 'zh-CN');
        if (!original) pending.push(path + ': ' + node.text.trim());
      }
      if (ts.isJsxExpression(node) && !ts.isJsxAttribute(parent) && hasLiteral(node.expression))
        pending.push(path + ': ' + node.getText());
      if (ts.isJsxAttribute(node) && attributes.has(node.name.getText())) {
        const text = node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
        if (hasLiteral(text)) pending.push(path + ': ' + node.getText());
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  expect(pending).toEqual([]);
});

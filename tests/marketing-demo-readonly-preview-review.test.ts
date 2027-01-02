import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function collectShowToStaffModalElements(
  sourceFile: ts.SourceFile
): Array<ts.JsxOpeningElement | ts.JsxSelfClosingElement> {
  const matches: Array<ts.JsxOpeningElement | ts.JsxSelfClosingElement> = [];

  function visit(node: ts.Node) {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'ShowToStaffModal'
    ) {
      matches.push(node);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return matches;
}

function isEnabledBooleanProp(
  attributes: ts.JsxAttributes,
  propName: string
): boolean {
  for (const prop of attributes.properties) {
    if (!ts.isJsxAttribute(prop)) continue;
    if (prop.name.getText() !== propName) continue;

    // Shorthand JSX boolean prop: <ShowToStaffModal isReadOnlyPreview />
    if (!prop.initializer) {
      return true;
    }

    // Explicit JSX expression: <ShowToStaffModal isReadOnlyPreview={true} />
    if (
      ts.isJsxExpression(prop.initializer) &&
      prop.initializer.expression?.kind === ts.SyntaxKind.TrueKeyword
    ) {
      return true;
    }

    return false;
  }

  return false;
}

test('marketing live-demo ShowToStaffModal passes isReadOnlyPreview', () => {
  const filePath = path.resolve(
    process.cwd(),
    'src/app/(marketing)/page.tsx'
  );
  const sourceText = fs.readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );

  const modalElements = collectShowToStaffModalElements(sourceFile);
  assert.ok(
    modalElements.length > 0,
    'Expected at least one <ShowToStaffModal> in src/app/(marketing)/page.tsx'
  );

  for (const element of modalElements) {
    assert.equal(
      isEnabledBooleanProp(element.attributes, 'isReadOnlyPreview'),
      true,
      'Every <ShowToStaffModal> on the marketing page must pass isReadOnlyPreview so demo carts cannot submit real orders'
    );
  }
});

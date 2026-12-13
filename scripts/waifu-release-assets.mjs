import assert from "node:assert/strict";
import ts from "typescript";
import { enumerateSourceAssets } from "../public/skins.js";

// Loaded only for Waifu. The share renderer resolves portrait URLs from the registry at runtime.
export async function waifuReleaseAssets(read, browserOnly) {
  const files = ["public/index.html", "public/skin-palette-studio.html"];
  files.push(...enumerateSourceAssets().map(({ publicPath }) => publicPath));
  if (!browserOnly) files.push("public/assets/fonts/Inter-OFL.txt", "public/assets/fonts/NotoSansSC-OFL.txt");
  const file = "public/achievement-content.js";
  const source = (await read(file)).toString("utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const content = ast.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((node) => node.name.getText() === "ACHIEVEMENT_CONTENT")?.initializer;
  assert.ok(content && ts.isArrayLiteralExpression(content), "Missing literal ACHIEVEMENT_CONTENT");
  for (const node of content.elements) {
    assert.ok(ts.isObjectLiteralExpression(node));
    const values = new Map(
      node.properties
        .filter(ts.isPropertyAssignment)
        .map((property) => [property.name.getText(), property.initializer]),
    );
    assert.ok(ts.isStringLiteral(values.get("id")));
    const tiered = values.get("tiered").kind;
    assert.ok([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(tiered));
    for (const material of tiered === ts.SyntaxKind.TrueKeyword ? ["bronze", "silver", "gold"] : ["stone"])
      files.push(`public/assets/achievements/${values.get("id").text}/${material}.webp`);
  }
  return files;
}

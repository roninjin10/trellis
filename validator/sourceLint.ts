import ts from "typescript";
import type { AuthorRole } from "../kit/seats";

export type SourceDiagnostic = { stage: "lint"; code: string; message: string };

const ALLOWED_MODULE = "trellis/kit";

/** Structural source lint: kit-only imports, exact Ladder.script role, no module-scope side effects. */
export function lintSource(source: string, expectedRole: AuthorRole): SourceDiagnostic[] {
  const diagnostics: SourceDiagnostic[] = [];
  const file = ts.createSourceFile("authored.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let sawDefault = false;
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const specifier = ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : "";
      const typeOnly = statement.importClause?.isTypeOnly ?? false;
      if (specifier !== ALLOWED_MODULE && !typeOnly) {
        diagnostics.push({ stage: "lint", code: "non_kit_import", message: `authored scripts may only value-import "${ALLOWED_MODULE}", got "${specifier}"` });
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      sawDefault = true;
      lintDefaultExport(statement, expectedRole, diagnostics);
      continue;
    }
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) continue;
    diagnostics.push({
      stage: "lint",
      code: "module_side_effect",
      message: `module-scope ${ts.SyntaxKind[statement.kind]} is not allowed; authored scripts may only import the kit and export default Ladder.script(...)`,
    });
  }
  if (!sawDefault) diagnostics.push({ stage: "lint", code: "missing_default_export", message: "authored scripts must `export default Ladder.script(role, fn)`" });
  return diagnostics;
}

function lintDefaultExport(statement: ts.ExportAssignment, expectedRole: AuthorRole, diagnostics: SourceDiagnostic[]): void {
  const expression = statement.expression;
  if (
    !ts.isCallExpression(expression) ||
    !ts.isPropertyAccessExpression(expression.expression) ||
    !ts.isIdentifier(expression.expression.expression) ||
    expression.expression.expression.text !== "Ladder" ||
    expression.expression.name.text !== "script"
  ) {
    diagnostics.push({ stage: "lint", code: "invalid_script_shape", message: "default export must be Ladder.script(role, fn)" });
    return;
  }
  const [roleArg] = expression.arguments;
  if (!roleArg || !ts.isStringLiteral(roleArg)) {
    diagnostics.push({ stage: "lint", code: "invalid_script_shape", message: "Ladder.script role must be a string literal" });
    return;
  }
  if (roleArg.text !== expectedRole) {
    diagnostics.push({
      stage: "lint",
      code: "wrong_level_role",
      message: `script authored with Ladder.script("${roleArg.text}") but this level requires "${expectedRole}"`,
    });
  }
}

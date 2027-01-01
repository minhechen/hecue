import { globSync, readFileSync } from 'node:fs';
import { posix, resolve, sep } from 'node:path';
import ts from 'typescript';

const kernel = 'packages/kernel/src/';
const contracts = 'packages/contracts/src/';
type Edge = { specifier: string; typeOnly: boolean };

function imports(file: string, text: string): Edge[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const edges: Edge[] = [];
  function add(node: ts.Node | undefined, typeOnly: boolean) {
    const specifier = node && ts.isStringLiteralLike(node) ? node.text : '<computed>';
    edges.push({ specifier, typeOnly });
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) {
      // Node erases "import type" but keeps "import { type T }" as a runtime import.
      add(node.moduleSpecifier, node.importClause?.isTypeOnly === true);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      add(node.moduleSpecifier, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      add(node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return edges;
}

function permitted(file: string, target: string, edge: Edge): boolean {
  if (file.startsWith(kernel)) {
    return (edge.specifier.startsWith('.') && target.startsWith(kernel))
      || (edge.typeOnly && edge.specifier === '@hecue/contracts' && target.startsWith(contracts));
  }
  if (file.startsWith(contracts)) {
    return (edge.specifier.startsWith('.') && target.startsWith(contracts))
      || /^(ajv|@sinclair\/typebox)(\/|$)/.test(edge.specifier);
  }
  return true;
}

function normalized(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function namePattern(name: string): RegExp {
  const words = normalized(name).match(/[a-z0-9]+/g);
  if (!words) throw new Error('A reserved name must contain letters or digits.');
  return new RegExp(`(^|[^a-z0-9])${words.join('[^a-z0-9]*')}($|[^a-z0-9])`);
}

// User input is case tolerant. Published examples always show the canonical spelling.
function checkDocumentation(file: string, text: string, errors: string[]) {
  let fenced = false;
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const fail = (expected: string) => errors.push(`N02 expected ${expected} in ${file}:${index + 1}`);
    for (const [token] of line.matchAll(/[@$/]hecue\b(?::[a-z0-9-]*)?|\bhecue:[a-z0-9-]+\b/gi)) {
      if (token !== token.toLowerCase()) fail(token.toLowerCase());
    }
    for (const [variable] of line.matchAll(/\bhecue_[a-z0-9_]+\b/gi)) {
      if (variable !== variable.toUpperCase()) fail(variable.toUpperCase());
    }
    if (fenced || /^name: /.test(line)) continue;
    // Inline code holds labels, CLI names and identifiers. Paths and link targets
    // are separate from the surrounding brand prose.
    const prose = line.replace(/`[^`]*`|\]\([^)]+\)/g, "");
    for (const [brand] of prose.matchAll(/(?<![\w.@$/-])hecue\b(?![-/:])/gi)) {
      if (brand !== "Hecue") fail("Hecue");
    }
    for (const [, label] of line.matchAll(/`(hecue)(?=[` /-])/gi)) {
      if (label !== "hecue") fail("hecue");
    }
  }
}

export function checkBoundaries(root: string, reserved: readonly string[] = []): string[] {
  const files = globSync(['*.md', 'package.json', 'tsconfig.json', 'playwright.config.ts',
    '.agents/plugins/marketplace.json', 'plugins/**/*.{json,md,yaml,svg,html}',
    '{packages,tools,test,browser,examples,docs}/**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx,json,md,html}'],
    { cwd: root, exclude: ['**/node_modules/**', '**/dist/**'] })
    .map(file => file.split(sep).join('/')).sort();
  const errors: string[] = [];
  const graph = new Map<string, Edge[]>();
  const entries = new Map<string, string>();
  const patterns = reserved.map(namePattern);
  for (const file of files) {
    const text = readFileSync(resolve(root, file), 'utf8');
    if (file.endsWith('.md')) checkDocumentation(file, text, errors);
    if (file === 'package.json' && JSON.parse(text).name !== 'hecue') errors.push('N02 expected hecue in package.json');
    if (/^packages\/[^/]+\/package\.json$/.test(file)) {
      const { name, exports: entry } = JSON.parse(text);
      if (typeof name !== 'string') errors.push(`Missing package name in ${file}`);
      else if (!/^@hecue\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) errors.push(`N02 invalid package name in ${file}`);
      else if (entries.has(name)) errors.push(`N01 duplicate package ${name} in ${file}`);
      else if (typeof entry !== 'string') errors.push(`Expected a single workspace entry point in ${file}`);
      else entries.set(name, posix.join(posix.dirname(file), entry));
    }
    if (file.startsWith('packages/') && /\.[cm]?[jt]sx?$/.test(file)) graph.set(file, imports(file, text));
    if (reserved.length) {
      const lines = [file, ...text.split('\n')];
      for (const [index, line] of lines.entries()) {
        const value = normalized(line);
        const hit = patterns.findIndex(pattern => pattern.test(value));
        if (hit >= 0) errors.push(`N01 reserved name in ${file}:${index || 'path'} (${reserved[hit]})`);
      }
    }
  }

  const seen = new Set<string>();
  const stack: string[] = [];
  function visit(file: string) {
    const index = stack.indexOf(file);
    if (index >= 0) errors.push(`A09 cycle: ${[...stack.slice(index), file].join(' -> ')}`);
    if (seen.has(file)) return;
    seen.add(file);
    stack.push(file);
    for (const edge of graph.get(file) ?? []) {
      const spec = edge.specifier;
      const target = spec.startsWith('.')
        ? posix.join(posix.dirname(file), spec)
        : entries.get(spec) ?? spec;
      if (!permitted(file, target, edge)) {
        errors.push(`A01/A02/A12 adapter boundary: ${[...stack, spec].join(' -> ')}`);
      }
      if (graph.has(target)) visit(target);
      else if (spec.startsWith('.') || entries.has(spec)) errors.push(`Unresolved import ${spec} in ${file}`);
    }
    stack.pop();
  }
  const entry = kernel + 'index.ts';
  if (!graph.has(entry)) errors.push(`Missing ${entry}`);
  visit(entry);
  for (const file of graph.keys()) visit(file);
  return errors;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--reserved')) {
    throw new Error('Usage: node tools/boundaries.ts [--reserved FILE]');
  }
  const names = args[1] ? readFileSync(args[1], 'utf8').split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('#')) : [];
  if (args.length && !names.length) throw new Error('The reserved name list is empty.');
  const errors = checkBoundaries(process.cwd(), names);
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('Package imports and names checked.',
      names.length ? `N01 checked ${names.length} reserved names.` : 'N01 reserved names not checked.');
  }
}

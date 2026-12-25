'use strict';

const ignoredHeads = new Set([
  'and', 'catch', 'cond', 'condition-case', 'function', 'if', 'interactive',
  'lambda', 'let', 'let*', 'or', 'prog1', 'prog2', 'progn', 'quote',
  'save-current-buffer', 'save-excursion', 'save-restriction', 'setq',
  'setq-default', 'unwind-protect', 'while',
]);

function text(node, source) {
  return source.slice(node.startIndex, node.endIndex);
}

function symbol(node, source) {
  return node && node.type === 'symbol' ? text(node, source) : undefined;
}

function position(node) {
  return { line: node.startPosition.row + 1, column: node.startPosition.column };
}

function formHead(node, source) {
  const match = text(node, source).match(/^\(\s*([^\s()]+)/);
  return match?.[1];
}

function quotedSymbol(node, source) {
  if (!node || node.type !== 'quote') return undefined;
  return symbol(node.namedChild(0), source);
}

function visitDefinition(node, ctx) {
  const nameNode = node.childForFieldName('name');
  const name = symbol(nameNode, ctx.source);
  if (!name) return false;

  const params = node.childForFieldName('parameters');
  const docstring = node.childForFieldName('docstring');
  const created = ctx.createNode('function', name, node, {
    signature: params
      ? ctx.source.slice(node.startIndex, params.endIndex)
      : `(${node.type === 'macro_definition' ? 'defmacro' : 'defun'} ${name})`,
  });
  if (created) ctx.pushScope(created.id);
  for (const child of node.namedChildren) {
    if (child !== nameNode && child !== params && child !== docstring) ctx.visitNode(child);
  }
  if (created) ctx.popScope();
  return true;
}

const elispExtractor = {
  functionTypes: [], classTypes: [], methodTypes: [], interfaceTypes: [],
  structTypes: [], enumTypes: [], typeAliasTypes: [], importTypes: [],
  callTypes: [], variableTypes: [],
  nameField: 'name', bodyField: 'body', paramsField: 'parameters',

  visitNode(node, ctx) {
    if (node.type === 'quote' || node.type === 'function_quote') return true;

    if (node.type === 'function_definition' || node.type === 'macro_definition') {
      return visitDefinition(node, ctx);
    }

    if (node.type === 'special_form') {
      const head = formHead(node, ctx.source);
      if (head === 'defvar' || head === 'defconst') {
        const nameNode = node.namedChild(0);
        const name = symbol(nameNode, ctx.source);
        if (name) ctx.createNode(head === 'defconst' ? 'constant' : 'variable', name, node, {
          signature: text(node, ctx.source).split('\n')[0],
        });
      }
      for (const child of node.namedChildren) ctx.visitNode(child);
      return true;
    }

    if (node.type !== 'list') return false;
    const parts = node.namedChildren;
    const headNode = parts[0];
    const head = symbol(headNode, ctx.source);
    if (!head) return false;

    if (head === 'require' || head === 'provide') {
      const featureNode = parts[1];
      const feature = quotedSymbol(featureNode, ctx.source) || symbol(featureNode, ctx.source);
      if (feature && head === 'provide') {
        ctx.createNode('namespace', feature, node, {
          qualifiedName: feature,
          signature: text(node, ctx.source),
          isExported: true,
        });
      } else if (feature) {
        const imported = ctx.createNode('import', feature, featureNode, {
          signature: text(node, ctx.source),
        });
        const fromNodeId = ctx.nodeStack[ctx.nodeStack.length - 1];
        if (imported && fromNodeId) ctx.addUnresolvedReference({
          fromNodeId, referenceName: feature, referenceKind: 'imports', ...position(featureNode),
        });
      }
      for (const child of parts.slice(2)) ctx.visitNode(child);
      return true;
    }

    if (!ignoredHeads.has(head)) {
      const fromNodeId = ctx.nodeStack[ctx.nodeStack.length - 1];
      if (fromNodeId) ctx.addUnresolvedReference({
        fromNodeId, referenceName: head, referenceKind: 'calls', ...position(headNode),
      });
    }
    for (const child of parts.slice(1)) ctx.visitNode(child);
    return true;
  },
};

module.exports = {
  apiVersion: 1,
  name: '@codegraph/tree-sitter-elisp',
  languages: [{
    id: 'elisp',
    displayName: 'Emacs Lisp',
    extensions: ['.el'],
    grammar: './tree-sitter-elisp.wasm',
    extractor: elispExtractor,
  }],
};

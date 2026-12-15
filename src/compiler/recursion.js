// L033-recursion: Recursion (DESIGN.md "Compile stages"): the `recursion` stage, OPA v1.23.0's
// checkRecursion over the rule dependency graph. Every rule (an else clause is a rule of its own) that can reach
// itself through data refs is reported, one error per such rule in rule-tree order: `rule <ref> is recursive:
// <chain>` when a cycle of static edges closes it, `rule <ref> may be recursive: <chain> (<cause>)` when every
// cycle passes through a ref whose variable term may or may not select the rule that closes it. Variable terms
// are narrowed to the constant values earlier body bindings give them before edges are drawn, as OPA's
// walkRuleDependencies does; the cause names the first dynamic edge of the cycle, the values its terms need,
// and where those terms get their values when that is known.

import { walk } from '../core/ast-walk.js';
import { catalogueEntry } from '../core/catalogue.js';
import { onStageError } from '../core/compile.js';
import { CODES, compileErrors } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { KEYWORDS } from '../core/syntax.js';
import { compareTerms, entriesInOrder, inOrder } from '../core/term-order.js';
import { textOf } from '../core/text.js';
import {
  compare, compareStrings, equal, isNumber, isObject, isSet, objectOf, setOf,
} from '../core/value.js';
import { parseModule } from '../parser/parser.js';
import { writtenKey } from './modules.js';

const MAX_REF_EXPANSION = 64;
const MAX_CAUSE_CONDITIONS = 2;
const MAX_ORIGIN_MEMBERS = 5;
const IDENT_SEG = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const KEYWORD_SET = new Set(KEYWORDS);

// The modules stage's reduced recursion check (L004) reports an approximation of this stage's errors before
// this stage can run. Supersede it: the compile goes on through safety to this stage, which reports recursion
// in OPA's stage order with OPA's messages.
onStageError((stage, error, program) => (
  stage === 'modules' && error?.code === CODES.recursion && program.tree !== null && program.tree !== undefined
));

// ---- terms as ref segments ----

// A segment of a ref: its term node (null for a segment narrowing substituted), whether it is a constant
// term, the constant's value, and the variable's name when the term is a variable.
function segOf(term) {
  const isConst = isConstTerm(term);
  return {
    node: term,
    isConst,
    value: isConst ? constValue(term) : undefined,
    varName: term?.kind === 'Var' ? term.name : null,
  };
}

function isConstTerm(term) {
  if (term === null || term === undefined) return false;
  switch (term.kind) {
    case 'Scalar': return true;
    case 'ArrayTerm':
    case 'SetTerm': return term.items.every(isConstTerm);
    case 'ObjectTerm': return term.entries.every(([k, v]) => isConstTerm(k) && isConstTerm(v));
    default: return false;
  }
}

function constValue(term) {
  switch (term.kind) {
    case 'Scalar': return term.value;
    case 'ArrayTerm': return term.items.map(constValue);
    case 'SetTerm': return setOf(term.items.map(constValue));
    case 'ObjectTerm': return objectOf(term.entries.map(([k, v]) => [constValue(k), constValue(v)]));
    default: return undefined;
  }
}

const HEAD_SEG = Object.freeze({ node: null, isConst: false, value: undefined, varName: null });

// The segments of a data ref, the `data` head first, so index i of a ref and of a rule's ref line up.
function refSegs(ref) {
  return [HEAD_SEG, ...ref.path.map(segOf)];
}

function isDataRef(node) {
  return node.kind === 'Ref' && node.head?.kind === 'Var' && node.head.name === 'data';
}

// ---- rendering: OPA's ast.Ref and ast.Term String() ----

function varText(term) {
  const { name } = term;
  if (name === '_' || name.startsWith('_$')) return '_';
  return typeof term.text === 'string' && IDENT_SEG.test(term.text) ? term.text : name;
}

function segText(seg) {
  if (seg.isConst) {
    const v = seg.value;
    return typeof v === 'string' && IDENT_SEG.test(v) && !KEYWORD_SET.has(v) ? `.${v}` : `[${textOf(v)}]`;
  }
  return `[${termText(seg.node)}]`;
}

function refText(ref) {
  const head = ref.head.kind === 'Var' ? varText(ref.head) : termText(ref.head);
  return head + ref.path.map((seg) => segText(segOf(seg))).join('');
}

function segsText(head, segs) {
  return head + segs.slice(1).map(segText).join('');
}

function termText(term) {
  if (term === null || term === undefined) return '';
  switch (term.kind) {
    case 'Scalar': return textOf(term.value);
    case 'Var': return varText(term);
    case 'Ref': return refText(term);
    case 'Call': return `${refText(term.fn)}(${term.args.map(termText).join(', ')})`;
    case 'ArrayTerm': return `[${term.items.map(termText).join(', ')}]`;
    case 'SetTerm': {
      const items = inOrder(term.items);
      return items.length === 0 ? 'set()' : `{${items.map(termText).join(', ')}}`;
    }
    case 'ObjectTerm': return `{${entriesInOrder(term.entries).map(([k, v]) => `${termText(k)}: ${termText(v)}`).join(', ')}}`;
    default: return term.text ?? '';
  }
}

// ---- constant values of terms (OPA's termValues / refValues) ----

function membersOf(value) {
  if (Array.isArray(value)) return value;
  if (isSet(value)) return value.values();
  if (isObject(value)) return value.entries().map(([, v]) => v);
  return null;
}

function memberAt(value, key) {
  if (Array.isArray(value)) {
    if (!isNumber(key)) return undefined;
    const idx = Number(key.text);
    return Number.isInteger(idx) && idx >= 0 && idx < value.length ? value[idx] : undefined;
  }
  if (isObject(value)) return value.get(key);
  if (isSet(value)) return value.has(key) ? key : undefined;
  return undefined;
}

// The constant values `term` can take given `known` (variable name -> values), or null when they cannot
// be resolved. An empty array is a resolution: the term provably takes no value.
function termValues(term, known) {
  if (term === null || term === undefined) return null;
  if (term.kind === 'Var') return known.get(term.name) ?? null;
  if (term.kind === 'Ref') return refValues(term, known);
  return isConstTerm(term) ? [constValue(term)] : null;
}

function refValues(ref, known) {
  let values = termValues(ref.head, known);
  if (values === null) return null;
  for (const segTerm of ref.path) {
    const seg = segOf(segTerm);
    let next;
    if (seg.isConst) {
      next = [];
      for (const value of values) {
        const member = memberAt(value, seg.value);
        if (member !== undefined) next.push(member);
      }
    } else {
      next = [];
      for (const value of values) {
        const members = membersOf(value);
        if (members === null) return null;
        next.push(...members);
      }
    }
    if (next.length > MAX_REF_EXPANSION) return null;
    values = next;
  }
  return values;
}

// ---- body bindings (OPA's orderedVarBindings) ----

// An equality literal: `=` or `:=`, which OPA's local-var rewrite turns into an equality before the
// graph is built, so both bind their variable side for narrowing and origins.
function isEqExpr(lit) {
  return lit.kind === 'Expr' && lit.term?.kind === 'Call'
    && lit.term.target?.kind === 'builtin'
    && (lit.term.target.name === 'eq' || lit.term.target.name === 'assign')
    && lit.term.args.length === 2;
}

function skipsBinding(lit) {
  return lit.negated === true || (lit.with !== undefined && lit.with.length > 0);
}

// The values a `some x in domain` value variable ranges over: the members of the domain's constant values.
function someInValues(domain, known) {
  const values = termValues(domain, known);
  if (values === null) return null;
  const out = [];
  for (const value of values) {
    const members = membersOf(value);
    if (members === null) return null;
    out.push(...members);
  }
  return out.length > MAX_REF_EXPANSION ? null : out;
}

// The variables of `lits` (a body in written order) bound to a finite set of constant values, in
// written order, first binding per variable, each counting only what earlier bindings already resolve.
function orderedVarBindings(lits) {
  const bindings = [];
  const known = new Map();
  lits.forEach(({ lit, index }) => {
    if (skipsBinding(lit)) return;
    let name = null;
    let values = null;
    if (isEqExpr(lit)) {
      const [lhs, rhs] = lit.term.args;
      if (lhs.kind === 'Var') {
        values = termValues(rhs, known);
        if (values !== null) name = lhs.name;
      }
      if (name === null && rhs.kind === 'Var') {
        values = termValues(lhs, known);
        if (values !== null) name = rhs.name;
      }
    } else if (lit.kind === 'SomeIn' && lit.value?.kind === 'Var') {
      values = someInValues(lit.domain, known);
      if (values !== null) name = lit.value.name;
    }
    if (name === null || known.has(name)) return;
    known.set(name, values);
    bindings.push({ index, name, values });
  });
  return bindings;
}

function knownBefore(bindings, index) {
  const known = new Map();
  for (const b of bindings) {
    if (b.index >= index) break;
    known.set(b.name, b.values);
  }
  return known;
}

// The concrete refs `segs` narrows to, replacing each variable segment whose values are known.
function expandRefVars(segs, known) {
  let expanded = [segs];
  for (let i = 1; i < segs.length; i += 1) {
    if (segs[i].isConst) continue;
    const values = termValues(segs[i].node, known);
    if (values === null || values.length === 0) continue;
    if (expanded.length * values.length > MAX_REF_EXPANSION) continue;
    expanded = expanded.flatMap((prefix) => values.map((value) => {
      const next = [...prefix];
      next[i] = { node: null, isConst: true, value, varName: null };
      return next;
    }));
  }
  return expanded;
}


// ---- original body order ----

// OPA builds its graph before safety reorders rule bodies, and its binding analysis reads the body as
// written: a binding whose value is bound only later (`x = xs[_]` before `xs = [...]`) does not narrow.
// This stage runs after safety, so the written order is recovered by re-parsing each module's source and
// matching its literals to the compiled ones by text. A literal safety synthesized (a hoisted equality)
// takes an index just after the literal before it, ahead of the literal it was hoisted for. When a module
// cannot be re-parsed or paired, its literals keep their compiled order.
function assignOrder(rule, origRule, out) {
  const origTexts = (origRule.body ?? []).map((lit) => lit.text);
  const used = new Array(origTexts.length).fill(false);
  const indexOf = new Map();
  let last = -1;
  let synthetics = 0;
  for (const lit of rule.body ?? []) {
    let found = -1;
    for (let j = 0; j < origTexts.length; j += 1) {
      if (!used[j] && origTexts[j] === lit.text) { found = j; break; }
    }
    if (found >= 0) {
      used[found] = true;
      indexOf.set(lit, found);
      last = found;
      synthetics = 0;
    } else {
      synthetics += 1;
      indexOf.set(lit, last + 0.5 + synthetics * 0.001);
    }
  }
  out.set(rule, { indexOf, length: origTexts.length });
}

function bodyOrders(program) {
  const out = new Map();
  for (const mod of program.modules) {
    let reparsed = null;
    try {
      reparsed = parseModule(mod.text, 0);
    } catch {
      reparsed = null;
    }
    if (reparsed === null || reparsed.rules.length !== mod.rules.length) continue;
    mod.rules.forEach((rule, i) => {
      assignOrder(rule, reparsed.rules[i], out);
      let a = rule.else;
      let b = reparsed.rules[i].else;
      while (a !== null && a !== undefined && b !== null && b !== undefined) {
        assignOrder(a, b, out);
        a = a.else;
        b = b.else;
      }
    });
  }
  return out;
}

// The written-order view of a rule's body: its literals sorted by written index, each with that index,
// and the written body length (the head's index).
function orderedBody(rule, orders) {
  const body = rule.body ?? [];
  const entry = orders.get(rule);
  if (entry === undefined) {
    return { lits: body.map((lit, index) => ({ lit, index })), length: body.length };
  }
  const lits = body.map((lit) => ({ lit, index: entry.indexOf.get(lit) ?? 0 }));
  lits.sort((a, b) => a.index - b.index);
  return { lits, length: entry.length };
}

// ---- rules ----

function orderedModules(modules) {
  return modules
    .map((mod, index) => ({ mod, index, file: `module-${index}.rego` }))
    .sort((a, b) => compareStrings(a.file, b.file));
}

// The terms of a rule's head that hold refs and variables for this stage: its arguments, key and value.
// The head's own ref is not among them (OPA's visitor walks a head's name, args, key and value only).
function headTerms(rule) {
  const terms = [];
  if (rule.args) terms.push(...rule.args);
  if (rule.key !== null && rule.key !== undefined) terms.push(rule.key);
  if (rule.value !== null && rule.value !== undefined) terms.push(rule.value);
  return terms;
}

function ruleRecord(rule, mod, modOrder) {
  const pkgSegs = mod.package.path.map(segOf);
  const nameSeg = { node: null, isConst: true, value: rule.ref.head.name, varName: null };
  const full = [HEAD_SEG, ...pkgSegs, nameSeg, ...rule.ref.path.map(segOf)];
  return {
    rule,
    full,
    order: [modOrder, rule.line ?? 0],
    text: segsText('data', full),
    elseChain: [],
    deps: [],
    adj: new Set(),
    causes: null,
  };
}

function collectRecords(program) {
  const records = [];
  const byRule = new Map();
  orderedModules(program.modules).forEach(({ mod }, modOrder) => {
    for (const rule of mod.rules) {
      const base = ruleRecord(rule, mod, modOrder);
      records.push(base);
      byRule.set(rule, base);
      for (let node = rule.else; node !== null && node !== undefined; node = node.else) {
        const rec = ruleRecord(node, mod, modOrder);
        base.elseChain.push(rec);
        records.push(rec);
        byRule.set(node, rec);
      }
    }
  });
  return { records, byRule };
}

// ---- the rules a ref may select (OPA's GetRulesDynamicWithOpts) ----

function nodeRules(node) {
  if (node.rules === null || node.rules === undefined) return [];
  return [...node.rules.rules, ...node.rules.defaults];
}

function refsMayIntersect(a, b, from) {
  for (let i = from; i < a.length && i < b.length; i += 1) {
    if (a[i].isConst && b[i].isConst && !equal(a[i].value, b[i].value)) return false;
  }
  return true;
}

function listRules(tree, byRule, segs) {
  const found = new Set();
  const insertIntersecting = (node, from) => {
    for (const rule of nodeRules(node)) {
      const rec = byRule.get(rule);
      if (rec !== undefined && refsMayIntersect(rec.full, segs, from)) found.add(rec);
    }
  };
  const collectSubtree = (node) => {
    for (const rule of nodeRules(node)) {
      const rec = byRule.get(rule);
      if (rec !== undefined) found.add(rec);
    }
    for (const child of node.children.values()) collectSubtree(child);
  };
  const descend = (node, i) => {
    if (i >= segs.length) {
      collectSubtree(node);
      return;
    }
    const seg = segs[i];
    if (seg.isConst) {
      const child = node.children.get(writtenKey(seg.value));
      if (child === undefined) return;
      insertIntersecting(child, i + 1);
      descend(child, i + 1);
    } else {
      for (const child of node.children.values()) {
        insertIntersecting(child, i + 1);
        descend(child, i + 1);
      }
    }
  };
  descend(tree, 1);
  return [...found];
}

// ---- static or dynamic edges (OPA's refSelectsRule) ----

function varCount(segs, name) {
  return segs.filter((s) => s.varName === name).length;
}

// Whether `segs` selects `target` whatever its variable segments hold. A variable not in `bound` that
// occurs once enumerates every child like a wildcard; a variable segment of the rule's own ref matches
// anything. With `positions` given, collects the segment indexes that must match for the ref to select.
function refSelectsRule(segs, target, bound, positions) {
  let staticEdge = true;
  const ruleFull = target.full;
  for (let i = 1; i < Math.min(segs.length, ruleFull.length); i += 1) {
    if (!ruleFull[i].isConst) continue;
    const seg = segs[i];
    if (seg.varName !== null && !bound.has(seg.varName) && varCount(segs, seg.varName) === 1) continue;
    if (seg.isConst) {
      if (!equal(seg.value, ruleFull[i].value)) return false;
      continue;
    }
    if (positions === null) return false;
    staticEdge = false;
    positions.push(i);
  }
  return staticEdge;
}

// The variables that may have a value when the body literal at written `index` is evaluated: the
// head's, and those of the literals ahead of it in written order.
function varsBefore(rec, index) {
  const vars = new Set();
  const add = (node) => {
    if (node.kind === 'Var') vars.add(node.name);
  };
  vars.add(rec.rule.ref.head.name);
  walk(headTerms(rec.rule), add);
  for (const { lit, index: at } of rec.ordered.lits) {
    if (at < index) walk([lit], add);
  }
  return vars;
}

// ---- variable origins (OPA's varOrigins) ----

function constPrefixSegs(headName, segs) {
  const out = [HEAD_SEG];
  for (const seg of segs) {
    if (!seg.isConst) break;
    out.push(seg);
  }
  return { headName, segs: out };
}

function collectionValue(term, bindings) {
  let cur = term;
  for (let depth = 0; depth <= bindings.size; depth += 1) {
    // A some-in binding stands for an equality with a ref, which is not a collection term.
    if (cur !== null && typeof cur === 'object' && 'someInDomain' in cur) return null;
    if (cur?.kind !== 'Var') break;
    cur = bindings.get(cur.name);
    if (cur === undefined) return null;
  }
  if (cur === null || cur === undefined) return null;
  const value = isConstTerm(cur) ? constValue(cur) : null;
  return value !== null && membersOf(value) !== null ? value : null;
}

// Where the value read through a ref comes from: input, a rule, or a constant collection indexed by a
// non-constant segment.
function refOrigin(headName, segs, headTerm, bindings) {
  if (headName === 'input') return { kind: 'input', ref: constPrefixSegs(headName, segs) };
  if (headName === 'data') return { kind: 'rule', ref: constPrefixSegs(headName, segs) };
  if (segs.length === 1 && !segs[0].isConst) {
    const collection = collectionValue(headTerm, bindings);
    if (collection !== null) return { kind: 'collection', collection };
  }
  return null;
}

// The origin of a `some x in domain` value variable: OPA rewrites it to an equality with the domain
// indexed by a wildcard, so the origin is the domain ref's, or its constant collection's.
function someInOrigin(domain, bindings) {
  if (domain?.kind === 'Ref') {
    const headName = domain.head?.kind === 'Var' ? domain.head.name : null;
    return refOrigin(headName, [...domain.path.map(segOf), HEAD_SEG], domain.head, bindings);
  }
  const collection = collectionValue(domain, bindings);
  return collection !== null ? { kind: 'collection', collection } : null;
}

function termOrigin(term, bindings, outputs, head, depth, bodyLength) {
  if (term === null || term === undefined) return null;
  if (typeof term === 'object' && 'someInDomain' in term) return someInOrigin(term.someInDomain, bindings);
  if (term.kind === 'Var') return varOrigin(term.name, bindings, outputs, head, depth + 1, bodyLength);
  if (term.kind === 'Call' && term.target?.kind === 'builtin') {
    return { kind: 'builtin', builtin: term.target.name };
  }
  if (term.kind === 'Ref') {
    const headName = term.head?.kind === 'Var' ? term.head.name : null;
    return refOrigin(headName, term.path.map(segOf), term.head, bindings);
  }
  return null;
}

function varOrigin(name, bindings, outputs, head, depth, bodyLength) {
  if (depth > bodyLength) return null;
  if (outputs.has(name)) return { kind: 'builtin', builtin: outputs.get(name) };
  if (bindings.has(name)) {
    const origin = termOrigin(bindings.get(name), bindings, outputs, head, depth, bodyLength);
    if (origin !== null) return origin;
  }
  if (head.has(name)) return { kind: head.get(name) };
  return null;
}

// Where the variables in `selSegs`, read at written body index `index` of `rec`, get their values.
function varOrigins(rec, index, selSegs) {
  const bodyLength = rec.ordered.length;
  const bindings = new Map();
  const outputs = new Map();
  for (const { lit, index: at } of rec.ordered.lits) {
    if (at >= index) break;
    if (skipsBinding(lit)) continue;
    if (isEqExpr(lit)) {
      const [lhs, rhs] = lit.term.args;
      if (lhs.kind === 'Var' && !bindings.has(lhs.name)) bindings.set(lhs.name, rhs);
      if (rhs.kind === 'Var' && !bindings.has(rhs.name)) bindings.set(rhs.name, lhs);
    } else if (lit.kind === 'SomeIn' && lit.value?.kind === 'Var' && !bindings.has(lit.value.name)) {
      bindings.set(lit.value.name, { someInDomain: lit.domain });
    } else if (lit.kind === 'Expr' && lit.term?.kind === 'Call' && lit.term.target?.kind === 'builtin') {
      const entry = catalogueEntry(lit.term.target.name);
      const args = lit.term.args;
      if (entry !== undefined && args.length === entry.arity + 1 && args[args.length - 1].kind === 'Var') {
        outputs.set(args[args.length - 1].name, entry.name);
      }
    }
  }

  const head = new Map();
  for (const seg of rec.rule.ref.path) if (seg.kind === 'Var') head.set(seg.name, 'headKey');
  if (rec.rule.key?.kind === 'Var') head.set(rec.rule.key.name, 'headKey');
  for (const arg of rec.rule.args ?? []) if (arg.kind === 'Var') head.set(arg.name, 'headArg');

  const origins = new Map();
  for (const seg of selSegs.slice(1)) {
    if (seg.varName === null) continue;
    const origin = varOrigin(seg.varName, bindings, outputs, head, 0, bodyLength);
    if (origin !== null) origins.set(seg.varName, origin);
  }
  return origins;
}

// ---- the graph ----

function buildDeps(rec, tree, byRule) {
  const bindings = orderedVarBindings(rec.ordered.lits);
  const boundCache = new Map();
  const boundAt = (at) => {
    if (!boundCache.has(at)) boundCache.set(at, varsBefore(rec, at));
    return boundCache.get(at);
  };
  const deps = [];
  const visitRef = (refNode, at) => {
    if (!isDataRef(refNode)) return;
    const segs = refSegs(refNode);
    const hasVar = segs.slice(1).some((s) => !s.isConst);
    if (!hasVar) {
      for (const b of listRules(tree, byRule, segs)) {
        deps.push({ src: refNode, srcSegs: segs, sel: segs, at, bound: null, rule: b, static: true });
      }
      return;
    }
    const bound = boundAt(at);
    const known = knownBefore(bindings, at);
    if (known.size === 0) {
      for (const b of listRules(tree, byRule, segs)) {
        deps.push({
          src: refNode, srcSegs: segs, sel: segs, at, bound, rule: b,
          static: refSelectsRule(segs, b, bound, null),
        });
      }
      return;
    }
    const expanded = expandRefVars(segs, known);
    const sel = expanded.length === 1 ? expanded[0] : segs;
    for (const e of expanded) {
      for (const b of listRules(tree, byRule, e)) {
        deps.push({
          src: refNode, srcSegs: segs, sel, at, bound, rule: b,
          static: refSelectsRule(sel, b, bound, null),
        });
      }
    }
  };
  for (const { lit, index } of rec.ordered.lits) {
    walk([lit], (node) => {
      if (node.kind === 'Ref') visitRef(node, index);
    });
  }
  walk(headTerms(rec.rule), (node) => {
    if (node.kind === 'Ref') visitRef(node, rec.ordered.length);
  });
  return deps;
}

function buildGraph(records, tree, byRule) {
  for (const rec of records) {
    rec.deps = buildDeps(rec, tree, byRule);
    for (const dep of rec.deps) {
      rec.adj.add(dep.rule);
      for (const node of dep.rule.elseChain) rec.adj.add(node);
    }
    if (!rec.deps.some((d) => !d.static)) continue;
    const staticRules = new Set(rec.deps.filter((d) => d.static).map((d) => d.rule));
    const refs = [];
    for (const dep of rec.deps) {
      if (staticRules.has(dep.rule)) continue;
      if (refs.length === 0 || refs[refs.length - 1].src !== dep.src) {
        refs.push({
          src: dep.src, srcSegs: dep.srcSegs, sel: dep.sel, at: dep.at, bound: dep.bound, rules: [],
        });
      }
      refs[refs.length - 1].rules.push(dep.rule);
    }
    for (const ref of refs) ref.origins = varOrigins(rec, ref.at, ref.sel);
    const causes = new Map();
    for (let i = refs.length - 1; i >= 0; i -= 1) {
      for (const b of refs[i].rules) {
        causes.set(b, refs[i]);
        for (const node of b.elseChain) causes.set(node, refs[i]);
      }
    }
    rec.causes = causes;
  }
}

function causeOf(rec, target) {
  return rec.causes === null ? null : (rec.causes.get(target) ?? null);
}

function byOrder(a, b) {
  return a.order[0] - b.order[0] || a.order[1] - b.order[1];
}

function edgesOf(rec) {
  return [...rec.adj].sort(byOrder);
}

function staticEdgesOf(rec) {
  return edgesOf(rec).filter((target) => causeOf(rec, target) === null);
}

// A path from `start` back to itself along `edges`, or null (OPA's util.DFSPath).
function dfsPath(start, edges) {
  const path = [start];
  const visited = new Set();
  const dfs = (x) => {
    for (const y of edges(x)) {
      if (y === start) {
        path.push(y);
        return true;
      }
      if (!visited.has(y)) {
        visited.add(y);
        path.push(y);
        if (dfs(y)) return true;
        path.pop();
      }
    }
    return false;
  };
  return dfs(start) ? path : null;
}

function isStaticPath(path) {
  for (let i = 1; i < path.length; i += 1) {
    if (causeOf(path[i - 1], path[i]) !== null) return false;
  }
  return true;
}

// ---- the cause of a dynamic edge ----

function segEqual(a, b) {
  if (a.isConst && b.isConst) return equal(a.value, b.value);
  if (a.node === null || b.node === null) return false;
  return compareTerms(a.node, b.node) === 0;
}

// The terms of the (truncated) ref at `positions` paired with the values the target's ref needs there,
// once per term. A term needing two values cannot select the target: no conditions.
function causeConditions(refSegsTrunc, target, positions) {
  const conds = [];
  for (const pos of positions) {
    const seg = refSegsTrunc[pos];
    const value = target.full[pos].value;
    const existing = conds.find((c) => segEqual(c.seg, seg));
    if (existing === undefined) conds.push({ pos, seg, value });
    else if (!equal(existing.value, value)) return null;
  }
  return conds;
}

function typeAdmits(type, kind) {
  if (type.kind === kind) return true;
  if (type.kind === 'any') return type.of.length === 0 || type.of.some((t) => typeAdmits(t, kind));
  return false;
}

function builtinMayReturn(name, value) {
  const entry = catalogueEntry(name);
  if (entry === undefined) return true;
  let kind = null;
  if (value === null) kind = 'null';
  else if (value === true || value === false) kind = 'boolean';
  else if (isNumber(value)) kind = 'number';
  else if (typeof value === 'string') kind = 'string';
  if (kind === null) return true;
  return typeAdmits(entry.decl.result, kind);
}

// A condition on a variable that cannot hold its value: one from a collection that does not hold it, or
// one computed by a builtin whose result type rules it out.
function hasUncheckedCondition(edge, conds) {
  for (const cond of conds) {
    const seg = edge.srcSegs[cond.pos];
    if (seg.varName === null) continue;
    const origin = edge.origins.get(seg.varName);
    if (origin === undefined) continue;
    if (origin.kind === 'collection') {
      const members = membersOf(origin.collection) ?? [];
      if (!members.some((m) => equal(m, cond.value))) return true;
    } else if (origin.kind === 'builtin') {
      if (!builtinMayReturn(origin.builtin, cond.value)) return true;
    }
  }
  return false;
}

function originNote(edge, rec, cond) {
  const seg = edge.srcSegs[cond.pos];
  if (seg.node?.kind === 'Ref') {
    return isDataRef(seg.node) ? "rule values aren't known at compile time" : '';
  }
  if (seg.varName === null) return '';
  const origin = edge.origins.get(seg.varName);
  if (origin === undefined) return '';
  const term = termText(seg.node);
  switch (origin.kind) {
    case 'input': return `${term} comes from ${segsText('input', origin.ref.segs)}`;
    case 'rule': return `${term} comes from rule ${segsText('data', origin.ref.segs)}, whose value isn't known at compile time`;
    case 'collection': {
      const members = membersOf(origin.collection) ?? [];
      return members.length > MAX_ORIGIN_MEMBERS
        ? `${term} is one of ${members.length} values`
        : `${term} is one of ${textOf(origin.collection)}`;
    }
    case 'builtin': return `${term} is computed by ${origin.builtin}`;
    case 'headKey': return `${term} is a key of ${rec.text}`;
    case 'headArg': return `${term} is an argument of ${rec.text}`;
    default: return '';
  }
}

// The first dynamic edge on `path`, described: the ref that may close the cycle and, where short enough,
// the values its terms need for that.
function dynamicCause(path) {
  for (let i = 1; i < path.length; i += 1) {
    const edge = causeOf(path[i - 1], path[i]);
    if (edge === null) continue;
    const target = path[i];
    // Past the target's length, the ref only reads from the rule's value.
    const trunc = edge.srcSegs.slice(0, Math.min(edge.srcSegs.length, target.full.length));
    let out = ` (${segsText('data', trunc)}`;
    if (i > 1) out += ` in ${path[i - 1].text}`;
    const positions = [];
    refSelectsRule(edge.sel, target, edge.bound, positions);
    const conds = causeConditions(trunc, target, positions);
    if (conds === null || conds.length === 0 || conds.length > MAX_CAUSE_CONDITIONS
      || hasUncheckedCondition(edge, conds)) {
      out += ` could refer to ${target.text})`;
    } else {
      out += ` refers to ${target.text}`;
      conds.forEach((cond, j) => {
        out += `${j === 0 ? ' if ' : ' and '}${termText(cond.seg.node)} is ${textOf(cond.value)}`;
        const note = originNote(edge, path[i - 1], cond);
        if (note !== '') out += ` (${note})`;
      });
      out += ')';
    }
    return out;
  }
  return '';
}

// ---- the stage ----

function checkSelfPath(rec, errors) {
  let path = dfsPath(rec, edgesOf);
  if (path === null) return;
  let kind = 'is recursive';
  let cause = '';
  if (!isStaticPath(path)) {
    // The search above may have found a dynamic cycle ahead of a static one.
    const staticPath = dfsPath(rec, staticEdgesOf);
    if (staticPath !== null) {
      path = staticPath;
    } else {
      kind = 'may be recursive';
      cause = dynamicCause(path);
    }
  }
  errors.push({
    code: CODES.recursion,
    message: `rule ${rec.text} ${kind}: ${path.map((p) => p.text).join(' -> ')}${cause}`,
  });
}

/**
 * The `recursion` compile stage: every rule that depends on itself, directly or through other rules,
 * reported with `rego_recursion_error`, in OPA's rule-tree order.
 */
export function checkRecursion(program) {
  if (program.tree === null || program.tree === undefined) return;
  const { records, byRule } = collectRecords(program);
  const orders = bodyOrders(program);
  for (const rec of records) rec.ordered = orderedBody(rec.rule, orders);
  buildGraph(records, program.tree, byRule);
  const errors = [];
  const depthFirst = (node) => {
    const recs = nodeRules(node).map((rule) => byRule.get(rule)).filter((r) => r !== undefined).sort(byOrder);
    for (const rec of recs) {
      checkSelfPath(rec, errors);
      for (const nodeRec of rec.elseChain) checkSelfPath(nodeRec, errors);
    }
    const children = [...node.children.values()].sort((a, b) => compare(a.key, b.key));
    for (const child of children) depthFirst(child);
  };
  depthFirst(program.tree);
  if (errors.length > 0) throw compileErrors(errors);
}

defineStage('recursion', checkRecursion);

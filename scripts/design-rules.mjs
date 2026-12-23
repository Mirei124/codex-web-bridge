import ts from "typescript";
import postcss from "postcss";
import colorNames from "color-name";

const uiPath = "apps/web/src/workbench/components/ui/";
const tokensPath = "apps/web/src/workbench/tokens.css";
const nativeControls = new Set(["button", "select", "input", "textarea"]);
const commonControls = new Set([
  "Button",
  "IconButton",
  "Input",
  "Textarea",
  "SelectTrigger",
  "SelectContent",
  "SelectItem",
  "DropdownMenuTrigger",
  "DropdownMenuContent",
  "DropdownMenuItem",
  "DialogContent",
  "TabsTrigger",
  "Badge",
]);
const cssColorProperty = /(?:color|background|border|outline|shadow|fill|stroke|decoration|gradient)/i;
const pixelProperty =
  /^(?:min|max)?(?:width|height)$|^(?:margin|padding|inset)(?:Block|Inline|Top|Right|Bottom|Left|Start|End)*$|^(?:gap|rowGap|columnGap|top|right|bottom|left|fontSize|letterSpacing|wordSpacing|flexBasis|border.*(?:Width|Radius)|outlineWidth|outlineOffset|textIndent)$/i;
const appearanceStyle =
  /^(?:color|background.*|border.*|outline.*|boxShadow|font.*|lineHeight|letterSpacing|textShadow|opacity|(?:min|max)?height|padding.*|fill|stroke.*)$/i;
const colorFunctions = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(([^)]*)\)/gi;
const hexColors = /(?<![\w#-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![\w-])/gi;
const pixels = /(?<![\w.-])-?(?:\d+(?:\.\d+)?|\.\d+)px\b/gi;
const namedColors = new RegExp("(?<![\\w-])(?:" + Object.keys(colorNames).join("|") + ")(?![\\w-])", "gi");
const paletteUtility =
  /^(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|outline|shadow|fill|stroke|decoration|accent|caret|from|via|to|divide|placeholder)-(?:(?:black|white)(?:\/\d+)?|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+(?:\/\d+)?)$/;
const appearanceUtility =
  /^(?:bg-|rounded(?:$|-)|border(?:$|-)|ring(?:$|-)|outline(?:$|-)|shadow(?:$|-)|font-|leading-|tracking-|h-|min-h-|max-h-|size-|p[trblxyse]?-|opacity-|fill-|stroke-|text-(?!left$|center$|right$|justify$|start$|end$|wrap$|nowrap$|balance$|pretty$|ellipsis$|clip$)|decoration-)/;
const cssMask = (value) =>
  value.replace(
    /\/\*[\s\S]*?\*\/|url\((?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\.|[^"'\\)])*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi,
    (part) => " ".repeat(part.length),
  );
const normalize = (value) => value.replace(/\s+/g, " ").trim();
const compact = (value) => normalize(value).replace(/\s*([,>+~])\s*/g, "$1");
const matchAll = (value, expression) => [...value.matchAll(expression)];
const location = (source, offset) => source.slice(0, offset).split("\n").length;

function findingsInValue(value, { colors = true, named = false, dimensions = true } = {}) {
  const result = [];
  if (colors) {
    for (const match of [
      ...matchAll(value, hexColors),
      ...matchAll(value, colorFunctions).filter((match) => !/^(?:from\s+)?var\(/i.test(match[1].trim())),
      ...(named ? matchAll(value, namedColors) : []),
    ])
      result.push({ rule: "literal-color", value: compact(match[0]).toLowerCase(), offset: match.index });
  }
  if (dimensions)
    for (const match of matchAll(value, pixels))
      if (Number.parseFloat(match[0]) !== 0)
        result.push({ rule: "literal-pixel", value: match[0].toLowerCase(), offset: match.index });
  return result;
}

function utilityName(token) {
  // A colon inside an arbitrary value/property is not a Tailwind variant separator.
  let depth = 0,
    start = 0;
  for (let index = 0; index < token.length; index++) {
    if (token[index] === "[") depth++;
    if (token[index] === "]") depth--;
    if (token[index] === ":" && depth === 0) start = index + 1;
  }
  return token.slice(start).replace(/^!|!$/g, "");
}

function utilityFindings(text, appearance) {
  const result = [];
  for (const token of text.matchAll(/\S+/g)) {
    const utility = utilityName(token[0]);
    if (token[0].includes("[") && token[0].includes("]")) {
      const colorUtility =
        /^(?:bg|text|border|ring|outline|shadow|fill|stroke|decoration|accent|caret|from|via|to)/.test(utility) ||
        (utility.startsWith("[") && cssColorProperty.test(utility.slice(1).split(":")[0]));
      const raw = cssMask(token[0].replaceAll("_", " "));
      for (const finding of findingsInValue(raw, { colors: false }))
        result.push({ ...finding, context: token[0], offset: token.index + finding.offset });
      const utilityOffset = token[0].lastIndexOf(utility);
      for (const finding of findingsInValue(cssMask(utility.replaceAll("_", " ")), {
        colors: colorUtility,
        named: colorUtility,
        dimensions: false,
      }))
        result.push({ ...finding, context: utility, offset: token.index + utilityOffset + finding.offset });
    }
    if (paletteUtility.test(utility))
      result.push({ rule: "literal-color", value: utility, context: utility, offset: token.index });
    const arbitraryAppearance =
      utility.startsWith("[") &&
      appearanceStyle.test(
        utility
          .slice(1)
          .split(":")[0]
          .replace(/-([a-z])/g, (_, c) => c.toUpperCase()),
      );
    if (appearance && (appearanceUtility.test(utility) || arbitraryAppearance))
      result.push({ rule: "control-appearance", value: utility, context: utility, offset: token.index });
  }
  return result;
}

function cssScope(node) {
  const parents = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "rule") parents.unshift(compact(parent.selector));
    if (parent.type === "atrule") parents.unshift(`@${parent.name} ${compact(parent.params)}`);
  }
  return parents.join(" > ");
}

function scanCss(path, source) {
  const issues = [];
  const root = postcss.parse(source, { from: path });
  const tokenFile = path === tokensPath;
  const module = path.endsWith(".module.css");
  const add = (rule, value, scope, offset) => issues.push({ rule, value, scope, line: location(source, offset) });
  const scanValue = (value, scope, start, named) => {
    for (const finding of findingsInValue(cssMask(value), { named }))
      add(finding.rule, finding.value, scope, start + finding.offset);
  };
  if (
    module &&
    !(
      root.first?.type === "comment" &&
      /(?:animation|pseudo[- ]?element|third[- ]party|动画|伪元素|第三方)/i.test(root.first.text)
    )
  )
    add("module-reason", "module.css requires a leading reason (animation, pseudo-element, third-party)", "", 0);
  root.walkDecls((decl) => {
    const scope = cssScope(decl) + " / " + decl.prop;
    const start = decl.source.start.offset;
    const tokenDefinition =
      tokenFile &&
      decl.prop.startsWith("--") &&
      decl.parent.parent === root &&
      ((decl.parent.type === "rule" && [":root", ":root.dark"].includes(decl.parent.selector)) ||
        (decl.parent.type === "atrule" && decl.parent.name === "theme"));
    if (!module && !tokenDefinition)
      add("global-style", compact(decl.value) + (decl.important ? " !important" : ""), scope, start);
    if (!tokenDefinition) {
      const value = decl.raws.value?.raw ?? decl.value;
      scanValue(value, scope, start + decl.prop.length + decl.raws.between.length, cssColorProperty.test(decl.prop));
    }
  });
  root.walkAtRules((rule) => {
    const scope = cssScope(rule) + " / @" + rule.name;
    const start = rule.source.start.offset;
    const tokenTheme = tokenFile && rule.name === "theme";
    if (!module && !tokenTheme && !rule.nodes) add("global-style", compact(rule.params), scope, start);
    if (rule.name === "apply") {
      for (const finding of utilityFindings(rule.params, false))
        add(
          finding.rule,
          finding.value,
          scope,
          start + 1 + rule.name.length + (rule.raws.afterName ?? "").length + finding.offset,
        );
    } else if (!tokenTheme) {
      scanValue(rule.params, scope, start + 1 + rule.name.length + (rule.raws.afterName ?? "").length, false);
    }
  });
  return issues;
}

function nameText(node) {
  return node && (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node))
    ? node.text
    : undefined;
}

function jsxTag(node) {
  return ts.isJsxElement(node)
    ? node.openingElement.tagName.getText()
    : ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
      ? node.tagName.getText()
      : undefined;
}

function syntaxScope(node) {
  const parts = [];
  for (let current = node; current; current = current.parent) {
    const tag = jsxTag(current);
    if (tag && !ts.isJsxOpeningElement(current)) parts.unshift(tag);
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isClassDeclaration(current) ||
      ts.isMethodDeclaration(current) ||
      ts.isVariableDeclaration(current) ||
      ts.isPropertyAssignment(current)
    )
      if (nameText(current.name)) parts.unshift(nameText(current.name));
  }
  return parts.join(" > ");
}

function classDefinition(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isCallExpression(parent) && /^(?:cva|cn|clsx|twMerge)$/.test(parent.expression.getText())) return true;
    if (ts.isVariableDeclaration(parent)) return /class(?:es|Name)?|variant|styles?/i.test(nameText(parent.name) ?? "");
    if (ts.isStatement(parent)) return false;
  }
  return false;
}

function scanScript(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const inUi = path.startsWith(uiPath);
  const controls = new Set(commonControls);
  const icons = new Set();
  const styled = new Map();
  const classAttributes = [];
  const usedClassLiterals = new Set();
  const variables = new Map();
  const issues = [];
  const add = (rule, value, node, offset = 0, scope = syntaxScope(node), occurrence = node.getStart(file) + offset) =>
    issues.push({
      rule,
      value,
      scope,
      line: file.getLineAndCharacterOfPosition(node.getStart(file) + offset).line + 1,
      position: node.getStart(file) + offset,
      occurrence,
    });
  const collect = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === "lucide-react"
    ) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) icons.add(item.name.text);
    }
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      /(?:^|\/)components\/ui\//.test(node.moduleSpecifier.text)
    ) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings))
        for (const element of bindings.elements) controls.add(element.name.text);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const key = node.name.text;
      const entries = variables.get(key) ?? [];
      entries.push(node);
      variables.set(key, entries);
      if (/\bCSSProperties\b/.test(node.type?.getText(file) ?? "")) styled.set(node, false);
    }
    if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(file);
      if (name === "style")
        styled.set(node.initializer, !inUi && controls.has(node.parent.parent.tagName.getText(file)));
      if (name === "className") classAttributes.push(node);
    }
    if (ts.isPropertyAssignment(node) && nameText(node.name) === "style") styled.set(node.initializer, false);
    ts.forEachChild(node, collect);
  };
  collect(file);
  const checkValue = (node, value, named, dimensions = true) => {
    for (const finding of findingsInValue(cssMask(value), { named, dimensions }))
      add(finding.rule, finding.value, node, finding.offset + 1);
  };
  const checkClass = (literal, value, tag, anchor = literal) => {
    for (const finding of utilityFindings(value, !inUi && controls.has(tag))) {
      const occurrence = literal.getStart(file) + finding.offset + 1;
      add(
        finding.rule,
        finding.value,
        anchor,
        anchor === literal ? finding.offset + 1 : 0,
        syntaxScope(anchor) + " / " + finding.context,
        occurrence,
      );
    }
  };
  const localInitializer = (identifier) => {
    const declarations = variables.get(identifier.text);
    return declarations?.length === 1 ? declarations[0].initializer : undefined;
  };
  function literalBranches(node, inspect, seen = new Set()) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (
      ts.isStringLiteralLike(node) ||
      ts.isNumericLiteral(node) ||
      (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand))
    ) {
      inspect(node);
    } else if (ts.isIdentifier(node)) {
      literalBranches(localInitializer(node), inspect, seen);
    } else if (ts.isConditionalExpression(node)) {
      literalBranches(node.whenTrue, inspect, seen);
      literalBranches(node.whenFalse, inspect, seen);
    } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      literalBranches(node.expression, inspect, seen);
    } else if (
      ts.isBinaryExpression(node) &&
      [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(
        node.operatorToken.kind,
      )
    ) {
      literalBranches(node.left, inspect, seen);
      literalBranches(node.right, inspect, seen);
    } else if (ts.isTemplateExpression(node)) {
      inspect(node.head);
      for (const span of node.templateSpans) inspect(span.literal);
    }
  }
  const visitedStyles = new Map();
  function scanStyle(node, appearance) {
    const visited = visitedStyles.get(node) ?? new Set();
    if (visited.has(appearance)) return;
    visited.add(appearance);
    visitedStyles.set(node, visited);
    if (ts.isIdentifier(node)) {
      const initializer = localInitializer(node);
      if (initializer) scanStyle(initializer, appearance);
      return;
    }
    if (ts.isPropertyAssignment(node)) {
      const property = nameText(node.name) ?? "";
      if (appearance && appearanceStyle.test(property)) add("control-appearance", property, node);
      literalBranches(node.initializer, (value) => {
        if (ts.isNumericLiteral(value) || ts.isPrefixUnaryExpression(value)) {
          if (pixelProperty.test(property) && Number(value.getText(file)) !== 0)
            add("literal-pixel", value.getText(file), value);
        } else checkValue(value, value.text, cssColorProperty.test(property));
      });
      return;
    }
    ts.forEachChild(node, (child) => scanStyle(child, appearance));
  }
  for (const [node, appearance] of styled) scanStyle(node, appearance);
  // Resolve direct class attributes and local aliases. This avoids treating strings in unrelated UI copy as utilities.
  for (const attribute of classAttributes) {
    const tag = attribute.parent.parent.tagName.getText(file);
    const seen = new Set();
    const scanClass = (node, sourceNode = node) => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (
        ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)
      ) {
        usedClassLiterals.add(node);
        checkClass(node, node.text, tag, sourceNode);
      } else if (ts.isIdentifier(node)) {
        scanClass(localInitializer(node), sourceNode === node ? node : sourceNode);
      } else if (ts.isPropertyAssignment(node)) {
        if (ts.isStringLiteral(node.name)) scanClass(node.name, sourceNode === node ? node.name : sourceNode);
        scanClass(node.initializer, sourceNode === node ? node.initializer : sourceNode);
      } else if (ts.isCallExpression(node)) {
        for (const arg of node.arguments) scanClass(arg, sourceNode === node ? arg : sourceNode);
      } else if (ts.isConditionalExpression(node)) {
        scanClass(node.whenTrue, sourceNode === node ? node.whenTrue : sourceNode);
        scanClass(node.whenFalse, sourceNode === node ? node.whenFalse : sourceNode);
      } else {
        ts.forEachChild(node, (child) => scanClass(child, sourceNode === node ? child : sourceNode));
      }
    };
    scanClass(attribute.initializer);
  }
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "setProperty" &&
      /\.style$/.test(node.expression.expression.getText(file)) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const [property, value] = node.arguments;
      literalBranches(value, (literal) => {
        if (ts.isStringLiteralLike(literal)) checkValue(literal, literal.text, cssColorProperty.test(property.text));
      });
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file);
      if (!inUi && nativeControls.has(tag)) add("native-control", tag, node);
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) continue;
        const property = attribute.name.getText(file);
        if (!((icons.has(tag) && property === "size") || (tag === "svg" && /^(width|height)$/.test(property))))
          continue;
        const value = attribute.initializer;
        literalBranches(value && ts.isJsxExpression(value) ? value.expression : value, (literal) => {
          if (/^\d+(?:\.\d+)?$/.test(literal.text ?? "") && Number(literal.text) !== 0)
            add("literal-pixel", literal.text, literal);
        });
      }
    }
    if (
      ts.isCallExpression(node) &&
      !inUi &&
      /(?:^|\.)createElement$/.test(node.expression.getText(file)) &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0]) &&
      nativeControls.has(node.arguments[0].text)
    )
      add("native-control", node.arguments[0].text, node);
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const value = node.text;
      let attribute;
      let property;
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (ts.isJsxAttribute(parent)) {
          attribute = parent;
          break;
        }
        if (ts.isPropertyAssignment(parent) && !property) property = nameText(parent.name);
        if (ts.isStatement(parent) || (ts.isJsxExpression(parent) && ts.isJsxElement(parent.parent))) break;
      }
      if (attribute?.name.getText(file) === "className") {
        // Already inspected in context above.
      } else if (!attribute && property === "className") {
        checkClass(node, value, "");
      } else if (attribute && /^(?:fill|stroke|color|stopColor|backgroundColor)$/.test(attribute.name.getText(file))) {
        checkValue(node, value, true);
      } else if (!attribute && property && cssColorProperty.test(property)) {
        checkValue(node, value, true);
      } else if (!attribute && !ts.isJsxExpression(node.parent) && !visitedStyles.has(node)) {
        // Standalone color values and literal utility strings in TS (e.g. variant maps), not prose or JSX text.
        if (
          /^#[0-9a-f]{3,8}$/i.test(value) ||
          /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(value) ||
          /^-?(?:\d+(?:\.\d+)?|\.\d+)px$/i.test(value)
        )
          checkValue(node, value, false);
        if (
          !usedClassLiterals.has(node) &&
          (!/\s/.test(value.trim()) || classDefinition(node)) &&
          value
            .trim()
            .split(/\s+/)
            .every((token) => /^[\w!:[\]()./#%+,-]+$/.test(token)) &&
          /\[|(?:^|\s)(?:bg|text|border|ring|fill|stroke)-/.test(value)
        )
          checkClass(node, value, "");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  // A value may be reached as both a style binding and a direct color attribute.
  return [...new Map(issues.map((issue) => [JSON.stringify(issue), issue])).values()];
}

export function designSource(path) {
  return (
    path === "apps/web/tailwind.css" ||
    (/^apps\/web\/src\/.+\.(?:tsx?|jsx?|css)$/.test(path) &&
      !/\.(?:test|spec|stories)\.[^.]+$|\.d\.ts$|\/(?:__tests__|__fixtures__|__mocks__)\/|(?:^|[/-])test-(?:bridge|fixture|setup)\.[^.]+$/.test(
        path,
      ))
  );
}

export function scanDesign(path, source) {
  return path.endsWith(".css") ? scanCss(path, source) : scanScript(path, source);
}

import { parse } from "acorn";
// Interpret literal string concatenation only. This never executes source JavaScript.
export function observedRoute(scripts, prefix, variables = {}) {
  for (const code of scripts) {
    let ast;
    try {
      ast = parse(code, { ecmaVersion: "latest" });
    } catch {
      continue;
    }
    function value(n) {
      if (n?.type === "Literal") return n.value;
      if (n?.type === "Identifier" && Object.hasOwn(variables, n.name))
        return variables[n.name];
      if (n?.type === "BinaryExpression" && n.operator === "+")
        return value(n.left) + value(n.right);
      if (
        n?.type === "CallExpression" &&
        n.callee.type === "MemberExpression" &&
        n.callee.property.name === "data" &&
        n.arguments[0]?.type === "Literal" &&
        Object.hasOwn(variables, "data." + n.arguments[0].value)
      )
        return variables["data." + n.arguments[0].value];
      throw new Error();
    }
    const candidates = [];
    function walk(n, parent) {
      if (!n || typeof n !== "object") return;
      if (
        n.type === "BinaryExpression" &&
        parent?.type !== "BinaryExpression"
      ) {
        try {
          const v = value(n);
          if (typeof v === "string" && v.startsWith(prefix)) candidates.push(v);
        } catch {}
      }
      for (const v of Object.values(n))
        if (Array.isArray(v)) for (const child of v) walk(child, n);
        else if (v && typeof v === "object") walk(v, n);
    }
    walk(ast);
    if (candidates.length) return candidates[0];
  }
  return null;
}

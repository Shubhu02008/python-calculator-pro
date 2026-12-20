/* Browser-side graph sampling for Advanced Maths Studio.
 * Expressions are parsed once and compiled once; no graph samples are sent to the API.
 */
(() => {
  "use strict";
  const math = window.math;
  if (!math || typeof math.parse !== "function") {
    const unavailable = () => { throw new Error("The local graphing library did not load. Refresh the page and try again."); };
    window.GanakGraphEngine = { sampleFunction: unavailable, sampleRelation: unavailable, sampleInequality: unavailable, sampleSurface: unavailable, detectParameters: () => [] };
    return;
  }

  const FUNCTIONS = new Set([
    "abs", "acos", "acosh", "asin", "asinh", "atan", "atanh", "atan2",
    "cbrt", "ceil", "cos", "cosh", "cot", "csc", "exp", "floor", "log", "log10",
    "log2", "ln", "degrees", "radians", "cosec", "factorial", "max", "min", "mod", "pow", "round", "sec", "sign", "sin",
    "sinh", "sqrt", "tan", "tanh"
  ]);
  const CONSTANTS = new Set(["pi", "e", "tau", "phi"]);
  const ALLOWED_NODE_TYPES = [
    "isOperatorNode", "isFunctionNode", "isConstantNode",
    "isSymbolNode", "isParenthesisNode"
  ];

  function compileSafe(expression, variables) {
    if (typeof expression !== "string" || !expression.trim()) {
      throw new Error("Enter a mathematical expression.");
    }
    if (expression.length > 1000) throw new Error("Graph expressions are limited to 1,000 characters.");
    let tree;
    try {
      tree = math.parse(expression.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-"));
    } catch (error) {
      throw new Error(error.message || "Invalid mathematical expression.");
    }
    let nodeCount = 0;
    tree.traverse((node) => {
      nodeCount += 1;
      if (nodeCount > 300) throw new Error("This graph expression is too complex to sample.");
      if (node.isAssignmentNode || node.isFunctionAssignmentNode ||
          node.isAccessorNode || node.isIndexNode || node.isArrayNode ||
          node.isObjectNode || node.isBlockNode || node.isRangeNode ||
          node.isConditionalNode || node.isRelationalNode) {
        throw new Error("This graph accepts mathematical expressions only; assignments and property access are not supported.");
      }
      if (node.isSymbolNode) {
        const name = node.name.toLowerCase();
        if (!variables.has(name) && !FUNCTIONS.has(name) && !CONSTANTS.has(name)) {
          throw new Error('Unknown symbol "' + node.name + '". Use x, y, t, θ, constants, or supported parameters.');
        }
      }
      if (node.isFunctionNode &&
          (!node.fn || !node.fn.isSymbolNode || !FUNCTIONS.has(node.fn.name.toLowerCase()))) {
        throw new Error("This function is not supported by the graphing engine.");
      }
      if (!ALLOWED_NODE_TYPES.some((type) => node[type])) {
        throw new Error("This expression contains an unsupported mathematical operation.");
      }
    });
    return tree.compile();
  }

  function createScope() {
    return {
      log: (value, base = 10) => Math.log(value) / Math.log(base),
      ln: (value) => Math.log(value),
      radians: (value) => value * Math.PI / 180,
      degrees: (value) => value * 180 / Math.PI,
      cosec: (value) => 1 / Math.sin(value),
      factorial: (value) => {
        if (!Number.isInteger(value) || value < 0 || value > 170) throw new Error("Factorial is outside the supported range.");
        let result = 1;
        for (let i = 2; i <= value; i += 1) result *= i;
        return result;
      }
    };
  }

  function detectParameters(expressions) {
    const found = new Set();
    for (const expression of expressions || []) {
      if (typeof expression !== "string" || !expression.trim() || expression.length > 1000) continue;
      let tree;
      try { tree = math.parse(expression); } catch (_) { continue; }
      tree.traverse((node) => {
        if (!node.isSymbolNode) return;
        const name = node.name;
        const normalized = name.toLowerCase();
        if (normalized === "x" || normalized === "y" ||
            FUNCTIONS.has(normalized) || CONSTANTS.has(normalized)) return;
        if (/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) found.add(name);
      });
    }
    return Array.from(found).sort();
  }

  function finiteValue(compiled, scope) {
    try {
      const value = compiled.evaluate(scope);
      const number = typeof value === "number" ? value : Number(value);
      return Number.isFinite(number) ? number : null;
    } catch (_) {
      return null;
    }
  }

  function sampleFunction(expression, xMin, xMax, points = 801) {
    if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMin >= xMax) {
      throw new Error("The graph's minimum must be smaller than its maximum.");
    }
    if (!Number.isInteger(points) || points < 2 || points > 2000) {
      throw new Error("Choose between 2 and 2,000 graph samples.");
    }
    const compiled = compileSafe(expression, new Set(["x"]));
    const samples = [];
    const scope = createScope();
    for (let index = 0; index < points; index += 1) {
      const x = xMin + (xMax - xMin) * index / (points - 1);
      scope.x = x;
      samples.push({ x, y: finiteValue(compiled, scope) });
    }
    return samples;
  }

  function sampleRelation(relation, view, gridSize = 100) {
    if (!Number.isInteger(gridSize) || gridSize < 20 || gridSize > 150) {
      throw new Error("Choose a contour grid between 20 and 150.");
    }
    const normalized = String(relation)
      .replace(/²/g, "^2").replace(/³/g, "^3")
      .replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/");
    const parts = normalized.split("=");
    if (parts.length > 2 || !parts[0].trim() || (parts.length === 2 && !parts[1].trim())) {
      throw new Error("Enter one implicit equation, such as x^2 + y^2 = 9.");
    }
    const expression = parts.length === 2
      ? "(" + parts[0] + ")-(" + parts[1] + ")"
      : parts[0];
    const compiled = compileSafe(expression, new Set(["x", "y"]));
    const count = gridSize + 1;
    const xs = Array.from({ length: count }, (_, i) => view.xmin + (view.xmax - view.xmin) * i / gridSize);
    const ys = Array.from({ length: count }, (_, i) => view.ymin + (view.ymax - view.ymin) * i / gridSize);
    const scope = createScope();
    const values = Array.from({ length: count }, (_, j) =>
      Array.from({ length: count }, (_, i) => {
        scope.x = xs[i]; scope.y = ys[j];
        return finiteValue(compiled, scope);
      })
    );
    const segments = [];
    const interpolate = (a, b, va, vb) => {
      const denominator = va - vb;
      const t = Math.abs(denominator) < 1e-15 ? 0.5 : Math.max(0, Math.min(1, va / denominator));
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    };
    for (let j = 0; j < gridSize; j += 1) {
      for (let i = 0; i < gridSize; i += 1) {
        const corners = [
          { x: xs[i], y: ys[j], v: values[j][i] },
          { x: xs[i + 1], y: ys[j], v: values[j][i + 1] },
          { x: xs[i + 1], y: ys[j + 1], v: values[j + 1][i + 1] },
          { x: xs[i], y: ys[j + 1], v: values[j + 1][i] }
        ];
        if (corners.some((point) => point.v === null)) continue;
        const edges = [[0,1],[1,2],[2,3],[3,0]];
        const crossings = [];
        for (const [a, b] of edges) {
          const first = corners[a], second = corners[b];
          if ((first.v < 0 && second.v >= 0) || (first.v >= 0 && second.v < 0)) {
            crossings.push(interpolate(first, second, first.v, second.v));
          }
        }
        if (crossings.length === 2) {
          segments.push({ x1: crossings[0].x, y1: crossings[0].y, x2: crossings[1].x, y2: crossings[1].y });
        } else if (crossings.length === 4) {
          segments.push({ x1: crossings[0].x, y1: crossings[0].y, x2: crossings[1].x, y2: crossings[1].y });
          segments.push({ x1: crossings[2].x, y1: crossings[2].y, x2: crossings[3].x, y2: crossings[3].y });
        }
      }
    }
    return segments;
  }


  function sampleInequality(relation, view, gridSize = 60) {
    if (!Number.isInteger(gridSize) || gridSize < 20 || gridSize > 100) {
      throw new Error("Choose an inequality grid between 20 and 100.");
    }
    const normalized = String(relation).replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/");
    const match = /^(.*?)(<=|>=|<|>)(.*)$/.exec(normalized);
    if (!match || !match[1].trim() || !match[3].trim()) {
      throw new Error("Enter an inequality such as y <= x^2 or x^2 + y^2 < 9.");
    }
    const left = match[1].trim(), operator = match[2], right = match[3].trim();
    const residual = "(" + left + ")-(" + right + ")";
    const compiled = compileSafe(residual, new Set(["x", "y"]));
    const dx = (view.xmax - view.xmin) / gridSize;
    const dy = (view.ymax - view.ymin) / gridSize;
    const scope = createScope(), cells = [];
    for (let row = 0; row < gridSize; row += 1) {
      const y1 = view.ymin + row * dy, y2 = y1 + dy;
      for (let column = 0; column < gridSize; column += 1) {
        const x1 = view.xmin + column * dx, x2 = x1 + dx;
        scope.x = (x1 + x2) / 2;
        scope.y = (y1 + y2) / 2;
        const value = finiteValue(compiled, scope);
        if (value === null) continue;
        const inside = operator === "<" ? value < 0 :
          operator === "<=" ? value <= 0 :
          operator === ">" ? value > 0 : value >= 0;
        if (inside) cells.push({ x1, x2, y1, y2 });
      }
    }
    return { cells, boundary: sampleRelation(left + "=" + right, view, gridSize) };
  }


  function sampleSurface(expression, bounds, gridSize = 35) {
    if (!Number.isInteger(gridSize) || gridSize < 8 || gridSize > 60) throw new Error("Choose a 3D surface grid between 8 and 60.");
    if (!bounds || ![bounds.xmin, bounds.xmax, bounds.ymin, bounds.ymax].every(Number.isFinite) || bounds.xmin >= bounds.xmax || bounds.ymin >= bounds.ymax) throw new Error("3D axis ranges must be finite and have increasing bounds.");
    const compiled = compileSafe(expression, new Set(["x", "y"])), scope = createScope(), rows = [];
    for (let row = 0; row <= gridSize; row += 1) {
      const y = bounds.ymin + (bounds.ymax - bounds.ymin) * row / gridSize, points = [];
      for (let column = 0; column <= gridSize; column += 1) {
        const x = bounds.xmin + (bounds.xmax - bounds.xmin) * column / gridSize;
        scope.x = x; scope.y = y;
        points.push({ x, y, z: finiteValue(compiled, scope) });
      }
      rows.push(points);
    }
    return rows;
  }

  window.GanakGraphEngine = Object.freeze({ sampleFunction, sampleRelation, sampleInequality, sampleSurface, detectParameters });
})();

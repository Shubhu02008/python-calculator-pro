import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  let graphRequests = 0;
  const graphExpressions = [];
  const relationRequests = [];
  await page.route("**/api/v1/graph/sample", async (route) => {
    graphRequests += 1;
    const body = route.request().postDataJSON();
    graphExpressions.push(body.expression);
    const count = Math.min(body.points || 101, 801);
    const points = Array.from({ length: count }, (_, i) => {
      const x = body.x_min + (body.x_max - body.x_min) * i / (count - 1);
      let y;
      if (body.expression.includes("sin")) y = Math.sin(x);
      else if (body.expression.includes("cos")) y = Math.cos(x);
      else y = x * x;
      return { x, y };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ points }) });
  });

  await page.route("**/api/v1/graph/relation", async route => {
    relationRequests.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ segments: [
      { x1: -2, y1: 0, x2: 2, y2: 0 }, { x1: 0, y1: -2, x2: 0, y2: 2 }
    ] }) });
  });

  await page.route("**/api/v1/algebra", async route => {
    const body = route.request().postDataJSON();
    const values = { simplify: "4*x", factor: "(x - 3)*(x - 2)", expand: "x**2 - x - 6" };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ operation: body.operation, expression: body.expression, result: values[body.operation] }) });
  });

  await page.route("**/api/v1/calculus", async route => {
    const body = route.request().postDataJSON();
    const results = { derivative: "2*x", integral: "x^3/3", definite_integral: "1/3", limit: "1" };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ operation: body.operation, expression: body.expression, result: results[body.operation] }) });
  });

  let surfaceRequests = 0;
  await page.route("**/api/v1/graph/surface", async route => {
    surfaceRequests += 1;
    const rows = Array.from({ length: 3 }, (_, j) => Array.from({ length: 3 }, (_, i) => ({ x: i - 1, y: j - 1, z: (i - 1) ** 2 + (j - 1) ** 2 })));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ rows }) });
  });

  await page.route("**/api/v1/statistics", async route => {
    const body = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ operation: body.operation, count: body.values.length, result: 3 }) });
  });
  await page.route("**/api/v1/calculate", async route => {
    const body = route.request().postDataJSON();
    if (body.expression === "sin(radians(30))") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        result: 0.5, exact_fraction: "1/2", approximation: "0.5"
      }) });
    } else {
      assert.equal(body.expression, "tan(radians(60))", "degree-mode tan 60 should be converted to radians before the API request");
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
        result: 1.7320508075688772, exact_fraction: null, approximation: "1.732"
      }) });
    }
  });
  await page.route("**/api/v1/probability", async route => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ operation: "simple", result: 1 / 3 }) });
  });

  await page.route("**/api/v1/equations/solve", async route => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "solved", solutions: [{ real: 2, imaginary: 0 }, { real: -2, imaginary: 0 }], message: null }) });
  });

  await page.goto("http://127.0.0.1:8000/studio.html");
  try { await page.locator("#graph-status").getByText(/Plotted 2 function\(s\)/).waitFor({ timeout: 5000 }); } catch (error) { throw new Error(`Initial plot failed. Status: ${await page.locator("#graph-status").innerText()}; page errors: ${pageErrors.join(" | ")}; ${error.message}`); }
  assert.equal(graphRequests, 0, "function graph samples should be evaluated locally without API requests");
  assert.ok(await page.evaluate(() => Boolean(window.GanakGraphEngine)), "the browser graph engine should be available");
  assert.deepEqual(await page.evaluate(() => window.GanakGraphEngine.detectParameters(["a*x^2 + sin(x)", "b*cos(x) + a", "pi + e + sqrt(4)"])), ["a", "b"], "free symbols should be detected while variables, constants, and function names are ignored");

  const localGraphChecks = await page.evaluate(() => {
    const samples = window.GanakGraphEngine.sampleFunction("sin(x)", 0, Math.PI, 3);
    const circle = window.GanakGraphEngine.sampleRelation("x^2+y^2=1", { xmin: -2, xmax: 2, ymin: -2, ymax: 2 }, 40);
    const compatibleMath = window.GanakGraphEngine.sampleFunction("log(100)+ln(e)+radians(180)", 0, 1, 2)[0].y;
    let unsafeRejected = false;
    try { window.GanakGraphEngine.sampleFunction("x.constructor", -1, 1, 3); } catch { unsafeRejected = true; }
    let oversizedRejected = false;
    try { window.GanakGraphEngine.sampleFunction("x+".repeat(600)+"1", -1, 1, 3); } catch { oversizedRejected = true; }
    return { samples, circleSegments: circle.length, unsafeRejected, oversizedRejected, compatibleMath };
  });
  assert.ok(Math.abs(localGraphChecks.samples[1].y - 1) < 1e-10, "browser sampling should calculate mathematical values correctly");
  assert.ok(localGraphChecks.circleSegments > 30, "browser contour sampling should plot an implicit circle");
  assert.ok(Math.abs(localGraphChecks.compatibleMath - (3 + Math.PI)) < 1e-10, "browser graphing should preserve base-10 log and degree/radian helper semantics");
  assert.equal(localGraphChecks.unsafeRejected, true, "the expression compiler should reject property access");
  assert.equal(localGraphChecks.oversizedRejected, true, "the expression compiler should bound input length");
  const surfaceCheck = await page.evaluate(() => window.GanakGraphEngine.sampleSurface("x^2+y^2", { xmin: -2, xmax: 2, ymin: -2, ymax: 2 }, 12));
  assert.equal(surfaceCheck.length, 13, "surface sampling should return grid rows");
  assert.equal(surfaceCheck[0].length, 13, "surface sampling should return grid columns");
  assert.equal(surfaceCheck[6][6].z, 0, "surface sampling should evaluate the centre point");
  const inequalityCheck = await page.evaluate(() => window.GanakGraphEngine.sampleInequality("x^2+y^2<=1", { xmin: -2, xmax: 2, ymin: -2, ymax: 2 }, 40));
  assert.ok(inequalityCheck.cells.length > 100 && inequalityCheck.boundary.length > 20, "inequality sampling should return a shaded region and its boundary");


  assert.equal(await page.locator("#graph path").count(), 2, "both default function curves should render");
  const initialParameterizedPath = await page.locator("#graph path").first().getAttribute("d");
  await page.locator('#parameters [data-param-slider]').first().evaluate(el => { el.value = "2"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.locator("#graph-status").getByText(/Plotted 2 function\(s\)/).waitFor({ timeout: 5000 });
  const updatedParameterizedPath = await page.locator("#graph path").first().getAttribute("d");
  assert.notEqual(updatedParameterizedPath, initialParameterizedPath, "changing a parameter slider should update the locally evaluated curve");

  await page.locator("#graph-mode").selectOption("inequality");
  await page.locator(".function-row").nth(1).locator(".remove").click();
  await page.locator(".function-row").first().locator("input").fill("x^2+y^2<=9");
  await page.locator("#plot").click();
  await page.locator("#graph-status").getByText(/Plotted 1 inequality region/).waitFor({ timeout: 5000 });
  assert.equal(await page.locator("#graph path[fill-opacity]").count(), 1, "inequality plots should render a shaded region");
  await page.locator("#graph-mode").selectOption("cartesian");
  await page.locator(".function-row").first().locator("input").fill("x^2");
  await page.locator("#plot").click();
  await page.getByRole("button", { name: "+ Add function" }).click();
  await page.locator(".function-row").nth(2).locator("input").fill("cos(x)");
  await page.locator("#plot").click();
  await page.locator("#graph-status").getByText(/Plotted 3 function\(s\)/).waitFor({ timeout: 5000 });
  assert.equal(await page.locator("#graph path").count(), 3, "adding a function should render a third curve");

  await page.locator("#xmin").fill("10");
  await page.locator("#xmax").fill("-10");
  await page.locator("#plot").click();
  await page.getByText(/minimum must be smaller/).waitFor({ timeout: 2000 });

  await page.getByRole("button", { name: /Spreadsheet/ }).click();
  await page.locator('#sheet-table [data-r="0"][data-c="0"]').fill("=SUM(A1:A501)");
  await page.locator('#sheet-table [data-r="0"][data-c="0"]').dispatchEvent("change");
  await page.getByText(/Formula error: A formula range is limited to 500 cells/).waitFor({ timeout: 2000 });
  await page.locator('#sheet-table [data-r="0"][data-c="0"]').fill("");
  await page.locator('#sheet-table [data-r="0"][data-c="0"]').dispatchEvent("change");

  assert.equal(await page.locator("#sheet-table tbody tr").count(), 12);
  assert.equal(await page.locator("#x-col").inputValue(), "0");
  assert.equal(await page.locator("#y-col").inputValue(), "1", "spreadsheet Y column should default to B");

  await page.locator('#sheet-table [data-r="0"][data-c="0"]').fill("1");
  await page.locator('#sheet-table [data-r="0"][data-c="1"]').fill("2");
  await page.locator('#sheet-table [data-r="1"][data-c="0"]').fill("3");
  await page.locator('#sheet-table [data-r="1"][data-c="1"]').fill("=A2+1");
  await page.locator('#sheet-table [data-r="0"][data-c="2"]').fill("=SUM(A1:B2)");
  await page.locator('#sheet-table [data-r="0"][data-c="2"]').dispatchEvent("change");
  await page.getByText("Cell C1 = 10").waitFor({ timeout: 2000 });
  assert.equal(await page.locator('#sheet-table [data-result-for="1,1"]').innerText(), "4", "formula cell should show its evaluated value");
  assert.equal(await page.locator('#sheet-table [data-result-for="0,2"]').innerText(), "10", "range formula should show its evaluated value");
  await page.locator('#sheet-table [data-r="0"][data-c="3"]').fill("=D1");
  await page.locator('#sheet-table [data-r="0"][data-c="3"]').dispatchEvent("change");
  await page.getByText(/Formula error: Circular reference/).waitFor({ timeout: 2000 });
  await page.getByRole("button", { name: "Plot selected columns" }).click();
  await page.locator("#sheet-status").getByText(/Plotted 2 numeric data pairs/).waitFor({ timeout: 2000 });
  assert.equal(await page.locator("#sheet-chart path").count(), 1, "spreadsheet points should render as a curve");
  await page.locator('#sheet-table [data-r="2"][data-c="0"]').fill("5");
  await page.locator('#sheet-table [data-r="2"][data-c="1"]').fill("8");
  await page.locator("#regression-mode").selectOption("linear");
  await page.getByRole("button", { name: "Plot selected columns" }).click();
  await page.getByText(/Linear regression:.*R² =/).waitFor({ timeout: 2000 });
  assert.equal(await page.locator("#sheet-chart path").count(), 2, "linear regression should overlay a fitted line");
  await page.locator("#regression-mode").selectOption("quadratic");
  await page.getByRole("button", { name: "Plot selected columns" }).click();
  await page.getByText(/Quadratic regression:.*R² =/).waitFor({ timeout: 2000 });

  await page.locator("#import-data").setInputFiles({ name: "sample.csv", mimeType: "text/csv", buffer: Buffer.from(["x,y","1,2","3,4",""].join(String.fromCharCode(10))) });
  await page.getByText(/Imported 2 data rows and 2 columns/).waitFor({ timeout: 2000 });
  assert.equal(await page.locator('#sheet-table [data-head="0"]').inputValue(), "x");
  assert.equal(await page.locator('#sheet-table [data-r="0"][data-c="0"]').inputValue(), "1");
  assert.equal(await page.locator('#sheet-table [data-r="1"][data-c="1"]').inputValue(), "4");
  await page.locator("#send-sheet-to-graph").click();
  await page.locator("#graph-status").getByText(/linked spreadsheet series/).waitFor({ timeout: 3000 });
  assert.ok(await page.locator("#graph-legend").getByText("Sheet: x vs y").isVisible(), "spreadsheet data should appear in the graph legend");
  assert.ok(await page.locator("#graph path").count() >= 3, "linked spreadsheet data should be rendered with graph functions");

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.locator("#sheet-table").isVisible(), "spreadsheet should remain visible on a mobile viewport");
  await page.locator(".tab[data-view='graph']").click();
  await page.locator("#reset-view").click();
  await page.locator("#graph-mode").selectOption("parametric");
  await page.locator(".function-row").nth(2).locator(".remove").click();
  await page.locator(".function-row").nth(1).locator(".remove").click();
  await page.locator(".function-row input").first().fill("cos(x)"+String.fromCharCode(59)+"sin(x)");
  await page.locator("#plot").click();
  try { await page.getByText(/Plotted 1 parametric curve/).waitFor({ timeout: 3000 }); } catch { throw new Error("Parametric plot failed: "+await page.locator("#graph-status").innerText()); }
  await page.locator("#graph-mode").selectOption("polar");
  await page.locator(".function-row input").first().fill("1");
  await page.locator("#plot").click();
  await page.getByText(/Plotted 1 polar curve/).waitFor({ timeout: 3000 });
  await page.locator("#graph-mode").selectOption("cartesian");
  await page.locator(".function-row input").first().fill("y^2=18*x");
  await page.locator("#plot").click();
  await page.getByText(/Plotted 1 function/).waitFor({ timeout: 3000 });
  assert.equal(relationRequests.length, 0, "Studio implicit graphing should not call the graph relation API");
  await page.locator(".function-row input").first().fill("x^2=4");
  await page.locator("#plot").click();
  await page.getByText(/Plotted 1 function/).waitFor({ timeout: 3000 });
  assert.equal(graphRequests, 0, "single-variable equation graphs should also remain browser-local");
  await page.locator("#graph-mode").selectOption("implicit");
  await page.locator(".function-row input").first().fill("x^2+y^2=25");
  await page.locator("#plot").click();
  await page.getByText(/Plotted 1 implicit relation/).waitFor({ timeout: 3000 });
  assert.equal(await page.locator("#graph path").count(), 1, "implicit relation should render disconnected contour segments");
  await page.locator(".tab[data-view='cas']").click();
  await page.locator("#cas-operation").selectOption("derivative");
  await page.locator("#cas-expression").fill("x^2");
  await page.locator("#cas-run").click();
  await page.locator("#cas-result-value").waitFor({ timeout: 2000 });
  assert.equal(await page.locator("#cas-result-value").innerText(), "2*x", "CAS derivative result should render in the result field");
  await page.locator("#cas-operation").selectOption("factor");
  await page.locator("#cas-expression").fill("x^2-5*x+6");
  await page.locator("#cas-run").click();
  await page.locator("#cas-result-value").getByText(/\(x - 3\)\*\(x - 2\)/).waitFor({ timeout: 2000 });
  await page.locator("#cas-operation").selectOption("solve_equation");
  await page.locator("#cas-expression").fill("x^2=4");
  await page.locator("#cas-run").click();
  await page.locator("#cas-result-value").getByText(/x1 = 2/).waitFor({ timeout: 2000 });
  await page.locator("#cas-operation").selectOption("definite_integral");
  await page.locator("#cas-expression").fill("x^2");
  await page.locator("#cas-lower").fill("0");
  await page.locator("#cas-upper").fill("1");
  await page.locator("#cas-run").click();
  await page.locator("#cas-result-value").waitFor({ timeout: 2000 });
  assert.equal(await page.locator("#cas-result-value").innerText(), "1/3", "CAS definite-integral result should render in the result field");
  await page.locator(".tab[data-view='geometry']").click();
  await page.locator("#geometry-tool").selectOption("point");
  await page.locator("#geometry-canvas").click({ position: { x: 80, y: 80 } });
  await page.getByText(/Point A added/).waitFor({ timeout: 2000 });
  await page.locator("#geometry-tool").selectOption("segment");
  await page.locator("#geometry-canvas").click({ position: { x: 120, y: 120 } });
  await page.locator("#geometry-canvas").click({ position: { x: 220, y: 160 } });
  await page.getByText("Segment constructed.").waitFor({ timeout: 2000 });
  assert.equal(await page.locator('#geometry-canvas line[stroke="#69a4ff"]').count(), 1, "segment construction should render");
  await page.locator("#geometry-tool").selectOption("distance");
  await page.locator('#geometry-canvas [data-point-index="0"]').click();
  await page.locator('#geometry-canvas [data-point-index="1"]').click();
  await page.getByText(/Distance = .* units/).waitFor({ timeout: 2000 });
  await page.locator("#geometry-tool").selectOption("midpoint");
  await page.locator('#geometry-canvas [data-point-index="0"]').click();
  await page.locator('#geometry-canvas [data-point-index="1"]').click();
  await page.getByText("Midpoint D created.").waitFor({ timeout: 2000 });
  await page.locator("#geometry-tool").selectOption("intersection");
  await page.locator('#geometry-canvas [data-point-index="0"]').click();
  await page.locator('#geometry-canvas [data-point-index="1"]').click();
  await page.locator('#geometry-canvas [data-point-index="2"]').click();
  await page.locator("#geometry-canvas").click({ position: { x: 300, y: 80 } });
  await page.getByText(/Intersection F created/).waitFor({ timeout: 2000 });
  const intersectionBeforeMove = await page.locator('#geometry-canvas [data-point-index="5"]').getAttribute("cx");
  const movingPoint = await page.locator('#geometry-canvas [data-point-index="4"]').boundingBox();
  await page.locator("#geometry-tool").selectOption("move");
  await page.mouse.move(movingPoint.x + movingPoint.width / 2, movingPoint.y + movingPoint.height / 2);
  await page.mouse.down();
  await page.mouse.move(movingPoint.x + movingPoint.width / 2 + 45, movingPoint.y + movingPoint.height / 2 + 25, { steps: 4 });
  await page.mouse.up();
  const intersectionAfterMove = await page.locator('#geometry-canvas [data-point-index="5"]').getAttribute("cx");
  assert.notEqual(intersectionAfterMove, intersectionBeforeMove, "derived line intersections should update when a defining point moves");

  await page.locator("#geometry-tool").selectOption("perpendicular_bisector");
  await page.locator('#geometry-canvas [data-point-index="0"]').click();
  await page.locator('#geometry-canvas [data-point-index="1"]').click();
  await page.getByText("Perpendicular bisector constructed.").waitFor({ timeout: 2000 });
  assert.equal(await page.locator('#geometry-canvas line[stroke="#52d6a5"]').count(), 1, "perpendicular bisector should render");
  await page.locator("#geometry-tool").selectOption("parallel_line");
  await page.locator('#geometry-canvas [data-point-index="0"]').click();
  await page.locator('#geometry-canvas [data-point-index="1"]').click();
  await page.locator('#geometry-canvas [data-point-index="2"]').click();
  await page.getByText("Parallel line constructed.").waitFor({ timeout: 2000 });
  await page.locator("#geometry-tool").selectOption("perpendicular_line");
  await page.locator('#geometry-canvas [data-point-index="0"]').click();
  await page.locator('#geometry-canvas [data-point-index="1"]').click();
  await page.locator('#geometry-canvas [data-point-index="2"]').click();
  await page.getByText("Perpendicular line constructed.").waitFor({ timeout: 2000 });
  await page.locator(".tab[data-view='surface']").click();
  await page.locator("#surface-plot").click();
  await page.getByText(/Rendered a 36 × 36 local surface grid. No API request was needed/).waitFor({ timeout: 3000 });
  assert.equal(surfaceRequests, 0, "3D surface sampling should not call the backend API");
  assert.ok(await page.locator("#surface-canvas path").count() >= 3, "3D wireframe should render rows and columns");
  const originalSurfacePath = await page.locator("#surface-canvas path").first().getAttribute("d");
  await page.locator("#surface-yaw").evaluate(el => { el.value = "90"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const rotatedSurfacePath = await page.locator("#surface-canvas path").first().getAttribute("d");
  assert.notEqual(rotatedSurfacePath, originalSurfacePath, "rotation should change the projected surface");
  await page.locator("#surface-reset-view").click();
  await page.locator(".tab[data-view='stats']").click();
  await page.locator("#stats-values").fill("1 2 3");
  await page.locator("#stats-run").click();
  await page.getByText("Statistic calculated.").waitFor({ timeout: 2000 });
  assert.equal(await page.locator("#stats-result .stat").nth(1).locator("strong").innerText(), "3", "statistics result should render in its result card");
  await page.locator("#probability-run").click();
  await page.locator("#probability-status").getByText("Calculation complete.", { exact: true }).waitFor({ timeout: 2000 });
  await page.locator("#probability-result > .stat > strong").waitFor({ timeout: 2000 });
  assert.equal(await page.locator("#probability-result > .stat > strong").innerText(), "0.3333333333333333", "probability result should render in the primary result field");

  await page.locator(".tab[data-view='calculator']").click();
  await page.evaluate(() => localStorage.removeItem("ganak-math-studio-workspace-v1"));
  await page.locator("#studio-calc-expression").fill("sqrt(81)");
  await page.waitForFunction(() => {
    const saved = localStorage.getItem("ganak-math-studio-workspace-v1");
    return saved && JSON.parse(saved).calculator.expression === "sqrt(81)";
  }, null, { timeout: 4000 });
  const autosavedWorkspace = await page.evaluate(() => JSON.parse(localStorage.getItem("ganak-math-studio-workspace-v1")));
  assert.equal(autosavedWorkspace.calculator.expression, "sqrt(81)", "workspace edits should be saved locally without manual download");
  await page.locator(".tab[data-view='graph']").click();
  await page.locator("#graph-mode").selectOption("inequality");
  await page.locator(".function-row").first().locator("input").fill("x^2+y^2<=9");
  await page.locator("#plot").click();
  await page.locator("#graph-status").getByText(/Plotted 1 inequality region/).waitFor({ timeout: 5000 });
  const workspaceDownloadPromise = page.waitForEvent("download");
  await page.locator("#save-workspace").click();
  const workspaceDownload = await workspaceDownloadPromise;
  assert.equal(workspaceDownload.suggestedFilename(), "math-studio-workspace.json");
  const workspacePath = await workspaceDownload.path();
  await page.locator("#load-workspace").setInputFiles(workspacePath);
  await page.locator("#workspace-status").getByText("Workspace loaded successfully.", { exact: true }).waitFor({ timeout: 3000 });
  assert.equal(await page.locator("#graph-mode").inputValue(), "inequality", "saved inequality mode should survive workspace export and import");
  assert.ok(await page.locator("#graph-legend").getByText("Sheet: x vs y").isVisible(), "linked spreadsheet data should survive workspace export and import");
  await page.addInitScript(() => { window.CALCULATOR_API_BASE_URL = "http://127.0.0.1:8000"; });
  await page.route("**/healthz", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "ok" }) }));
  await page.route("**/api/v1/capabilities", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ unit_dimensions: [] }) }));
  let bmiPayload = null;
  await page.route("**/api/v1/health/bmi", async route => {
    bmiPayload = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ bmi: 22.86, category: "Normal weight" }) });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("http://127.0.0.1:8000/index.html");
  await page.locator("#start-calculating").click();
  await page.locator('#sidebar [data-tool="Scientific Calculator"]').click();
  await page.locator('[name="expression"]').fill("sin 30");
  await page.locator('.tool-form button[type="submit"]').click();
  await page.locator(".result-primary-value").getByText("0.5", { exact: true }).waitFor({ timeout: 3000 });
  assert.ok(await page.locator(".result-value-row").filter({ has: page.getByText("exact fraction", { exact: true }) }).getByText("1/2", { exact: true }).count(), "scientific result should expose its exact fraction");
  assert.ok(await page.locator(".result-value-row").filter({ has: page.getByText("approximation", { exact: true }) }).getByText("0.5", { exact: true }).count(), "scientific result should expose its decimal approximation");
  await page.locator('[name="expression"]').fill("tan 60");
  await page.locator('.tool-form button[type="submit"]').click();
  await page.getByText("√3", { exact: true }).waitFor({ timeout: 3000 });
  assert.ok(await page.locator(".result-value-row").filter({ has: page.getByText("exact value", { exact: true }) }).getByText("√3", { exact: true }).count(), "tan 60 should show its exact radical value");
  await page.locator('#sidebar [data-tool="Advanced Maths Studio"]').click();
  assert.equal(await page.locator("#workspace-title").innerText(), "Advanced Maths Studio");
  assert.ok(await page.locator("#sidebar").isVisible(), "calculator sidebar should remain visible when Studio opens");
  assert.ok(await page.getByTitle("Advanced Maths Studio").isVisible(), "Studio should be embedded in the calculator workspace");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.locator("#sidebar .tool-nav").isVisible(), "mobile calculator navigation should remain visible while Studio is open");
  assert.equal(await page.locator("#sidebar .tool-nav").evaluate(el => getComputedStyle(el).overflowX), "auto", "mobile calculator navigation should remain horizontally scrollable");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('#sidebar [data-tool="Equations"]').click();
  await page.locator('[name="equation_mode"]').selectOption("quadratic");
  await page.locator('[name="equation"]').fill("y^2=18*x");
  await page.locator('.tool-form button[type="submit"]').click();
  await page.getByText("Parabola / relation graph", { exact: true }).waitFor({ timeout: 3000 });
  assert.ok(relationRequests.some(request => request.relation === "y^2=18*x"), "equation solver should request the full parabola relation instead of sampling y as zero");
  await page.locator('[name="equation"]').fill("x^2 - 5x + 6 = 0");
  await page.locator('.tool-form button[type="submit"]').click();
  await page.getByText("x = 2 or x = -2", { exact: true }).waitFor({ timeout: 3000 });
  await page.locator('#sidebar [data-tool="BMI Calculator"]').click();
  await page.locator('[name="height_unit"]').selectOption("imperial");
  assert.ok(await page.locator('[name="height_feet"]').isVisible(), "feet field should appear in imperial mode");
  assert.ok(await page.locator('[name="height_inches"]').isVisible(), "inches field should appear in imperial mode");
  await page.locator('[name="height_feet"]').fill("5");
  await page.locator('[name="height_inches"]').fill("9");
  await page.locator('.tool-form button[type="submit"]').click();
  await page.waitForFunction(() => window.__bmiRequestCaptured === true, null, { timeout: 3000 }).catch(() => {});
  assert.ok(bmiPayload, "BMI request should be sent");
  assert.ok(Math.abs(bmiPayload.height_m - 1.7526) < 1e-10, "5 ft 9 in should convert to 1.7526 metres");
  await page.locator('[name="height_inches"]').fill("12");
  await page.locator('.tool-form button[type="submit"]').click();
  await page.getByText("Enter a non-negative feet value and inches from 0 to less than 12.", { exact: true }).waitFor({ timeout: 2000 });
  assert.ok(Math.abs(bmiPayload.height_m - 1.7526) < 1e-10, "invalid inch values must not overwrite the valid BMI request");
  await page.locator('[name="height_unit"]').selectOption("metric");
  assert.ok(await page.locator('[name="height_cm"]').isVisible(), "centimetre height input should return when switching back");
  assert.ok(await page.locator('[name="height_feet"]').isHidden(), "feet input should hide in metric mode");
  await page.locator('[name="height_cm"]').fill("175");
  await page.locator('.tool-form button[type="submit"]').click();
  assert.ok(Math.abs(bmiPayload.height_m - 1.75) < 1e-10, "175 cm should convert to 1.75 metres for the BMI API");
  console.log("Advanced Math Studio browser smoke tests passed.");
} finally {
  await browser.close();
}

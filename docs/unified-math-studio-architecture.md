# Unified Math Studio: Architecture and Delivery Plan

## Product direction

Advanced Math Studio is the foundation for replacing the current Graphing Calculator, not a permanent separate calculator. The target is a connected mathematics workspace with capabilities comparable to the public GeoGebra Calculator Suite, implemented with original code, interface, and branding.

## Current baseline

- The main calculator uses a Python API and a custom SVG graph renderer.
- `graphing.py` safely samples explicit functions and implicit relations.
- `api.py` exposes graph sampling and has existing symbolic calculus, equation solving, matrix, statistics, and probability capabilities.
- `frontend/studio.html` contains the integrated Advanced Maths Studio: Cartesian/parametric/polar/implicit graphing, a formula-enabled spreadsheet with CSV import and regression, symbolic calculus and equation solving, dynamic geometry, 3D surface plotting, statistics and probability, plus workspace save/load.
- The Studio spreadsheet supports a bounded formula subset with cell references, ranges, and cycle detection; it is not a full spreadsheet application. Graph expressions and spreadsheet cells are not yet linked through one shared math document.

## Architecture principles

1. **One graphing experience:** consolidate the current Graphing Calculator and Studio graph workflow into one user-facing experience. Avoid maintaining two competing graph implementations.
2. **Shared math document:** expressions, variables, sliders, data ranges, geometry objects, and view settings should have stable IDs and explicit dependencies.
3. **Separate calculation from rendering:** Python API services validate/evaluate supported math; a dedicated frontend renderer owns interaction, coordinate transforms, overlays, and accessibility.
4. **Safe execution:** never use Python `eval`/ `exec` for user expressions. Validate all API inputs and bound sample counts, execution time, and data sizes.
5. **Exactness is explicit:** preserve exact symbolic results where supported; label numerical approximations and sampled estimates.
6. **Mobile-first interactions:** provide touch pan/zoom, usable controls, keyboard support, and a responsive layout.
7. **Regression-first delivery:** keep the existing calculator usable while the replacement is developed behind reviewed changes. Verify the deployed site after each release.

## Delivery milestones

### M1 — Interactive graphing foundation
- Multiple explicit functions in one coordinate plane.
- Pan and zoom, range controls, reset view, and responsive/touch input.
- Keep undefined regions discontinuous rather than joining across them.
- Clear loading, API error, and empty-result states.
- Function-value table and CSV export.
- Browser tests for graph controls and API error handling.

### M2 — Graph analysis and expression objects

**Implemented in the current working branch:** an x-coordinate trace readout with interpolated values for each plotted curve, plus sample-based candidate detection for roots, local extrema, and pairwise intersections. Results are explicitly approximate and limited to the current sampled viewport. These tools do not yet provide symbolic proofs or guarantee detection of tangential roots.
- Trace/cursor readout and function value at a chosen x.
- Numerical root, intersection, and extrema candidates with clear approximation labels.
- Sliders and parameter dependencies.
- Parametric and polar functions, implicit relations, and sampled inequality shading are implemented in the browser graph engine.
- Shared graph state between the existing calculator route and Studio.

### M3 — Sliders and linked expressions

**Parameter sliders implemented:** expressions can reference named parameters such as `a` and `b`; sliders substitute their current numeric values and automatically replot after changes. The Studio detects free symbols in valid graph expressions and creates missing sliders automatically (up to eight total). Parameters range from -10 to 10 in 0.1 steps, remain local to the Studio session, and are included in saved workspaces.

### M3 — Symbolic mathematics integration
- Existing SymPy-backed calculus and equation-solving operations remain available.
- Simplification, factorization, and expansion are now available through the safe `/api/v1/algebra` endpoint and Studio CAS.
- The parser rejects arbitrary Python code, attribute access, and unsupported AST operations.
- Symbolic results can be copied into graph expressions; direct shared document objects remain future work.

### M4 — Spreadsheet engine
- Cell/range model, formulas, cell references, dependency graph, recalculation, and formula complexity limits (1,000 characters, 300 tokens, 64 dependency levels, 500 cells per range).
- Import/export CSV, numeric summaries, regression, and charts.
- Selected spreadsheet columns can be added as data series to the graph; these linked series are stored with the same workspace document and survive export/import. This is a lightweight bridge, not a fully dependency-aware live spreadsheet/graph object model.
- Local browser autosave preserves the full workspace between visits on the same device.
- Guard against cyclic references and excessive recalculation.

### M5 — Dynamic geometry
- Points, lines, segments, circles, polygons, live derived midpoints and line intersections, measurements, transformations.
- Dependency-aware constructions and constraint handling.
- Accessible selection and touch manipulation.

### M6 — 3D and advanced tools
- 3D surfaces and parametric objects, spatial geometry, and advanced probability tools.
- Performance budgets, low-performance mode, and device/browser compatibility checks.

## Graph interaction and sampling

The Studio graph supports pointer-drag panning, wheel/trackpad zoom, trace, and numerical feature estimates. Function and relation samples are evaluated locally in the browser with a restricted Math.js AST compiler; the Python graph endpoints remain available to other API clients.

## Current implementation notes

- Browser-local graph sampling supports Cartesian, parametric, polar, implicit, inequality, and 3D surface plots. Surface sampling uses a bounded 8–60 grid and no longer depends on the suspended backend API.
- The API enforces a 64 KB Content-Length request-body cap, 15-second general and 30-second expensive-route response deadlines, a 120-request/minute general client limit, and a separate 20-request/minute limit for symbolic, matrix, equation-solving, and surface routes. These in-memory limits are per running API process.
- Free symbols in graph expressions are detected and surfaced as parameter sliders.
- Studio CAS supports calculus, equation solving, simplify, factor, and expand operations; optional MathLive visual input supplements the plain-text field.
- Symbolic and graph expression parsers enforce input-size and complexity bounds.
- The spreadsheet has a bounded formula language with cell references, ranges, circular-reference detection, expression/token/dependency/range limits, local autosave, and a one-way selected-column graph link. It is not yet a fully dependency-aware shared math document.
- Geometry, browser-local 3D surface plotting, statistics, probability, CSV import/export, spreadsheet-to-graph linking, and local workspace autosave are included; the application is not yet a complete GeoGebra replacement.

## Verification status and remaining work

- JavaScript syntax checks for the Studio and graph engine pass; the browser smoke-test file parses successfully.
- The static site deployment for the latest frontend commit is live.
- The Python test suite and Playwright browser suite have not been executed in this session because the available runtime cannot reach GitHub to clone the repository.
- The Render API service is currently suspended by its account owner. Backend-dependent calculators and the new API protections cannot be exercised until that service is resumed.
- Full visual inspection on a real browser/device, performance profiling on mobile, and API end-to-end tests remain outstanding.

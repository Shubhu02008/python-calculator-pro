"""HTTP API adapter for Ganak Calculator.

Run locally with:
    python -m pip install -r requirements-api.txt
    uvicorn api:app --reload

The API delegates calculations to engine.py. It never evaluates Python code
from requests and does not expose the implementation modules as file endpoints.
"""

import asyncio
import math
import os
import threading
import time
from decimal import Decimal, InvalidOperation
from typing import Literal

import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictFloat, StrictInt, field_validator

from matrix_engine import calculate_matrix, interpret_matrix_instruction
from matrix_learning import generate_matrix_practice, check_matrix_answer
from advanced_math import explain_calculus, calculate_algebra

from engine import (
    CalculatorError,
    calculate_operation,
    convert_unit,
    evaluate_expression,
    fraction_form,
    evaluate_function,
    expand_binomial,
    list_supported_units,
    sample_function,
    sample_relation,
    sample_surface,
    solve_equation,
    calculate_bmi,
    calculate_compound_interest,
    calculate_date,
    calculate_discount,
    calculate_emi,
    calculate_gst,
    calculate_simple_interest,
    convert_currency,
    convert_number_base,
    calculate_calculus,
    calculate_statistics,
    calculate_probability,
    solve_equation_system,
)


# Sentry is enabled only when SENTRY_DSN is configured in the deployment
# environment. Do not place the DSN in source control.
_sentry_dsn = os.getenv("SENTRY_DSN", "").strip()
if _sentry_dsn:
    sentry_sdk.init(
        dsn=_sentry_dsn,
        integrations=[FastApiIntegration()],
        environment=os.getenv("SENTRY_ENVIRONMENT", "production"),
        traces_sample_rate=float(os.getenv("SENTRY_TRACES_SAMPLE_RATE", "0.0")),
        send_default_pii=False,
    )


Number = StrictInt | StrictFloat
_DEFAULT_CORS_ORIGINS = (
    "http://localhost:3000,"
    "http://127.0.0.1:3000,"
    "http://localhost:5173,"
    "http://127.0.0.1:5173"
)

Number = StrictInt | StrictFloat
_DEFAULT_CORS_ORIGINS = (
    "http://localhost:3000,"
    "http://127.0.0.1:3000,"
    "http://localhost:5173,"
    "http://127.0.0.1:5173"
)


def _validate_finite_number(value, label):
    """Reject booleans, non-real values, and values outside the finite range."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{label} must be a finite real number.")
    try:
        finite = math.isfinite(value)
    except OverflowError:
        finite = False
    if not finite:
        raise ValueError(f"{label} must be a finite real number.")
    return value


def _nonblank_text(value, label):
    if not value.strip():
        raise ValueError(f"{label} must not be blank.")
    return value


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExpressionRequest(RequestModel):
    expression: str = Field(min_length=1, max_length=10_000)

    @field_validator("expression")
    @classmethod
    def expression_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Expression")


class OperationRequest(RequestModel):
    operation: Literal["add", "subtract", "multiply", "divide"]
    numbers: list[Number] = Field(min_length=1, max_length=1_000)

    @field_validator("numbers")
    @classmethod
    def numbers_must_be_finite(cls, values):
        return [_validate_finite_number(value, "Each number") for value in values]


class UnitConversionRequest(RequestModel):
    value: Number
    from_unit: str = Field(min_length=1, max_length=100)
    to_unit: str = Field(min_length=1, max_length=100)

    @field_validator("value")
    @classmethod
    def value_must_be_finite(cls, value):
        return _validate_finite_number(value, "Value")

    @field_validator("from_unit", "to_unit")
    @classmethod
    def units_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Unit")


class EquationRequest(RequestModel):
    equation: str = Field(min_length=1, max_length=10_000)
    equation_type: Literal["linear", "quadratic", "multivariable_linear", "multivariable_quadratic", "polynomial"] | None = None

    @field_validator("equation")
    @classmethod
    def equation_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Equation")


class EquationSystemRequest(RequestModel):
    equations: list[str] = Field(min_length=2, max_length=8)

    @field_validator("equations")
    @classmethod
    def equations_must_be_nonblank(cls, values):
        return [_nonblank_text(value, "Equation") for value in values]


class BinomialRequest(RequestModel):
    expression: str = Field(min_length=1, max_length=10_000)

    @field_validator("expression")
    @classmethod
    def expression_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Expression")


class FunctionRequest(RequestModel):
    expression: str = Field(min_length=1, max_length=10_000)
    x_value: Number

    @field_validator("expression")
    @classmethod
    def expression_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Expression")

    @field_validator("x_value")
    @classmethod
    def x_value_must_be_finite(cls, value):
        return _validate_finite_number(value, "x value")


class GraphSampleRequest(RequestModel):
    expression: str = Field(min_length=1, max_length=10_000)
    x_min: Number
    x_max: Number
    points: StrictInt = Field(default=101, ge=2, le=2_000)

    @field_validator("expression")
    @classmethod
    def expression_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Expression")

    @field_validator("x_min", "x_max")
    @classmethod
    def bounds_must_be_finite(cls, value):
        return _validate_finite_number(value, "Graph bound")


class GraphRelationRequest(RequestModel):
    relation: str = Field(min_length=1, max_length=10_000)
    x_min: Number
    x_max: Number
    y_min: Number
    y_max: Number
    grid_size: StrictInt = Field(default=80, ge=20, le=150)

    @field_validator("relation")
    @classmethod
    def relation_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Relation")

    @field_validator("x_min", "x_max", "y_min", "y_max")
    @classmethod
    def relation_bounds_must_be_finite(cls, value):
        return _validate_finite_number(value, "Graph bound")



class GraphSurfaceRequest(RequestModel):
    expression: str = Field(min_length=1, max_length=10_000)
    x_min: Number
    x_max: Number
    y_min: Number
    y_max: Number
    grid_size: StrictInt = Field(default=25, ge=8, le=60)

    @field_validator("expression")
    @classmethod
    def surface_expression_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Surface expression")

    @field_validator("x_min", "x_max", "y_min", "y_max")
    @classmethod
    def surface_bounds_must_be_finite(cls, value):
        return _validate_finite_number(value, "Surface bound")


class CurrencyConversionRequest(RequestModel):
    amount: Number
    from_currency: str = Field(min_length=3, max_length=3)
    to_currency: str = Field(min_length=3, max_length=3)

    @field_validator("amount")
    @classmethod
    def amount_must_be_finite(cls, value):
        return _validate_finite_number(value, "Amount")


class DiscountRequest(RequestModel):
    price: Number
    discount_percent: Number

    @field_validator("price", "discount_percent")
    @classmethod
    def values_must_be_finite(cls, value):
        return _validate_finite_number(value, "Value")


class GSTRequest(RequestModel):
    amount: Number
    gst_rate: Number
    inclusive: bool = False

    @field_validator("amount", "gst_rate")
    @classmethod
    def values_must_be_finite(cls, value):
        return _validate_finite_number(value, "Value")


class SimpleInterestRequest(RequestModel):
    principal: Number
    annual_rate: Number
    years: Number

    @field_validator("principal", "annual_rate", "years")
    @classmethod
    def values_must_be_finite(cls, value):
        return _validate_finite_number(value, "Value")


class CompoundInterestRequest(SimpleInterestRequest):
    compounding_per_year: StrictInt = Field(default=1, ge=1, le=365)


class EMIRequest(RequestModel):
    principal: Number
    annual_rate: Number
    tenure_months: StrictInt = Field(ge=1, le=1200)

    @field_validator("principal", "annual_rate")
    @classmethod
    def values_must_be_finite(cls, value):
        return _validate_finite_number(value, "Value")


class NumberBaseRequest(RequestModel):
    value: str = Field(min_length=1, max_length=10_000)
    from_base: StrictInt = Field(ge=2, le=36)
    to_base: StrictInt = Field(ge=2, le=36)


class BMIRequest(RequestModel):
    weight_kg: Number
    height_m: Number

    @field_validator("weight_kg", "height_m")
    @classmethod
    def values_must_be_finite(cls, value):
        return _validate_finite_number(value, "Value")


class DateCalculationRequest(RequestModel):
    operation: Literal["add_days", "subtract_days", "difference"]
    date: str = Field(min_length=1, max_length=10)
    days: StrictInt = 0
    other_date: str | None = Field(default=None, max_length=10)



class AlgebraRequest(RequestModel):
    operation: Literal["simplify", "factor", "expand"]
    expression: str = Field(min_length=1, max_length=1000)

    @field_validator("expression")
    @classmethod
    def expression_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Expression")


class CalculusRequest(RequestModel):
    operation: Literal["derivative", "integral", "definite_integral", "limit"]
    expression: str = Field(min_length=1, max_length=1000)
    variable: Literal["x", "y", "z", "t"] = "x"
    order: StrictInt = Field(default=1, ge=1, le=10)
    lower: StrictInt | StrictFloat | str | None = None
    upper: StrictInt | StrictFloat | str | None = None
    point: StrictInt | StrictFloat | str = "0"
    direction: Literal["both", "plus", "minus"] = "both"

    @field_validator("expression")
    @classmethod
    def expression_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Expression")


class StatisticsRequest(RequestModel):
    operation: Literal[
        "mean", "median", "mode", "range", "minimum", "maximum",
        "variance", "population_variance", "standard_deviation",
        "population_standard_deviation", "quartiles"
    ]
    values: list[Number] = Field(min_length=1, max_length=10000)

    @field_validator("values")
    @classmethod
    def values_must_be_finite(cls, values):
        return [_validate_finite_number(value, "Each data value") for value in values]


class ProbabilityRequest(RequestModel):
    operation: Literal["simple", "complement", "conditional", "union", "permutation", "combination", "binomial"]
    favorable: StrictInt | None = Field(default=None, ge=0)
    total: StrictInt | None = Field(default=None, ge=1)
    event_a: Number | None = None
    event_b: Number | None = None
    intersection: Number | None = None
    n: StrictInt | None = Field(default=None, ge=0, le=10000)
    r: StrictInt | None = Field(default=None, ge=0, le=10000)
    p: Number | None = None
    k: StrictInt | None = Field(default=None, ge=0, le=10000)

    @field_validator("event_a", "event_b", "intersection", "p")
    @classmethod
    def probabilities_must_be_finite(cls, value):
        if value is not None:
            return _validate_finite_number(value, "Probability")
        return value


class MatrixRequest(RequestModel):
    operation: Literal[
        "add", "subtract", "multiply", "scalar_multiply", "transpose", "power",
        "trace", "identity", "zero", "equals", "determinant", "minor", "cofactor",
        "adjoint", "inverse", "rank", "rref", "solve", "cramer", "lu", "eigen",
        "characteristic_polynomial", "linear_independence"
    ]
    matrix: list[list[str | int | float]] | None = Field(default=None, max_length=8)
    matrix_b: list[list[str | int | float]] | None = Field(default=None, max_length=8)
    vector: list[str | int | float] | None = Field(default=None, max_length=8)
    scalar: str | int | float | None = None
    size: StrictInt | None = Field(default=None, ge=1, le=8)
    power: StrictInt | None = Field(default=None, ge=-10, le=10)
    row: StrictInt | None = Field(default=None, ge=1, le=8)
    column: StrictInt | None = Field(default=None, ge=1, le=8)
    method: Literal["adjoint", "gauss_jordan"] | None = None
    steps: bool = False


class MatrixInstructionRequest(RequestModel):
    instruction: str = Field(min_length=1, max_length=500)

    @field_validator("instruction")
    @classmethod
    def instruction_must_not_be_blank(cls, value):
        return _nonblank_text(value, "Instruction")


class MatrixPracticeRequest(RequestModel):
    topic: Literal["determinant", "inverse", "rank", "matrix_multiplication"] = "determinant"
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    count: StrictInt = Field(default=1, ge=1, le=10)
    seed: StrictInt | None = None


class MatrixAnswerRequest(RequestModel):
    expected: object
    submitted: object

class NumericResult(BaseModel):
    result: int | float
    exact_fraction: str | None = None
    approximation: str | None = None


class UnitConversionResult(BaseModel):
    value: float
    from_unit: str
    to_unit: str


class RootValue(BaseModel):
    real: float
    imaginary: float = 0.0


class EquationSolutionResult(BaseModel):
    status: Literal["solved", "no_solution", "infinite_solutions"]
    solutions: list[RootValue]
    message: str | None = None
    variables: list[str] = Field(default_factory=list)
    relations: list[str] = Field(default_factory=list)
    degree: int | None = None


class BinomialExpansionResult(BaseModel):
    expansion: str


class GraphPoint(BaseModel):
    x: float
    y: float | None


class GraphSamplesResult(BaseModel):
    points: list[GraphPoint]


class UnitDimension(BaseModel):
    id: str
    units: list[str]


class CapabilitiesResult(BaseModel):
    api_version: str
    operations: list[str]
    features: list[str]
    unit_dimensions: list[UnitDimension]


app = FastAPI(
    title="Ganak Calculator API",
    description="Versioned HTTP interface for the Ganak Calculator engine.",
    version="1.0.0",
    debug=False,
    docs_url=None if os.getenv("ENVIRONMENT", "development").lower() == "production" else "/docs",
    redoc_url=None if os.getenv("ENVIRONMENT", "development").lower() == "production" else "/redoc",
    openapi_url=None if os.getenv("ENVIRONMENT", "development").lower() == "production" else "/openapi.json",
)

_cors_setting = os.getenv("CALCULATOR_CORS_ORIGINS", _DEFAULT_CORS_ORIGINS)
_cors_origins = [origin.strip() for origin in _cors_setting.split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)



_rate_limit_lock = threading.Lock()
_rate_limit_windows: dict[tuple[str, str], tuple[float, int]] = {}
_RATE_WINDOW_SECONDS = 60.0
_MAX_REQUEST_BODY_BYTES = 64 * 1024
_EXPENSIVE_ROUTE_PREFIXES = (
    "/api/v1/calculus",
    "/api/v1/algebra",
    "/api/v1/graph/surface",
    "/api/v1/matrix",
    "/api/v1/matrices",
    "/api/v1/equations/solve",
)


@app.middleware("http")
async def protect_api_requests(request: Request, call_next):
    """Apply bounded request sizes and per-client rolling-window API limits."""
    if request.method == "OPTIONS":
        return await call_next(request)

    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > _MAX_REQUEST_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"error": {"code": "request_too_large", "message": "Request body exceeds the 64 KB limit."}},
                )
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"error": {"code": "invalid_content_length", "message": "Invalid Content-Length header."}},
            )

    client_key = request.client.host if request.client else "unknown"
    now = time.monotonic()
    expensive = request.url.path.startswith(_EXPENSIVE_ROUTE_PREFIXES)
    limits = [("general", 120)]
    if expensive:
        limits.append(("expensive", 20))

    retry_after = 0
    with _rate_limit_lock:
        for category, limit in limits:
            key = (client_key, category)
            started, count = _rate_limit_windows.get(key, (now, 0))
            if now - started >= _RATE_WINDOW_SECONDS:
                started, count = now, 0
            if count >= limit:
                retry_after = max(1, int(_RATE_WINDOW_SECONDS - (now - started)))
                break
            _rate_limit_windows[key] = (started, count + 1)

        if len(_rate_limit_windows) > 5000:
            expired = [
                key for key, (started, _count) in _rate_limit_windows.items()
                if now - started >= _RATE_WINDOW_SECONDS
            ]
            for key in expired:
                _rate_limit_windows.pop(key, None)

    if retry_after:
        return JSONResponse(
            status_code=429,
            headers={"Retry-After": str(retry_after)},
            content={"error": {"code": "rate_limit_exceeded", "message": "Too many requests. Please wait before trying again."}},
        )
    try:
        return await asyncio.wait_for(call_next(request), timeout=30.0 if expensive else 15.0)
    except asyncio.TimeoutError:
        return JSONResponse(
            status_code=504,
            content={"error": {"code": "request_timeout", "message": "The calculation took too long. Simplify the input and try again."}},
        )


@app.exception_handler(CalculatorError)
async def calculator_error_handler(_request: Request, exc: CalculatorError):
    """Return a stable, safe error envelope for invalid calculations."""
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "calculation_error",
                "message": str(exc),
            }
        },
    )


@app.exception_handler(RequestValidationError)
async def request_validation_error_handler(
    _request: Request, exc: RequestValidationError
):
    """Normalize schema-validation errors without echoing submitted values."""
    details = []
    for error in exc.errors():
        location = error.get("loc", ())
        if location and location[0] == "body":
            location = location[1:]
        details.append(
            {
                "field": ".".join(str(part) for part in location) or "request",
                "message": error.get("msg", "Invalid value."),
                "type": error.get("type", "validation_error"),
            }
        )
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "invalid_request",
                "message": "Request validation failed.",
                "details": details,
            }
        },
    )


@app.get("/")
def root():
    """Describe the service without exposing implementation details."""
    return {
        "name": "Ganak Calculator API",
        "version": app.version,
        "docs": "/docs",
    }


@app.get("/healthz")
def health_check():
    """Lightweight process health check for hosting platforms."""
    return {"status": "ok"}


@app.get("/api/v1/capabilities", response_model=CapabilitiesResult)
def capabilities():
    """List available operations, features, and canonical unit identifiers."""
    units = list_supported_units()
    return {
        "api_version": "v1",
        "operations": ["add", "subtract", "multiply", "divide"],
        "features": [
            "expression_evaluation",
            "unit_conversion",
            "equation_solving",
            "binomial_expansion",
            "function_evaluation",
            "function_sampling",
            "currency_conversion",
            "discount_calculator",
            "gst_calculator",
            "simple_interest",
            "compound_interest",
            "loan_emi",
            "number_base_conversion",
            "bmi_calculator",
            "date_calculations",
            "matrix_operations",
            "symbolic_matrix_algebra",
            "matrix_step_by_step",
            "matrix_linear_algebra",
            "matrix_eigenvalues",
            "jee_matrix_practice",
            "matrix_instruction_interpreter",
            "symbolic_calculus",
            "symbolic_algebra",
            "descriptive_statistics",
            "elementary_probability",
        ],
        "unit_dimensions": [
            {"id": dimension, "units": list(unit_ids)}
            for dimension, unit_ids in units.items()
        ],
    }


@app.post("/api/v1/calculate", response_model=NumericResult)
def calculate(request: ExpressionRequest):
    """Evaluate an expression and include an exact fraction when applicable."""
    result = evaluate_expression(request.expression)
    fraction = fraction_form(request.expression)
    try:
        approximation = fraction["approximation"] if fraction else format(Decimal(str(result)), ".4g")
    except (InvalidOperation, ValueError, TypeError):
        approximation = str(result)
    return {
        "result": result,
        "exact_fraction": fraction["exact_fraction"] if fraction else None,
        "approximation": approximation,
    }


@app.post("/api/v1/operations", response_model=NumericResult, response_model_exclude_none=True)
def operate(request: OperationRequest):
    """Run a named basic arithmetic operation."""
    return {
        "result": calculate_operation(request.operation, request.numbers)
    }


@app.post("/api/v1/units/convert", response_model=UnitConversionResult)
def convert(request: UnitConversionRequest):
    """Convert between compatible supported units."""
    return {
        "value": convert_unit(request.value, request.from_unit, request.to_unit),
        "from_unit": request.from_unit,
        "to_unit": request.to_unit,
    }


@app.post("/api/v1/equations/solve", response_model=EquationSolutionResult)
def solve(request: EquationRequest):
    """Solve one-variable equations or describe a single multivariable relation."""
    import re
    import sympy as sp
    from sympy.parsing.sympy_parser import (
        convert_xor,
        implicit_multiplication_application,
        parse_expr,
        standard_transformations,
    )

    equation = request.equation.replace("²", "^2").replace("³", "^3")
    sides = equation.split("=")
    if len(sides) != 2 or not sides[0].strip() or not sides[1].strip():
        raise CalculatorError("Enter exactly one equation with an equals sign, such as x^2 + y + z + 18 = 0.")
    if not re.fullmatch(r"[0-9xyz=+*/^().\s-]+", equation.lower()):
        raise CalculatorError("Use only x, y, z, numbers, parentheses, and basic arithmetic operators.")
    symbols = {name: sp.Symbol(name, real=True) for name in "xyz"}
    transformations = standard_transformations + (
        implicit_multiplication_application,
        convert_xor,
    )
    try:
        left = parse_expr(
            sides[0], local_dict=symbols,
            transformations=transformations, evaluate=True
        )
        right = parse_expr(
            sides[1], local_dict=symbols,
            transformations=transformations, evaluate=True
        )
        relation_expr = sp.expand(left - right)
        used = sorted(str(symbol) for symbol in relation_expr.free_symbols)
        if not used:
            return {
                "status": "infinite_solutions" if sp.simplify(relation_expr) == 0 else "no_solution",
                "solutions": [],
                "message": "The equation is an identity." if sp.simplify(relation_expr) == 0 else "The equation is inconsistent.",
                "variables": [],
                "relations": [],
                "degree": 0,
            }
        degree = sp.Poly(relation_expr, *(symbols[name] for name in used)).total_degree()
        kind = request.equation_type
        multivariable = len(used) >= 2
        if kind in ("linear", "quadratic") and multivariable:
            raise CalculatorError("Choose a multivariable equation type when the equation contains two or more variables.")
        if kind in ("multivariable_linear", "multivariable_quadratic") and not multivariable:
            raise CalculatorError("A multivariable equation must contain at least two different variables.")
        if kind in ("linear", "multivariable_linear") and degree != 1:
            raise CalculatorError("A linear equation must have total degree 1.")
        if kind in ("quadratic", "multivariable_quadratic") and degree != 2:
            raise CalculatorError("A quadratic equation must have total degree 2.")
        if multivariable:
            if kind == "polynomial":
                # Preserve the full implicit relation: solving for one variable can
                # silently drop special cases when a factor is cancelled.
                relations = [sp.sstr(sp.Eq(left, right))]
                message = (
                    f"General polynomial of total degree {int(degree)}. "
                    "One equation with multiple variables defines a relation, not a unique point. "
                    "Add constraints or more equations to determine specific values."
                )
            else:
                target = symbols[used[-1]]
                solved = sp.solve(relation_expr, target)
                relations = [f"{target} = {sp.sstr(value)}" for value in solved]
                if not relations:
                    relations = [sp.sstr(sp.Eq(left, right))]
                message = "One equation in multiple variables describes a relation, usually with infinitely many points. The equivalent form below is solved for one variable."
            return {
                "status": "infinite_solutions",
                "solutions": [],
                "message": message,
                "variables": used,
                "relations": relations,
                "degree": int(degree),
            }
        if kind == "polynomial":
            variable = symbols[used[0]]
            polynomial = sp.Poly(relation_expr, variable)
            try:
                roots = sp.solve(polynomial.as_expr(), variable)
                numeric_roots = []
                for root in roots:
                    numeric = complex(sp.N(root, 30))
                    numeric_roots.append({"real": float(numeric.real), "imaginary": float(numeric.imag)})
            except Exception:
                numeric_roots = []
            # SymPy's explicit solver may return only the roots it can express
            # in closed form (for example, just 1 for x^5 - 1). Only accept
            # that result when it accounts for the polynomial's full degree.
            if len(numeric_roots) != int(degree):
                try:
                    numeric_roots = [
                        {"real": float(complex(root).real), "imaginary": float(complex(root).imag)}
                        for root in sp.nroots(polynomial, maxsteps=200)
                    ]
                except Exception as exc:
                    raise CalculatorError("This polynomial was recognized, but its roots could not be approximated reliably.") from exc
            return {
                "status": "solved",
                "solutions": numeric_roots,
                "message": f"Polynomial degree {int(degree)}. Roots are shown as numerical approximations.",
                "variables": used,
                "relations": [],
                "degree": int(degree),
            }
    except CalculatorError:
        raise
    except Exception as exc:
        raise CalculatorError(
            "Could not interpret this equation. Try x^2 - 5x + 6 = 0, 2x + 3y = 12, or x^2 + y + z + 18 = 0."
        ) from exc
    variable_name = used[0]
    variable = symbols[variable_name]
    polynomial = sp.Poly(relation_expr, variable)
    try:
        roots = sp.solve(polynomial.as_expr(), variable)
        numeric_roots = [complex(sp.N(root, 30)) for root in roots]
        if len(numeric_roots) != int(degree):
            numeric_roots = [complex(root) for root in sp.nroots(polynomial, maxsteps=200)]
    except Exception as exc:
        raise CalculatorError("The equation was recognized, but its roots could not be calculated reliably.") from exc
    solutions = [{"real": float(root.real), "imaginary": float(root.imag)} for root in numeric_roots]
    return {
        "status": "solved", "solutions": solutions, "message": None,
        "variables": [variable_name], "relations": [], "degree": int(degree)
    }


@app.post("/api/v1/equations/system")
def solve_system(request: EquationSystemRequest):
    """Solve a system of two to eight equations with supported symbolic variables."""
    return solve_equation_system(request.equations)


@app.post("/api/v1/binomials/expand", response_model=BinomialExpansionResult)
def expand(request: BinomialRequest):
    """Expand a supported binomial expression."""
    return {"expansion": expand_binomial(request.expression)}


@app.post("/api/v1/graph/evaluate", response_model=GraphPoint)
def evaluate_graph_function(request: FunctionRequest):
    """Evaluate a supported function at one x-coordinate."""
    return {
        "x": float(request.x_value),
        "y": evaluate_function(request.expression, request.x_value),
    }


@app.post("/api/v1/graph/sample", response_model=GraphSamplesResult)
def sample_graph_function(request: GraphSampleRequest):
    """Return bounded coordinate samples; undefined y-values are null."""
    points = sample_function(
        request.expression,
        request.x_min,
        request.x_max,
        points=request.points,
    )
    return {
        "points": [{"x": x_value, "y": y_value} for x_value, y_value in points]
    }


@app.post("/api/v1/graph/relation")
def sample_graph_relation(request: GraphRelationRequest):
    """Return independent contour segments for an implicit equation F(x,y)=0."""
    segments = sample_relation(
        request.relation, request.x_min, request.x_max,
        request.y_min, request.y_max, grid_size=request.grid_size,
    )
    return {
        "segments": segments,
        "bounds": {
            "x_min": request.x_min, "x_max": request.x_max,
            "y_min": request.y_min, "y_max": request.y_max,
        },
    }

@app.post("/api/v1/graph/surface")
def sample_graph_surface(request: GraphSurfaceRequest):
    """Return a bounded grid for a z=f(x,y) surface."""
    rows = sample_surface(
        request.expression, request.x_min, request.x_max,
        request.y_min, request.y_max, grid_size=request.grid_size,
    )
    return {"rows": rows}


@app.post("/api/v1/currency/convert")
def currency_convert(request: CurrencyConversionRequest):
    """Convert currencies using the latest available provider rates."""
    return convert_currency(request.amount, request.from_currency, request.to_currency)


@app.post("/api/v1/discount/calculate")
def discount_calculate(request: DiscountRequest):
    """Calculate a discount amount and the resulting price."""
    return calculate_discount(request.price, request.discount_percent)


@app.post("/api/v1/gst/calculate")
def gst_calculate(request: GSTRequest):
    """Calculate GST or extract the GST component from a tax-inclusive amount."""
    return calculate_gst(request.amount, request.gst_rate, inclusive=request.inclusive)


@app.post("/api/v1/finance/simple-interest")
def simple_interest(request: SimpleInterestRequest):
    """Calculate simple interest and maturity amount."""
    return calculate_simple_interest(request.principal, request.annual_rate, request.years)


@app.post("/api/v1/finance/compound-interest")
def compound_interest(request: CompoundInterestRequest):
    """Calculate compound interest and maturity amount."""
    return calculate_compound_interest(
        request.principal, request.annual_rate, request.years, request.compounding_per_year
    )


@app.post("/api/v1/finance/emi")
def loan_emi(request: EMIRequest):
    """Calculate a fixed monthly loan EMI and total repayment."""
    return calculate_emi(request.principal, request.annual_rate, request.tenure_months)


@app.post("/api/v1/numbers/convert-base")
def number_base_convert(request: NumberBaseRequest):
    """Convert an integer literal between bases 2 and 36."""
    return convert_number_base(request.value, request.from_base, request.to_base)


@app.post("/api/v1/health/bmi")
def bmi_calculate(request: BMIRequest):
    """Calculate BMI from kilograms and metres; category labels are adult ranges."""
    return calculate_bmi(request.weight_kg, request.height_m)


@app.post("/api/v1/dates/calculate")
def date_calculate(request: DateCalculationRequest):
    """Add/subtract days from an ISO date or calculate the signed day difference."""
    return calculate_date(
        request.operation, request.date, days=request.days, other_date=request.other_date
    )


@app.post("/api/v1/algebra")
def algebra(request: AlgebraRequest):
    """Simplify, factor, or expand a safe symbolic expression."""
    try:
        return calculate_algebra(request.operation, request.expression)
    except ValueError as exc:
        raise CalculatorError(str(exc)) from exc


@app.post("/api/v1/calculus")
def calculus(request: CalculusRequest):
    """Differentiate, integrate, or calculate a symbolic limit."""
    result = calculate_calculus(
        request.operation,
        request.expression,
        variable=request.variable,
        order=request.order,
        lower=request.lower,
        upper=request.upper,
        point=request.point,
        direction=request.direction,
    )
    result["steps"] = explain_calculus(
        request.operation,
        request.expression,
        variable=request.variable,
        order=request.order,
        lower=request.lower,
        upper=request.upper,
        point=request.point,
        direction=request.direction,
        result=result.get("result"),
    )
    return result


@app.post("/api/v1/statistics")
def statistics(request: StatisticsRequest):
    """Calculate descriptive statistics for a list of observations."""
    return calculate_statistics(request.operation, request.values)


@app.post("/api/v1/probability")
def probability(request: ProbabilityRequest):
    """Calculate elementary event probabilities and counting quantities."""
    values = request.model_dump(exclude_none=True)
    operation = values.pop("operation")
    return calculate_probability(operation, **values)


@app.post("/api/v1/matrices/operations")
def matrix_operation(request: MatrixRequest):
    """Run a numeric or symbolic matrix operation, optionally with working."""
    try:
        return calculate_matrix(request.model_dump(exclude_none=True))
    except ValueError as exc:
        raise CalculatorError(str(exc)) from exc


@app.post("/api/v1/matrices/instructions")
def matrix_instruction(request: MatrixInstructionRequest):
    """Map common natural-language matrix instructions to a supported operation."""
    try:
        return interpret_matrix_instruction(request.instruction)
    except ValueError as exc:
        raise CalculatorError(str(exc)) from exc


@app.post("/api/v1/matrices/practice")
def matrix_practice(request: MatrixPracticeRequest):
    """Generate a small set of JEE-style matrix practice questions with answer keys."""
    return generate_matrix_practice(
        topic=request.topic,
        difficulty=request.difficulty,
        count=request.count,
        seed=request.seed,
    )


@app.post("/api/v1/matrices/check-answer")
def matrix_check_answer(request: MatrixAnswerRequest):
    """Check a submitted answer against an expected answer."""
    return {"correct": check_matrix_answer(request.expected, request.submitted)}

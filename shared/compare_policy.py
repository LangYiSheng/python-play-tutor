"""Source policy shared by the browser's isolated Python worker and the API.

Only this trusted file is loaded by the API. Authored programs are checked as
syntax trees here and executed exclusively inside the browser worker.
"""

import ast
import builtins
import json

COMPARE_NODES = (
    "Module", "FunctionDef", "arguments", "arg", "Return", "Assign", "AugAssign", "Expr",
    "If", "IfExp", "For", "While", "Break", "Continue", "Pass", "Compare", "BoolOp",
    "Call", "keyword", "Attribute", "Constant", "Name", "Load", "Store", "Subscript", "Slice",
    "List", "Tuple", "Set", "Dict", "ListComp", "SetComp", "DictComp", "GeneratorExp", "comprehension",
    "BinOp", "UnaryOp", "UAdd", "USub", "Not", "Add", "Sub", "Mult", "Div", "FloorDiv", "Mod",
    "And", "Or", "Eq", "NotEq", "Lt", "LtE", "Gt", "GtE", "In", "NotIn", "Is", "IsNot",
)
COMPARE_BUILTINS = (
    "abs", "all", "any", "bool", "chr", "dict", "divmod", "enumerate", "float", "int", "len", "list",
    "max", "min", "ord", "range", "reversed", "round", "set", "sorted", "str", "sum", "tuple", "zip",
)
COMPARE_METHODS = (
    "append", "capitalize", "casefold", "clear", "copy", "count", "endswith", "extend", "find", "get",
    "index", "insert", "isalnum", "isalpha", "isdecimal", "isdigit", "islower", "isnumeric", "isspace",
    "isupper", "items", "join", "keys", "lower", "lstrip", "partition", "pop", "remove", "replace",
    "reverse", "rfind", "rsplit", "rstrip", "sort", "split", "splitlines", "startswith", "strip", "swapcase",
    "title", "update", "upper", "values", "add", "discard", "difference", "intersection", "union",
)

SAFE_BUILTINS = {name: getattr(builtins, name) for name in COMPARE_BUILTINS}


def _scalar(value: object) -> bool:
    if value is None or isinstance(value, bool):
        return True
    if isinstance(value, int):
        return abs(value) <= 2**53 - 1
    return isinstance(value, str) and len(value) <= 1000 and "\x00" not in value


def encode_output(value: object) -> str:
    """Use the same JSON value contract for browser results and server receipts."""
    if isinstance(value, (list, tuple)):
        if len(value) > 100 or not all(_scalar(item) for item in value):
            raise ValueError("返回列表或元组最多 100 项，只支持布尔值、None、安全整数和短字符串")
    elif not _scalar(value):
        raise ValueError("返回值须为布尔值、None、安全整数、短字符串或它们组成的一维列表或元组")
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > 4096:
        raise ValueError("程序返回值最多 4096 字节")
    return encoded


def _valid_name(name: str) -> bool:
    return not name.startswith("_") and name not in COMPARE_BUILTINS and name != "solve"


def _valid_constant(value: object) -> bool:
    return (value is None or (isinstance(value, int) and abs(value) <= 10**9)
            or (isinstance(value, str) and len(value) <= 1000))


def validate_program(code: str) -> None:
    """Require one deterministic teaching function with one positional parameter."""
    if not isinstance(code, str) or not code.strip() or len(code) > 4000 or "\x00" in code:
        raise ValueError("程序需为 1 至 4000 个字符，不能包含空字符")
    try:
        tree = ast.parse(code, filename="<solve>")
    except (ValueError, SyntaxError, OverflowError, RecursionError) as exc:
        raise ValueError("请检查 solve 函数的 Python 语法与缩进") from exc
    if len(tree.body) != 1 or not isinstance(tree.body[0], ast.FunctionDef) or tree.body[0].name != "solve":
        raise ValueError("请只定义一个函数，例如 def solve(x):")
    fn = tree.body[0]
    args = fn.args
    if (fn.decorator_list or fn.returns or fn.type_params or args.posonlyargs or len(args.args) != 1
            or args.vararg or args.kwarg or args.kwonlyargs or args.defaults or args.args[0].annotation):
        raise ValueError("solve 只接收一个普通参数，不支持装饰器、注解、类型参数或默认值")
    parameter = args.args[0].arg
    if not _valid_name(parameter):
        raise ValueError("参数不能以下划线开头或占用内置函数名")
    nodes = list(ast.walk(tree))
    if len(nodes) > 600:
        raise ValueError("程序过于复杂，请减少语句或表达式")
    if not any(isinstance(node, ast.Return) for node in nodes):
        raise ValueError("请用 return 返回结果")
    locals_ = {node.id for node in nodes if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store)}
    locals_.add(parameter)
    callees = {node.func for node in nodes if isinstance(node, ast.Call)}
    for node in nodes:
        if type(node).__name__ not in COMPARE_NODES or (isinstance(node, ast.FunctionDef) and node is not fn):
            raise ValueError("只支持单个 solve 函数内的赋值、条件、循环、推导式及基础运算")
        if isinstance(node, ast.Constant) and not _valid_constant(node.value):
            raise ValueError("常量仅支持布尔值、None、绝对值不超过 10⁹ 的整数和不超过 1000 个字符的字符串")
        if isinstance(node, ast.Name):
            if node.id in COMPARE_BUILTINS:
                if node not in callees:
                    raise ValueError("内置函数只能直接调用，不能赋值或作为参数传递")
            elif node.id not in locals_ or not _valid_name(node.id):
                raise ValueError(f"只允许使用局部变量和受支持的内置函数，请检查 {node.id}")
        if isinstance(node, ast.Attribute) and (node not in callees or node.attr not in COMPARE_METHODS):
            raise ValueError(f"只允许调用常用容器或字符串方法，请检查 {node.attr}")
        if isinstance(node, ast.Call) and not (
            (isinstance(node.func, ast.Name) and node.func.id in COMPARE_BUILTINS) or isinstance(node.func, ast.Attribute)
        ):
            raise ValueError("只允许直接调用受支持的内置函数和方法")
        if isinstance(node, ast.keyword) and (not node.arg or node.arg.startswith("_")):
            raise ValueError("不支持解包关键字参数或以下划线开头的关键字")
        if isinstance(node, ast.comprehension) and node.is_async:
            raise ValueError("不支持异步推导式")
    try:
        # Check contextual syntax (e.g. break outside a loop) without running the code.
        compile(tree, "<solve>", "exec", dont_inherit=True)
    except (ValueError, SyntaxError, OverflowError, RecursionError) as exc:
        raise ValueError("请检查 solve 函数的 Python 语法与缩进") from exc

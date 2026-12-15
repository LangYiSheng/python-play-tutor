"""Source policy shared by the browser's isolated Python worker and the API.

The API validates syntax only. The browser worker and isolated authoring
sandbox use the same v2 compiler and fresh per-case namespaces.
"""

import ast
import builtins
import io
import json
import operator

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


# The original single-function policy above remains the complete v1 contract.
_MODULE_NODES = frozenset((*COMPARE_NODES, "ClassDef", "JoinedStr", "FormattedValue"))
_PROTECTED_METHODS = frozenset(("append", "insert", "extend", "join", "replace", "copy", "split", "splitlines", "pop", "update"))
_MAX_SEQUENCE = 10_000
_MAX_STEPS = 50_000


def _signature(fn, method):
    args = fn.args
    if (fn.decorator_list or fn.returns or getattr(fn, "type_params", ()) or args.posonlyargs
            or args.kwonlyargs or args.vararg or args.kwarg or args.defaults or len(args.args) > 8
            or any(arg.annotation or arg.arg.startswith("_") for arg in args.args)):
        raise ValueError("请使用最多 8 个普通参数，不使用注解、装饰器或默认参数")
    if method and (not args.args or args.args[0].arg != "self"):
        raise ValueError("实例方法的第一个参数必须是 self")
    if not method and fn.name == "solve" and len(args.args) != 1:
        raise ValueError("solve 只接收一个普通参数")


def _module_tree(source: str, runner: str):
    if runner not in ("solve", "stdio"):
        raise ValueError("不支持的运行方式")
    if not isinstance(source, str) or not source.strip() or len(source) > 12_000 or "\x00" in source:
        raise ValueError("每个程序需要 1 至 12000 个字符，不能包含空字符")
    try:
        tree = ast.parse(source, filename="<practice>")
    except (ValueError, SyntaxError, OverflowError, RecursionError) as exc:
        raise ValueError("请检查程序的 Python 语法与缩进") from exc
    nodes = list(ast.walk(tree))
    if len(nodes) > 1200:
        raise ValueError("程序过于复杂，请减少语句或表达式")
    functions = [n for n in tree.body if isinstance(n, ast.FunctionDef)]
    classes = [n for n in tree.body if isinstance(n, ast.ClassDef)]
    if len(functions) > 6 or len(classes) > 2:
        raise ValueError("最多定义 6 个顶层函数和 2 个简单类")
    allowed = {*COMPARE_BUILTINS, "map", "filter"}
    if runner == "stdio":
        allowed.update(("input", "print"))
    names = {n.name for n in (*functions, *classes)}
    if (len(names) != len(functions) + len(classes)
            or any(name.startswith("_") or name in allowed for name in names)):
        raise ValueError("类和函数名称不能重复、以下划线开头或占用内置名称")
    if runner == "solve":
        if len(tree.body) != len(functions) + len(classes):
            raise ValueError("solve 模式的顶层只允许定义函数和类")
        entry = next((n for n in functions if n.name == "solve"), None)
        if entry is None or not any(isinstance(node, ast.Return) for node in ast.walk(entry)):
            raise ValueError("请定义单参 solve 函数并用 return 返回结果")
    methods = set()
    fields = set()
    for cls in classes:
        if cls.bases or cls.keywords or cls.decorator_list or getattr(cls, "type_params", ()):
            raise ValueError("简单类不支持继承、装饰器或类型参数")
        members = [n for n in cls.body if isinstance(n, ast.FunctionDef)]
        if not 1 <= len(members) <= 8 or len(members) != len(cls.body) or len({m.name for m in members}) != len(members):
            raise ValueError("类体只能包含 1 至 8 个名称不同的实例方法")
        for member in members:
            if member.name.startswith("_") and member.name != "__init__":
                raise ValueError("只支持公开方法和 __init__")
            methods.add(member)
            fields.update(n.attr for n in ast.walk(member) if isinstance(n, ast.Attribute)
                          and isinstance(n.ctx, ast.Store) and isinstance(n.value, ast.Name) and n.value.id == "self")
    calls = {n.func for n in nodes if isinstance(n, ast.Call)}
    # Also allow direct, named conversions such as map(int, input().split()).
    callbacks = {
        n.args[0] for n in nodes if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
        and n.func.id in ("map", "filter") and n.args and isinstance(n.args[0], ast.Name)
        and n.args[0].id in {"abs", "bool", "int", "len", "str", *(f.name for f in functions)}
    }
    callable_methods = set(COMPARE_METHODS) | {m.name for m in methods}
    for node in nodes:
        if type(node).__name__ not in _MODULE_NODES:
            raise ValueError("只支持普通函数、简单类、容器、分支、循环及基础运算，不支持导入、异步和动态执行")
        if isinstance(node, ast.ClassDef) and node not in classes:
            raise ValueError("类必须在模块顶层定义")
        if isinstance(node, ast.FunctionDef):
            if node not in functions and node not in methods:
                raise ValueError("不支持嵌套函数")
            _signature(node, node in methods)
        if isinstance(node, ast.Constant) and not _valid_constant(node.value):
            raise ValueError("常量仅支持布尔值、None、绝对值不超过 10⁹ 的整数和不超过 1000 个字符的字符串")
        if isinstance(node, ast.FormattedValue) and node.format_spec is not None:
            raise ValueError("不支持自定义格式宽度")
        if isinstance(node, (ast.Name, ast.arg)):
            name = node.id if isinstance(node, ast.Name) else node.arg
            if name.startswith("_") or (name in (names | allowed) and node not in calls and node not in callbacks):
                raise ValueError("禁止访问内部名称、覆盖或传递内置函数、类和模块函数")
        if isinstance(node, ast.Attribute):
            if node.attr.startswith("_") or node.attr not in (callable_methods if node in calls else fields):
                raise ValueError("仅支持访问实例字段及直接调用已定义方法或常用容器方法")
        if isinstance(node, ast.Call) and not (
            (isinstance(node.func, ast.Name) and node.func.id in (allowed | names)) or isinstance(node.func, ast.Attribute)
        ):
            raise ValueError("仅支持直接调用已定义的函数、类和方法")
        if isinstance(node, ast.keyword) and (not node.arg or node.arg.startswith("_")):
            raise ValueError("不支持解包关键字参数或内部名称")
        if isinstance(node, ast.comprehension) and node.is_async:
            raise ValueError("不支持异步推导式")
    return tree


def _bounded_range(*args):
    value = range(*args)
    if len(value) > _MAX_SEQUENCE:
        raise ValueError("range 最多 10000 项")
    return value


UNORDERED_SET = "集合没有固定顺序，请先用 sorted 排序"


def _ordered(value):
    # Check the value, not just set(...) syntax: aliases, set methods and
    # helper functions can all produce unordered values at run time.
    if isinstance(value, set):
        raise ValueError(UNORDERED_SET)
    return value


def _renderable(value):
    # str(), print() and f-strings must not expose a set nested inside an
    # otherwise ordered structure, or an object address from the interpreter.
    pending = [value]
    remaining = _MAX_SEQUENCE
    while pending:
        item = _ordered(pending.pop())
        if isinstance(item, (tuple, list, dict)):
            remaining -= len(item)
            if remaining < 0:
                raise ValueError("待输出的容器过大或含有循环引用")
            pending.extend(item)
            if isinstance(item, dict):
                pending.extend(item.values())
        elif not isinstance(item, (str, int, float, range, type(None))):
            raise ValueError("请输出具体的值，不要输出对象地址")
    return value


def _ordered_arguments(fn):
    def checked(*args, **kwargs):
        for arg in args:
            _ordered(arg)
        return fn(*args, **kwargs)
    return checked


def _arithmetic(left, right, op):
    # Check before Python allocates the result of repetition or concatenation.
    if op in ("mul", "imul"):
        seq, count = (right, left) if isinstance(left, int) else (left, right)
        if isinstance(seq, (str, tuple, list)) and isinstance(count, int) and len(seq) * count > _MAX_SEQUENCE:
            raise ValueError("序列过长")
        if isinstance(left, int) and isinstance(right, int) and left.bit_length() + right.bit_length() > 1024:
            raise ValueError("整数运算过大")
    if op in ("add", "iadd") and isinstance(left, (str, list, tuple)):
        if isinstance(right, (str, list, tuple, range)) and len(left) + len(right) > _MAX_SEQUENCE:
            raise ValueError("序列过长")
        if op == "iadd" and isinstance(left, list) and not isinstance(right, (str, list, tuple, range)):
            raise ValueError("列表增量赋值请使用已知长度的序列")
    if op in ("mod", "imod") and isinstance(left, str):
        raise ValueError("不支持百分号字符串格式化")
    return getattr(operator, op)(left, right)


def _method(receiver, method, /, *args, **kwargs):
    if isinstance(receiver, set) and method == "pop":
        raise ValueError("集合 pop 没有固定顺序，请先用 sorted 排序")
    if isinstance(receiver, dict) and method == "update" and args:
        _ordered(args[0])
    if isinstance(receiver, list):
        if method in ("append", "insert") and len(receiver) >= _MAX_SEQUENCE:
            raise ValueError("列表过长")
        if method == "extend" and args:
            if not isinstance(args[0], (str, tuple, list, range)) or len(receiver) + len(args[0]) > _MAX_SEQUENCE:
                raise ValueError("extend 需要长度受限的序列")
    if isinstance(receiver, str):
        if method == "join" and len(args) == 1:
            parts = []
            size = 0
            for part in _ordered(args[0]):
                if not isinstance(part, str):
                    raise TypeError("join 需要字符串序列")
                size += len(part) + (len(receiver) if parts else 0)
                if size > _MAX_SEQUENCE or len(parts) >= _MAX_SEQUENCE:
                    raise ValueError("拼接结果过长")
                parts.append(part)
            args = (parts,)
        if method == "replace" and len(args) >= 2 and isinstance(args[0], str) and isinstance(args[1], str):
            count = args[2] if len(args) > 2 else kwargs.get("count", -1)
            matches = receiver.count(args[0])
            if isinstance(count, int) and count >= 0:
                matches = min(matches, count)
            if len(receiver) + matches * (len(args[1]) - len(args[0])) > _MAX_SEQUENCE:
                raise ValueError("替换结果过长")
    return getattr(receiver, method)(*args, **kwargs)


class _BoundOperations(ast.NodeTransformer):
    """Keep native Python semantics while limiting loops and sequence growth."""

    def visit_Call(self, node):
        self.generic_visit(node)
        if isinstance(node.func, ast.Attribute) and node.func.attr in _PROTECTED_METHODS:
            args = [node.func.value, ast.Constant(node.func.attr), *node.args]
            return ast.copy_location(ast.Call(ast.Name("_method", ast.Load()), args, node.keywords), node)
        return node

    def visit_FormattedValue(self, node):
        self.generic_visit(node)
        node.value = ast.Call(ast.Name("_renderable", ast.Load()), [node.value], [])
        return node

    def visit_Assign(self, node):
        self.generic_visit(node)
        if any(isinstance(t, (ast.Tuple, ast.List)) or (isinstance(t, ast.Subscript) and isinstance(t.slice, ast.Slice))
               for t in node.targets):
            node.value = ast.Call(ast.Name("_ordered", ast.Load()), [node.value], [])
        return node

    def visit_BinOp(self, node):
        self.generic_visit(node)
        op = {ast.Mult: "mul", ast.Add: "add", ast.Mod: "mod"}.get(type(node.op))
        if not op:
            return node
        return ast.copy_location(ast.Call(ast.Name("_arith", ast.Load()), [node.left, node.right, ast.Constant(op)], []), node)

    def visit_AugAssign(self, node):
        self.generic_visit(node)
        op = {ast.Mult: "imul", ast.Add: "iadd", ast.Mod: "imod"}.get(type(node.op))
        if not op:
            return node
        target = node.target
        if isinstance(target, ast.Name):
            read = ast.Name(target.id, ast.Load())
        elif isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name):
            read = ast.Attribute(target.value, target.attr, ast.Load())
        elif (isinstance(target, ast.Subscript) and isinstance(target.value, ast.Name)
              and isinstance(target.slice, (ast.Name, ast.Constant))):
            read = ast.Subscript(target.value, target.slice, ast.Load())
        else:
            raise ValueError("复杂下标的增量赋值请改成普通赋值")
        value = ast.Call(ast.Name("_arith", ast.Load()), [read, node.value, ast.Constant(op)], [])
        return ast.copy_location(ast.Assign([target], value), node)

    def visit_For(self, node):
        self.generic_visit(node)
        if isinstance(node, ast.For):
            node.iter = ast.Call(ast.Name("_ordered", ast.Load()), [node.iter], [])
        node.body.insert(0, ast.Expr(ast.Call(ast.Name("_tick", ast.Load()), [], [])))
        return node

    visit_While = visit_For

    def visit_comprehension(self, node):
        self.generic_visit(node)
        node.iter = ast.Call(ast.Name("_ordered", ast.Load()), [node.iter], [])
        node.ifs.insert(0, ast.Call(ast.Name("_tick", ast.Load()), [], []))
        return node


def compile_module(source: str, runner: str = "solve"):
    tree = _module_tree(source, runner)
    try:
        tree = ast.fix_missing_locations(_BoundOperations().visit(tree))
        return compile(tree, "<practice>", "exec", dont_inherit=True)
    except (SyntaxError, RecursionError, OverflowError) as exc:
        raise ValueError("请检查程序的语法、缩进和嵌套深度") from exc


def validate_module(source: str, runner: str = "solve") -> None:
    compile_module(source, runner)


class _Output(io.StringIO):
    def write(self, value):
        if self.tell() + len(value) > 1000 or "\x00" in value:
            raise ValueError("标准输出最多 1000 个字符且不能包含空字符")
        value.encode("utf-8")
        return super().write(value)


def run_module(compiled, payload: str, pair: bool = False, runner: str = "solve") -> str:
    """Only called inside the browser Worker or go-judge. Never by the API."""
    steps = 0
    remaining = 100_000

    def tick():
        nonlocal steps
        steps += 1
        if steps > _MAX_STEPS:
            raise ValueError("循环或推导式步数过多")
        return True

    def tracked(fn):
        def checked(*args, **kwargs):
            nonlocal remaining
            value = fn(*args, **kwargs)
            if isinstance(value, (list, tuple, str, dict, set)):
                remaining -= len(value)
                if remaining < 0 or len(value) > _MAX_SEQUENCE:
                    raise ValueError("容器或字符串过大")
            return value
        return checked

    safe = {**SAFE_BUILTINS, "range": _bounded_range, "map": map, "filter": filter, "__build_class__": builtins.__build_class__}
    for name in ("list", "tuple", "dict", "enumerate", "zip", "map", "filter"):
        safe[name] = _ordered_arguments(safe[name])
    safe["str"] = lambda *args: str(*(_renderable(v) for v in args))
    for name in ("list", "tuple", "set", "dict", "sorted", "str"):
        safe[name] = tracked(safe[name])
    scope = {
        "__builtins__": safe, "__name__": "practice", "_arith": tracked(_arithmetic), "_method": tracked(_method),
        "_tick": tick, "_ordered": _ordered, "_renderable": _renderable,
    }
    if runner == "stdio":
        stdin, stdout = io.StringIO(payload, newline=None), _Output()

        def read(prompt=""):
            stdout.write(str(_renderable(prompt)))
            line = stdin.readline()
            if not line:
                raise EOFError("输入已读完")
            return line.removesuffix("\n")

        def write(*values, sep=" ", end="\n"):
            print(*(_renderable(v) for v in values), file=stdout, sep=sep, end=end)

        safe.update(input=read, print=write)
    try:
        exec(compiled, scope)
        if runner == "stdio":
            return stdout.getvalue()
        value = json.loads(payload)
        return encode_output(scope["solve"](tuple(value) if pair else value))
    finally:
        scope.clear()

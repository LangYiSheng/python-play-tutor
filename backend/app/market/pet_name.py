"""Read one literal Python assignment without executing student input."""
import ast
import unicodedata

from fastapi import HTTPException


def parse_pet_name(statement: str) -> str:
    example = '字符串要用单引号或双引号括起来哦，例如 name = "团子"'
    if "=" not in statement:
        raise HTTPException(422, '用等号给 name 赋值，例如 name = "团子"')
    try:
        body = ast.parse(statement.strip()).body
    except (SyntaxError, ValueError):
        raise HTTPException(422, example) from None
    if len(body) != 1 or not isinstance(body[0], ast.Assign) or len(body[0].targets) != 1:
        raise HTTPException(422, "只写一条给 name 赋值的语句")
    target, value = body[0].targets[0], body[0].value
    if not isinstance(target, ast.Name) or target.id != "name":
        raise HTTPException(422, "等号左边的变量名应为 name")
    if not isinstance(value, ast.Constant) or not isinstance(value.value, str):
        raise HTTPException(422, example)
    name = value.value
    if any(unicodedata.category(c) in {"Cc", "Cf", "Cs", "Zl", "Zp"} for c in name):
        raise HTTPException(422, "名字里不能有换行或控制字符")
    if not name.strip() or len(name) > 12:
        raise HTTPException(422, "给伴宠取一个 1 到 12 个字符的名字")
    return name.strip()

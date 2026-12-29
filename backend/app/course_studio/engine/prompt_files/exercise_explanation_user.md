请独立解答下方试题，逐题编写面向学生的解析。

要求：
1. 每道题必须输出对应 `no`（整数编号，不遗漏、不重号）。
2. 按题型说明依据和关键步骤，用自然的纯文本段落，结论必须与 `proposed_answer` 一致。
3. 若题意不清或无法确定答案，设 `"flag": "mismatch"` 并在 `flag_reason` 说明原因，`explanation` 填 `""`。

参考背景材料仅供核对术语与课程范围，严禁在解析中提及页码或「材料」二字。
{notes}

返回严格 JSON 对象格式：
{{
  "explanations": [
    {{
      "no": 1,
      "proposed_answer": "A",
      "flag": "ok",
      "flag_reason": "",
      "explanation": "结合题目条件解释关键步骤和结论"
    }}
  ]
}}
仅输出 JSON。

待编写解析的试题：
{questions}

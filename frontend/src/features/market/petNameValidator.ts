export type PetNameErrorCode =
  | "empty"
  | "multiline_or_extra"
  | "chinese_equals"
  | "double_equals"
  | "missing_equals"
  | "wrong_variable_case"
  | "wrong_variable"
  | "chinese_quotes"
  | "missing_quotes"
  | "unclosed_quotes"
  | "mismatched_quotes"
  | "empty_name"
  | "too_long"
  | "invalid_chars";

export interface PetNameValidationResult {
  valid: boolean;
  code: PetNameErrorCode | "ok";
  petName: string | null;
  message: string;
  suggestion?: string;
}

export const PET_NAME_MAX_LENGTH = 12;

const ALLOWED_PET_NAME_RE = /^[\u4e00-\u9fffA-Za-z0-9 _·\-~]+$/;
const CHINESE_QUOTES_RE = /[“”‘’「」『』]/;

export function formatPetNameAssignment(petName: string): string {
  const safe = petName.replace(/"/g, "");
  return `name = "${safe}"`;
}

/**
 * Pure lexical validator for Python pet naming assignment: `name = "..."` or `name = '...'`.
 * Never executes any user code. Mirrors backend assignment rules with classroom-friendly feedback.
 */
export function validatePetNameAssignment(
  rawInput: string,
): PetNameValidationResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      code: "empty",
      petName: null,
      message: '请输入一句 Python 赋值语句给伴宠起名，例如：name = "团子"',
      suggestion: 'name = "团子"',
    };
  }

  if (/[\r\n;]/.test(trimmed)) {
    return {
      valid: false,
      code: "multiline_or_extra",
      petName: null,
      message:
        '这里只需要写单行赋值语句 name = "..."，不要包含换行或分号哦。',
      suggestion: 'name = "团子"',
    };
  }

  if (trimmed.includes("＝")) {
    return {
      valid: false,
      code: "chinese_equals",
      petName: null,
      message:
        '检测到中文全角等号「＝」，Python 赋值需要使用英文半角等号 =，例如：name = "团子"',
      suggestion: trimmed.replace(/＝/g, "="),
    };
  }

  const eqIndex = trimmed.indexOf("=");
  if (eqIndex < 0) {
    const cleanSample = trimmed.replace(/^["']|["']$/g, "") || "团子";
    return {
      valid: false,
      code: "missing_equals",
      petName: null,
      message: `这还不是赋值语句哦！Python 给变量赋值需要用等号 =，试试写成：name = "${cleanSample}"`,
      suggestion: `name = "${cleanSample}"`,
    };
  }

  // Detect `==` comparison operator instead of assignment `=`
  if (trimmed[eqIndex + 1] === "=") {
    return {
      valid: false,
      code: "double_equals",
      petName: null,
      message:
        '注意区分 = 和 ==：单个 = 是赋值，双等号 == 是判断是否相等。请写成：name = "团子"',
      suggestion: trimmed.replace("==", "="),
    };
  }

  const lhs = trimmed.slice(0, eqIndex).trim();
  const rhs = trimmed.slice(eqIndex + 1).trim();

  if (lhs !== "name") {
    if (lhs.toLowerCase() === "name") {
      return {
        valid: false,
        code: "wrong_variable_case",
        petName: null,
        message:
          'Python 变量名区分大小写，请把等号左边的变量名写成全小写 name，例如：name = "团子"',
        suggestion: `name = ${rhs || '"团子"'}`,
      };
    }
    return {
      valid: false,
      code: "wrong_variable",
      petName: null,
      message: `等号左边的变量名需要是 name 哦（当前是「${lhs || "空"}」），请写成：name = "团子"`,
      suggestion: `name = ${rhs || '"团子"'}`,
    };
  }

  if (!rhs) {
    return {
      valid: false,
      code: "missing_quotes",
      petName: null,
      message: '等号右边还缺少字符串值哦，请写上英文引号包起来的名字，例如：name = "团子"',
      suggestion: 'name = "团子"',
    };
  }

  if (CHINESE_QUOTES_RE.test(rhs)) {
    const normalized = rhs
      .replace(/[“”「」『』]/g, '"')
      .replace(/[‘’]/g, "'");
    return {
      valid: false,
      code: "chinese_quotes",
      petName: null,
      message:
        '检测到中文引号，Python 字符串必须使用英文半角引号 "..." 或 \'...\' 哦！',
      suggestion: `name = ${normalized}`,
    };
  }

  const firstChar = rhs[0] ?? "";
  const lastChar = rhs[rhs.length - 1] ?? "";
  const startsWithQuote = firstChar === '"' || firstChar === "'";
  const endsWithQuote = lastChar === '"' || lastChar === "'";

  if (!startsWithQuote && !endsWithQuote) {
    if (/^[+-]?\d+(\.\d+)?$/.test(rhs) || /^(True|False|None)$/.test(rhs)) {
      return {
        valid: false,
        code: "missing_quotes",
        petName: null,
        message: `伴宠名字需要是字符串（str）类型，请给 ${rhs} 加上英文引号：name = "${rhs}"`,
        suggestion: `name = "${rhs}"`,
      };
    }
    return {
      valid: false,
      code: "missing_quotes",
      petName: null,
      message: `字符串必须用英文引号包起来，否则 Python 会把「${rhs}」当成未定义的变量！请写成：name = "${rhs}"`,
      suggestion: `name = "${rhs}"`,
    };
  }

  if (
    rhs.length < 2 ||
    (startsWithQuote && !endsWithQuote) ||
    (!startsWithQuote && endsWithQuote)
  ) {
    return {
      valid: false,
      code: "unclosed_quotes",
      petName: null,
      message:
        "引号没有成对闭合（SyntaxError），请在名字两端都加上相同的英文引号！",
      suggestion: 'name = "团子"',
    };
  }

  if (firstChar !== lastChar) {
    return {
      valid: false,
      code: "mismatched_quotes",
      petName: null,
      message:
        '首尾引号不匹配！双引号开头就要用双引号结尾，单引号亦然，例如：name = "团子"',
      suggestion: `name = "${rhs.slice(1, -1)}"`,
    };
  }

  const inner = rhs.slice(1, -1);

  // Reject unescaped matching quotes or extra expressions like `"a" + "b"`
  if (inner.includes(firstChar) || inner.includes("\\")) {
    return {
      valid: false,
      code: "multiline_or_extra",
      petName: null,
      message:
        '名字字符串里请直接填写名字，不要包含多余引号、反斜杠或拼接表达式哦。',
      suggestion: 'name = "团子"',
    };
  }

  const cleanName = inner.trim();
  if (!cleanName) {
    return {
      valid: false,
      code: "empty_name",
      petName: null,
      message:
        '引号里的名字不能为空哦，请给伴宠起一个 1–12 个字的名字，例如：name = "团子"',
      suggestion: 'name = "团子"',
    };
  }

  if ([...cleanName].length > PET_NAME_MAX_LENGTH) {
    return {
      valid: false,
      code: "too_long",
      petName: null,
      message: `名字有点长啦（当前 ${[...cleanName].length} 字），请控制在 ${PET_NAME_MAX_LENGTH} 个字符以内，方便在小镇里清晰展示。`,
      suggestion: `name = "${[...cleanName].slice(0, PET_NAME_MAX_LENGTH).join("")}"`,
    };
  }

  if (!ALLOWED_PET_NAME_RE.test(cleanName)) {
    return {
      valid: false,
      code: "invalid_chars",
      petName: null,
      message:
        "名字里包含暂不支持的特殊符号，请使用中文、英文字母、数字或常用符号（_ - · ~）。",
    };
  }

  return {
    valid: true,
    code: "ok",
    petName: cleanName,
    message: `语法正确！已将字符串 "${cleanName}" 赋值给变量 name。`,
  };
}

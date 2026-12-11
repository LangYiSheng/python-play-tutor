const BUILTIN_VOICE_LABELS: Record<string, string> = {
  "longanhuan_v3.1": "龙安欢（女）",
  "xunanchuan_v3.1": "许南川（男）",
  "longanlingxin_v3.1": "龙安灵心（女）",
  "longanfengyue_v3.1": "龙安风悦（女）",
  "yuxiaoyun_v3.1": "于小云（女）",
  "qiaoxiaojiao_v3.1": "乔小娇（女）",
  "xiaxiaochen_v3.1": "夏小晨（女）",
  longanyang: "龙安洋（男）",
  longanhuan_v3: "龙安欢 V3（女）",
  longhuhu_v3: "龙呼呼",
  longpaopao_v3: "龙泡泡",
  longling_v3: "龙铃",
  longshanshan_v3: "龙闪闪",
  longniuniu_v3: "龙牛牛",
  longjiaxin_v3: "龙嘉欣",
  longjiayi_v3: "龙嘉怡",
};

function isOpaqueVoiceId(value: string): boolean {
  return /^(cosyvoice|qwen|dashscope)[-_][a-z0-9._-]+$/i.test(value);
}

/**
 * 将底层音色 ID 或名称转换为面向教师的友好展示名：
 * - 命中内置云端音色 ID（如 longanhuan_v3.1）时优先展示中文名称；
 * - 若已有清晰的自定义音色名称（如「张老师」「Meilin」）则原样保留；
 * - 隐藏原始复刻长 ID，回退为「自定义复刻音色」。
 */
export function formatVoiceDisplayName(
  voiceName?: string | null,
  voiceId?: string | null,
  fallback = "默认音色",
): string {
  const trimmedName = (voiceName ?? "").trim();
  const trimmedId = (voiceId ?? "").trim();

  if (trimmedName) {
    const mappedName = BUILTIN_VOICE_LABELS[trimmedName.toLowerCase()];
    if (mappedName) return mappedName;
    if (!isOpaqueVoiceId(trimmedName)) return trimmedName;
  }

  if (trimmedId) {
    const mappedId = BUILTIN_VOICE_LABELS[trimmedId.toLowerCase()];
    if (mappedId) return mappedId;
    if (!isOpaqueVoiceId(trimmedId)) return trimmedId;
    return "自定义复刻音色";
  }

  if (trimmedName) {
    return isOpaqueVoiceId(trimmedName) ? "自定义复刻音色" : trimmedName;
  }

  return fallback;
}

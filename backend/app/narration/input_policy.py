"""原文整理核对整页图像，讲稿生成与校准分别按下表决定是否附图。"""

from typing import Literal

from ..models import Material

Purpose = Literal["generation", "calibration", "digest"]

# 文本层短于这个长度视为碎片：读页图比读碎文本准确。
TEXT_AS_IMAGE_BELOW = 60
CALIBRATION_TEXT_ONLY_THRESHOLD = 600
# PDF 生成侧的旧阈值，保留到 60–199 档的阈值实验给出结论。
PDF_TEXT_ONLY_THRESHOLD = 200

# None 表示始终看图。即使可复制的文字很多，正文旁也可能有代码或表格截图。
IMAGE_POLICY: dict[str, dict[str, int | None]] = {
    "presentation": {"generation": TEXT_AS_IMAGE_BELOW, "calibration": CALIBRATION_TEXT_ONLY_THRESHOLD, "digest": None},
    "pdf": {"generation": PDF_TEXT_ONLY_THRESHOLD, "calibration": CALIBRATION_TEXT_ONLY_THRESHOLD, "digest": None},
}
DEFAULT_LIMIT = {"generation": PDF_TEXT_ONLY_THRESHOLD, "calibration": CALIBRATION_TEXT_ONLY_THRESHOLD,
                 "digest": CALIBRATION_TEXT_ONLY_THRESHOLD}


def prefers_image(material: Material, page_text: str, *, purpose: Purpose) -> bool:
    limit = IMAGE_POLICY.get(material.kind, DEFAULT_LIMIT)[purpose]
    return limit is None or len(page_text.strip()) < limit


def policy_fingerprint() -> str:
    """发图策略参与整册指纹：改阈值后不能复用旧报告，也不能跨策略续跑。"""
    rules = ";".join(f"{kind}:{purpose}:{limit}" for kind, entries in sorted(IMAGE_POLICY.items())
                     for purpose, limit in sorted(entries.items()))
    defaults = "/".join(str(DEFAULT_LIMIT[purpose]) for purpose in sorted(DEFAULT_LIMIT))
    return f"image-policy ({rules}; other:{defaults})"

# Super Retro World 本机源素材记录

2026-11-05，用户提供本机 `D:\godot-one`，并确认素材由协作找素材的朋友取得、已购且可用于项目。本目录仅保留来源与技术核对记录，不复制完整素材包或Godot导入缓存。

- 作者：Gif（Jeff）。
- 官方产品页：https://store.godotengine.org/asset/gif/super-retro-world/
- 官方页面标注：Custom Commercial license；链接：https://storage.rpgpowerforge.com/super-retro-world.license
- 本机目录没有随附README/LICENSE；“用户确认已购可用”与上游许可原文分别记录，不将本记录表述成CC授权或原始许可证副本。

当前户外小镇运行资产由 `scripts/build_srw_assets.py` 从本机源包切片并应用统一绘本调色（单一版本，不生成原色副本）输出至 `frontend/public/assets/pixel/`：

- 主图集 `tilesets/super-retro-world/town_tiles.png`（512×240，454 格：单格地面/山崖/木桥/农田/装饰 + 8 套 47-blob 岸线块）及 4 帧动态水面图集 `water_anim.png`（752×128）与清单 `town_tiles.json`。
- 32 张角色表（`chara_0..31.png`，48×80）、2 张农夫动作表、13 张户外动物精灵表（含严格锁色鸟类与猫/兔/狐狸）、12 栋房屋、3 套门动画表、8 套户外循环动画（火把、篝火、瀑布与水面波纹，不含宝箱）及 108 个户外静态道具（树、石、路灯、木桶、货箱、书本、盆栽、农作物、小镇道具及手绘迎宾牌与四馆徽饰）。
- 4 个室内地图仍保留原样复制的 `tilesets/super-retro-world/farming_source.png` 与 `props/super-retro-world/{library,mayor-hall,practice-hall,teaching-rooms}`；`ui/portal-chevron-up.png` 来源说明见同目录 `PORTAL-SOURCE.md`。

只读预检（不会写入或覆盖图片）：

```powershell
python scripts/build_srw_assets.py --source D:\godot-one --check
```

脚本兼容 `Characters/Characters` 嵌套目录与大小写混合文件名。默认源路径为相对路径 `assets/inbox/incoming/super-retro-world`，不将本机绝对路径写成程序默认值；只有在明确准备更新素材时才运行写入模式。

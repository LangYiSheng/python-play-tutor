import type { Player, World } from "./types";

export interface MarketWallet {
  balance: number;
  total_earned: number;
  total_spent: number;
}

export interface MarketDyeColor {
  id: string;
  hue: number;
  sat: number;
  light: number;
  swatch?: string | null;
}

export interface MarketAppearance {
  outfit_id: string;
  outfit_sprite_key?: string | null;
  outfit_sprite_url?: string | null;
  dye_id: string | null;
  dye?: Pick<MarketDyeColor, "hue" | "sat" | "light"> | null;
  pet_id: string | null;
  pet_sprite_key?: string | null;
  pet_sprite_url?: string | null;
  pet_name: string | null;
  title_id: string | null;
  title_label?: string | null;
  photo_wall_visible?: boolean;
}

export type MarketItemCategory =
  | "outfit"
  | "dye"
  | "pet"
  | "furniture"
  | "zen_scroll"
  | "title";

export interface MarketCatalogItem {
  id: string;
  category: MarketItemCategory;
  name: string;
  description: string;
  price: number;
  owned: boolean;
  unlocked?: boolean;
  unlock_hint?: string | null;
  sprite_key?: string | null;
  sprite_url?: string | null;
  frame_width?: number;
  frame_height?: number;
  dye?: Pick<MarketDyeColor, "hue" | "sat" | "light" | "swatch"> | null;
  slot_types?: string[];
  meta?: Record<string, unknown>;
}

export interface MarketDyeItem {
  id: string;
  name: string;
  description?: string;
  price: number;
  owned: boolean;
  hue: number;
  sat: number;
  light: number;
  swatch?: string | null;
}

export interface MarketPetItem {
  id: string;
  name: string;
  species?: string;
  description: string;
  price: number;
  owned: boolean;
  sprite_key?: string | null;
  sprite_url?: string | null;
  frame_width?: number;
  frame_height?: number;
}

export interface MarketTitleItem {
  id: string;
  name: string;
  description: string;
  unlocked: boolean;
  equipped?: boolean;
  unlock_condition?: string | null;
  badge_tone?: string | null;
}

export interface ZenScrollItem {
  id: string;
  order_index: number;
  en_line: string;
  zh_line: string;
  explanation: string;
  bad_code: string;
  good_code: string;
  price: number;
  owned: boolean;
}

export interface CottageSlotSpec {
  slot: string;
  label: string;
  item_id: string | null;
  item_name?: string | null;
  sprite_key?: string | null;
  sprite_url?: string | null;
  accepted_tags?: string[];
}

export interface CottageCodeFrame {
  slot: string;
  slot_label?: string;
  title?: string;
  submission_id: string;
  question_id?: string;
  question_title: string;
  chapter_title?: string | null;
  code: string;
  note: string;
  submitted_at: string;
  framed_at?: string;
}

export interface CottageTrophy {
  id: string;
  name: string;
  description: string;
  unlocked: boolean;
  unlocked_at?: string | null;
  icon?: string | null;
  progress_text?: string | null;
}

export interface CottageDecorState {
  placements: Record<string, string | null>;
  slots?: CottageSlotSpec[];
  layout?: CottageLayoutSummary | null;
  code_frames: CottageCodeFrame[];
  trophies?: CottageTrophy[];
  max_code_frames?: number;
  wallet?: MarketWallet;
}

export interface MarketOverview {
  unlocked?: boolean;
  enabled?: boolean;
  locked_reason?: string | null;
  in_market?: boolean;
  return_chapter_id?: number | null;
  wallet?: MarketWallet;
  appearance?: MarketAppearance;
  cottage_decor?: CottageDecorState;
  zen_collected_count?: number;
  zen_total_count?: number;
  photo_wall_enabled?: boolean;
}

export interface MarketStateResponse {
  classroom_id: number;
  wallet: MarketWallet;
  appearance: MarketAppearance;
  catalog?: MarketCatalogItem[];
  owned_item_ids?: string[];
  owned_quantities?: Record<string, number>;
  outfits?: MarketCatalogItem[];
  dyes?: MarketDyeItem[];
  pets?: MarketPetItem[];
  furniture?: MarketCatalogItem[];
  titles?: MarketTitleItem[];
  zen_scrolls?: ZenScrollItem[];
  zen_collected_count?: number;
  zen_total_count?: number;
  pythonista_unlocked?: boolean;
  cottage_decor: CottageDecorState;
  photo_wall_classroom_enabled?: boolean;
  photo_wall_student_opt_in?: boolean;
}

export interface MarketPurchaseResponse {
  item_id: string;
  already_owned?: boolean;
  wallet: MarketWallet;
  owned_item_ids?: string[];
  owned_quantities?: Record<string, number>;
  appearance?: MarketAppearance;
  zen_scrolls?: ZenScrollItem[];
  pythonista_unlocked?: boolean;
  unlocked_titles?: MarketTitleItem[];
}

export interface MarketAppearancePatch {
  classroom_id: number;
  outfit_id?: string;
  dye_id?: string | null;
  pet_id?: string | null;
  pet_name_statement?: string | null;
  title_id?: string | null;
  photo_wall_visible?: boolean;
}

export interface MarketAppearanceResponse {
  appearance: MarketAppearance;
}

export interface MarketTravelResponse {
  player: Player;
  world: World;
  in_market?: boolean;
  relocated?: boolean;
}

export interface EligibleCodeItem {
  submission_id: string;
  question_id: string;
  question_title: string;
  activity_title?: string | null;
  chapter_id?: number | null;
  chapter_order_index?: number | null;
  chapter_title?: string | null;
  code: string;
  submitted_at: string;
  passed_count?: number;
  total_count?: number;
  attempt_count?: number;
}

export interface EligibleCodesQuery {
  page?: number;
  page_size?: number;
  q?: string;
}

export interface EligibleCodesResponse {
  items: EligibleCodeItem[];
  total?: number;
  total_submissions?: number;
  unique_questions?: number;
  page?: number;
  page_size?: number;
  total_pages?: number;
  q?: string;
}

export interface FrameCodeRequest {
  classroom_id: number;
  slot: string;
  submission_id: string;
  title: string;
  note?: string;
  idempotency_key?: string;
}

export interface MarketBountyItem {
  task_id: string;
  chapter_id: number;
  chapter_order_index: number;
  chapter_title: string;
  title: string;
  kind: "reading" | "objective" | "programming" | "assessment";
  stars: number;
  max_stars: number;
  potential_pinecones?: number;
  potential_coins?: number;
  hint?: string | null;
}

export interface MarketBountiesResponse {
  classroom_id: number;
  items: MarketBountyItem[];
  total_potential_pinecones?: number;
  total_potential_coins?: number;
  arena_note?: string | null;
}

export interface StarRankingQuery {
  page?: number;
  page_size?: number;
  q?: string;
}

export interface StarRankingEntry {
  rank: number;
  user_id: number;
  student_name: string;
  is_me?: boolean;
  total_stars: number;
  max_star_tasks: number;
  appearance: MarketAppearance;
  dye?: Pick<MarketDyeColor, "hue" | "sat" | "light"> | null;
  outfit_sprite_url?: string | null;
  title_label?: string | null;
}

export interface StarRankingResponse {
  classroom_id: number;
  classroom_name?: string;
  is_teacher_preview?: boolean;
  preview_notice?: string | null;
  my_rank?: StarRankingEntry | null;
  my_entry?: StarRankingEntry | null;
  my_page?: number | null;
  entries: StarRankingEntry[];
  open_chapter_count?: number;
  page?: number;
  page_size?: number;
  total?: number;
  total_students?: number;
  total_pages?: number;
  q?: string | null;
}

export type PhotoWallFilter = "all" | "with_pet" | "with_title";

export interface PhotoWallQuery {
  page?: number;
  page_size?: number;
  q?: string;
  filter?: PhotoWallFilter;
  seed?: string | number;
}

export interface PhotoWallCard {
  user_id: number;
  student_name: string;
  is_me?: boolean;
  appearance: MarketAppearance;
  dye?: Pick<MarketDyeColor, "hue" | "sat" | "light"> | null;
  outfit_sprite_url?: string | null;
  pet_sprite_url?: string | null;
  pet_name?: string | null;
  title_label?: string | null;
}

export interface PhotoWallResponse {
  classroom_id: number;
  classroom_enabled: boolean;
  disabled_reason?: string | null;
  my_enabled: boolean;
  can_toggle?: boolean;
  cards: PhotoWallCard[];
  page?: number;
  page_size?: number;
  total?: number;
  total_visible?: number;
  total_pages?: number;
  q?: string | null;
  filter?: PhotoWallFilter | string | null;
  seed?: string | number | null;
}

export interface MarketChangedPayload {
  wallet?: MarketWallet;
  appearance?: MarketAppearance;
  cottageDecor?: CottageDecorState;
}

export type CottageLayer = "floor" | "furniture" | "wall" | "tabletop";

export type CottageFurnitureCategoryGroup =
  | "floor"
  | "desk"
  | "storage"
  | "lighting"
  | "plant"
  | "wall"
  | "decor";

export interface CottageSpriteFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CottageFurnitureVariant {
  id: string;
  label: string;
  asset: string;
}

export interface CottageFurnitureMeta {
  id: string;
  name: string;
  price: number;
  category_group: CottageFurnitureCategoryGroup;
  layer: CottageLayer;
  footprint_w: number;
  footprint_d: number;
  blocking: boolean;
  max_owned: number;
  surface: boolean;
  asset: string;
  frame: CottageSpriteFrame | null;
  variants: CottageFurnitureVariant[];
  slot?: string | null;
}

export interface CottageLayoutItem {
  instance_id?: string;
  item_id: string;
  variant?: string | null;
  x: number;
  y: number;
  layer?: CottageLayer;
}

export interface CottageLayoutSummary {
  version: number;
  preset_key: string | null;
  items: CottageLayoutItem[];
}

export interface CottagePresetItem {
  item_id: string;
  variant?: string | null;
  x: number;
  y: number;
}

export interface CottagePreset {
  key: string;
  name: string;
  items: CottagePresetItem[];
}

export interface CottageLayoutResponse {
  version: number;
  preset_key: string | null;
  items: CottageLayoutItem[];
  owned_quantities: Record<string, number>;
  furniture_catalog: CottageFurnitureMeta[];
  presets: CottagePreset[];
}

export interface SaveCottageLayoutRequest {
  classroom_id: number;
  version: number;
  preset_key?: string | null;
  items: Array<{
    item_id: string;
    variant?: string | null;
    x: number;
    y: number;
  }>;
}

export interface MarketBatchPurchaseItem {
  item_id: string;
  count: number;
}

import { api } from "./api";
import { randomUUID } from "./uuid";
import type {
  CottageDecorState,
  CottageLayoutResponse,
  EligibleCodesQuery,
  EligibleCodesResponse,
  FrameCodeRequest,
  MarketAppearancePatch,
  MarketAppearanceResponse,
  MarketBatchPurchaseItem,
  MarketBountiesResponse,
  MarketPurchaseResponse,
  MarketStateResponse,
  MarketTravelResponse,
  PhotoWallQuery,
  PhotoWallResponse,
  SaveCottageLayoutRequest,
  StarRankingQuery,
  StarRankingResponse,
} from "./marketTypes";

function classroomQuery(classroomId: number): string {
  return new URLSearchParams({ classroom_id: String(classroomId) }).toString();
}

export function travelMarket(
  classroomId: number,
  direction: "enter" | "return",
  options?: { map_revision?: number; chapter_id?: number },
): Promise<MarketTravelResponse> {
  return api.post<MarketTravelResponse>("/world/market-travel", {
    classroom_id: classroomId,
    direction,
    ...(options?.map_revision !== undefined
      ? { map_revision: options.map_revision }
      : {}),
    ...(options?.chapter_id !== undefined
      ? { chapter_id: options.chapter_id }
      : {}),
  });
}

export function fetchMarketState(
  classroomId: number,
): Promise<MarketStateResponse> {
  return api.get<MarketStateResponse>(
    `/market/state?${classroomQuery(classroomId)}`,
  );
}

export function purchaseMarketItem(
  classroomId: number,
  itemId: string,
  idempotencyKey: string = randomUUID(),
): Promise<MarketPurchaseResponse> {
  return api.post<MarketPurchaseResponse>("/market/purchase", {
    classroom_id: classroomId,
    item_id: itemId,
    idempotency_key: idempotencyKey,
  });
}

export function updateMarketAppearance(
  payload: MarketAppearancePatch,
): Promise<MarketAppearanceResponse> {
  return api.post<MarketAppearanceResponse>("/market/appearance", payload);
}

export function fetchEligibleCodes(
  classroomId: number,
  params?: EligibleCodesQuery,
): Promise<EligibleCodesResponse> {
  const qs = new URLSearchParams({ classroom_id: String(classroomId) });
  if (params?.page !== undefined) qs.set("page", String(params.page));
  if (params?.page_size !== undefined) qs.set("page_size", String(params.page_size));
  const q = params?.q?.trim();
  if (q) qs.set("q", q);
  return api.get<EligibleCodesResponse>(
    `/market/cottage/eligible-codes?${qs.toString()}`,
  );
}

export function frameCottageCode(
  payload: FrameCodeRequest,
): Promise<CottageDecorState> {
  return api.post<CottageDecorState>("/market/cottage/frame-code", {
    ...payload,
    idempotency_key: payload.idempotency_key ?? randomUUID(),
  });
}

export function clearCottageCodeFrame(
  classroomId: number,
  slot: string,
): Promise<CottageDecorState> {
  const qs = new URLSearchParams({
    classroom_id: String(classroomId),
    slot,
  });
  return api.request<CottageDecorState>(
    `/market/cottage/frame-code?${qs.toString()}`,
    { method: "DELETE" },
  );
}

export function fetchMarketBounties(
  classroomId: number,
): Promise<MarketBountiesResponse> {
  return api.get<MarketBountiesResponse>(
    `/market/bounties?${classroomQuery(classroomId)}`,
  );
}

export function fetchStarRanking(
  classroomId: number,
  params?: StarRankingQuery,
): Promise<StarRankingResponse> {
  const qs = new URLSearchParams({ classroom_id: String(classroomId) });
  if (params?.page !== undefined) qs.set("page", String(params.page));
  if (params?.page_size !== undefined) qs.set("page_size", String(params.page_size));
  const q = params?.q?.trim();
  if (q) qs.set("q", q);
  return api.get<StarRankingResponse>(`/market/star-ranking?${qs.toString()}`);
}

export function fetchPhotoWall(
  classroomId: number,
  params?: PhotoWallQuery,
): Promise<PhotoWallResponse> {
  const qs = new URLSearchParams({ classroom_id: String(classroomId) });
  if (params?.page !== undefined) qs.set("page", String(params.page));
  if (params?.page_size !== undefined) qs.set("page_size", String(params.page_size));
  const q = params?.q?.trim();
  if (q) qs.set("q", q);
  if (params?.filter && params.filter !== "all") {
    qs.set("filter", params.filter);
  }
  if (params?.seed !== undefined && String(params.seed).trim() !== "") {
    qs.set("seed", String(params.seed));
  }
  return api.get<PhotoWallResponse>(`/market/photo-wall?${qs.toString()}`);
}

export function fetchCottageLayout(
  classroomId: number,
): Promise<CottageLayoutResponse> {
  return api.get<CottageLayoutResponse>(
    `/market/cottage/layout?${classroomQuery(classroomId)}`,
  );
}

export function saveCottageLayout(
  payload: SaveCottageLayoutRequest,
): Promise<CottageLayoutResponse> {
  const sanitizedItems = payload.items.map((item) => ({
    item_id: item.item_id,
    variant: item.variant ?? null,
    x: Math.trunc(item.x),
    y: Math.trunc(item.y),
  }));
  return api.put<CottageLayoutResponse>("/market/cottage/layout", {
    classroom_id: payload.classroom_id,
    version: payload.version,
    preset_key: payload.preset_key ?? null,
    items: sanitizedItems,
  });
}

export function purchaseMarketBatch(
  classroomId: number,
  items: MarketBatchPurchaseItem[],
  idempotencyKey: string = randomUUID(),
): Promise<MarketStateResponse> {
  return api.post<MarketStateResponse>("/market/purchase-batch", {
    classroom_id: classroomId,
    items: items.map((entry) => ({
      item_id: entry.item_id,
      count: Math.trunc(entry.count),
    })),
    idempotency_key: idempotencyKey,
  });
}

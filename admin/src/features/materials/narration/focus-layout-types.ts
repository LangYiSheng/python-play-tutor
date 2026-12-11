import type { ReactNode } from "react";
import type { DeckVideoState } from "@/features/chapter-studio/chapter-prep-summary";
import type { useDeckVideo } from "@/features/courseware/deck-video-panel";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import type { InsertedPageItem } from "@/lib/material-blocks-api";
import type { CalibrationReport, NarrationPage } from "./api";
import type { SlidePageGroup, SlideRailMode } from "./slide-page-rail";
import type { usePageMedia } from "./use-page-media";
import type { useNarrationReview } from "./use-review";
import type { FocusInspectorPanel, FocusWorkbenchContext } from "./workbench";

export type FocusWorkbenchLayoutMode = "studio" | "storyboard" | "scroll";

export const FOCUS_LAYOUT_STORAGE_KEY = "pythontopia.narration.focusLayout";

export const FOCUS_LAYOUT_OPTIONS: readonly {
  key: FocusWorkbenchLayoutMode;
  label: string;
  description: string;
}[] = [
  {
    key: "studio",
    label: "三栏创作室",
    description: "左大纲 · 中幻灯片 · 右讲稿与配音融合精编",
  },
  {
    key: "storyboard",
    label: "胶片故事板",
    description: "顶部横向胶片时间轴 · 中主舞台 · 下沉宽屏提词台",
  },
  {
    key: "scroll",
    label: "讲稿长卷",
    description: "去侧栏出版物长卷 · 左片右稿原地直改 · 底部连播走带",
  },
];

export function readStoredFocusLayout(): FocusWorkbenchLayoutMode {
  try {
    const raw = window.localStorage.getItem(FOCUS_LAYOUT_STORAGE_KEY);
    if (raw === "studio" || raw === "storyboard" || raw === "scroll") {
      return raw;
    }
  } catch {
    // Ignore storage unavailability in private browsing or test environments.
  }
  return "studio";
}

export function writeStoredFocusLayout(mode: FocusWorkbenchLayoutMode): void {
  try {
    window.localStorage.setItem(FOCUS_LAYOUT_STORAGE_KEY, mode);
  } catch {
    // Ignore storage write failures.
  }
}

export interface FocusPanelTabMeta {
  key: FocusInspectorPanel;
  label: string;
  badge: string;
  warn?: boolean;
}

export interface FocusPipelineSummary {
  totalPages: number;
  acceptedCount: number;
  pendingCount: number;
  pendingOrStaleCount: number;
  untouchedCount: number;
  pipelineCompleted: boolean;
  pipelineUntouched: boolean;
  readyAudioCount: number;
  playableAudioCount: number;
  unvoicedAccepted: number;
  mismatchedCount: number;
  speechStyleDirty: boolean;
  audioCompleted: boolean;
  audioUntouched: boolean;
  activeVoiceLabel: string;
  insertedCount: number;
  insertedQuestionCount: number;
  insertedConfigured: boolean;
  insertedActionDisabled: boolean;
  primaryCoreStep: "script" | "audio" | "inserted" | null;
  videoState: DeckVideoState;
  videoChipLabel: string;
  videoChipTone: string;
}

export interface FocusLayoutSharedProps {
  courseId: number;
  materialId: number;
  materialTitle: string;
  review: ReturnType<typeof useNarrationReview>;
  media: ReturnType<typeof usePageMedia>;
  deckVideo: ReturnType<typeof useDeckVideo>;
  focusContext: FocusWorkbenchContext;
  report: CalibrationReport | null;
  materialPoints: KnowledgePointItem[];
  pointsByPage: Map<number, KnowledgePointItem[]>;
  currentPagePoints: KnowledgePointItem[];
  slideGroups: SlidePageGroup[];
  hasKnowledgeGroups: boolean;
  railMode: SlideRailMode;
  onRailModeChange: (mode: SlideRailMode) => void;
  insertedPages: InsertedPageItem[];
  insertedPagesByAfterPage: Map<number, InsertedPageItem[]>;
  panelTabs: FocusPanelTabMeta[];
  pipeline: FocusPipelineSummary;
  voiceSettingsOpen: boolean;
  onToggleVoiceSettings: () => void;
  voiceSettingsControls: ReactNode;
  pageListNode: ReactNode;
  scriptPanelNode: ReactNode;
  sourcePanelNode: ReactNode;
  insertedPanelNode: ReactNode;
  videoPanelNode: ReactNode;
  onOpenKnowledgeTab?: () => void;
  onTriggerRecommendInserted: (targetPageNo?: number) => void;
  onOpenInsertedForPage: (afterPageNo: number, insertedId?: number) => void;
  onSynthesizeAll: () => void;
  onRunPipeline: () => void;
  onAcceptAllDrafts: () => void;
  /** Directly save a specific page's script (used by inline multi-page views like 讲稿长卷). */
  onSavePageScript: (targetPageNo: number, nextText: string) => Promise<boolean>;
  /** Directly accept a specific page's narration. */
  onAcceptPageScript: (targetPageNo: number, textOverride?: string) => Promise<boolean>;
  /** Directly synthesize audio for a specific page. */
  onSynthesizeSinglePageAudio: (targetPageNo: number) => Promise<void>;
  /** Directly rewrite script for a specific page via AI. */
  onRewritePageScript: (targetPageNo: number) => Promise<void>;
  /** Render helper for a page's slide preview thumbnail when viewing multiple pages at once. */
  pages: NarrationPage[];
}

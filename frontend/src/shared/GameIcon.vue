<template>
  <component :is="icons[name]" class="game-icon" :size="24" :stroke-width="1.7" aria-hidden="true" />
</template>
<script setup lang="ts">
import {
  LoaderCircle, FileText, CodeXml, ListChecks, Terminal, Target, List, Play, Pause, Square, Lightbulb, ChevronDown, ChevronLeft, MessageSquare, NotebookText, BookOpen, Users, Settings, Compass, House,
  X, Leaf, Music, Video, SquarePen, ChevronRight, Grid2X2, Folder,
  Activity, ChartColumnIncreasing, Upload, LogOut, Plus, Minus, Copy, RefreshCw, Save,
  ArrowLeft, ArrowRight, ArrowUp, ArrowDown, ExternalLink,
  Check, Circle, CircleX, Clock, CircleAlert, PanelRightClose, PanelRightOpen, Search,
  SkipBack, SkipForward, Volume2, Volume1, VolumeX, Maximize2, Minimize2, StretchHorizontal, Star, Lock,
  Award, Shield, SlidersHorizontal, Sparkles, Trophy, Infinity as InfinityIcon, RotateCcw,
  Bookmark, ThumbsUp, ThumbsDown, Map as MapIcon, Crosshair, Flag, Navigation,
} from "@lucide/vue";
const icons = {
  spinner: LoaderCircle, description: FileText, code: CodeXml, cases: ListChecks, terminal: Terminal, target: Target, list: List,
  play: Play, pause: Pause, stop: Square, hint: Lightbulb, chevronDown: ChevronDown, chevronLeft: ChevronLeft,
  message: MessageSquare, journal: NotebookText, book: BookOpen, people: Users,
  settings: Settings, compass: Compass, building: House, close: X, leaf: Leaf,
  music: Music, video: Video, practice: SquarePen, chevron: ChevronRight,
  grid: Grid2X2, folder: Folder, activity: Activity, chart: ChartColumnIncreasing,
  publish: Upload, logout: LogOut, plus: Plus, minus: Minus, copy: Copy, refresh: RefreshCw, save: Save,
  arrowLeft: ArrowLeft, arrowRight: ArrowRight, arrowUp: ArrowUp, arrowDown: ArrowDown,
  external: ExternalLink, check: Check, circleX: CircleX, clock: Clock,
  circle: Circle, alertCircle: CircleAlert, panelClose: PanelRightClose, panelOpen: PanelRightOpen,
  search: Search,
  skipBack: SkipBack, skipForward: SkipForward, volume: Volume2, volumeLow: Volume1, volumeMute: VolumeX,
  maximize: Maximize2, minimize: Minimize2, wide: StretchHorizontal, star: Star, lock: Lock,
  award: Award, shield: Shield, filter: SlidersHorizontal, sparkles: Sparkles, trophy: Trophy, infinity: InfinityIcon, reset: RotateCcw,
  bookmark: Bookmark, like: ThumbsUp, dislike: ThumbsDown, map: MapIcon, crosshair: Crosshair, flag: Flag, navigation: Navigation,
};
defineProps<{ name: keyof typeof icons }>();
</script>

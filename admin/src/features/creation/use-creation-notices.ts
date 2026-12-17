import { useCallback, useState } from "react";
import { api } from "@/lib/api";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";

type Notice = { id: number; name: string; feedback: number; reviews: number };

export function useCreationNotices(course: number | null, user: number | undefined, open: boolean) {
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick(n => n + 1), []);
  const key = user + ":" + course;
  const [snapshot, set] = useState<{ key: string; rooms: Notice[] }>();
  // Student reports arrive from other sessions, even when no authoring jobs are running.
  useVisibilityPoll(async signal => {
    const rooms = await api.get<Notice[]>("/creation/notices/" + course, signal);
    if (!signal.aborted) set({ key, rooms });
  }, { enabled: !!course && !!user, intervalMs: 30000, scopeKey: key + ":" + tick + ":" + open });
  const rooms = snapshot?.key === key ? snapshot.rooms : [];
  return { rooms, count: rooms.reduce((sum, r) => sum + r.feedback + r.reviews, 0), refresh };
}

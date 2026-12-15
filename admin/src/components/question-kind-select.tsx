import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { codingTypeLabels, isCodingType } from "../../../shared/codingQuestions";
import { coreObjectiveKinds, objectivePracticeKinds, questionKindLabels } from "../../../shared/questions";

type Props = {
  id?: string;
  "aria-label"?: string;
  className?: string;
  value: string;
  onValueChange: (value: string) => void;
  scope?: "all" | "objective" | "assessment" | "programming" | "inline";
  available?: readonly string[];
  editing?: boolean;
};

export function matchesQuestionKind(filter: string, item: { kind: string; coding_type?: string | null }) {
  if (!filter || filter === "all" || item.kind === filter) return true;
  if (item.kind !== "python") return false;
  return filter === (isCodingType(item.coding_type) ? item.coding_type : "unset");
}

/** Section headings are inert. A Python subtype is a UI shortcut, never a new API kind. */
export function QuestionKindSelect({ value, onValueChange, scope = "all", available, editing = false, ...trigger }: Props) {
  const visible = (kind: string) => !available || available.includes(kind);
  const objective = (scope === "programming" ? [] : scope === "assessment" || scope === "inline"
    ? coreObjectiveKinds : objectivePracticeKinds)
    .filter(visible).map(key => ({ value: key, label: questionKindLabels[key] }));
  const programming = scope !== "objective" && scope !== "inline" && visible("python") ? [
    { value: "python", label: editing ? "通用编程题" : "全部编程题" },
    ...Object.entries(codingTypeLabels).map(([key, label]) => ({ value: key, label })),
    ...(!editing ? [{ value: "unset", label: "未细分" }] : []),
  ] : [];
  const groups = [{ name: "客观题", items: objective }, { name: "编程题", items: programming }];
  const items = [...(!editing ? [{ value: "all", label: "全部题型" }] : []), ...objective, ...programming];
  return (
    <Select items={items} value={value || "all"} onValueChange={(next) => { if (next !== null) onValueChange(next); }}>
      <SelectTrigger {...trigger}><SelectValue placeholder={editing ? "请选择题型" : "全部题型"} /></SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="min-w-36">
        {!editing && <SelectItem value="all">全部题型</SelectItem>}
        {groups.map(group => group.items.length > 0 && (
          <SelectGroup key={group.name} className="p-0">
            <SelectLabel className="flex items-center gap-2 px-2 py-1.5 font-medium before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
              {group.name}
            </SelectLabel>
            {group.items.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

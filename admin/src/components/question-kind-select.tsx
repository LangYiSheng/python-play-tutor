import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { codingTypeLabels } from "../../../shared/codingQuestions";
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
  if (filter === "objective") return objectivePracticeKinds.some(kind => kind === item.kind);
  return item.kind === "python" && filter === item.coding_type;
}

/** Category rows are filters only. Authoring always picks a concrete type. */
export function QuestionKindSelect({ value, onValueChange, scope = "all", available, editing = false, ...trigger }: Props) {
  const visible = (kind: string) => !available || available.includes(kind);
  const objective = (scope === "programming" ? [] : scope === "assessment" || scope === "inline"
    ? coreObjectiveKinds : objectivePracticeKinds)
    .filter(visible).map(key => ({ value: key, label: questionKindLabels[key] }));
  const programming = scope !== "objective" && scope !== "inline" && visible("python")
    ? Object.entries(codingTypeLabels).map(([key, label]) => ({ value: key, label })) : [];
  const groups = [
    { value: "objective", label: "客观题", choices: objective },
    { value: "python", label: "编程题", choices: programming },
  ].filter(group => group.choices.length);
  const both = groups.length > 1;
  const items = [
    ...(!editing ? [{ value: "all", label: "全部题型" }] : []),
    ...groups.flatMap(({value, label, choices}) => [
      ...(!editing && both ? [{value, label}] : []), ...choices,
    ]),
  ];
  return (
    <Select items={items} value={value || "all"} onValueChange={(next) => { if (next !== null) onValueChange(next); }}>
      <SelectTrigger {...trigger}><SelectValue placeholder={editing ? "请选择题型" : "全部题型"} /></SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className={both ? "w-64 max-w-[calc(100vw-1rem)]" : "min-w-36"}>
        {!editing && <SelectItem value="all" className="font-medium">全部题型</SelectItem>}
        <div className={both ? "grid grid-cols-2 items-start divide-x border-t" : ""}>
          {groups.map((group) => (
            <SelectGroup key={group.value} className="min-w-0 p-1" aria-label={group.label}>
              {both && (editing
                ? <SelectLabel>{group.label}</SelectLabel>
                : <SelectItem value={group.value} className="mb-1 bg-muted/60 font-semibold">{group.label}</SelectItem>)}
              {group.choices.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
            </SelectGroup>
          ))}
        </div>
      </SelectContent>
    </Select>
  );
}

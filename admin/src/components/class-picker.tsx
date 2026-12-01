import { Archive, ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Classroom } from "@/lib/types";

const ALL_VALUE = "all";

type BaseClassPickerProps = {
  activeClasses: Classroom[];
  archivedClasses: Classroom[];
  disabled?: boolean;
  ariaLabel?: string;
  allLabel?: string;
};

type SingleClassPickerProps = BaseClassPickerProps & {
  allowAll?: false;
  value: number;
  onChange: (id: number) => void;
};

type AllClassPickerProps = BaseClassPickerProps & {
  allowAll: true;
  value: number | null;
  onChange: (id: number | null) => void;
};

export type ClassPickerProps = SingleClassPickerProps | AllClassPickerProps;

export function ClassPicker(props: ClassPickerProps) {
  const {
    activeClasses,
    archivedClasses,
    value,
    disabled,
    allowAll = false,
    ariaLabel = "当前班级",
    allLabel = "全部班级",
  } = props;

  const isAll = Boolean(allowAll) && value === null;
  const current =
    value !== null
      ? (activeClasses.find((c) => c.id === value) ??
        archivedClasses.find((c) => c.id === value))
      : undefined;
  const isArchived =
    value !== null &&
    (current?.status === "archived" ||
      archivedClasses.some((c) => c.id === value));
  const hasArchived = archivedClasses.length > 0;
  const selectedValue = value === null ? ALL_VALUE : String(value);
  const triggerLabel = isAll
    ? allLabel
    : (current?.name ?? (value !== null ? `班级 #${value}` : "请选择班级"));

  function handleSelect(next: string) {
    if (next === ALL_VALUE) {
      if (props.allowAll) props.onChange(null);
      return;
    }
    const id = Number(next);
    if (Number.isFinite(id)) props.onChange(id);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <button
            type="button"
            id="active-class"
            aria-label={ariaLabel}
            aria-describedby="active-class-value"
            className="class-picker-trigger"
          />
        }
      >
        <span
          id="active-class-value"
          className="inline-flex min-w-0 items-center gap-1.5"
        >
          <span className="class-picker-trigger-name" title={triggerLabel}>
            {triggerLabel}
          </span>
          {isArchived && (
            <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px]">
              已归档
            </Badge>
          )}
        </span>
        <ChevronDown
          className="class-picker-chevron size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48 max-w-72">
        {allowAll && (
          <>
            <DropdownMenuRadioGroup
              value={selectedValue}
              onValueChange={handleSelect}
            >
              <DropdownMenuRadioItem value={ALL_VALUE} closeOnClick>
                <span className="min-w-0 break-words">{allLabel}</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {activeClasses.length > 0 ? (
          hasArchived ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>教学中</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={selectedValue}
                onValueChange={handleSelect}
              >
                {activeClasses.map((room) => (
                  <DropdownMenuRadioItem
                    key={room.id}
                    value={String(room.id)}
                    closeOnClick
                  >
                    <span className="min-w-0 break-words">{room.name}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          ) : (
            <DropdownMenuRadioGroup
              value={selectedValue}
              onValueChange={handleSelect}
            >
              {activeClasses.map((room) => (
                <DropdownMenuRadioItem
                  key={room.id}
                  value={String(room.id)}
                  closeOnClick
                >
                  <span className="min-w-0 break-words">{room.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )
        ) : (
          <DropdownMenuItem disabled>暂无教学中班级</DropdownMenuItem>
        )}
        {hasArchived && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Archive
                  aria-hidden="true"
                  className="text-muted-foreground"
                />
                <span>
                  已归档
                  <span className="tabular-nums text-muted-foreground">
                    （{archivedClasses.length}）
                  </span>
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-auto min-w-44 max-w-72">
                <DropdownMenuRadioGroup
                  value={selectedValue}
                  onValueChange={handleSelect}
                >
                  {archivedClasses.map((room) => (
                    <DropdownMenuRadioItem
                      key={room.id}
                      value={String(room.id)}
                      closeOnClick
                    >
                      <span className="min-w-0 break-words">{room.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

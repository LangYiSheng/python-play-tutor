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
import type { AnalyticsScope } from "@/lib/analytics-scope";
import type { Classroom } from "@/lib/types";

const SCOPE_ACTIVE_VALUE = "scope:active";
const SCOPE_ALL_VALUE = "scope:all";

type BaseClassPickerProps = {
  activeClasses: Classroom[];
  archivedClasses: Classroom[];
  disabled?: boolean;
  ariaLabel?: string;
};

type SingleClassPickerProps = BaseClassPickerProps & {
  allowAll?: false;
  value: number;
  onChange: (id: number) => void;
};

type ScopeClassPickerProps = BaseClassPickerProps & {
  allowAll: true;
  value: AnalyticsScope;
  onChange: (next: AnalyticsScope) => void;
};

export type ClassPickerProps = SingleClassPickerProps | ScopeClassPickerProps;

export function ClassPicker(props: ClassPickerProps) {
  const {
    activeClasses,
    archivedClasses,
    disabled,
    ariaLabel = "当前班级",
  } = props;

  const hasArchived = archivedClasses.length > 0;
  const hasActive = activeClasses.length > 0;

  let selectedRoomId: number | null = null;
  let selectedValue: string;
  let triggerLabel: string;

  if (props.allowAll) {
    if (props.value.kind === "active") {
      selectedValue = SCOPE_ACTIVE_VALUE;
      triggerLabel = "全部在教班级";
    } else if (props.value.kind === "all") {
      selectedValue = SCOPE_ALL_VALUE;
      triggerLabel = "全部班级（含归档）";
    } else {
      const roomId = props.value.id;
      selectedRoomId = roomId;
      selectedValue = String(roomId);
      const current =
        activeClasses.find((c) => c.id === roomId) ??
        archivedClasses.find((c) => c.id === roomId);
      triggerLabel = current?.name ?? `班级 #${roomId}`;
    }
  } else {
    selectedRoomId = props.value;
    selectedValue = String(props.value);
    const current =
      activeClasses.find((c) => c.id === props.value) ??
      archivedClasses.find((c) => c.id === props.value);
    triggerLabel = current?.name ?? `班级 #${props.value}`;
  }

  const currentRoom =
    selectedRoomId !== null
      ? (activeClasses.find((c) => c.id === selectedRoomId) ??
        archivedClasses.find((c) => c.id === selectedRoomId))
      : undefined;
  const isArchived =
    selectedRoomId !== null &&
    (currentRoom?.status === "archived" ||
      archivedClasses.some((c) => c.id === selectedRoomId));

  function handleSelect(next: string) {
    if (props.allowAll) {
      if (next === SCOPE_ACTIVE_VALUE) {
        if (hasActive) props.onChange({ kind: "active" });
        return;
      }
      if (next === SCOPE_ALL_VALUE) {
        props.onChange({ kind: "all" });
        return;
      }
      const id = Number(next);
      if (Number.isFinite(id)) props.onChange({ kind: "room", id });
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
            title={triggerLabel}
            className="class-picker-trigger"
          />
        }
      >
        <span
          id="active-class-value"
          className="inline-flex min-w-0 items-center gap-1.5"
        >
          <span className="class-picker-trigger-name">
            {triggerLabel}
          </span>
          {isArchived && (
            <Badge
              variant="secondary"
              className="h-4.5 shrink-0 px-1.5 text-[11px]"
            >
              已归档
            </Badge>
          )}
        </span>
        <ChevronDown
          className="class-picker-chevron size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-auto min-w-52 max-w-[min(24rem,calc(100vw-2rem))]"
      >
        {props.allowAll && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel>统计范围</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={selectedValue}
                onValueChange={handleSelect}
              >
                <DropdownMenuRadioItem
                  value={SCOPE_ACTIVE_VALUE}
                  disabled={!hasActive}
                  closeOnClick
                >
                  <div className="min-w-0">
                    <span className="break-words">
                      全部在教班级
                      <span className="tabular-nums text-muted-foreground">
                        （{activeClasses.length}）
                      </span>
                    </span>
                    {!hasActive && (
                      <p className="text-[11px] text-muted-foreground">
                        当前没有在教班级
                      </p>
                    )}
                  </div>
                </DropdownMenuRadioItem>
                {hasArchived && (
                  <DropdownMenuRadioItem value={SCOPE_ALL_VALUE} closeOnClick>
                    <span className="min-w-0 break-words">
                      全部班级
                      <span className="tabular-nums text-muted-foreground">
                        （含已归档 {archivedClasses.length}）
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                )}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {hasActive ? (
          hasArchived || props.allowAll ? (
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
              <DropdownMenuSubContent className="w-auto min-w-44 max-w-[min(24rem,calc(100vw-2rem))]">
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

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

export function ClassPicker({
  activeClasses,
  archivedClasses,
  value,
  disabled,
  onChange,
}: {
  activeClasses: Classroom[];
  archivedClasses: Classroom[];
  value: number;
  disabled?: boolean;
  onChange: (id: number) => void;
}) {
  const current =
    activeClasses.find((c) => c.id === value) ??
    archivedClasses.find((c) => c.id === value);
  const isArchived =
    current?.status === "archived" ||
    archivedClasses.some((c) => c.id === value);
  const hasArchived = archivedClasses.length > 0;
  const selectedValue = String(value);

  function handleSelect(next: string) {
    const id = Number(next);
    if (Number.isFinite(id)) onChange(id);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={
          <button
            type="button"
            id="active-class"
            aria-label="当前班级"
            aria-describedby="active-class-value"
            className="class-picker-trigger"
          />
        }
      >
        <span id="active-class-value" className="inline-flex min-w-0 items-center gap-1.5">
          <span className="class-picker-trigger-name" title={current?.name}>
            {current?.name ?? "请选择班级"}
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
                <Archive aria-hidden="true" className="text-muted-foreground" />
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

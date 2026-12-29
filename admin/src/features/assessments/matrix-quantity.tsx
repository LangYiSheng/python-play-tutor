import { Minus, Plus } from "lucide-react";

interface MatrixQuantityProps {
  name: string;
  value: number;
  min: number;
  max: number;
  locked: boolean;
  color: string;
  onChange: (value: number) => void;
}

export function MatrixQuantity({ name, value, min, max, locked, color, onChange }: MatrixQuantityProps) {
  function setCount(n: number) {
    const next = Math.min(max, Math.max(min, n));
    if (!locked && next !== value) onChange(next);
  }
  if (!value)
    return (
      <button
        type="button"
        className="dp-empty"
        aria-label={`增加 ${name}`}
        disabled={locked || max <= 0}
        onClick={() => setCount(1)}
      >
        {locked || max <= 0 ? "—" : <Plus size={14} />}
      </button>
    );
  return (
    <div
      className="dp-value"
      style={{
        background: `color-mix(in srgb, ${color} 18%, var(--background))`,
      }}
    >
      <button
        type="button"
        aria-label={`减少 ${name}`}
        disabled={locked || value <= min}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setCount(value - 1)}
      >
        <Minus size={13} />
      </button>
      <input
        key={value}
        inputMode="numeric"
        aria-label={name + "数量"}
        disabled={locked}
        defaultValue={value}
        maxLength={2}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          const input = e.currentTarget;
          if (/^\d+$/.test(input.value)) setCount(Number(input.value));
          input.value = String(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" || e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Escape") e.currentTarget.value = String(value);
            e.currentTarget.blur();
          }
        }}
      />
      <button
        type="button"
        aria-label={`增加 ${name}`}
        disabled={locked || value >= max}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setCount(value + 1)}
      >
        <Plus size={13} />
      </button>
    </div>
  );
}

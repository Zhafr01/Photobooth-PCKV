import type { FilterParam } from "../types";

interface ParameterSliderProps {
  param: FilterParam;
  value: number | string | undefined;
  onChange: (val: number | string) => void;
}

export default function ParameterSlider({ param, value, onChange }: ParameterSliderProps) {
  const currentVal = value !== undefined ? value : param.default;

  if (param.type === "select" && param.options) {
    return (
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-extrabold text-[#18181B]">{param.label}</label>
        <select
          value={String(currentVal)}
          onChange={(e) => onChange(e.target.value)}
          className="border-2 border-[#18181B] rounded-xl px-2.5 py-1.5 text-xs font-bold bg-[#FFFDF7] text-[#18181B] focus:outline-none focus:border-[#1A75D2]"
        >
          {param.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (param.type === "color") {
    return (
      <div className="flex items-center justify-between">
        <label className="text-xs font-extrabold text-[#18181B]">{param.label}</label>
        <input
          type="color"
          value={String(currentVal)}
          onChange={(e) => onChange(e.target.value)}
          className="w-8 h-8 rounded-lg border-2 border-[#18181B] cursor-pointer p-0"
        />
      </div>
    );
  }

  const min = param.min ?? 0;
  const max = param.max ?? 100;
  const step = param.step ?? 1;
  const numVal = typeof currentVal === "number" ? currentVal : Number(currentVal) || min;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between items-center">
        <label className="text-xs font-extrabold text-[#18181B]">{param.label}</label>
        <span className="text-xs font-mono-tech font-extrabold text-[#18181B] bg-[#F7E9C6] px-2 py-0.5 rounded-full border border-[#18181B]">
          {Number(numVal).toFixed(step < 1 ? 2 : 0)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={numVal}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-2 bg-[#F7E9C6] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
      />
    </div>
  );
}

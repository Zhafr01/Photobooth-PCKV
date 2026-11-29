import type { FilterDefinition } from "../types";

interface FilterCardProps {
  filter: FilterDefinition;
  isActive: boolean;
  onClick: () => void;
}

const categoryColors: Record<string, string> = {
  tone: "bg-[#F7E9C6] text-[#18181B]",
  frequency: "bg-[#BEE0FF] text-[#18181B]",
  artistic: "bg-[#FFDFD3] text-[#18181B]",
  spatial: "bg-[#C8EED6] text-[#18181B]",
  face: "bg-[#FDE2E4] text-[#18181B]",
};

export default function FilterCard({ filter, isActive, onClick }: FilterCardProps) {
  return (
    <button
      onClick={onClick}
      className={`btn-tactile-sm w-full text-left rounded-xl overflow-hidden ${
        isActive
          ? "bg-[#F7E9C6]"
          : "bg-[#FFFDF7] hover:bg-[#FBF5E6]"
      }`}
    >
      <div
        className="h-9 w-full flex items-center justify-center font-mono-tech text-[10px] font-extrabold text-white tracking-wider border-b-2 border-[#18181B]"
        style={{ backgroundColor: filter.gradientFrom || "#1A75D2" }}
      >
        {filter.categoryLabel.toUpperCase()}
      </div>
      <div className="p-2">
        <p className="text-xs font-extrabold truncate text-[#18181B]">
          {filter.name}
        </p>
        <div className="flex items-center justify-between mt-1.5 gap-1">
          <span
            className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded border border-[#18181B] ${
              categoryColors[filter.category] || "bg-[#FBF5E6] text-[#18181B]"
            }`}
          >
            {filter.categoryLabel}
          </span>
          <span className="text-[9.5px] font-mono-tech font-bold text-[#52525B]">
            {filter.params.length > 0 ? `${filter.params.length}p` : "Preset"}
          </span>
        </div>
      </div>
    </button>
  );
}
